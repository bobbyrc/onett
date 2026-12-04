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
	unavailable map[*Engine]map[string]bool
	settled     map[*Engine]map[string]domain.ApprovalStatus
}{m: make(map[*Engine]map[string]*commandReplyBinding), registering: make(map[*Engine]map[string]*commandRegistration), unavailable: make(map[*Engine]map[string]bool), settled: make(map[*Engine]map[string]domain.ApprovalStatus)}

// CommandApprovalVisible reports whether a command row may be exposed as pending. A failed
// terminal write leaves the durable row untouched, so keep it hidden until reconciliation.
func (e *Engine) CommandApprovalVisible(id string, fetchedStatus domain.ApprovalStatus) bool {
	commandReplies.Lock()
	defer commandReplies.Unlock()
	// A caller can hold a pending snapshot fetched before a concurrent settlement.
	// Remembering the observed terminal status prevents clearing the temporary hide
	// marker from making that stale snapshot visible again.
	if settled := commandReplies.settled[e][id]; settled != "" && fetchedStatus == domain.ApprovalPending {
		return false
	}
	return !commandReplies.unavailable[e][id]
}

func rememberCommandApprovalStatus(e *Engine, a domain.Approval) {
	commandReplies.Lock()
	defer commandReplies.Unlock()
	if commandReplies.settled[e] == nil {
		commandReplies.settled[e] = make(map[string]domain.ApprovalStatus)
	}
	commandReplies.settled[e][a.ID] = a.Status
}

func setCommandApprovalUnavailable(e *Engine, id string, unavailable bool) {
	commandReplies.Lock()
	defer commandReplies.Unlock()
	if unavailable {
		if commandReplies.unavailable[e] == nil {
			commandReplies.unavailable[e] = make(map[string]bool)
		}
		commandReplies.unavailable[e][id] = true
	} else {
		delete(commandReplies.unavailable[e], id)
	}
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
	// Lock before making the binding visible. Invalidation can find it as soon as
	// it enters the map, so publishing first would leave a gap where invalidation
	// could finish before registration starts protecting the pending event.
	binding := &commandReplyBinding{reply: reply}
	binding.mu.Lock()
	if commandReplies.m[e] == nil {
		commandReplies.m[e] = make(map[string]*commandReplyBinding)
	}
	commandReplies.m[e][created.ID] = binding
	commandReplies.Unlock()
	// Keep invalidation behind requested-event publication so a terminal event cannot
	// overtake a stale pending snapshot in the event stream.
	data, _ := json.Marshal(created)
	if _, err := e.d.Bus.Publish(ctx, domain.Event{Type: domain.EvCommandApprovalRequested, Project: created.Project, TaskID: created.TaskID, RunID: created.RunID, Message: "Command approval requested", Data: data}); err != nil {
		binding.mu.Unlock()
		e.cleanupRevokedRegistration(created.ID)
		return domain.Approval{}, fmt.Errorf("publish command approval: %w", err)
	}
	commandReplies.Lock()
	if binding.revoked || registration.revoked {
		commandReplies.Unlock()
		binding.mu.Unlock()
		e.cleanupRevokedRegistration(created.ID)
		return domain.Approval{}, fmt.Errorf("%w: command request was invalidated during registration", api.ErrConflict)
	}
	// Readiness and revocation share the same boundary: whichever acquires the
	// registry lock first determines whether this request ever becomes claimable.
	binding.ready = true
	commandReplies.Unlock()
	binding.mu.Unlock()
	return created, nil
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
	if binding.revoked || !binding.ready {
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
	rememberCommandApprovalStatus(e, settled)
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
				rememberCommandApprovalStatus(e, updated)
				setCommandApprovalUnavailable(e, a.ID, false)
				e.emitCommandApprovalSettled(updated, "Command approval expired")
			} else {
				setCommandApprovalUnavailable(e, a.ID, false)
			}
			continue
		}
		b.mu.Lock()
		if b.revoked || !b.ready {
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
			b.revoked = true
			deleteCommandReply(e, a.ID)
			writeCtx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
			_ = b.reply.Reply(writeCtx, false)
			cancel()
		}
		b.mu.Unlock()
		if updateErr != nil {
			return updateErr
		}
		if updateErr == nil && won {
			rememberCommandApprovalStatus(e, updated)
			e.emitCommandApprovalSettled(updated, "Command approval expired")
		}
	}
	return nil
}

func (e *Engine) invalidateCommand(ctx context.Context, id string, status domain.ApprovalStatus) error {
	// Revoke the process-local capability before touching storage. A failed update must not
	// leave a live reply handle that can be used after the integration has invalidated it.
	commandReplies.Lock()
	if commandReplies.unavailable[e] == nil {
		commandReplies.unavailable[e] = make(map[string]bool)
	}
	commandReplies.unavailable[e][id] = true
	if registration := commandReplies.registering[e][id]; registration != nil {
		if !registration.revoked {
			registration.revoked = true
			close(registration.revokedCh)
		}
	}
	b := commandReplies.m[e][id]
	commandReplies.Unlock()
	if b != nil {
		b.mu.Lock()
		defer b.mu.Unlock()
		b.revoked = true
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
		rememberCommandApprovalStatus(e, updated)
		setCommandApprovalUnavailable(e, id, false)
		e.emitCommandApprovalSettled(updated, "Command approval settled")
	} else {
		setCommandApprovalUnavailable(e, id, false)
	}
	return nil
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
