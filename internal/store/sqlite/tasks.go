package sqlite

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"time"

	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/store"
)

var tasks = entity[domain.Task]{
	name:  "task",
	table: "tasks",
	id:    func(t *domain.Task) *string { return &t.ID },
	stamp: func(t *domain.Task, now time.Time) { t.UpdatedAt = now },
	cols: func(t domain.Task) []col {
		return []col{
			{"id", t.ID},
			{"project", t.Project},
			{"project_id", t.ProjectID},
			{"status", string(t.Status)},
			{"kind", string(t.Kind)},
			{"parent_id", t.ParentID},
			{"goal_id", nullIfEmpty(t.GoalID)},
			{"source_ref", t.SourceRef},
			{"priority", t.Priority},
			{"created_at", nanos(t.CreatedAt)},
		}
	},
}

// CreateTask stores t, assigning ID and timestamps when empty.
func (s *Store) CreateTask(ctx context.Context, t domain.Task) (domain.Task, error) {
	if t.ID == "" {
		t.ID = newID()
	}
	now := nowUTC()
	if t.CreatedAt.IsZero() {
		t.CreatedAt = now
	}
	if t.UpdatedAt.IsZero() {
		t.UpdatedAt = now
	}
	// The attachments live in their own table; the task's JSON keeps none of them.
	ids := make([]string, len(t.Attachments))
	for i, a := range t.Attachments {
		ids[i] = a.ID
	}
	t.Attachments = nil
	err := withTx(ctx, s.db, func(tx *sql.Tx) error {
		var err error
		t.ProjectID, err = resolveProjectID(ctx, tx, t.Project, t.ProjectID)
		if err != nil {
			return err
		}
		if err := tasks.insert(ctx, tx, t); err != nil {
			return err
		}
		return linkTaskAttachments(ctx, tx, t.ID, ids)
	})
	if err != nil {
		return domain.Task{}, fmt.Errorf("create task: %w", err)
	}
	return s.withAttachments(ctx, t)
}

// withAttachments fills t.Attachments from the task_attachments table.
func (s *Store) withAttachments(ctx context.Context, t domain.Task) (domain.Task, error) {
	atts, err := loadTaskAttachments(ctx, s.db, t.ID)
	if err != nil {
		return domain.Task{}, err
	}
	t.Attachments = atts
	return t, nil
}

// GetTask returns the task with id, or ErrNotFound.
func (s *Store) GetTask(ctx context.Context, id string) (domain.Task, error) {
	t, err := tasks.get(ctx, s.db, id)
	if err != nil {
		return domain.Task{}, err
	}
	return s.withAttachments(ctx, t)
}

// FindTaskBySourceRef returns the newest task in project with that source_ref, or ErrNotFound.
func (s *Store) FindTaskBySourceRef(ctx context.Context, project, sourceRef string) (domain.Task, error) {
	t, err := queryOne[domain.Task](ctx, s.db,
		fmt.Sprintf("task %s/%s", project, sourceRef),
		`SELECT data FROM tasks WHERE project = ? AND source_ref = ?
		 ORDER BY created_at DESC, id DESC LIMIT 1`, project, sourceRef)
	if err != nil {
		return domain.Task{}, err
	}
	return s.withAttachments(ctx, t)
}

