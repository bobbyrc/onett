package engine

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/bobbyrc/onett/internal/api"
	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/events"
	"github.com/bobbyrc/onett/internal/store"
)

// CommandReply is a live, request-scoped transport. Implementations must bound their write.
type CommandReply interface {
	Reply(context.Context, bool) error
}

type commandReplyBinding struct {
	mu      sync.Mutex
	reply   CommandReply
	ready   bool
	revoked bool
}

type commandRegistration struct {
	revoked   bool
	revokedCh chan struct{}
}

func (e *Engine) DecideCommandApproval(ctx context.Context, id, decision, actor string) (domain.Approval, error) {
	return e.decideCommandApproval(ctx, id, decision, actor)
}

var commandReplies = struct {
	sync.Mutex
	m           map[*Engine]map[string]*commandReplyBinding
	registering map[*Engine]map[string]*commandRegistration
}{m: make(map[*Engine]map[string]*commandReplyBinding), registering: make(map[*Engine]map[string]*commandRegistration)}

// CommandApprovalVisible exposes pending rows only while their live reply capability exists.
func (e *Engine) CommandApprovalVisible(id string, fetchedStatus domain.ApprovalStatus) bool {
	if fetchedStatus != domain.ApprovalPending {
		return true
	}
	commandReplies.Lock()
	defer commandReplies.Unlock()
	b := commandReplies.m[e][id]
	return b != nil && b.ready && !b.revoked
}

