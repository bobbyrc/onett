package api

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/bobbyrc/onett/internal/attach"
	"github.com/bobbyrc/onett/internal/auth"
	"github.com/bobbyrc/onett/internal/config"
	"github.com/bobbyrc/onett/internal/domain"
	agentharness "github.com/bobbyrc/onett/internal/harness"
	"github.com/bobbyrc/onett/internal/store"
)

// defaultLimit is the page size of list routes when ?limit= is absent.
const defaultLimit = 200

// allTaskStatuses is every task status, so Stats always carries every key.
var allTaskStatuses = []domain.TaskStatus{
	domain.TaskQueued, domain.TaskRunning, domain.TaskReview, domain.TaskAwaitingApproval,
	domain.TaskMerged, domain.TaskDeploying, domain.TaskDone, domain.TaskBlocked,
	domain.TaskFailed, domain.TaskCancelled,
}

// projectCountStatuses are the statuses ProjectView.counts reports.
var projectCountStatuses = []domain.TaskStatus{
	domain.TaskQueued, domain.TaskRunning, domain.TaskReview,
	domain.TaskAwaitingApproval, domain.TaskBlocked,
}

// NewTask is the body of POST /tasks.
type NewTask struct {
	Project  string          `json:"project"`
	Kind     domain.TaskKind `json:"kind"`
	Title    string          `json:"title"`
	Body     string          `json:"body"`
	Role     string          `json:"role"`
	Priority int             `json:"priority"`
	ParentID string          `json:"parent_id"`
	Source   string          `json:"source"`
	GoalID   string          `json:"goal_id"`
	// WaitingOn lists tasks that must merge before this one starts. The controller validates it.
	WaitingOn []string `json:"waiting_on"`
	// Attachments are IDs of stored chat attachments to copy into the task agent's worktree.
	Attachments []string `json:"attachments"`
}

// TaskDetail is the body of GET /tasks/{id}.
type TaskDetail struct {
	Task      domain.Task       `json:"task"`
	Runs      []domain.Run      `json:"runs"`
	Approvals []domain.Approval `json:"approvals"`
	Children  []domain.Task     `json:"children"`
}

// ProjectView is a configured project plus its live task counts. Config values are redacted.
// Paused is the effective state: true whenever PausedBy is set. It shadows the config's own
// paused field, which is the same as PausedBy == "config".
// Observe and Deploy shadow the config's omitempty tags so the shape is stable: observe is
// always an array ([] when none) and deploy is an object or null.
type ProjectView struct {
	config.Project
	ProjectID string            `json:"project_id"`
	Observe   []config.Observer `json:"observe"`
	Deploy    *config.Deploy    `json:"deploy"`
	Paused    bool              `json:"paused"`
	PausedBy  string            `json:"paused_by"`
	Counts    map[string]int    `json:"counts"`
}

// Stats is the body of GET /stats.
type Stats struct {
	TasksByStatus    map[string]int `json:"tasks_by_status"`
	ActiveRuns       int            `json:"active_runs"`
	ApprovalsPending int            `json:"approvals_pending"`
	// CostTodayUSD is today's cost of pay-per-token and unknown-billing runs: what the daily
	// budget counts.
	CostTodayUSD float64 `json:"cost_today_usd"`
	// SubscriptionCostTodayUSD is today's API-price estimate for subscription runs, which
	// nobody is billed for and the budget ignores.
	SubscriptionCostTodayUSD float64 `json:"subscription_cost_today_usd"`
	DailyBudgetUSD           float64 `json:"daily_budget_usd"`
	Paused                   bool    `json:"paused"`
	// Pause says why, who and since when the factory is paused; null while it runs.
	Pause *domain.PauseInfo `json:"pause"`
	// Preflight is the daemon's last tool-directory check per project; see the engine.
	Preflight []domain.Preflight `json:"preflight"`
	// Holds are the harnesses held for a rate limit; no new run starts on them until Until.
	Holds []domain.HarnessHold `json:"holds"`
	// OwnerUnreachable is true when no notifier or channel can tell the owner onett needs them.
	OwnerUnreachable bool `json:"owner_unreachable"`
	// BlockedGoals are the goals blocked right now, so a reader can say which ones the owner
	// has not been told about.
	BlockedGoals []BlockedGoal `json:"blocked_goals"`
	// AwaitingOwner counts what waits on the owner: pending approvals, blocked tasks and
	// blocked goals.
	AwaitingOwner int `json:"awaiting_owner"`
}

// BlockedGoal is one blocked goal in Stats.
type BlockedGoal struct {
	ID      string `json:"id"`
	Project string `json:"project"`
	Title   string `json:"title"`
	Reason  string `json:"reason"`
}

// ControlState is the body of GET /control and the pause and resume routes.
type ControlState struct {
	Paused bool              `json:"paused"`
	Pause  *domain.PauseInfo `json:"pause"`
}

func (s *server) controlState(ctx context.Context) (ControlState, error) {
	st := ControlState{Paused: s.opts.Controller.Paused()}
	if !st.Paused {
		return st, nil
	}
	st.Pause = s.opts.Controller.PauseInfo()
	return st, nil
}

