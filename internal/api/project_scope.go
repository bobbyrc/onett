package api

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"strings"

	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/store"
)

const scopedChatHint = "this project chat is scoped to its project; use Factory chat for cross-project or factory-wide work"

// projectScope authenticates a scoped chat token against the live conversation and its immutable
// project identity on every request, then admits only project-local API operations.
func (s *server) projectScope(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p, ok := principalFrom(r.Context())
		path := strings.Trim(strings.TrimPrefix(r.URL.Path, "/api/v1"), "/")
		if !ok || !p.scoped {
			// Serialize Factory task creation with scoped tree mutations, so a cross-project child
			// cannot appear after their descendant preflight and before the controller acts.
			if r.Method == http.MethodPost && (path == "tasks" || strings.HasPrefix(path, "tasks/")) {
				s.configMu.Lock()
				defer s.configMu.Unlock()
			}
			next.ServeHTTP(w, r)
			return
		}
		// Config saves, explicit project lifecycle changes and task-relationship writes use the
		// same mutex. Holding it through the handler keeps a project replacement or cross-project
		// child creation from racing an already-authorised action.
		s.configMu.Lock()
		defer s.configMu.Unlock()
		identity, err := s.opts.Store.GetProjectIdentityByID(r.Context(), p.projectID)
		if err != nil || identity.Archived || s.opts.Controller.Config().Projects[identity.Name] == nil {
			scopedForbidden(w)
			return
		}
		if p.worker {
			if !s.allowScopedWorkerRequest(w, r, identity) {
				return
			}
			next.ServeHTTP(w, r)
			return
		}
		conv, err := s.opts.Store.GetConversation(r.Context(), p.conversationID)
		if err != nil || conv.TaskID != "" || conv.ProjectID != identity.ID || conv.Project != identity.Name {
			scopedForbidden(w)
			return
		}
		if !s.allowScopedRequest(w, r, identity, conv) {
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *server) allowScopedWorkerRequest(w http.ResponseWriter, r *http.Request, project domain.ProjectIdentity) bool {
	if r.Method != http.MethodGet {
		scopedForbidden(w)
		return false
	}
	path := strings.Trim(strings.TrimPrefix(r.URL.Path, "/api/v1"), "/")
	parts := strings.Split(path, "/")
	switch {
	case path == "tasks" || path == "goals" || path == "deployments":
		return scopeProjectQuery(w, r, project)
	case len(parts) == 2 && parts[0] == "tasks":
		task, err := s.opts.Store.GetTask(r.Context(), parts[1])
		if err == nil && task.ProjectID == project.ID {
			return true
		}
	case len(parts) == 2 && parts[0] == "goals":
		goal, err := s.opts.Store.GetGoal(r.Context(), parts[1])
		if err == nil && goal.ProjectID == project.ID {
			return true
		}
	case len(parts) == 2 && parts[0] == "deployments":
		dep, err := s.opts.Store.GetDeployment(r.Context(), parts[1])
		if err == nil && dep.ProjectID == project.ID {
			return true
		}
	}
	scopedForbidden(w)
	return false
}

func scopedForbidden(w http.ResponseWriter) {
	writeErrorMsg(w, http.StatusForbidden, scopedChatHint)
}

func (s *server) allowScopedRequest(w http.ResponseWriter, r *http.Request, project domain.ProjectIdentity, conv domain.Conversation) bool {
	path := strings.Trim(strings.TrimPrefix(r.URL.Path, "/api/v1"), "/")
	parts := strings.Split(path, "/")
	method := r.Method
	switch {
	case path == "conversations":
		if method != http.MethodGet {
			scopedForbidden(w)
			return false
		}
		return true
	case len(parts) >= 2 && parts[0] == "conversations":
		if parts[1] != conv.ID {
			scopedForbidden(w)
			return false
		}
		return true
	case path == "tasks":
		if method == http.MethodGet {
			return scopeProjectQuery(w, r, project)
		}
		if method == http.MethodPost {
			var in NewTask
			if !readScopedBody(w, r, &in) {
				return false
			}
			if in.Project != project.Name || in.Source != "" && in.Source != domain.SourceChatPrefix+conv.ID || !s.taskReferencesInProject(r, in, project.ID) {
				scopedForbidden(w)
				return false
			}
			return true
		}
	case len(parts) >= 2 && parts[0] == "tasks":
		taskConversationRoute := strings.Contains(path, "/conversation") || strings.HasSuffix(path, "/messages")
		if task, err := s.opts.Store.GetTask(r.Context(), parts[1]); err == nil && task.ProjectID == project.ID &&
			(!taskConversationRoute || s.scopedTaskConversation(r, task, conv)) &&
			(r.Method != http.MethodPost || len(parts) < 3 || parts[2] != "cancel" && parts[2] != "retry" ||
				parts[2] == "cancel" && s.taskMutationClosureInProject(r, task.ID, project.ID, false) ||
				parts[2] == "retry" && s.taskMutationClosureInProject(r, task.ID, project.ID, true)) {
			return true
		}
	case path == "goals":
		if method == http.MethodGet {
			return scopeProjectQuery(w, r, project)
		}
		if method == http.MethodPost {
			var in struct {
				Project string `json:"project"`
			}
			if !readScopedBody(w, r, &in) {
				return false
			}
			if in.Project == project.Name {
				return true
			}
		}
	case len(parts) >= 2 && parts[0] == "goals":
		if goal, err := s.opts.Store.GetGoal(r.Context(), parts[1]); err == nil && goal.ProjectID == project.ID {
			return true
		}
	case path == "runs":
		if method == http.MethodGet {
			return scopeProjectQuery(w, r, project)
		}
	case len(parts) >= 2 && parts[0] == "runs":
		if run, err := s.opts.Store.GetRun(r.Context(), parts[1]); err == nil && run.ProjectID == project.ID {
			if run.ConversationID != "" {
				linked, err := s.opts.Store.GetConversation(r.Context(), run.ConversationID)
				return err == nil && linked.ProjectID == project.ID
			}
			if task, err := s.opts.Store.GetTask(r.Context(), run.TaskID); err == nil && task.ProjectID == project.ID && task.Scoped {
				return true
			}
		}
	case path == "deployments" || path == "signals" || path == "friction":
		if method == http.MethodGet {
			return scopeProjectQuery(w, r, project)
		}
	}
	scopedForbidden(w)
	return false
}

// taskMutationClosureInProject checks the full cascade before cancel or retry changes state.
// Parent/child cancellation and scheduler waiters can interleave, so both edges are traversed
// from every task that the operation may affect.
func (s *server) taskMutationClosureInProject(r *http.Request, taskID, projectID string, retry bool) bool {
	tasks, err := s.opts.Store.ListTasks(r.Context(), store.TaskFilter{Limit: int(^uint(0) >> 1)})
	if err != nil {
		return false
	}
	byID := make(map[string]domain.Task, len(tasks))
	for _, task := range tasks {
		byID[task.ID] = task
	}
	if _, ok := byID[taskID]; !ok {
		return false
	}
	set := map[string]bool{taskID: true}
	changed := true
	for changed {
		changed = false
		for _, task := range tasks {
			if set[task.ID] {
				continue
			}
			parentIncluded := set[task.ParentID]
			waitsOnIncluded := false
			for _, id := range task.WaitingOn {
				waitsOnIncluded = waitsOnIncluded || set[id]
			}
			staleReview := retry && task.Kind == domain.KindReview && task.ParentID == taskID
			if parentIncluded || waitsOnIncluded || staleReview {
				set[task.ID] = true
				changed = true
			}
		}
	}
	for id := range set {
		if byID[id].ProjectID != projectID {
			return false
		}
	}
	return true
}

func (s *server) scopedTaskConversation(r *http.Request, task domain.Task, authority domain.Conversation) bool {
	if !task.Scoped || task.ChatConversationID() != authority.ID {
		return false
	}
	c, err := s.opts.Store.GetConversation(r.Context(), task.ChatConversationID())
	return err == nil && c.ProjectID == task.ProjectID && c.ProjectID == authority.ProjectID
}

func scopeProjectQuery(w http.ResponseWriter, r *http.Request, project domain.ProjectIdentity) bool {
	q := r.URL.Query()
	for _, requested := range q["project"] {
		if requested != "" && requested != project.Name {
			scopedForbidden(w)
			return false
		}
	}
	for _, requested := range q["project_id"] {
		if requested != "" && requested != project.ID {
			scopedForbidden(w)
			return false
		}
	}
	q.Set("project", project.Name)
	q.Set("project_id", project.ID)
	r.URL.RawQuery = q.Encode()
	return true
}

func readScopedBody(w http.ResponseWriter, r *http.Request, dst any) bool {
	body, err := io.ReadAll(io.LimitReader(r.Body, maxBodyBytes+1))
	if err != nil || len(body) > maxBodyBytes {
		scopedForbidden(w)
		return false
	}
	r.Body = io.NopCloser(bytes.NewReader(body))
	if err := json.Unmarshal(body, dst); err != nil {
		scopedForbidden(w)
		return false
	}
	return true
}

func (s *server) taskReferencesInProject(r *http.Request, in NewTask, projectID string) bool {
	ctx := r.Context()
	if in.ParentID != "" {
		parent, err := s.opts.Store.GetTask(ctx, in.ParentID)
		if err != nil || parent.ProjectID != projectID {
			return false
		}
	}
	if in.GoalID != "" {
		goal, err := s.opts.Store.GetGoal(ctx, in.GoalID)
		if err != nil || goal.ProjectID != projectID {
			return false
		}
	}
	for _, id := range in.WaitingOn {
		task, err := s.opts.Store.GetTask(ctx, id)
		if err != nil || task.ProjectID != projectID {
			return false
		}
	}
	for _, id := range in.Attachments {
		attachment, err := s.opts.Store.GetAttachment(ctx, id)
		if err != nil {
			return false
		}
		conv, err := s.opts.Store.GetConversation(ctx, attachment.ConversationID)
		if err != nil || conv.ProjectID != projectID {
			return false
		}
	}
	return true
}