// RegisterCommandApproval stores a safe display row and binds it to a live reply handle.
// Codex integration must call this only after affirmative eligibility and display-safety checks.
func (e *Engine) RegisterCommandApproval(ctx context.Context, a domain.Approval, reply CommandReply, secretEnv []string) (domain.Approval, error) {
	if reply == nil || a.Kind != "command" || a.RunID == "" || a.Project == "" {
		return domain.Approval{}, fmt.Errorf("%w: incomplete command approval", api.ErrInvalid)
	}
	command, cwd := a.Command, a.CWD
	if containsSuppliedSecret(command, secretEnv) || containsSuppliedSecret(cwd, secretEnv) {
		return domain.Approval{}, fmt.Errorf("%w: command approval display contains a supplied secret", api.ErrInvalid)
	}
	if !eligibleCommandDisplay(command) || !safeWorkingDirectory(cwd) {
		return domain.Approval{}, fmt.Errorf("%w: command approval command or working directory is unsupported", api.ErrInvalid)
	}
	a.Title = redactSecrets(a.Title, secretEnv)
	a.Command = redactSecrets(a.Command, secretEnv)
	a.CWD = redactSecrets(a.CWD, secretEnv)
	// Reasons originate in the agent request and are not safe to persist or publish.
	a.Title = "Approve command"
	a.Reason = "The command requires owner approval."
	if a.Command != command || a.CWD != cwd {
		return domain.Approval{}, fmt.Errorf("%w: command approval command and cwd must be shown exactly", api.ErrInvalid)
	}
	if !safeDisplay(a.Title, 160) || !safeCommandDisplay(a.Command, 4096) || !safeCommandDisplay(a.CWD, 1024) || (a.Reason != "" && !safeDisplay(a.Reason, 1000)) {
		return domain.Approval{}, fmt.Errorf("%w: command approval display fields are unsafe or too long", api.ErrInvalid)
	}
	now := e.d.Now()
	if a.ExpiresAt == nil {
		expires := now.Add(5 * time.Minute)
		a.ExpiresAt = &expires
	}
	if !a.ExpiresAt.After(now) || a.ExpiresAt.After(now.Add(5*time.Minute)) {
		return domain.Approval{}, fmt.Errorf("%w: command approval expiry must be within five minutes", api.ErrInvalid)
	}
	if a.ID == "" {
		var id [16]byte
		if _, err := rand.Read(id[:]); err != nil {
			return domain.Approval{}, fmt.Errorf("generate command approval id: %w", err)
		}
		a.ID = hex.EncodeToString(id[:])
	}
	commandReplies.Lock()
	if commandReplies.m[e][a.ID] != nil || commandReplies.registering[e][a.ID] != nil {
		commandReplies.Unlock()
		return domain.Approval{}, fmt.Errorf("%w: command approval id is already reserved", api.ErrConflict)
	}
	if commandReplies.registering[e] == nil {
		commandReplies.registering[e] = make(map[string]*commandRegistration)
	}
	registration := &commandRegistration{revokedCh: make(chan struct{})}
	commandReplies.registering[e][a.ID] = registration
	commandReplies.Unlock()
	defer func() {
		commandReplies.Lock()
		if commandReplies.registering[e][a.ID] == registration {
			delete(commandReplies.registering[e], a.ID)
		}
		commandReplies.Unlock()
	}()
	a.Status = domain.ApprovalPending
	a.CreatedAt = now
	a.HeadSHA = ""
	a.Note = ""
	a.DecidedAt = nil
	a.DecidedBy = ""
	created, err := e.d.Store.CreateApproval(ctx, a)
	if err != nil {
		return domain.Approval{}, err
	}
	commandReplies.Lock()
	if registration.revoked {
		commandReplies.Unlock()
		e.cleanupRevokedRegistration(created.ID)
		return domain.Approval{}, fmt.Errorf("%w: command request was invalidated during registration", api.ErrConflict)
	}
	if created.ExpiresAt == nil || !e.d.Now().Before(*created.ExpiresAt) {
		registration.revoked = true
		close(registration.revokedCh)
		commandReplies.Unlock()
		// The request expired before it became actionable or discoverable. Settle it
		// without publishing a stale pending event; the live request still gets one
		// bounded decline so the waiting process can finish.
		settleCtx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		won := false
		expired, settleErr := e.d.Store.UpdateApproval(settleCtx, created.ID, func(a *domain.Approval) error {
			if a.Status == domain.ApprovalPending {
				now := e.d.Now()
				a.Status, a.DecidedAt, won = domain.ApprovalExpired, &now, true
			}
			return nil
		})
		cancel()
		if settleErr == nil && won {
			writeCtx, writeCancel := context.WithTimeout(context.Background(), 2*time.Second)
			_ = reply.Reply(writeCtx, false)
			writeCancel()
			e.emitCommandApprovalSettled(expired, "Command approval expired")
		}
		return domain.Approval{}, fmt.Errorf("%w: command approval expired during registration", api.ErrConflict)
	}
	binding := &commandReplyBinding{reply: reply}
	binding.mu.Lock()
	if commandReplies.m[e] == nil {
		commandReplies.m[e] = make(map[string]*commandReplyBinding)
	}
	commandReplies.m[e][created.ID] = binding
	// Publish while holding the registry lock from binding installation through
	// readiness. Event consumers can refresh after fan-out and see a ready binding,
	// while invalidation cannot slip between readiness validation and publication.
	if !markCommandReplyReadyLocked(e, created.ID, binding, registration) {
		commandReplies.Unlock()
		binding.mu.Unlock()
		e.cleanupRevokedRegistration(created.ID)
		return domain.Approval{}, fmt.Errorf("%w: command request was invalidated during registration", api.ErrConflict)
	}
	data, _ := json.Marshal(created)
	publisher, ok := e.d.Bus.(events.ConditionalPublisher)
	if !ok {
		binding.ready = false
		binding.revoked = true
		delete(commandReplies.m[e], created.ID)
		commandReplies.Unlock()
		binding.mu.Unlock()
		e.cleanupRevokedRegistration(created.ID)
		return domain.Approval{}, fmt.Errorf("command approval event bus does not support conditional publication")
	}
	_, published, err := publisher.PublishIf(ctx, domain.Event{Type: domain.EvCommandApprovalRequested, Project: created.Project, TaskID: created.TaskID, RunID: created.RunID, Message: "Command approval requested", Data: data}, func() bool {
		return created.ExpiresAt != nil && e.d.Now().Before(*created.ExpiresAt)
	})
	if err != nil {
		binding.ready = false
		binding.revoked = true
		delete(commandReplies.m[e], created.ID)
		commandReplies.Unlock()
		binding.mu.Unlock()
		e.cleanupRevokedRegistration(created.ID)
		return domain.Approval{}, fmt.Errorf("publish command approval: %w", err)
	}
	if !published {
		binding.ready = false
		binding.revoked = true
		delete(commandReplies.m[e], created.ID)
		won := false
		settleCtx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		expired, settleErr := e.d.Store.UpdateApproval(settleCtx, created.ID, func(a *domain.Approval) error {
			if a.Status == domain.ApprovalPending {
				now := e.d.Now()
				a.Status, a.DecidedAt, won = domain.ApprovalExpired, &now, true
			}
			return nil
		})
		cancel()
		commandReplies.Unlock()
		binding.mu.Unlock()
		if settleErr == nil && won {
			writeCtx, writeCancel := context.WithTimeout(context.Background(), 2*time.Second)
			_ = reply.Reply(writeCtx, false)
			writeCancel()
			e.emitCommandApprovalSettled(expired, "Command approval expired")
		}
		return domain.Approval{}, fmt.Errorf("%w: command approval expired before publication", api.ErrConflict)
	}
	// Publication can wait on durable event storage. Recheck the deadline before
	// releasing the registry lock so an event delayed past expiry never leaves a
	// pending card or an actionable reply handle.
	if created.ExpiresAt == nil || !e.d.Now().Before(*created.ExpiresAt) {
		binding.ready = false
		binding.revoked = true
		delete(commandReplies.m[e], created.ID)
		won := false
		settleCtx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		expired, settleErr := e.d.Store.UpdateApproval(settleCtx, created.ID, func(a *domain.Approval) error {
			if a.Status == domain.ApprovalPending {
				now := e.d.Now()
				a.Status, a.DecidedAt, won = domain.ApprovalExpired, &now, true
			}
			return nil
		})
		cancel()
		commandReplies.Unlock()
		binding.mu.Unlock()
		if settleErr == nil && won {
			writeCtx, writeCancel := context.WithTimeout(context.Background(), 2*time.Second)
			_ = reply.Reply(writeCtx, false)
			writeCancel()
			e.emitCommandApprovalSettled(expired, "Command approval expired")
		}
		return domain.Approval{}, fmt.Errorf("%w: command approval expired during publication", api.ErrConflict)
	}
	commandReplies.Unlock()
	binding.mu.Unlock()
	return created, nil
}

