// Package store persists onett's runtime state. store/sqlite implements Store.
package store

import (
	"context"
	"errors"
	"time"

	"github.com/bobbyrc/onett/internal/domain"
)

// ErrNotFound is returned (wrapped is fine) when a lookup by ID or key finds nothing.
var ErrNotFound = errors.New("not found")

// ErrConflict is returned when a create would duplicate a unique key (a taken username), or
// when the first-user setup runs after a user already exists.
var ErrConflict = errors.New("conflict")

// ErrLastOwner is returned when a change would leave no user with the owner role.
var ErrLastOwner = errors.New("the last owner cannot be removed or demoted")

type TaskFilter struct {
	Project   string
	ProjectID string
	Statuses  []domain.TaskStatus // empty = all
	Kind      domain.TaskKind
	ParentID  string
	GoalID    string
	Limit     int // 0 = 200
}

type GoalFilter struct {
	Project   string
	ProjectID string
	Statuses  []domain.GoalStatus // empty = all
	Limit     int                 // 0 = 200
}

// ConversationSummary is what the conversation list shows beyond the conversation itself.
type ConversationSummary struct {
	// LastRun is the run of the newest message that has one; nil when none does or the run is gone.
	LastRun *domain.Run
	// Queued is the number of owner messages held until the agent's current run finishes.
	Queued int
}

type RunFilter struct {
	TaskID         string
	Project        string
	ProjectID      string
	ConversationID string
	SessionID      string
	Statuses       []domain.RunStatus
	Limit          int // 0 = 200
}

type EventFilter struct {
	AfterID int64
	// FromStart makes AfterID 0 mean "from the oldest event, ascending" instead of "the newest
	// Limit events".
	FromStart bool
	Project   string
	TaskID    string
	Limit     int // 0 = 500
}