// FindIncidentTaskIDs resolves incident IDs for deployments in one query without loading details.
func (s *Store) FindIncidentTaskIDs(ctx context.Context, deployments []domain.Deployment) (map[string]string, error) {
	out := make(map[string]string)
	if len(deployments) == 0 {
		return out, nil
	}
	type ref struct {
		Project   string `json:"project"`
		SourceRef string `json:"source_ref"`
	}
	refs := make([]ref, 0, len(deployments))
	for _, d := range deployments {
		refs = append(refs, ref{d.Project, "deploy:" + d.ID})
	}
	encoded, err := json.Marshal(refs)
	if err != nil {
		return nil, fmt.Errorf("encode task source refs: %w", err)
	}
	rows, err := s.db.QueryContext(ctx, `WITH refs AS (SELECT json_extract(value, '$.project') project, json_extract(value, '$.source_ref') source_ref FROM json_each(?))
		SELECT r.project, r.source_ref, t.id FROM refs r JOIN tasks t ON t.project = r.project AND t.source_ref = r.source_ref
		WHERE t.id = (SELECT t2.id FROM tasks t2 WHERE t2.project = t.project AND t2.source_ref = t.source_ref
			ORDER BY t2.created_at DESC, t2.id DESC LIMIT 1)`, string(encoded))
	if err != nil {
		return nil, fmt.Errorf("find task IDs by source refs: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var project, sourceRef, id string
		if err := rows.Scan(&project, &sourceRef, &id); err != nil {
			return nil, fmt.Errorf("find task IDs by source refs: %w", err)
		}
		out[project+"\x00"+sourceRef] = id
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("find task IDs by source refs: %w", err)
	}
	return out, nil
}

// ListTasks returns tasks matching f, newest first.
func (s *Store) ListTasks(ctx context.Context, f store.TaskFilter) ([]domain.Task, error) {
	var c cond
	if f.Project != "" {
		c.add("project = ?", f.Project)
	}
	if f.ProjectID != "" {
		c.add("project_id = ?", f.ProjectID)
	}
	if len(f.Statuses) > 0 {
		c.in("status", false, toAny(f.Statuses))
	}
	if f.Kind != "" {
		c.add("kind = ?", string(f.Kind))
	}
	if f.ParentID != "" {
		c.add("parent_id = ?", f.ParentID)
	}
	if f.GoalID != "" {
		c.add("goal_id = ?", f.GoalID)
	}
	args := append(c.args, limitOr(f.Limit, 200))
	out, err := queryDocs[domain.Task](ctx, s.db,
		"SELECT data FROM tasks"+c.where()+" ORDER BY created_at DESC, id DESC LIMIT ?", args...)
	if err != nil {
		return nil, fmt.Errorf("list tasks: %w", err)
	}
	for i := range out {
		if out[i], err = s.withAttachments(ctx, out[i]); err != nil {
			return nil, fmt.Errorf("list tasks: %w", err)
		}
	}
	return out, nil
}

// UpdateTask applies fn to the task with id in one transaction and returns the saved task.
func (s *Store) UpdateTask(ctx context.Context, id string, fn func(*domain.Task) error) (domain.Task, error) {
	t, err := tasks.update(ctx, s.db, id, fn)
	if err != nil {
		return domain.Task{}, err
	}
	return s.withAttachments(ctx, t)
}

// ClaimNextTask moves the highest-priority, oldest queued task outside busyProjects to running,
// increments its Attempts, and returns it. ErrNotFound when no task is eligible.
func (s *Store) ClaimNextTask(ctx context.Context, busyProjects []string, held ...store.ProjectRole) (domain.Task, error) {
	var out domain.Task
	err := withTx(ctx, s.db, func(tx *sql.Tx) error {
		var c cond
		c.add("status = ?", string(domain.TaskQueued))
		// Archived project work stays readable but must never start under a replacement project.
		c.add("(project_id = '' OR EXISTS (SELECT 1 FROM project_identities p WHERE p.id = tasks.project_id AND p.archived = 0))")
		// A task waiting on other tasks stays queued but is not eligible.
		c.add("COALESCE(json_array_length(json_extract(data, '$.waiting_on')), 0) = 0")
		if len(busyProjects) > 0 {
			c.in("project", true, toAny(busyProjects))
		}
		for _, h := range held {
			c.add("NOT (project = ? AND COALESCE(json_extract(data, '$.role'), '') = ?)", h.Project, h.Role)
		}
		t, err := queryOne[domain.Task](ctx, tx, "queued task",
			"SELECT data FROM tasks"+c.where()+
				" ORDER BY priority DESC, created_at ASC, id ASC LIMIT 1", c.args...)
		if err != nil {
			return err
		}
		t.Status = domain.TaskRunning
		t.Attempts++
		t.UpdatedAt = nowUTC()
		if err := tasks.save(ctx, tx, t); err != nil {
			return err
		}
		out = t
		return nil
	})
	if err != nil {
		return domain.Task{}, fmt.Errorf("claim task: %w", err)
	}
	return s.withAttachments(ctx, out)
}
