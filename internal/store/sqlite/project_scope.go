package sqlite

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/store"
)

// CreateConversationWithFirstMessage commits a scoped conversation, its first user message and
// the idempotency mapping as one operation. A repeated key returns the original accepted pair.
func (s *Store) CreateConversationWithFirstMessage(ctx context.Context, c domain.Conversation, m domain.ChatMessage, key string) (domain.Conversation, domain.ChatMessage, bool, error) {
	if c.ProjectID == "" {
		return domain.Conversation{}, domain.ChatMessage{}, false, errors.New("project scope is required")
	}
	if strings.TrimSpace(key) == "" {
		return domain.Conversation{}, domain.ChatMessage{}, false, errors.New("idempotency key is required")
	}
	if m.Role != "user" {
		return domain.Conversation{}, domain.ChatMessage{}, false, errors.New("first message role must be user")
	}
	var outConv domain.Conversation
	var outMessage domain.ChatMessage
	created := false
	err := withTx(ctx, s.db, func(tx *sql.Tx) error {
		var name string
		if err := tx.QueryRowContext(ctx, `SELECT name FROM project_identities WHERE id = ? AND archived = 0`, c.ProjectID).Scan(&name); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return fmt.Errorf("project identity %s: %w", c.ProjectID, store.ErrNotFound)
			}
			return fmt.Errorf("check project identity %s: %w", c.ProjectID, err)
		}
		if c.Project != name {
			return fmt.Errorf("project name %q does not match project identity %q", c.Project, name)
		}
		var convID, messageID string
		err := tx.QueryRowContext(ctx,
			`SELECT conversation_id, message_id FROM conversation_first_messages WHERE project_id = ? AND request_key = ?`, c.ProjectID, key).
			Scan(&convID, &messageID)
		if err == nil {
			var err error
			outConv, err = queryOne[domain.Conversation](ctx, tx, "conversation first-send retry",
				`SELECT data FROM conversations WHERE id = ?`, convID)
			if err != nil {
				return err
			}
			outMessage, err = queryOne[domain.ChatMessage](ctx, tx, "conversation first-send message",
				`SELECT data FROM chat_messages WHERE id = ?`, messageID)
			return err
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return fmt.Errorf("find first-send idempotency key: %w", err)
		}
		if c.ID == "" {
			c.ID = newID()
		}
		now := nowUTC()
		if c.CreatedAt.IsZero() {
			c.CreatedAt = now
		}
		if c.UpdatedAt.IsZero() {
			c.UpdatedAt = now
		}
		m.ID = newID()
		m.ConversationID = c.ID
		if m.CreatedAt.IsZero() {
			m.CreatedAt = now
		}
		stored := m
		stored.Attachments = nil
		if err := conversations.insert(ctx, tx, c); err != nil {
			return fmt.Errorf("create first-send conversation: %w", err)
		}
		if err := chatMessages.insert(ctx, tx, stored); err != nil {
			return fmt.Errorf("create first-send message: %w", err)
		}
		attachmentIDs := make([]string, len(m.Attachments))
		for i, a := range m.Attachments {
			attachmentIDs[i] = a.ID
		}
		if err := linkAttachments(ctx, tx, m.ID, c.ID, attachmentIDs); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO conversation_first_messages (project_id, request_key, conversation_id, message_id) VALUES (?, ?, ?, ?)`,
			c.ProjectID, key, c.ID, m.ID); err != nil {
			return fmt.Errorf("save first-send idempotency key: %w", err)
		}
		outConv, outMessage, created = c, stored, true
		return nil
	})
	if err != nil {
		return domain.Conversation{}, domain.ChatMessage{}, false, err
	}
	if len(outMessage.Attachments) > 0 {
		one := []domain.ChatMessage{outMessage}
		if err := hydrateAttachments(ctx, s.db, one, "l.message_id = ?", outMessage.ID); err != nil {
			return domain.Conversation{}, domain.ChatMessage{}, false, err
		}
		outMessage = one[0]
	}
	return outConv, outMessage, created, nil
}

// ReconcileProjects imports current YAML project fields while keeping identity and lifecycle in
// SQLite. It is safe to repeat: unchanged active names retain their IDs. A missing project is
// archived, and a later import of that name receives a new ID.
func (s *Store) ReconcileProjects(ctx context.Context, projects []domain.ProjectIdentity) error {
	byName := make(map[string]domain.ProjectIdentity, len(projects))
	for _, p := range projects {
		if strings.TrimSpace(p.Name) == "" {
			return errors.New("project name is required")
		}
		if _, ok := byName[p.Name]; ok {
			return fmt.Errorf("duplicate project name %q", p.Name)
		}
		byName[p.Name] = p
	}

	return withTx(ctx, s.db, func(tx *sql.Tx) error {
		rows, err := tx.QueryContext(ctx, `SELECT id, name, pending_rename_to FROM project_identities WHERE archived = 0`)
		if err != nil {
			return fmt.Errorf("list active project identities: %w", err)
		}
		active := make(map[string]string, len(projects))
		for rows.Next() {
			var id, name, pending string
			if err := rows.Scan(&id, &name, &pending); err != nil {
				rows.Close()
				return fmt.Errorf("scan active project identity: %w", err)
			}
			if pending != "" {
				if _, targetExists := byName[pending]; targetExists {
					if _, sourceExists := byName[name]; !sourceExists {
						if err := renameProjectReferences(ctx, tx, id, name, pending); err != nil {
							rows.Close()
							return err
						}
						if _, err := tx.ExecContext(ctx, `UPDATE project_identities SET name = ?, pending_rename_to = '' WHERE id = ?`, pending, id); err != nil {
							rows.Close()
							return err
						}
						name = pending
					}
				} else if _, err := tx.ExecContext(ctx, `UPDATE project_identities SET pending_rename_to = '' WHERE id = ?`, id); err != nil {
					rows.Close()
					return err
				}
			}
			active[name] = id
		}
		if err := rows.Close(); err != nil {
			return fmt.Errorf("close active project identities: %w", err)
		}
		if err := rows.Err(); err != nil {
			return fmt.Errorf("read active project identities: %w", err)
		}
		if _, err := tx.ExecContext(ctx, `UPDATE project_identities SET archived = 1 WHERE archived = 0`); err != nil {
			return fmt.Errorf("archive old project identities: %w", err)
		}
		for name, p := range byName {
			id := active[name]
			if id != "" {
				current, err := getProjectIdentity(ctx, tx, "project identity "+name,
					`SELECT id, name, repo, path, archived FROM project_identities WHERE id = ?`, id)
				if err != nil {
					return err
				}
				// Repository and clone path define a project's identity. Only the explicit rename
				// operation may carry an identity across a changed configuration.
				if current.Repo != p.Repo || current.Path != p.Path {
					id = ""
				}
			}
			if id != "" {
				if _, err := tx.ExecContext(ctx,
					`UPDATE project_identities SET repo = ?, path = ?, archived = 0 WHERE id = ?`, p.Repo, p.Path, id); err != nil {
					return fmt.Errorf("refresh project identity %q: %w", name, err)
				}
				if err := backfillProjectIDs(ctx, tx, name, id); err != nil {
					return err
				}
				continue
			}
			id = newID()
			if _, err := tx.ExecContext(ctx,
				`INSERT INTO project_identities (id, name, repo, path, archived) VALUES (?, ?, ?, ?, 0)`,
				id, name, p.Repo, p.Path); err != nil {
				return fmt.Errorf("import project identity %q: %w", name, err)
			}
			if err := backfillProjectIDs(ctx, tx, name, id); err != nil {
				return err
			}
		}
		return nil
	})
}

// BeginProjectRename records the owner's explicit rename before the config file changes. Startup
// reconciliation completes it only when the new key is present and the old key is absent.
func (s *Store) BeginProjectRename(ctx context.Context, oldName, newName string) error {
	if strings.TrimSpace(newName) == "" {
		return errors.New("new project name is required")
	}
	res, err := s.db.ExecContext(ctx, `UPDATE project_identities SET pending_rename_to = ? WHERE name = ? AND archived = 0`, newName, oldName)
	if err != nil {
		return fmt.Errorf("record project rename: %w", err)
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return store.ErrNotFound
	}
	return nil
}

func renameProjectReferences(ctx context.Context, tx *sql.Tx, id, oldName, newName string) error {
	for _, table := range []string{"tasks", "goals", "runs", "deployments", "signals", "friction"} {
		if _, err := tx.ExecContext(ctx, `UPDATE `+table+` SET project = ?, data = json_set(data, '$.project', ?) WHERE project_id = ?`, newName, newName, id); err != nil {
			return fmt.Errorf("rename %s project references: %w", table, err)
		}
	}
	if _, err := tx.ExecContext(ctx, `UPDATE conversations SET data = json_set(data, '$.project', ?) WHERE json_extract(data, '$.project_id') = ?`, newName, id); err != nil {
		return fmt.Errorf("rename project conversation references: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `UPDATE conversations SET data = json_set(data, '$.project', ?)
		WHERE id IN (SELECT json_extract(data, '$.conversation_id') FROM goals WHERE project_id = ?)
		AND COALESCE(json_extract(data, '$.project_id'), '') = ''`, newName, id); err != nil {
		return fmt.Errorf("rename Factory goal conversation references: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `UPDATE triggers SET project = ?, data = json_set(data, '$.project', ?) WHERE project = ?`, newName, newName, oldName); err != nil {
		return fmt.Errorf("rename project trigger references: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `UPDATE loop_state SET project = ?, data = json_set(data, '$.project', ?) WHERE project = ?`, newName, newName, oldName); err != nil {
		return fmt.Errorf("rename project loop state references: %w", err)
	}
	return nil
}

// backfillProjectIDs attaches legacy project records to the identity active during the first
// reconciliation. Nonempty IDs are never rewritten, so a later remove/re-add cannot expose the
// earlier project's records under the reused name.
func backfillProjectIDs(ctx context.Context, tx *sql.Tx, name, id string) error {
	for _, table := range []string{"tasks", "goals", "runs", "deployments", "signals", "friction"} {
		if _, err := tx.ExecContext(ctx,
			`UPDATE `+table+` SET data = json_set(data, '$.project_id', ?), project_id = ?
			 WHERE project = ? AND project_id = '' AND COALESCE(json_extract(data, '$.project_id'), '') = ''`, id, id, name); err != nil {
			return fmt.Errorf("backfill %s for project %q: %w", table, name, err)
		}
	}
	// Before scoped-origin was stored on goals, every goal conversation inherited its owner's
	// project ID, including Factory-created goals. Keep those histories Factory-authorized; only
	// goals explicitly marked scoped may bind their conversation to the project.
	if _, err := tx.ExecContext(ctx, `UPDATE conversations SET data = json_remove(data, '$.project_id')
		WHERE id IN (SELECT json_extract(data, '$.conversation_id') FROM goals
			WHERE project = ? AND COALESCE(json_extract(data, '$.scoped'), 0) = 0)
		AND COALESCE(json_extract(data, '$.project_id'), '') = ?`, name, id); err != nil {
		return fmt.Errorf("restore Factory authority for legacy goal conversations in %q: %w", name, err)
	}
	return nil
}

// GetProjectIdentity returns an active project identity by its configured name.
func (s *Store) GetProjectIdentity(ctx context.Context, name string) (domain.ProjectIdentity, error) {
	return getProjectIdentity(ctx, s.db, "project identity "+name,
		`SELECT id, name, repo, path, archived FROM project_identities WHERE name = ? AND archived = 0`, name)
}

// GetProjectIdentityByID returns an identity including archived projects, so authorised archive
// reads can distinguish a removed project from an unknown one.
func (s *Store) GetProjectIdentityByID(ctx context.Context, id string) (domain.ProjectIdentity, error) {
	return getProjectIdentity(ctx, s.db, "project identity "+id,
		`SELECT id, name, repo, path, archived FROM project_identities WHERE id = ?`, id)
}

func getProjectIdentity(ctx context.Context, q interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}, label, query string, arg string) (domain.ProjectIdentity, error) {
	var p domain.ProjectIdentity
	var archived int
	if err := q.QueryRowContext(ctx, query, arg).Scan(&p.ID, &p.Name, &p.Repo, &p.Path, &archived); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return p, fmt.Errorf("%s: %w", label, store.ErrNotFound)
		}
		return p, fmt.Errorf("get %s: %w", label, err)
	}
	p.Archived = archived != 0
	return p, nil
}

type rowQuerier interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}

// resolveProjectID validates an explicitly bound identity, or resolves the active identity for
// a legacy/unscoped write. Unknown names remain unscoped for existing Factory/test callers.
func resolveProjectID(ctx context.Context, q rowQuerier, project, projectID string) (string, error) {
	if projectID != "" {
		var name string
		err := q.QueryRowContext(ctx, `SELECT name FROM project_identities WHERE id = ? AND archived = 0`, projectID).Scan(&name)
		if errors.Is(err, sql.ErrNoRows) {
			return "", fmt.Errorf("project identity %s: %w", projectID, store.ErrNotFound)
		}
		if err != nil {
			return "", fmt.Errorf("check project identity %s: %w", projectID, err)
		}
		if project != name {
			return "", fmt.Errorf("project name %q does not match project identity %q", project, name)
		}
		return projectID, nil
	}
	var id string
	err := q.QueryRowContext(ctx, `SELECT id FROM project_identities WHERE name = ? AND archived = 0`, project).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("resolve project identity %q: %w", project, err)
	}
	return id, nil
}

// RenameProjectIdentity preserves the active identity only for an explicit rename operation.
func (s *Store) RenameProjectIdentity(ctx context.Context, oldName, newName string) (domain.ProjectIdentity, error) {
	newName = strings.TrimSpace(newName)
	if newName == "" {
		return domain.ProjectIdentity{}, errors.New("new project name is required")
	}
	var out domain.ProjectIdentity
	err := withTx(ctx, s.db, func(tx *sql.Tx) error {
		p, err := getProjectIdentity(ctx, tx, "project identity "+oldName,
			`SELECT id, name, repo, path, archived FROM project_identities WHERE name = ? AND archived = 0`, oldName)
		if err != nil {
			return err
		}
		if newName != oldName {
			if _, err := tx.ExecContext(ctx, `UPDATE project_identities SET name = ?, pending_rename_to = '' WHERE id = ?`, newName, p.ID); err != nil {
				return fmt.Errorf("rename project identity %q to %q: %w", oldName, newName, err)
			}
			for _, table := range []string{"tasks", "goals", "runs", "deployments", "signals", "friction"} {
				if _, err := tx.ExecContext(ctx,
					`UPDATE `+table+` SET project = ?, data = json_set(data, '$.project', ?) WHERE project_id = ?`, newName, newName, p.ID); err != nil {
					return fmt.Errorf("rename %s project references: %w", table, err)
				}
			}
			if _, err := tx.ExecContext(ctx,
				`UPDATE conversations SET data = json_set(data, '$.project', ?) WHERE json_extract(data, '$.project_id') = ?`, newName, p.ID); err != nil {
				return fmt.Errorf("rename project conversation references: %w", err)
			}
			if _, err := tx.ExecContext(ctx,
				`UPDATE triggers SET project = ?, data = json_set(data, '$.project', ?) WHERE project = ?`, newName, newName, oldName); err != nil {
				return fmt.Errorf("rename project trigger references: %w", err)
			}
			var loopCollisions int
			if err := tx.QueryRowContext(ctx,
				`SELECT COUNT(*) FROM loop_state old JOIN loop_state current ON current.name = old.name
				 WHERE old.project = ? AND current.project = ?`, oldName, newName).Scan(&loopCollisions); err != nil {
				return fmt.Errorf("check project loop state rename: %w", err)
			}
			if loopCollisions > 0 {
				return fmt.Errorf("project %q has loop state that conflicts with %q: %w", newName, oldName, store.ErrConflict)
			}
			if _, err := tx.ExecContext(ctx,
				`UPDATE loop_state SET project = ?, data = json_set(data, '$.project', ?) WHERE project = ?`, newName, newName, oldName); err != nil {
				return fmt.Errorf("rename project loop state references: %w", err)
			}
		}
		p.Name = newName
		out = p
		return nil
	})
	if err != nil {
		return domain.ProjectIdentity{}, err
	}
	return out, nil
}