// markCommandReplyReadyLocked makes readiness and revocation one registry transition.
// commandReplies must be locked by the caller.
func markCommandReplyReadyLocked(e *Engine, id string, binding *commandReplyBinding, registration *commandRegistration) bool {
	return markCommandReplyReadyAtLocked(e, id, binding, registration, nil)
}

func markCommandReplyReadyAtLocked(e *Engine, id string, binding *commandReplyBinding, registration *commandRegistration, beforeReady func()) bool {
	if !commandReplyCanBecomeReadyLocked(e, id, binding, registration) {
		return false
	}
	if beforeReady != nil {
		beforeReady()
	}
	// Recheck after the boundary so even a future split transition cannot resurrect a
	// binding that invalidation revoked while readiness was being published.
	if !commandReplyCanBecomeReadyLocked(e, id, binding, registration) {
		return false
	}
	binding.ready = true
	return true
}

func commandReplyCanBecomeReadyLocked(e *Engine, id string, binding *commandReplyBinding, registration *commandRegistration) bool {
	return commandReplies.m[e][id] == binding && commandReplies.registering[e][id] == registration && !binding.revoked && !registration.revoked
}

// cleanupRevokedRegistration settles a row after its process-local reply capability was
// revoked. Use a bounded context because the caller's context may have been cancelled after
// invalidation linearized but before its durable update completed.
func (e *Engine) cleanupRevokedRegistration(id string) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	_ = e.invalidateCommand(ctx, id, domain.ApprovalInvalidated)
}

func containsSuppliedSecret(text string, secretEnv []string) bool {
	for _, entry := range secretEnv {
		_, secret, ok := strings.Cut(entry, "=")
		if ok && secret != "" && strings.Contains(text, secret) {
			return true
		}
	}
	return false
}

// safeDisplay rejects text that can change how a literal command is presented in the UI.
// Integration must redact secrets before calling this guard; a failed check makes the request ineligible.
func safeDisplay(s string, max int) bool {
	if s == "" || len(s) > max {
		return false
	}
	for _, r := range s {
		if unicode.IsControl(r) || r == 0x061c || r == 0x200e || r == 0x200f || (r >= 0x202a && r <= 0x202e) || (r >= 0x2066 && r <= 0x2069) {
			return false
		}
	}
	return true
}

// safeCommandDisplay admits only unquoted, shell-free ASCII argv text. Commands with
// quoting, expansion, redirection, or escaped tokens cannot be faithfully summarized.
func safeCommandDisplay(s string, max int) bool {
	if !safeDisplay(s, max) {
		return false
	}
	for _, r := range s {
		if !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || strings.ContainsRune(" _./:=+@%,-", r)) {
			return false
		}
	}
	return true
}

// eligibleCommandDisplay allows a small set of commands whose display is literal and useful.
// Arbitrary shell syntax and command forms fail closed until an integration can prove argv.
func eligibleCommandDisplay(s string) bool {
	// Match whole source-defined literals only. Even a harmless-looking argument
	// can contain a credential or change the operation shown to the owner.
	return s == "echo onett-approval-check"
}

func safeWorkingDirectory(s string) bool {
	// Until integration supplies a cwd derived from trusted run metadata, only
	// this source-defined fixture directory has an affirmative safe display.
	return s == "/repo"
}