// AgentView describes one agent role as GET /agents shows it: where its settings come from,
// the instructions it runs with, and what it is used for. Anyone who can read the view sees
// PromptText and BuiltinPromptText in full, so prompts must never hold secrets.
type AgentView struct {
	Name                string             `json:"name"`
	Origin              config.AgentOrigin `json:"origin"`
	Disabled            bool               `json:"disabled"`
	Harness             string             `json:"harness"`
	HarnessType         string             `json:"harness_type"`
	HarnessCommandCheck string             `json:"harness_command_check,omitempty"`
	// HarnessCLIFound is present when the command lookup can be determined from the daemon's
	// PATH. Relative paths depend on the run worktree, which is not known on this page.
	HarnessCLIFound *bool  `json:"harness_cli_found,omitempty"`
	Model           string `json:"model"`
	// Effort and PermissionMode are the role's defaults; empty is the harness's own.
	Effort         string `json:"effort,omitempty"`
	PermissionMode string `json:"permission_mode,omitempty"`
	// Prompt is the reference the agent was configured with: "builtin:<name>" or a file path,
	// and "" when the instructions are written inline.
	Prompt string `json:"prompt"`
	// PromptText is the resolved instructions. It is empty when PromptError is set.
	PromptText  string `json:"prompt_text"`
	PromptError string `json:"prompt_error,omitempty"`
	// PromptUpdates is true when the agent runs the built-in prompt of its own name, so a new
	// onett release changes its instructions.
	PromptUpdates bool `json:"prompt_updates"`
	// BuiltinPromptText is the built-in prompt of this name, set only for a built-in whose
	// instructions the file replaces, so the owner can compare the two.
	BuiltinPromptText string `json:"builtin_prompt_text,omitempty"`
	Description       string `json:"description"`
	// Title is the role's job title; Context lists files it reads first; Tools are the tool
	// rules its runs are pre-approved for.
	Title   string            `json:"title,omitempty"`
	Context []string          `json:"context,omitempty"`
	Tools   []string          `json:"tools,omitempty"`
	Args    []string          `json:"args"`
	Kinds   []string          `json:"kinds"`
	Uses    []config.AgentUse `json:"uses"`
}

// conversationDetail is the body of GET /conversations/{id}.
type conversationDetail struct {
	Conversation domain.Conversation  `json:"conversation"`
	Messages     []domain.ChatMessage `json:"messages"`
}

// --- tasks ---

func (s *server) createTask(w http.ResponseWriter, r *http.Request) {
	var in NewTask
	if err := readJSON(w, r, &in); err != nil {
		s.fail(w, err)
		return
	}
	source := in.Source
	if source == "" {
		source = "api"
	}
	// The CLI sends the run it is called from, so a task an agent creates names that run. Only
	// the API token is trusted to say so: a signed-in person's header is ignored.
	var createdByRun string
	projectID := ""
	scoped := false
	if p, ok := principalFrom(r.Context()); ok && p.token {
		createdByRun = r.Header.Get(RunIDHeader)
		if p.scoped {
			projectID = p.projectID
			scoped = true
			source = domain.SourceChatPrefix + p.conversationID
		}
	}
	if projectID == "" && in.Project != "" {
		if identity, err := s.opts.Store.GetProjectIdentity(r.Context(), in.Project); err == nil && !identity.Archived {
			projectID = identity.ID
		}
	}
	atts, err := s.taskAttachments(r.Context(), in.Attachments)
	if err != nil {
		s.fail(w, err)
		return
	}
	t, err := s.opts.Controller.CreateTask(r.Context(), domain.Task{
		Attachments:  atts,
		Project:      in.Project,
		ProjectID:    projectID,
		Scoped:       scoped,
		Kind:         in.Kind,
		Title:        in.Title,
		Body:         in.Body,
		Role:         in.Role,
		Priority:     in.Priority,
		ParentID:     in.ParentID,
		GoalID:       in.GoalID,
		WaitingOn:    in.WaitingOn,
		Source:       source,
		CreatedByRun: createdByRun,
	})
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, t)
}

// taskAttachments checks the attachment IDs a new task names and returns them as records. Any
// conversation's attachment may be used: the orchestrator hands on files from its own chat.
func (s *server) taskAttachments(ctx context.Context, ids []string) ([]domain.Attachment, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	if s.opts.Attachments == nil {
		return nil, invalidf("attachments are not available")
	}
	if max := s.opts.Controller.Config().Chat.Attachments.MaxPerMessage; len(ids) > max {
		return nil, invalidf("at most %d attachments per task", max)
	}
	seen := map[string]bool{}
	out := make([]domain.Attachment, 0, len(ids))
	for _, id := range ids {
		if seen[id] {
			return nil, invalidf("attachment %s is listed twice", id)
		}
		seen[id] = true
		a, err := s.opts.Attachments.Get(ctx, id)
		if errors.Is(err, store.ErrNotFound) {
			return nil, invalidf("unknown attachment %s", id)
		}
		if err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, nil
}

// RunIDHeader names the run a request is made from. The CLI sets it from ONETT_RUN_ID.
const RunIDHeader = "X-Onett-Run-ID"

func (s *server) taskConversation(w http.ResponseWriter, r *http.Request) {
	tc, err := s.opts.Controller.TaskConversation(r.Context(), chi.URLParam(r, "id"))
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, tc)
}

// taskChange shows what the engine already knows about the task's pull request. It reads no
// request body and takes no decision.
func (s *server) taskChange(w http.ResponseWriter, r *http.Request) {
	tc, err := s.opts.Controller.TaskChange(r.Context(), chi.URLParam(r, "id"))
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, tc)
}

// sendTaskMessage lets a person, the owner's CLI or the orchestrator message a task agent. The
// agent token's messages are stored with author "orchestrator", so they never pass for the
// owner's. Editing and cancelling queued messages stay for a person only.
func (s *server) sendTaskMessage(w http.ResponseWriter, r *http.Request) {
	p, ok := principalFrom(r.Context())
	if !ok {
		writeErrorMsg(w, http.StatusForbidden, "forbidden")
		return
	}
	author := ""
	if p.agent {
		author = domain.AuthorOrchestrator
	}
	var in struct {
		Text string `json:"text"`
	}
	if err := readJSON(w, r, &in); err != nil {
		s.fail(w, err)
		return
	}
	if in.Text == "" {
		s.fail(w, invalidf("text is required"))
		return
	}
	m, err := s.opts.Controller.SendTaskMessage(r.Context(), chi.URLParam(r, "id"), in.Text, author)
	if err != nil {
		s.failPerson(w, err)
		return
	}
	writeJSON(w, http.StatusAccepted, m)
}

