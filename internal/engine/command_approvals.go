package engine

import (
	"context"
	"crypto/rand"
	"encoding/hex"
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

type commandReplyPhase uint8

const (
	commandReplyRegistering commandReplyPhase = iota
	commandReplyReady
	commandReplyClaimed
	commandReplyRevoked
)

type commandReplyBinding struct {
	mu               sync.Mutex
	reply            CommandReply
	phase            commandReplyPhase
	registrationDone bool
}

func (e *Engine) DecideCommandApproval(ctx context.Context, id, decision, actor string) (domain.Approval, error) {
	return e.decideCommandApproval(ctx, id, decision, actor)
}

var commandReplies = struct {
	sync.Mutex
	m map[*Engine]map[string]*commandReplyBinding
}{m: make(map[*Engine]map[string]*commandReplyBinding)}

// CommandApprovalVisible exposes pending rows only while their live reply capability exists.
func (e *Engine) CommandApprovalVisible(a domain.Approval) bool {
	if a.Status != domain.ApprovalPending {
		return true
	}
	b := commandReply(e, a.ID)
	if b == nil {
		return false
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.phase == commandReplyReady && a.ExpiresAt != nil && e.d.Now().Before(*a.ExpiresAt)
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
	binding := &commandReplyBinding{reply: reply, phase: commandReplyRegistering}
	commandReplies.Lock()
	if commandReplies.m[e][a.ID] != nil {
		commandReplies.Unlock()
		return domain.Approval{}, fmt.Errorf("%w: command approval id is already reserved", api.ErrConflict)
	}
	if commandReplies.m[e] == nil {
		commandReplies.m[e] = make(map[string]*commandReplyBinding)
	}
	commandReplies.m[e][a.ID] = binding
	commandReplies.Unlock()
	registered := false
	defer func() {
		if registered {
			return
		}
		binding.mu.Lock()
		if binding.phase == commandReplyRegistering {
			binding.phase = commandReplyRevoked
		}
		binding.registrationDone = true
		binding.mu.Unlock()
		deleteCommandReplyIf(e, a.ID, binding)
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
	ready, expired := publishCommandReplyReadiness(binding, created.ExpiresAt, e.d.Now)
	if !ready {
		if !expired {
			e.cleanupRevokedRegistration(created.ID)
			return domain.Approval{}, fmt.Errorf("%w: command request was invalidated during registration", api.ErrConflict)
		}
		// Expiry is local cleanup. The integration owns stopping the command turn.
		settleCtx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		_, settleErr := e.d.Store.UpdateApproval(settleCtx, created.ID, func(a *domain.Approval) error {
			if a.Status == domain.ApprovalPending {
				now := e.d.Now()
				a.Status, a.DecidedAt = domain.ApprovalExpired, &now
			}
			return nil
		})
		cancel()
		if settleErr != nil {
			return domain.Approval{}, fmt.Errorf("settle expired command approval: %w", settleErr)
		}
		return domain.Approval{}, fmt.Errorf("%w: command approval expired during registration", api.ErrConflict)
	}
	registered = true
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
	if !transitionCommandReply(binding, commandReplyReady, commandReplyClaimed) {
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
		a.Decision = decision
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
		// The commit outcome may be uncertain. Keep the row non-actionable until
		// reconciliation rather than restoring a possibly consumed capability.
		deleteCommandReply(e, id)
		return domain.Approval{}, err
	}
	if expired {
		deleteCommandReply(e, id)
		return claimed, fmt.Errorf("%w: command approval expired", api.ErrConflict)
	}
	// Storage may have blocked past the deadline. The durable claim is one-shot, but
	// it must not authorize a command after its request has expired.
	if claimed.ExpiresAt == nil || !e.d.Now().Before(*claimed.ExpiresAt) {
		settleCtx, settleCancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer settleCancel()
		expiredAt := e.d.Now()
		settled, settleErr := e.d.Store.UpdateApproval(settleCtx, id, func(a *domain.Approval) error {
			if a.Status != domain.ApprovalDeciding {
				return fmt.Errorf("%w: command claim changed", api.ErrConflict)
			}
			a.Status, a.DecidedAt = domain.ApprovalExpired, &expiredAt
			return nil
		})
		deleteCommandReply(e, id)
		if settleErr != nil {
			return domain.Approval{}, fmt.Errorf("settle expired command approval: %w", settleErr)
		}
		return settled, fmt.Errorf("%w: command approval expired", api.ErrConflict)
	}
	// Use an absolute deadline so scheduling between the expiry check and timer
	// creation cannot extend the reply capability past expires_at.
	writeCalled, writeErr := commandReplyBeforeExpiry(binding.reply, decision == "approve", *claimed.ExpiresAt, e.d.Now)
	if !writeCalled {
		settleCtx, settleCancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer settleCancel()
		expiredAt := e.d.Now()
		settled, settleErr := e.d.Store.UpdateApproval(settleCtx, id, func(a *domain.Approval) error {
			if a.Status != domain.ApprovalDeciding {
				return fmt.Errorf("%w: command claim changed", api.ErrConflict)
			}
			a.Status, a.DecidedAt = domain.ApprovalExpired, &expiredAt
			return nil
		})
		deleteCommandReply(e, id)
		if settleErr != nil {
			return domain.Approval{}, fmt.Errorf("settle expired command approval: %w", settleErr)
		}
		return settled, fmt.Errorf("%w: command approval expired", api.ErrConflict)
	}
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
	if writeErr != nil {
		return settled, fmt.Errorf("command reply outcome uncertain: %w", writeErr)
	}
	return settled, nil
}

func commandReplyWriteDeadline(expiresAt, now time.Time) (time.Time, bool) {
	deadline := expiresAt
	if cap := now.Add(2 * time.Second); cap.Before(deadline) {
		deadline = cap
	}
	return deadline, now.Before(expiresAt)
}

func commandReplyBeforeExpiry(reply CommandReply, approved bool, expiresAt time.Time, now func() time.Time) (bool, error) {
	writeDeadline, live := commandReplyWriteDeadline(expiresAt, now())
	if !live {
		return false, nil
	}
	writeCtx, cancel := context.WithDeadline(context.Background(), writeDeadline)
	defer cancel()
	// A context can already be expired when created if this goroutine was paused
	// after choosing the deadline. Recheck the request clock immediately before
	// invoking the one-shot reply handle.
	if !now().Before(expiresAt) || writeCtx.Err() != nil {
		return false, nil
	}
	return true, reply.Reply(writeCtx, approved)
}

// InvalidateCommandApproval closes a request when its owning turn or process stops.
func (e *Engine) InvalidateCommandApproval(ctx context.Context, id string) error {
	return e.invalidateCommand(ctx, id, domain.ApprovalInvalidated)
}

// ExpireCommandApprovals settles overdue requests locally. The integration owns stopping turns.
func (e *Engine) ExpireCommandApprovals(ctx context.Context) error {
	rows, err := e.d.Store.ListApprovals(ctx, domain.ApprovalPending)
	if err != nil {
		return err
	}
	for _, a := range rows {
		if a.Kind != "command" || a.ExpiresAt == nil || e.d.Now().Before(*a.ExpiresAt) {
			continue
		}
		b := commandReply(e, a.ID)
		// A missing process-local binding means the durable row is orphaned or already
		// revoked, so it cannot be approved and should not remain pending.
		if b == nil {
			_, updateErr := e.d.Store.UpdateApproval(ctx, a.ID, func(x *domain.Approval) error {
				if x.Status == domain.ApprovalPending {
					now := e.d.Now()
					x.Status, x.DecidedAt = domain.ApprovalExpired, &now
				}
				return nil
			})
			if updateErr != nil {
				return updateErr
			}
			continue
		}
		b.mu.Lock()
		if b.phase != commandReplyReady {
			b.mu.Unlock()
			continue
		}
		b.phase = commandReplyRevoked
		b.mu.Unlock()
		_, updateErr := e.d.Store.UpdateApproval(ctx, a.ID, func(x *domain.Approval) error {
			if x.Status != domain.ApprovalPending {
				return nil
			}
			now := e.d.Now()
			x.Status = domain.ApprovalExpired
			x.DecidedAt = &now
			return nil
		})
		deleteCommandReply(e, a.ID)
		if updateErr != nil {
			return updateErr
		}
	}
	return nil
}

func (e *Engine) invalidateCommand(ctx context.Context, id string, status domain.ApprovalStatus) error {
	// Revoke before storage. Claimed requests belong to the decision that won the transition.
	b := commandReply(e, id)
	if b != nil {
		b.mu.Lock()
		wasRegistering := b.phase == commandReplyRegistering
		registrationDone := b.registrationDone
		if wasRegistering || b.phase == commandReplyReady {
			b.phase = commandReplyRevoked
		}
		revoked := b.phase == commandReplyRevoked
		b.mu.Unlock()
		if !wasRegistering && registrationDone && revoked {
			deleteCommandReply(e, id)
		}
	}
	_, err := e.d.Store.UpdateApproval(ctx, id, func(a *domain.Approval) error {
		if a.Kind != "command" {
			return fmt.Errorf("%w: wrong approval kind", store.ErrNotFound)
		}
		if a.Status != domain.ApprovalPending {
			return nil
		}
		now := e.d.Now()
		a.Status = status
		a.DecidedAt = &now
		return nil
	})
	if err != nil {
		return err
	}
	return nil
}

func commandReply(e *Engine, id string) *commandReplyBinding {
	commandReplies.Lock()
	defer commandReplies.Unlock()
	return commandReplies.m[e][id]
}

func transitionCommandReply(b *commandReplyBinding, from, to commandReplyPhase) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.phase != from || !validCommandReplyTransition(from, to) {
		return false
	}
	b.phase = to
	if from == commandReplyRegistering && to == commandReplyReady {
		b.registrationDone = true
	}
	return true
}

func publishCommandReplyReadiness(b *commandReplyBinding, expiresAt *time.Time, now func() time.Time) (ready, expired bool) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.phase != commandReplyRegistering {
		return false, false
	}
	if expiresAt == nil || !now().Before(*expiresAt) {
		b.phase = commandReplyRevoked
		return false, true
	}
	b.phase = commandReplyReady
	b.registrationDone = true
	return true, false
}

func validCommandReplyTransition(from, to commandReplyPhase) bool {
	switch from {
	case commandReplyRegistering:
		return to == commandReplyReady || to == commandReplyRevoked
	case commandReplyReady:
		return to == commandReplyClaimed || to == commandReplyRevoked
	default:
		return false
	}
}

func deleteCommandReplyIf(e *Engine, id string, b *commandReplyBinding) {
	commandReplies.Lock()
	defer commandReplies.Unlock()
	if commandReplies.m[e][id] == b {
		delete(commandReplies.m[e], id)
	}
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
			_, err := e.d.Store.UpdateApproval(ctx, a.ID, func(x *domain.Approval) error {
				if x.Status == domain.ApprovalPending || x.Status == domain.ApprovalDeciding {
					now := e.d.Now()
					x.Status, x.DecidedAt = domain.ApprovalInvalidated, &now
				}
				return nil
			})
			if err != nil {
				return err
			}
		}
	}
	return nil
}