func safeWord(s string) bool {
	if s == "" {
		return false
	}
	for _, r := range s {
		if !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || strings.ContainsRune("_.-", r)) {
			return false
		}
	}
	return true
}

// DecideCommandApproval claims a live request durably before performing its one reply write.
func (e *Engine) decideCommandApproval(ctx context.Context, id, decision, actor string) (domain.Approval, error) {
	if decision != "approve" && decision != "decline" {
		return domain.Approval{}, fmt.Errorf("%w: decision must be approve or decline", api.ErrInvalid)
	}
	current, err := e.d.Store.GetApproval(ctx, id)
	if err != nil {
		return domain.Approval{}, err
	}
	if current.Kind != "command" {
		return domain.Approval{}, fmt.Errorf("%w: wrong approval kind", store.ErrNotFound)
	}
	binding := commandReply(e, id)
	if binding == nil {
		return domain.Approval{}, fmt.Errorf("%w: command request is no longer live", api.ErrConflict)
	}
	binding.mu.Lock()
	defer binding.mu.Unlock()
	commandReplies.Lock()
	if binding.revoked || !binding.ready {
		commandReplies.Unlock()
		return domain.Approval{}, fmt.Errorf("%w: command request is no longer live", api.ErrConflict)
	}
	expired := false
	claimed, err := e.d.Store.UpdateApproval(ctx, id, func(a *domain.Approval) error {
		if a.Kind != "command" {
			return fmt.Errorf("%w: wrong approval kind", store.ErrNotFound)
		}
		if a.Status != domain.ApprovalPending {
			return fmt.Errorf("%w: command approval is %s", api.ErrConflict, a.Status)
		}
		now := e.d.Now()
		if a.ExpiresAt == nil || !now.Before(*a.ExpiresAt) {
			a.Status = domain.ApprovalExpired
			a.DecidedAt = &now
			a.DecidedBy = actor
			expired = true
			return nil
		}
		a.Status = domain.ApprovalDeciding
		a.DecidedAt = &now
		a.DecidedBy = actor
		return nil
	})
	if err == nil {
		binding.ready = false
	}
	commandReplies.Unlock()
	if err != nil {
		return domain.Approval{}, err
	}
	if expired {
		deleteCommandReply(e, id)
		writeCtx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		_ = binding.reply.Reply(writeCtx, false)
		cancel()
		e.emitCommandApprovalSettled(claimed, "Command approval expired")
		return claimed, fmt.Errorf("%w: command approval expired", api.ErrConflict)
	}
	writeCtx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	writeErr := binding.reply.Reply(writeCtx, decision == "approve")
	status := domain.ApprovalRejected
	if decision == "approve" {
		status = domain.ApprovalApproved
	}
	if writeErr != nil {
		status = domain.ApprovalInvalidated
	}
	settleCtx, settleCancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer settleCancel()
	settled, err := e.d.Store.UpdateApproval(settleCtx, id, func(a *domain.Approval) error {
		if a.Status != domain.ApprovalDeciding {
			return fmt.Errorf("%w: command claim changed", api.ErrConflict)
		}
		a.Status = status
		return nil
	})
	deleteCommandReply(e, id)
	if err != nil {
		return domain.Approval{}, fmt.Errorf("settle command approval: %w", err)
	}
	e.emitCommandApprovalSettled(settled, "Command approval settled")
	if writeErr != nil {
		return settled, fmt.Errorf("command reply outcome uncertain: %w", writeErr)
	}
	return settled, nil
}

// InvalidateCommandApproval closes a request when its owning turn or process stops.
func (e *Engine) InvalidateCommandApproval(ctx context.Context, id string) error {
	return e.invalidateCommand(ctx, id, domain.ApprovalInvalidated)
}