// flushTaskMessages is for a person only, like sendTaskMessage.
func (s *server) flushTaskMessages(w http.ResponseWriter, r *http.Request) {
	if _, ok := userPrincipal(w, r); !ok {
		return
	}
	if err := s.opts.Controller.FlushTaskMessages(r.Context(), chi.URLParam(r, "id")); err != nil {
		s.fail(w, err)
		return
	}
	w.WriteHeader(http.StatusAccepted)
}

func (s *server) closeTaskConversation(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Reason string `json:"reason"`
	}
	if err := readJSON(w, r, &in); err != nil {
		s.fail(w, err)
		return
	}
	id := chi.URLParam(r, "id")
	if err := s.opts.Controller.CloseTaskConversation(r.Context(), id, closedBy(r), in.Reason); err != nil {
		s.fail(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// reopenTaskConversation is for a person only: the API token, which the orchestrator holds, gets
// 403, so an agent cannot undo the owner's close.
func (s *server) reopenTaskConversation(w http.ResponseWriter, r *http.Request) {
	if _, ok := userPrincipal(w, r); !ok {
		return
	}
	if err := s.opts.Controller.ReopenTaskConversation(r.Context(), chi.URLParam(r, "id")); err != nil {
		s.fail(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// closedBy names the caller for the record of who closed a conversation: "orchestrator" for the
// agent token, "owner" for the owner's CLI, "owner:<username>" for a signed-in person.
func closedBy(r *http.Request) string {
	p, ok := principalFrom(r.Context())
	switch {
	case ok && !p.token:
		return "owner:" + p.user.Username
	case ok && !p.agent:
		return "owner"
	}
	return "orchestrator"
}

func (s *server) agentConversations(w http.ResponseWriter, r *http.Request) {
	rows, err := s.opts.Controller.AgentConversations(r.Context())
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, nonNil(rows))
}

func (s *server) getTask(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	id := chi.URLParam(r, "id")
	task, err := s.opts.Store.GetTask(ctx, id)
	if err != nil {
		s.fail(w, err)
		return
	}
	runs, err := s.opts.Store.ListRuns(ctx, store.RunFilter{TaskID: id, Limit: defaultLimit})
	if err != nil {
		s.fail(w, err)
		return
	}
	if p, ok := principalFrom(r.Context()); ok && p.scoped {
		filtered := runs[:0]
		for _, run := range runs {
			if scopedRunAuthority(r.Context(), s.opts.Store, run, p.projectID) {
				filtered = append(filtered, run)
			}
		}
		runs = filtered
	}
	var approvals []domain.Approval
	if p, ok := principalFrom(r.Context()); !ok || !p.scoped {
		all, err := s.opts.Store.ListApprovals(ctx, "")
		if err != nil {
			s.fail(w, err)
			return
		}
		for _, a := range all {
			if a.TaskID == id && (a.Kind != "command" || s.opts.Controller.CommandApprovalVisible(a)) {
				approvals = append(approvals, a)
			}
		}
	}
	children, err := s.opts.Store.ListTasks(ctx, store.TaskFilter{ParentID: id, Limit: defaultLimit})
	if err != nil {
		s.fail(w, err)
		return
	}
	if p, ok := principalFrom(r.Context()); ok && p.scoped {
		filtered := children[:0]
		for _, child := range children {
			if child.ProjectID == p.projectID {
				filtered = append(filtered, child)
			}
		}
		children = filtered
	}
	writeJSON(w, http.StatusOK, TaskDetail{
		Task:      task,
		Runs:      nonNil(runs),
		Approvals: nonNil(approvals),
		Children:  nonNil(children),
	})
}

func scopedRunAuthority(ctx context.Context, st store.Store, run domain.Run, projectID string) bool {
	if run.ProjectID != projectID {
		return false
	}
	if run.ConversationID != "" {
		conv, err := st.GetConversation(ctx, run.ConversationID)
		return err == nil && conv.ProjectID == projectID
	}
	task, err := st.GetTask(ctx, run.TaskID)
	return err == nil && task.ProjectID == projectID && task.Scoped
}

func (s *server) cancelTask(w http.ResponseWriter, r *http.Request) {
	if err := s.opts.Controller.CancelTask(r.Context(), chi.URLParam(r, "id"), closedBy(r)); err != nil {
		s.fail(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) retryTask(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Note string `json:"note"`
	}
	if err := readJSON(w, r, &body); err != nil && !errors.Is(err, io.EOF) {
		s.fail(w, err)
		return
	}
	if err := s.opts.Controller.RetryTask(r.Context(), chi.URLParam(r, "id"), body.Note); err != nil {
		s.failPerson(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// --- runs ---

func (s *server) listRuns(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	limit, err := queryLimit(q, defaultLimit)
	if err != nil {
		s.fail(w, err)
		return
	}
	runs, err := s.opts.Store.ListRuns(r.Context(), store.RunFilter{
		TaskID:    q.Get("task_id"),
		Project:   q.Get("project"),
		ProjectID: q.Get("project_id"),
		Statuses:  csvQuery[domain.RunStatus](q, "status"),
		Limit:     limit,
	})
	if err != nil {
		s.fail(w, err)
		return
	}
	if p, ok := principalFrom(r.Context()); ok && p.scoped {
		filtered := runs[:0]
		for _, run := range runs {
			if scopedRunAuthority(r.Context(), s.opts.Store, run, p.projectID) {
				filtered = append(filtered, run)
			}
		}
		runs = filtered
	}
	writeJSON(w, http.StatusOK, nonNil(runs))
}

func (s *server) getRun(w http.ResponseWriter, r *http.Request) {
	run, err := s.opts.Store.GetRun(r.Context(), chi.URLParam(r, "id"))
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, run)
}

func (s *server) runLogs(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	id := chi.URLParam(r, "id")
	q := r.URL.Query()
	after, err := queryInt64(q, "after")
	if err != nil {
		s.fail(w, err)
		return
	}
	limit, err := queryLimit(q, 1000)
	if err != nil {
		s.fail(w, err)
		return
	}
	// Check the run exists so an unknown ID is a 404, not an empty list.
	if _, err := s.opts.Store.GetRun(ctx, id); err != nil {
		s.fail(w, err)
		return
	}
	lines, err := s.opts.Store.ListRunLogs(ctx, id, after, limit)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, nonNil(lines))
}

func (s *server) cancelRun(w http.ResponseWriter, r *http.Request) {
	if err := s.opts.Controller.CancelRun(r.Context(), chi.URLParam(r, "id")); err != nil {
		s.fail(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// --- approvals ---

func (s *server) listApprovals(w http.ResponseWriter, r *http.Request) {
	status := r.URL.Query().Get("status")
	var filter domain.ApprovalStatus
	switch status {
	case "", "pending":
		filter = domain.ApprovalPending
	case "all":
		filter = ""
	case string(domain.ApprovalApproved), string(domain.ApprovalRejected), string(domain.ApprovalDeciding), string(domain.ApprovalExpired), string(domain.ApprovalInvalidated):
		filter = domain.ApprovalStatus(status)
	default:
		s.fail(w, invalidf("status must be pending, approved, rejected or all"))
		return
	}
	approvals, err := s.opts.Store.ListApprovals(r.Context(), filter)
	if err != nil {
		s.fail(w, err)
		return
	}
	approvals = visibleApprovals(s.opts.Controller, approvals)
	writeJSON(w, http.StatusOK, nonNil(approvals))
}

func visibleApprovals(controller Controller, approvals []domain.Approval) []domain.Approval {
	out := approvals[:0]
	for _, approval := range approvals {
		// Pending command rows are visible only when their exact live reply binding
		// exists. This also hides stale snapshots after the binding is revoked.
		if approval.Kind != "command" || controller.CommandApprovalVisible(approval) {
			out = append(out, approval)
		}
	}
	return out
}

func (s *server) decideApproval(w http.ResponseWriter, r *http.Request) {
	if refused(w, r, auth.ApproveMerge) {
		return
	}
	var body struct {
		// Approve is a pointer so that an omitted field is distinguishable from false. An omitted
		// approve must not silently reject the approval.
		Approve *bool  `json:"approve"`
		Note    string `json:"note"`
	}
	if err := readJSON(w, r, &body); err != nil {
		s.fail(w, err)
		return
	}
	if body.Approve == nil {
		writeErrorMsg(w, http.StatusBadRequest, "approve is required")
		return
	}
	if a, err := s.opts.Store.GetApproval(r.Context(), chi.URLParam(r, "id")); err == nil && a.Kind == "command" {
		writeErrorMsg(w, http.StatusNotFound, "approval not found")
		return
	}
	a, err := s.opts.Controller.DecideApproval(r.Context(), chi.URLParam(r, "id"), *body.Approve, body.Note)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, a)
}

func (s *server) decideCommandApproval(w http.ResponseWriter, r *http.Request) {
	decision, err := readCommandDecision(w, r)
	if err != nil {
		s.fail(w, err)
		return
	}
	if decision != "approve" && decision != "decline" {
		writeErrorMsg(w, http.StatusBadRequest, "decision must be approve or decline")
		return
	}
	p, _ := principalFrom(r.Context())
	actor := "owner"
	if p.user.Username != "" {
		actor = "owner:" + p.user.Username
	}
	a, err := s.opts.Controller.DecideCommandApproval(r.Context(), chi.URLParam(r, "id"), decision, actor)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, a)
}

// --- deployments, signals, friction ---

type deploymentListItem struct {
	domain.Deployment
	IncidentTaskID string `json:"incident_task_id,omitempty"`
}

func (s *server) listDeployments(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	limit, err := queryLimit(q, defaultLimit)
	if err != nil {
		s.fail(w, err)
		return
	}
	deployments, err := s.opts.Store.ListDeployments(r.Context(), q.Get("project"), limit)
	if err != nil {
		s.fail(w, err)
		return
	}
	failed := make([]domain.Deployment, 0, len(deployments))
	for _, d := range deployments {
		if d.State == domain.DeployFailed || d.State == domain.DeployRolledBack {
			failed = append(failed, d)
		}
	}
	incidents, err := s.opts.Store.FindIncidentTaskIDs(r.Context(), failed)
	if err != nil {
		s.fail(w, err)
		return
	}
	out := make([]deploymentListItem, 0, len(deployments))
	for _, d := range deployments {
		item := deploymentListItem{Deployment: d}
		if d.State == domain.DeployFailed || d.State == domain.DeployRolledBack {
			item.IncidentTaskID = incidents[d.Project+"\x00deploy:"+d.ID]
		}
		out = append(out, item)
	}
	if p, ok := principalFrom(r.Context()); ok && p.scoped {
		filtered := out[:0]
		for _, item := range out {
			if item.ProjectID == p.projectID {
				filtered = append(filtered, item)
			}
		}
		out = filtered
	}
	writeJSON(w, http.StatusOK, nonNil(out))
}

func (s *server) listSignals(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	limit, err := queryLimit(q, defaultLimit)
	if err != nil {
		s.fail(w, err)
		return
	}
	out, err := s.opts.Store.ListSignals(r.Context(), q.Get("project"), limit)
	if err != nil {
		s.fail(w, err)
		return
	}
	if p, ok := principalFrom(r.Context()); ok && p.scoped {
		filtered := out[:0]
		for _, item := range out {
			if item.ProjectID == p.projectID {
				filtered = append(filtered, item)
			}
		}
		out = filtered
	}
	writeJSON(w, http.StatusOK, nonNil(out))
}

func (s *server) listFriction(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	limit, err := queryLimit(q, defaultLimit)
	if err != nil {
		s.fail(w, err)
		return
	}
	out, err := s.opts.Store.ListFriction(r.Context(), q.Get("project"), limit)
	if err != nil {
		s.fail(w, err)
		return
	}
	if p, ok := principalFrom(r.Context()); ok && p.scoped {
		filtered := out[:0]
		for _, item := range out {
			if item.ProjectID == p.projectID {
				filtered = append(filtered, item)
			}
		}
		out = filtered
	}
	writeJSON(w, http.StatusOK, nonNil(out))
}

// --- projects, agents, stats ---

func (s *server) listProjects(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	cfg := s.opts.Controller.Config().Redacted()
	names := sortedKeys(cfg.Projects)
	out := make([]ProjectView, 0, len(names))
	for _, name := range names {
		p := cfg.Projects[name]
		if p == nil {
			p = &config.Project{Name: name}
		}
		identity, err := s.opts.Store.GetProjectIdentity(ctx, name)
		if err != nil {
			s.fail(w, fmt.Errorf("project identity %q: %w", name, err))
			return
		}
		tasks, err := s.opts.Store.ListTasks(ctx, store.TaskFilter{
			Project:   name,
			ProjectID: identity.ID,
			Statuses:  projectCountStatuses,
			Limit:     10000,
		})
		if err != nil {
			s.fail(w, err)
			return
		}
		counts := make(map[string]int, len(projectCountStatuses))
		for _, st := range projectCountStatuses {
			counts[string(st)] = 0
		}
		for _, t := range tasks {
			counts[string(t.Status)]++
		}
		pausedBy := s.opts.Controller.ProjectPausedBy(name)
		observe := p.Observe
		if observe == nil {
			observe = []config.Observer{}
		}
		out = append(out, ProjectView{
			Project:   *p,
			ProjectID: identity.ID,
			Observe:   observe,
			Deploy:    p.Deploy,
			Paused:    pausedBy != "",
			PausedBy:  pausedBy,
			Counts:    counts,
		})
	}
	writeJSON(w, http.StatusOK, out)
}

// setProjectPaused pauses or resumes one project. The response reports the state after the call.
func (s *server) setProjectPaused(paused bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !paused && refused(w, r, auth.ResumeProject) {
			return
		}
		name := chi.URLParam(r, "name")
		if err := s.opts.Controller.SetProjectPaused(r.Context(), name, paused); err != nil {
			s.fail(w, err)
			return
		}
		by := s.opts.Controller.ProjectPausedBy(name)
		writeJSON(w, http.StatusOK, map[string]any{"paused": by != "", "paused_by": by})
	}
}

// listAgents returns the global agent view, or with ?project= that project's merged view.
func (s *server) listAgents(w http.ResponseWriter, r *http.Request) {
	ctl := s.opts.Controller
	raw := ctl.Config()
	// The view is built from the redacted copy, so a value substituted for ${NAME} never
	// reaches the response. Prompt files are read through the raw agents, since a prompt path
	// may contain a substituted value that the redacted copy masks.
	cfg := raw.Redacted()
	project := r.URL.Query().Get("project")
	if project != "" && cfg.Projects[project] == nil {
		s.fail(w, invalidf("unknown project %q", project))
		return
	}
	agents := cfg.AgentsFor(project)
	rawAgents := raw.AgentsFor(project)
	uses := cfg.AgentUses(project)
	kindsByAgent := make(map[string][]string)
	for kind, agent := range cfg.Routing {
		kindsByAgent[agent] = append(kindsByAgent[agent], kind)
	}
	builtins := config.BuiltinAgents()
	out := make([]AgentView, 0, len(agents))
	cliFound := make(map[string]*bool) // per harness: several agents share one
	for _, name := range sortedKeys(agents) {
		a := agents[name]
		rawAgent := rawAgents[name]
		found, seen := cliFound[rawAgent.Harness]
		if !seen {
			// The raw config holds the expanded command used by the runner. The redacted
			// copy masks environment values, which would make a valid command look missing.
			found = harnessCLIFound(raw.Harness[rawAgent.Harness])
			cliFound[rawAgent.Harness] = found
		}
		check := harnessCommandCheck(raw.Harness[rawAgent.Harness], found)
		kinds := kindsByAgent[name]
		sort.Strings(kinds)
		ownBuiltin := a.Prompt == "builtin:"+name && a.PromptText == ""
		v := AgentView{
			Name:                name,
			Origin:              a.Origin,
			Disabled:            a.Disabled,
			Harness:             a.Harness,
			HarnessType:         cfg.Harness[rawAgent.Harness].Type,
			HarnessCLIFound:     found,
			HarnessCommandCheck: check,
			Model:               a.Model,
			Effort:              a.Effort,
			PermissionMode:      a.PermissionMode,
			Prompt:              a.Prompt,
			PromptUpdates:       strings.HasPrefix(a.Prompt, "builtin:") && a.PromptText == "",
			Description:         a.Description,
			Title:               a.Title,
			Context:             a.Context,
			Tools:               a.Tools,
			Args:                nonNil(a.Args),
			Kinds:               nonNil(kinds),
			Uses:                nonNil(uses[name]),
		}
		// Inline text comes from the redacted copy; a file is read from its raw path.
		if a.PromptText != "" {
			v.PromptText = a.PromptText
		} else if text, err := ctl.AgentPrompt(rawAgents[name]); err != nil {
			v.PromptError = safeAgentPromptError(err, rawAgents[name].Prompt, a.Prompt)
		} else {
			v.PromptText = text
		}
		if _, isBuiltin := builtins[name]; isBuiltin && !ownBuiltin {
			if text, err := ctl.BuiltinPrompt(name); err == nil {
				v.BuiltinPromptText = text
			}
		}
		out = append(out, v)
	}
	writeJSON(w, http.StatusOK, out)
}

func harnessCommandCheck(h config.Harness, found *bool) string {
	if h.Type == "fake" {
		return "not_required"
	}
	if found == nil {
		return "unavailable"
	}
	if *found {
		return "found"
	}
	return "missing"
}

func safeAgentPromptError(err error, rawPrompt, redactedPrompt string) string {
	if strings.HasPrefix(rawPrompt, "builtin:") {
		return "unknown built-in prompt"
	}
	if rawPrompt == "" {
		return "configured prompt could not be loaded"
	}
	message := strings.ReplaceAll(err.Error(), rawPrompt, redactedPrompt)
	if strings.Contains(message, rawPrompt) {
		return "configured prompt could not be loaded"
	}
	return message
}

// harnessCLIFound reports whether the CLI a harness runs is on PATH. It only looks the program
// up (onett doctor also runs it with --version), so GET /agents stays cheap.
func harnessCLIFound(h config.Harness) *bool {
	var cli string
	switch h.Type {
	case "claude-code", "codex", "agy", "exec":
		// A configured command (a path or wrapper) replaces the default binary, as the runners do.
		if len(h.Command) > 0 {
			cli = h.Command[0]
		} else if h.Type == "exec" {
			return boolPointer(false)
		} else if h.Type == "claude-code" {
			cli = "claude"
		} else if h.Type == "agy" {
			cli = "agy"
		} else {
			cli = "codex"
		}
	default:
		if h.Type == "fake" {
			return boolPointer(true)
		}
		return nil
	}
	if !filepath.IsAbs(cli) && (strings.ContainsRune(cli, filepath.Separator) || (filepath.Separator != '/' && strings.ContainsRune(cli, '/'))) {
		return nil
	}
	_, err := exec.LookPath(cli)
	return boolPointer(err == nil)
}

func boolPointer(value bool) *bool { return &value }

func (s *server) stats(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	tasks, err := s.opts.Store.ListTasks(ctx, store.TaskFilter{Limit: 100000})
	if err != nil {
		s.fail(w, err)
		return
	}
	byStatus := make(map[string]int, len(allTaskStatuses))
	for _, st := range allTaskStatuses {
		byStatus[string(st)] = 0
	}
	for _, t := range tasks {
		byStatus[string(t.Status)]++
	}
	active, err := s.opts.Store.ListRuns(ctx, store.RunFilter{
		Statuses: []domain.RunStatus{domain.RunStarting, domain.RunRunning},
		Limit:    10000,
	})
	if err != nil {
		s.fail(w, err)
		return
	}
	pending, err := s.opts.Store.ListApprovals(ctx, domain.ApprovalPending)
	if err != nil {
		s.fail(w, err)
		return
	}
	pending = visibleApprovals(s.opts.Controller, pending)
	runs, err := s.opts.Store.ListRuns(ctx, store.RunFilter{Limit: 10000})
	if err != nil {
		s.fail(w, err)
		return
	}
	now := time.Now()
	midnight := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
	var cost, subCost float64
	for _, run := range runs {
		if run.StartedAt.Before(midnight) {
			continue
		}
		if run.Billing == agentharness.BillingSubscription {
			subCost += run.CostUSD
		} else {
			cost += run.CostUSD
		}
	}
	holds := s.opts.Controller.Holds()
	if holds == nil {
		holds = []domain.HarnessHold{}
	}
	goals, err := s.opts.Store.ListGoals(ctx, store.GoalFilter{Statuses: []domain.GoalStatus{domain.GoalBlocked}, Limit: 1000})
	if err != nil {
		s.fail(w, err)
		return
	}
	blockedGoals := make([]BlockedGoal, 0, len(goals))
	for _, g := range goals {
		blockedGoals = append(blockedGoals, BlockedGoal{ID: g.ID, Project: g.Project, Title: g.Title, Reason: g.Summary})
	}
	writeJSON(w, http.StatusOK, Stats{
		TasksByStatus:            byStatus,
		ActiveRuns:               len(active),
		ApprovalsPending:         len(pending),
		CostTodayUSD:             cost,
		SubscriptionCostTodayUSD: subCost,
		DailyBudgetUSD:           s.opts.Controller.Config().Limits.DailyBudgetUSD,
		Paused:                   s.opts.Controller.Paused(),
		Pause:                    s.opts.Controller.PauseInfo(),
		Preflight:                s.opts.Controller.Preflight(),
		Holds:                    holds,
		OwnerUnreachable:         !s.opts.Controller.Config().OwnerReachable(),
		BlockedGoals:             blockedGoals,
		AwaitingOwner:            len(pending) + byStatus[string(domain.TaskBlocked)] + len(blockedGoals),
	})
}

// --- control, config ---

func (s *server) getControl(w http.ResponseWriter, r *http.Request) {
	st, err := s.controlState(r.Context())
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, st)
}

func (s *server) setPaused(paused bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !paused && refused(w, r, auth.ResumeFactory) {
			return
		}
		var err error
		if paused {
			info := domain.PauseInfo{Reason: domain.PauseOwner, By: "api token"}
			if p, ok := principalFrom(r.Context()); ok && !p.token {
				info.By = p.user.Username
			}
			err = s.opts.Controller.PauseWith(r.Context(), info)
		} else {
			err = s.opts.Controller.SetPaused(r.Context(), false)
		}
		if err != nil {
			s.fail(w, err)
			return
		}
		st, err := s.controlState(r.Context())
		if err != nil {
			s.fail(w, err)
			return
		}
		writeJSON(w, http.StatusOK, st)
	}
}

func (s *server) getConfig(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.opts.Controller.Config().Redacted())
}

func (s *server) reloadConfig(w http.ResponseWriter, r *http.Request) {
	s.configMu.Lock()
	defer s.configMu.Unlock()
	if err := s.opts.Controller.ReloadConfig(r.Context()); err != nil {
		s.fail(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// --- loops ---

func (s *server) listLoops(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, nonNil(s.opts.Controller.Loops(r.Context())))
}

func (s *server) runLoop(w http.ResponseWriter, r *http.Request) {
	if refused(w, r, auth.RunLoop) {
		return
	}
	name := chi.URLParam(r, "name")
	if err := s.opts.Controller.RunLoop(r.Context(), name, r.URL.Query().Get("project")); err != nil {
		s.fail(w, err)
		return
	}
	w.WriteHeader(http.StatusAccepted)
}

// --- conversations ---

func (s *server) listConversations(w http.ResponseWriter, r *http.Request) {
	out, err := s.opts.Store.ListConversations(r.Context(), defaultLimit)
	if err != nil {
		s.fail(w, err)
		return
	}
	if p, ok := principalFrom(r.Context()); ok && p.scoped {
		filtered := out[:0]
		for _, c := range out {
			if c.ID == p.conversationID {
				filtered = append(filtered, c)
			}
		}
		out = filtered
	}
	s.backfillTitles(r.Context(), out)
	ids := make([]string, len(out))
	for i, c := range out {
		ids[i] = c.ID
	}
	sums, err := s.opts.Store.ConversationSummaries(r.Context(), ids)
	if err != nil {
		s.fail(w, err)
		return
	}
	rows := make([]conversationRow, len(out))
	for i, c := range out {
		rows[i] = conversationRow{Conversation: c, Queued: sums[c.ID].Queued}
		if run := sums[c.ID].LastRun; run != nil {
			rows[i].LastTurn = &lastTurn{
				RunID:       run.ID,
				Status:      run.Status,
				RateLimited: strings.HasPrefix(run.Error, "rate limited:"),
			}
		}
	}
	writeJSON(w, http.StatusOK, rows)
}

// conversationRow is one entry of GET /conversations: the conversation plus what a list needs to
// say which ones want the owner without opening each.
type conversationRow struct {
	domain.Conversation
	// LastTurn is the run of the newest message that has one; absent before any turn ran.
	LastTurn *lastTurn `json:"last_turn,omitempty"`
	// Queued counts the owner's messages held until the current run finishes.
	Queued int `json:"queued"`
}

type lastTurn struct {
	RunID       string           `json:"run_id"`
	Status      domain.RunStatus `json:"status"`
	RateLimited bool             `json:"rate_limited"` // the run's error starts "rate limited:"
}

// backfillTitles names conversations that were created untitled and never renamed, from their
// first owner message, and stores the title so the work happens once. A conversation with no
// message yet stays as it is. A failure leaves that conversation's title alone.
func (s *server) backfillTitles(ctx context.Context, convs []domain.Conversation) {
	for i, c := range convs {
		if !c.Untitled() {
			continue
		}
		msgs, err := s.opts.Store.ListChatMessages(ctx, c.ID)
		if err != nil {
			continue
		}
		for _, m := range msgs {
			if m.Role != "user" {
				continue
			}
			name := ""
			if len(m.Attachments) > 0 {
				name = m.Attachments[0].Name
			}
			title := domain.TitleFromMessage(m.Text, name)
			if title == "" {
				continue
			}
			if _, err := s.opts.Store.UpdateConversation(ctx, c.ID, func(c *domain.Conversation) error {
				if c.Untitled() {
					c.Title = title
				}
				return nil
			}); err == nil {
				convs[i].Title = title
			}
			break
		}
	}
}

func (s *server) createConversation(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Title          string `json:"title"`
		Project        string `json:"project"`
		ProjectID      string `json:"project_id"`
		FirstMessage   string `json:"first_message,omitempty"`
		IdempotencyKey string `json:"idempotency_key,omitempty"`
	}
	if err := readJSON(w, r, &in); err != nil {
		s.fail(w, err)
		return
	}
	var identity domain.ProjectIdentity
	cfg := s.opts.Controller.Config()
	if in.Project != "" && cfg.Projects[in.Project] == nil {
		s.fail(w, invalidf("unknown project %q", in.Project))
		return
	}
	if in.ProjectID != "" {
		var err error
		identity, err = s.opts.Store.GetProjectIdentityByID(r.Context(), in.ProjectID)
		if err != nil {
			s.fail(w, invalidf("unknown project identity"))
			return
		}
		if identity.Archived || cfg.Projects[identity.Name] == nil || in.Project != "" && in.Project != identity.Name {
			s.fail(w, invalidf("project identity does not match an active project"))
			return
		}
		in.Project = identity.Name
	}
	if in.FirstMessage != "" && (identity.ID == "" || in.ProjectID == "" || in.IdempotencyKey == "") {
		s.fail(w, invalidf("first_message requires project_id and idempotency_key"))
		return
	}
	if in.FirstMessage != "" {
		p, ok := principalFrom(r.Context())
		if !ok || p.token || p.user.Role != domain.RoleOwner {
			writeErrorMsg(w, http.StatusForbidden, "only a signed-in owner may start project chat")
			return
		}
	}
	if in.FirstMessage == "" && in.IdempotencyKey != "" {
		s.fail(w, invalidf("idempotency_key requires first_message"))
		return
	}
	conversation := domain.Conversation{
		Title:     in.Title,
		Project:   in.Project,
		ProjectID: identity.ID,
	}
	if in.FirstMessage != "" {
		if conversation.Untitled() {
			if title := domain.TitleFromMessage(in.FirstMessage, ""); title != "" {
				conversation.Title = title
			}
		}
		c, message, created, err := s.opts.Store.CreateConversationWithFirstMessage(r.Context(), conversation, domain.ChatMessage{
			Role: "user", Text: in.FirstMessage, Queued: true,
		}, in.IdempotencyKey)
		if err != nil {
			s.fail(w, err)
			return
		}
		if err := s.opts.Controller.StartStoredChatMessage(r.Context(), c.ID, message.ID); err != nil {
			s.fail(w, err)
			return
		}
		status := http.StatusOK
		if created {
			status = http.StatusCreated
		}
		writeJSON(w, status, struct {
			Conversation domain.Conversation `json:"conversation"`
			Message      domain.ChatMessage  `json:"message"`
			Created      bool                `json:"created"`
		}{c, message, created})
		return
	}
	c, err := s.opts.Store.CreateConversation(r.Context(), conversation)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, c)
}

// orchestratorConversation loads a conversation of the orchestrator chat. A task agent's
// conversation (TaskID set) is reached through the /tasks routes, so here it is not found.
func (s *server) orchestratorConversation(w http.ResponseWriter, r *http.Request) (domain.Conversation, bool) {
	c, err := s.opts.Store.GetConversation(r.Context(), chi.URLParam(r, "id"))
	if err == nil && c.TaskID != "" {
		err = store.ErrNotFound
	}
	if err != nil {
		s.fail(w, err)
		return domain.Conversation{}, false
	}
	return c, true
}

// refuseTaskConversation answers 404 and reports true when the conversation in the path is a
// task agent's. Any other lookup result is left to the controller, which reports a missing one.
func (s *server) refuseTaskConversation(w http.ResponseWriter, r *http.Request) bool {
	c, err := s.opts.Store.GetConversation(r.Context(), chi.URLParam(r, "id"))
	if err != nil || c.TaskID == "" {
		return false
	}
	s.fail(w, store.ErrNotFound)
	return true
}

func (s *server) getConversation(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	c, ok := s.orchestratorConversation(w, r)
	if !ok {
		return
	}
	id := c.ID
	msgs, err := s.opts.Store.ListChatMessages(ctx, id)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, conversationDetail{Conversation: c, Messages: nonNil(msgs)})
}

func (s *server) sendMessage(w http.ResponseWriter, r *http.Request) {
	if s.refuseTaskConversation(w, r) {
		return
	}
	// An orchestrator conversation holds the owner's words, so the agent token cannot write there.
	if refused(w, r, auth.WriteConversation) {
		return
	}
	var in struct {
		Text        string   `json:"text"`
		Attachments []string `json:"attachments"`
	}
	if err := readJSON(w, r, &in); err != nil {
		s.fail(w, err)
		return
	}
	if in.Text == "" && len(in.Attachments) == 0 {
		s.fail(w, invalidf("text is required"))
		return
	}
	id := chi.URLParam(r, "id")
	if len(in.Attachments) > 0 {
		if s.opts.Attachments == nil {
			writeErrorMsg(w, http.StatusNotImplemented, "attachments are not available")
			return
		}
		max := s.opts.Controller.Config().Chat.Attachments.MaxPerMessage
		if _, err := s.opts.Attachments.Validate(r.Context(), id, in.Attachments, max); err != nil {
			if errors.Is(err, attach.ErrInvalid) {
				err = invalidf("%s", strings.TrimPrefix(err.Error(), attach.ErrInvalid.Error()+": "))
			}
			s.fail(w, err)
			return
		}
	}
	m, err := s.opts.Controller.SendChatWith(r.Context(), id, in.Text, in.Attachments)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, http.StatusAccepted, m)
}

func (s *server) getConversationSettings(w http.ResponseWriter, r *http.Request) {
	v, err := s.opts.Controller.ConversationSettings(r.Context(), chi.URLParam(r, "id"))
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

// newConversationSettings is what the start screen shows before a conversation exists.
func (s *server) newConversationSettings(w http.ResponseWriter, r *http.Request) {
	v, err := s.opts.Controller.ConversationSettings(r.Context(), "")
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

// putConversationSettings is for a person only: the permission mode decides what the agent may do
// without asking, so the agent holding the API token must not be able to widen its own.
func (s *server) putConversationSettings(w http.ResponseWriter, r *http.Request) {
	if _, ok := userPrincipal(w, r); !ok {
		return
	}
	var in struct {
		domain.ConversationSettings
		ConfirmDangerous bool `json:"confirm_dangerous"`
	}
	if err := readJSON(w, r, &in); err != nil {
		s.fail(w, err)
		return
	}
	v, err := s.opts.Controller.UpdateConversationSettings(r.Context(), chi.URLParam(r, "id"), in.ConversationSettings, in.ConfirmDangerous)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

func (s *server) flushConversation(w http.ResponseWriter, r *http.Request) {
	if s.refuseTaskConversation(w, r) {
		return
	}
	// An orchestrator conversation holds the owner's words, so the agent token cannot write there.
	if refused(w, r, auth.WriteConversation) {
		return
	}
	if err := s.opts.Controller.FlushChat(r.Context(), chi.URLParam(r, "id")); err != nil {
		s.fail(w, err)
		return
	}
	w.WriteHeader(http.StatusAccepted)
}

// retryConversation starts a new orchestrator turn from the last turn's owner messages. Retrying
// a stopped turn is a person's decision, so the agent token is refused.
func (s *server) retryConversation(w http.ResponseWriter, r *http.Request) {
	if s.refuseTaskConversation(w, r) {
		return
	}
	if refused(w, r, auth.WriteConversation) {
		return
	}
	if err := s.opts.Controller.RetryChat(r.Context(), chi.URLParam(r, "id")); err != nil {
		s.fail(w, err)
		return
	}
	w.WriteHeader(http.StatusAccepted)
}

// editMessage and cancelMessage are for a person only: the messages are the owner's words.
func (s *server) editMessage(w http.ResponseWriter, r *http.Request) {
	if _, ok := userPrincipal(w, r); !ok {
		return
	}
	var in struct {
		Text string `json:"text"`
	}
	if err := readJSON(w, r, &in); err != nil {
		s.fail(w, err)
		return
	}
	m, err := s.opts.Controller.EditQueuedMessage(r.Context(), chi.URLParam(r, "id"), in.Text)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, m)
}

func (s *server) cancelMessage(w http.ResponseWriter, r *http.Request) {
	if _, ok := userPrincipal(w, r); !ok {
		return
	}
	if err := s.opts.Controller.CancelQueuedMessage(r.Context(), chi.URLParam(r, "id")); err != nil {
		s.fail(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// --- events history ---

func (s *server) eventHistory(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	after, err := queryInt64(q, "after")
	if err != nil {
		s.fail(w, err)
		return
	}
	limit, err := queryLimit(q, 0)
	if err != nil {
		s.fail(w, err)
		return
	}
	evs, err := s.opts.Store.ListEvents(r.Context(), store.EventFilter{
		AfterID: after,
		Project: q.Get("project"),
		TaskID:  q.Get("task_id"),
		Limit:   limit,
	})
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, nonNil(evs))
}

func sortedKeys[V any](m map[string]V) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}