// Store is safe for concurrent use. List methods return newest first unless noted.
// Create methods assign ID (UUIDv7) and timestamps when they are empty and return the stored
// value. Update methods load the row, call fn, and save the result in one transaction; returning
// an error from fn aborts the update.
type Store interface {
	Close() error

	// Project identities are imported from the active config by name. Missing names are
	// archived; an archived name that later returns gets a new identity. Only RenameProjectIdentity
	// preserves an identity across a name change.
	ReconcileProjects(ctx context.Context, projects []domain.ProjectIdentity) error
	GetProjectIdentity(ctx context.Context, name string) (domain.ProjectIdentity, error)
	GetProjectIdentityByID(ctx context.Context, id string) (domain.ProjectIdentity, error)
	BeginProjectRename(ctx context.Context, oldName, newName string) error
	RenameProjectIdentity(ctx context.Context, oldName, newName string) (domain.ProjectIdentity, error)
	// CreateConversationWithFirstMessage creates a project conversation and its accepted first
	// message atomically. Reusing key returns the original pair with created=false.
	CreateConversationWithFirstMessage(ctx context.Context, c domain.Conversation, m domain.ChatMessage, key string) (domain.Conversation, domain.ChatMessage, bool, error)

	CreateTask(ctx context.Context, t domain.Task) (domain.Task, error)
	GetTask(ctx context.Context, id string) (domain.Task, error)
	// FindTaskBySourceRef returns the newest task in project with that source_ref.
	FindTaskBySourceRef(ctx context.Context, project, sourceRef string) (domain.Task, error)
	FindIncidentTaskIDs(ctx context.Context, deployments []domain.Deployment) (map[string]string, error)
	ListTasks(ctx context.Context, f TaskFilter) ([]domain.Task, error)
	UpdateTask(ctx context.Context, id string, fn func(*domain.Task) error) (domain.Task, error)
	// ClaimNextTask atomically moves the highest-priority, oldest queued task whose project is
	// not in busyProjects to running, increments Attempts, and returns it. Tasks whose project and
	// role match an entry of held are skipped (their harness is held). ErrNotFound when none.
	ClaimNextTask(ctx context.Context, busyProjects []string, held ...ProjectRole) (domain.Task, error)

	CreateGoal(ctx context.Context, g domain.Goal) (domain.Goal, error)
	GetGoal(ctx context.Context, id string) (domain.Goal, error)
	ListGoals(ctx context.Context, f GoalFilter) ([]domain.Goal, error)
	UpdateGoal(ctx context.Context, id string, fn func(*domain.Goal) error) (domain.Goal, error)

	CreateRun(ctx context.Context, r domain.Run) (domain.Run, error)
	GetRun(ctx context.Context, id string) (domain.Run, error)
	ListRuns(ctx context.Context, f RunFilter) ([]domain.Run, error)
	UpdateRun(ctx context.Context, id string, fn func(*domain.Run) error) (domain.Run, error)
	// AppendRunLogs assigns Seq to each line (continuing the run's sequence) and stores them.
	AppendRunLogs(ctx context.Context, runID string, lines []domain.LogLine) ([]domain.LogLine, error)
	// CostSince sums CostUSD of runs started at or after since, leaving out runs whose Billing
	// is "subscription" (unknown counts).
	CostSince(ctx context.Context, since time.Time) (float64, error)
	// ListRunLogs returns lines with Seq > afterSeq in ascending order.
	ListRunLogs(ctx context.Context, runID string, afterSeq int64, limit int) ([]domain.LogLine, error)

	// AppendEvent assigns ID and Time (if zero) and stores the event.
	AppendEvent(ctx context.Context, e domain.Event) (domain.Event, error)
	// ListEvents returns events with ID > AfterID; ascending when AfterID > 0 or FromStart, else
	// the newest Limit events in ascending order.
	ListEvents(ctx context.Context, f EventFilter) ([]domain.Event, error)

	// PruneEvents deletes events older than before and returns how many it deleted.
	PruneEvents(ctx context.Context, before time.Time) (int64, error)
	// PruneRunLogs deletes run log lines older than before and returns how many it deleted.
	PruneRunLogs(ctx context.Context, before time.Time) (int64, error)

	CreateApproval(ctx context.Context, a domain.Approval) (domain.Approval, error)
	GetApproval(ctx context.Context, id string) (domain.Approval, error)
	ListApprovals(ctx context.Context, status domain.ApprovalStatus) ([]domain.Approval, error)
	UpdateApproval(ctx context.Context, id string, fn func(*domain.Approval) error) (domain.Approval, error)

	CreateDeployment(ctx context.Context, d domain.Deployment) (domain.Deployment, error)
	GetDeployment(ctx context.Context, id string) (domain.Deployment, error)
	ListDeployments(ctx context.Context, project string, limit int) ([]domain.Deployment, error)
	UpdateDeployment(ctx context.Context, id string, fn func(*domain.Deployment) error) (domain.Deployment, error)
	// LastHealthyDeployment returns the newest healthy deployment for one immutable project identity.
	LastHealthyDeployment(ctx context.Context, project, projectID string) (domain.Deployment, error)

	// UpsertSignal inserts a new signal or updates count/last_seen/title/url/level of the one
	// with the same (project, source, fingerprint). isNew reports an insert.
	UpsertSignal(ctx context.Context, s domain.Signal) (out domain.Signal, isNew bool, err error)
	ListSignals(ctx context.Context, project string, limit int) ([]domain.Signal, error)
	UpdateSignal(ctx context.Context, id string, fn func(*domain.Signal) error) (domain.Signal, error)

	// UpsertFriction inserts or increments Count of the friction with the same
	// (project, fingerprint). isNew reports an insert.
	UpsertFriction(ctx context.Context, f domain.Friction) (out domain.Friction, isNew bool, err error)
	ListFriction(ctx context.Context, project string, limit int) ([]domain.Friction, error)
	UpdateFriction(ctx context.Context, id string, fn func(*domain.Friction) error) (domain.Friction, error)

	CreateConversation(ctx context.Context, c domain.Conversation) (domain.Conversation, error)
	GetConversation(ctx context.Context, id string) (domain.Conversation, error)
	// ListConversations returns orchestrator conversations only (TaskID empty).
	ListConversations(ctx context.Context, limit int) ([]domain.Conversation, error)
	// ListTaskConversations returns task agent conversations (TaskID set), most recent first.
	ListTaskConversations(ctx context.Context, limit int) ([]domain.Conversation, error)
	// GetConversationByTask returns the conversation of a task agent, or ErrNotFound.
	GetConversationByTask(ctx context.Context, taskID string) (domain.Conversation, error)
	UpdateConversation(ctx context.Context, id string, fn func(*domain.Conversation) error) (domain.Conversation, error)
	AppendChatMessage(ctx context.Context, m domain.ChatMessage) (domain.ChatMessage, error)
	// ListChatMessages returns a conversation's messages in ascending order.
	ListChatMessages(ctx context.Context, conversationID string) ([]domain.ChatMessage, error)
	// ConversationSummaries returns, for each conversation in ids that has one, the run of its
	// newest message that carries a run and its count of queued owner messages. It is a fixed
	// number of queries however many ids it is given. A conversation with neither is absent.
	ConversationSummaries(ctx context.Context, ids []string) (map[string]ConversationSummary, error)
	// CreateAttachment records a stored file. a.ID, ConversationID, Path and CreatedAt are set by
	// the caller; a message references it by ID through AppendChatMessage.
	CreateAttachment(ctx context.Context, a domain.Attachment) (domain.Attachment, error)
	// GetAttachment returns one attachment (with its Path), or ErrNotFound.
	GetAttachment(ctx context.Context, id string) (domain.Attachment, error)
	// ListAttachmentsBefore returns the attachments created before the cutoff, oldest first.
	ListAttachmentsBefore(ctx context.Context, before time.Time) ([]domain.Attachment, error)
	// DeleteAttachment removes the record and every message reference to it. ErrNotFound when absent.
	DeleteAttachment(ctx context.Context, id string) error
	// UpdateChatMessage applies fn to one message in a transaction. ErrNotFound when absent.
	UpdateChatMessage(ctx context.Context, id string, fn func(*domain.ChatMessage) error) (domain.ChatMessage, error)
	// DeleteChatMessage removes one message. ErrNotFound when absent.
	DeleteChatMessage(ctx context.Context, id string) error
	// DeleteChatMessageIf deletes a message only if check, run on the stored row in the same
	// transaction, returns nil. It returns the deleted message, check's error, or ErrNotFound.
	DeleteChatMessageIf(ctx context.Context, id string, check func(domain.ChatMessage) error) (domain.ChatMessage, error)

	// GetLoopState returns a zero LoopState (Name and Project set) when none is stored.
	GetLoopState(ctx context.Context, name, project string) (domain.LoopState, error)
	SaveLoopState(ctx context.Context, s domain.LoopState) error
	ListLoopStates(ctx context.Context) ([]domain.LoopState, error)

	// CreateTrigger assigns ID and timestamps when empty.
	CreateTrigger(ctx context.Context, t domain.Trigger) (domain.Trigger, error)
	GetTrigger(ctx context.Context, id string) (domain.Trigger, error)
	// ListTriggers returns every trigger, oldest first.
	ListTriggers(ctx context.Context) ([]domain.Trigger, error)
	UpdateTrigger(ctx context.Context, id string, fn func(*domain.Trigger) error) (domain.Trigger, error)
	// DeleteTrigger removes the trigger and its firings. ErrNotFound when absent.
	DeleteTrigger(ctx context.Context, id string) error
	// CreateTriggerFiring assigns ID, and At when zero.
	CreateTriggerFiring(ctx context.Context, f domain.TriggerFiring) (domain.TriggerFiring, error)
	UpdateTriggerFiring(ctx context.Context, id string, fn func(*domain.TriggerFiring) error) (domain.TriggerFiring, error)
	// ListTriggerFirings returns the firings of one trigger, newest first. limit 0 = 200.
	ListTriggerFirings(ctx context.Context, triggerID string, limit int) ([]domain.TriggerFiring, error)
	// TriggerFiringsSince returns the firings of one trigger at or after since, newest first.
	TriggerFiringsSince(ctx context.Context, triggerID string, since time.Time) ([]domain.TriggerFiring, error)
	// ListAllTriggerFirings returns the newest firings across every trigger, newest first.
	// limit 0 = 50.
	ListAllTriggerFirings(ctx context.Context, limit int) ([]domain.TriggerFiring, error)
	// LastIssueFiring returns the newest firing of triggerID for that issue, or ErrNotFound. It is
	// how a github_issue trigger knows it already fired for an issue, across restarts.
	LastIssueFiring(ctx context.Context, triggerID string, issueNumber int) (domain.TriggerFiring, error)

	// CreateFirstUser stores u only if no user exists yet, atomically, and returns ErrConflict
	// otherwise. CreatedAt and UpdatedAt are set when zero.
	CreateFirstUser(ctx context.Context, u domain.User) (domain.User, error)
	// CreateUser returns ErrConflict when the username is taken.
	CreateUser(ctx context.Context, u domain.User) (domain.User, error)
	GetUser(ctx context.Context, username string) (domain.User, error)
	// ListUsers returns every user ordered by username.
	ListUsers(ctx context.Context) ([]domain.User, error)
	CountUsers(ctx context.Context) (int, error)
	// SetUserRole returns ErrLastOwner when it would demote the only owner.
	SetUserRole(ctx context.Context, username string, role domain.Role) (domain.User, error)
	// SetUserPassword replaces the hash and deletes the user's sessions except keepSessionID
	// (empty keeps none).
	SetUserPassword(ctx context.Context, username, passwordHash, keepSessionID string) error
	// DeleteUser deletes the user and their sessions; ErrLastOwner for the only owner.
	DeleteUser(ctx context.Context, username string) error

	CreateSession(ctx context.Context, s domain.Session) error
	// GetSession returns ErrNotFound for an unknown or expired (ExpiresAt <= now) session.
	GetSession(ctx context.Context, id string, now time.Time) (domain.Session, error)
	DeleteSession(ctx context.Context, id string) error
	DeleteExpiredSessions(ctx context.Context, now time.Time) error
}

// ProjectRole names the tasks of one project that run as one role. The scheduler passes the
// pairs whose agent uses a rate-limited harness to ClaimNextTask.
type ProjectRole struct{ Project, Role string }