// ExpireCommandApprovals settles overdue requests and best-effort declines their live transport.
func (e *Engine) ExpireCommandApprovals(ctx context.Context) error {
	rows, err := e.d.Store.ListApprovals(ctx, domain.ApprovalPending)
	if err != nil {
		return err
	}
	for _, a := range rows {
		if a.Kind != "command" || a.ExpiresAt == nil || e.d.Now().Before(*a.ExpiresAt) {
			continue
		}
		b, registering := commandReplyState(e, a.ID)
		// A pending row may be visible after insertion but before registration publishes
		// its process-local capability. It is not eligible for expiry until that binding
		// exists; startup recovery handles rows left without one after a crash.
		if b == nil {
			if registering {
				continue
			}
			won := false
			updated, updateErr := e.d.Store.UpdateApproval(ctx, a.ID, func(x *domain.Approval) error {
				if x.Status == domain.ApprovalPending {
					now := e.d.Now()
					x.Status, x.DecidedAt, won = domain.ApprovalExpired, &now, true
				}
				return nil
			})
			if updateErr != nil {
				return updateErr
			}
			if won {
				e.emitCommandApprovalSettled(updated, "Command approval expired")
			}
			continue
		}
		b.mu.Lock()
		commandReplies.Lock()
		if b.revoked || !b.ready {
			commandReplies.Unlock()
			b.mu.Unlock()
			continue
		}
		won := false
		updated, updateErr := e.d.Store.UpdateApproval(ctx, a.ID, func(x *domain.Approval) error {
			if x.Status != domain.ApprovalPending {
				return nil
			}
			now := e.d.Now()
			x.Status = domain.ApprovalExpired
			x.DecidedAt = &now
			won = true
			return nil
		})
		if updateErr == nil && won {
			b.ready = false
			b.revoked = true
			delete(commandReplies.m[e], a.ID)
		}
		commandReplies.Unlock()
		if updateErr == nil && won {
			writeCtx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
			_ = b.reply.Reply(writeCtx, false)
			cancel()
		}
		b.mu.Unlock()
		if updateErr != nil {
			return updateErr
		}
		if updateErr == nil && won {
			e.emitCommandApprovalSettled(updated, "Command approval expired")
		}
	}
	return nil
}

func (e *Engine) invalidateCommand(ctx context.Context, id string, status domain.ApprovalStatus) error {
	// Revoke the process-local capability before touching storage. A failed update must not
	// leave a live reply handle that can be used after the integration has invalidated it.
	commandReplies.Lock()
	b := revokeCommandReplyLocked(e, id)
	commandReplies.Unlock()
	if b != nil {
		b.mu.Lock()
		defer b.mu.Unlock()
		deleteCommandReply(e, id)
	}
	won := false
	updated, err := e.d.Store.UpdateApproval(ctx, id, func(a *domain.Approval) error {
		if a.Kind != "command" {
			return fmt.Errorf("%w: wrong approval kind", store.ErrNotFound)
		}
		if a.Status != domain.ApprovalPending && a.Status != domain.ApprovalDeciding {
			return nil
		}
		now := e.d.Now()
		a.Status = status
		a.DecidedAt = &now
		won = true
		return nil
	})
	if err != nil {
		return err
	}
	if won {
		e.emitCommandApprovalSettled(updated, "Command approval settled")
	}
	return nil
}

// revokeCommandReplyLocked is the process-local half of invalidation. commandReplies must
// be locked by the caller so registration cannot publish readiness after revocation.
func revokeCommandReplyLocked(e *Engine, id string) *commandReplyBinding {
	if registration := commandReplies.registering[e][id]; registration != nil && !registration.revoked {
		registration.revoked = true
		close(registration.revokedCh)
	}
	b := commandReplies.m[e][id]
	if b != nil {
		b.revoked = true
	}
	return b
}

// emitCommandApprovalSettled keeps a committed terminal event independent of an HTTP
// request or run context that may have been cancelled after the store update.
func (e *Engine) emitCommandApprovalSettled(a domain.Approval, message string) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	e.d.Bus.Emit(ctx, domain.EvApprovalDecided, a.Project, a.TaskID, a.RunID, message, a)
}

func commandReply(e *Engine, id string) *commandReplyBinding {
	commandReplies.Lock()
	defer commandReplies.Unlock()
	return commandReplies.m[e][id]
}

func commandReplyState(e *Engine, id string) (*commandReplyBinding, bool) {
	commandReplies.Lock()
	defer commandReplies.Unlock()
	return commandReplies.m[e][id], commandReplies.registering[e][id] != nil
}

func deleteCommandReply(e *Engine, id string) {
	commandReplies.Lock()
	defer commandReplies.Unlock()
	delete(commandReplies.m[e], id)
}

// RecoverCommandApprovals fails closed on rows whose process-local reply handles disappeared.
func (e *Engine) RecoverCommandApprovals(ctx context.Context) error {
	rows, err := e.d.Store.ListApprovals(ctx, "")
	if err != nil {
		return err
	}
	for _, a := range rows {
		if a.Kind == "command" && (a.Status == domain.ApprovalPending || a.Status == domain.ApprovalDeciding) {
			if err := e.invalidateCommand(ctx, a.ID, domain.ApprovalInvalidated); err != nil {
				return err
			}
		}
	}
	return nil
}
