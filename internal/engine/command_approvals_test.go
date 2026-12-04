package engine

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/bobbyrc/onett/internal/api"
	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/store"
)

type fakeCommandReply struct {
	calls atomic.Int32
	err   error
}

type blockingCommandReply struct {
	entered chan struct{}
	release chan struct{}
	calls   atomic.Int32
}

func (f *blockingCommandReply) Reply(ctx context.Context, _ bool) error {
	f.calls.Add(1)
	close(f.entered)
	select {
	case <-f.release:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (f *fakeCommandReply) Reply(_ context.Context, _ bool) error { f.calls.Add(1); return f.err }

func TestCommandApprovalClaimsOneLiveReply(t *testing.T) {
	env := lpNewEngine(t, lpDoc(t, lpPath(t), "", ""))
	reply := &fakeCommandReply{}
	a, err := env.e.RegisterCommandApproval(env.ctx, domain.Approval{
		Project: "demo", RunID: "run-1", Kind: "command", Title: "Run command",
		Command: "go test ./...", CWD: "/repo", Reason: "agent requested permission",
	}, reply, nil)
	if err != nil {
		t.Fatal(err)
	}
	if got, err := env.e.DecideApproval(env.ctx, a.ID, true, ""); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("generic decision = %v (%+v), want not found", err, got)
	}
	decided, err := env.e.DecideCommandApproval(env.ctx, a.ID, "approve", "owner:alice")
	if err != nil {
		t.Fatal(err)
	}
	if decided.Status != domain.ApprovalApproved || decided.DecidedBy != "owner:alice" || reply.calls.Load() != 1 {
		t.Fatalf("decision = %+v, reply calls %d", decided, reply.calls.Load())
	}
	if _, err := env.e.DecideCommandApproval(env.ctx, a.ID, "approve", "owner:alice"); !errors.Is(err, api.ErrConflict) {
		t.Fatalf("second decision error = %v, want conflict", err)
	}
}

func TestCommandApprovalRefusesRedactedCommandAndCWD(t *testing.T) {
	for _, approval := range []domain.Approval{
		{Project: "demo", RunID: "r", Kind: "command", Title: "cmd", Command: "echo knownsecret123", CWD: "/repo"},
		{Project: "demo", RunID: "r", Kind: "command", Title: "cmd", Command: "echo hi", CWD: "/repo/knownsecret123"},
	} {
		env := lpNewEngine(t, lpDoc(t, lpPath(t), "", ""))
		_, err := env.e.RegisterCommandApproval(env.ctx, approval, &fakeCommandReply{}, []string{"ACCESS_TOKEN=knownsecret123"})
		if !errors.Is(err, api.ErrInvalid) {
			t.Fatalf("redacted display registration error = %v, want invalid", err)
		}
	}
}

func TestCommandApprovalRejectsCredentialLiteral(t *testing.T) {
	env := lpNewEngine(t, lpDoc(t, lpPath(t), "", ""))
	_, err := env.e.RegisterCommandApproval(env.ctx, domain.Approval{Project: "demo", RunID: "r", Kind: "command", Title: "cmd", Command: "curl -H 'Authorization: Bearer abcdefghijklmnop' https://example.test", CWD: "/repo"}, &fakeCommandReply{}, nil)
	if !errors.Is(err, api.ErrInvalid) {
		t.Fatalf("credential-bearing command error = %v, want invalid", err)
	}
}

func TestCommandApprovalConcurrentDecisionsWriteOnce(t *testing.T) {
	env := lpNewEngine(t, lpDoc(t, lpPath(t), "", ""))
	reply := &blockingCommandReply{entered: make(chan struct{}), release: make(chan struct{})}
	a, err := env.e.RegisterCommandApproval(env.ctx, domain.Approval{Project: "demo", RunID: "r", Kind: "command", Title: "cmd", Command: "echo hi", CWD: "/repo"}, reply, nil)
	if err != nil {
		t.Fatal(err)
	}
	firstDone := make(chan error, 1)
	go func() {
		_, err := env.e.DecideCommandApproval(env.ctx, a.ID, "approve", "owner:alice")
		firstDone <- err
	}()
	<-reply.entered
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		_, err := env.e.DecideCommandApproval(env.ctx, a.ID, "decline", "owner:bob")
		if !errors.Is(err, api.ErrConflict) {
			t.Errorf("second decision error = %v, want conflict", err)
		}
	}()
	close(reply.release)
	if err := <-firstDone; err != nil {
		t.Fatal(err)
	}
	wg.Wait()
	if got := reply.calls.Load(); got != 1 {
		t.Fatalf("reply calls = %d, want one", got)
	}
}

func TestCommandApprovalExpiryAndUncertainDeliveryFailClosed(t *testing.T) {
	env := lpNewEngine(t, lpDoc(t, lpPath(t), "", ""))
	expires := env.e.d.Now().Add(time.Minute)
	reply := &fakeCommandReply{err: errors.New("write outcome unknown")}
	a, err := env.e.RegisterCommandApproval(env.ctx, domain.Approval{Project: "demo", RunID: "r", Kind: "command", Title: "cmd", Command: "echo hi", CWD: "/repo", ExpiresAt: &expires}, reply, nil)
	if err != nil {
		t.Fatal(err)
	}
	got, err := env.e.DecideCommandApproval(env.ctx, a.ID, "decline", "owner:alice")
	if err == nil || got.Status != domain.ApprovalInvalidated || reply.calls.Load() != 1 {
		t.Fatalf("uncertain decision = %+v, %v; calls %d", got, err, reply.calls.Load())
	}

	expires = env.e.d.Now().Add(time.Minute)
	live := &fakeCommandReply{}
	b, err := env.e.RegisterCommandApproval(env.ctx, domain.Approval{Project: "demo", RunID: "r", Kind: "command", Title: "cmd", Command: "echo hi", CWD: "/repo", ExpiresAt: &expires}, live, nil)
	if err != nil {
		t.Fatal(err)
	}
	env.now = expires
	if got, err := env.e.DecideCommandApproval(env.ctx, b.ID, "approve", "owner:alice"); err == nil || got.Status != domain.ApprovalExpired {
		t.Fatalf("expired decision = %+v, %v", got, err)
	}
	if live.calls.Load() != 1 {
		t.Fatalf("expired request best-effort decline calls = %d, want 1", live.calls.Load())
	}
}

func TestCommandApprovalRevokesReplyWhenInvalidationStoreUpdateFails(t *testing.T) {
	env := lpNewEngine(t, lpDoc(t, lpPath(t), "", ""))
	reply := &fakeCommandReply{}
	expires := env.e.d.Now().Add(time.Minute)
	a, err := env.e.RegisterCommandApproval(env.ctx, domain.Approval{Project: "demo", RunID: "r", Kind: "command", Title: "cmd", Command: "echo hi", CWD: "/repo", ExpiresAt: &expires}, reply, nil)
	if err != nil {
		t.Fatal(err)
	}
	canceled, cancel := context.WithCancel(env.ctx)
	cancel()
	if err := env.e.InvalidateCommandApproval(canceled, a.ID); err == nil {
		t.Fatal("invalidation with a canceled context unexpectedly succeeded")
	}
	if _, err := env.e.DecideCommandApproval(env.ctx, a.ID, "approve", "owner:alice"); !errors.Is(err, api.ErrConflict) {
		t.Fatalf("decision after failed invalidation = %v, want conflict", err)
	}
	if got := reply.calls.Load(); got != 0 {
		t.Fatalf("reply calls = %d, want zero", got)
	}
	env.now = expires
	if err := env.e.ExpireCommandApprovals(env.ctx); err != nil {
		t.Fatal(err)
	}
	if got := reply.calls.Load(); got != 0 {
		t.Fatalf("expiry after failed invalidation wrote reply %d times, want zero", got)
	}
}

func TestCommandApprovalExpiryPassAndRecoveryInvalidateRows(t *testing.T) {
	env := lpNewEngine(t, lpDoc(t, lpPath(t), "", ""))
	expires := env.e.d.Now().Add(time.Minute)
	reply := &fakeCommandReply{}
	a, err := env.e.RegisterCommandApproval(env.ctx, domain.Approval{Project: "demo", RunID: "r", Kind: "command", Title: "cmd", Command: "echo hi", CWD: "/repo", ExpiresAt: &expires}, reply, nil)
	if err != nil {
		t.Fatal(err)
	}
	env.now = expires
	if err := env.e.ExpireCommandApprovals(env.ctx); err != nil {
		t.Fatal(err)
	}
	got, err := env.st.GetApproval(env.ctx, a.ID)
	if err != nil || got.Status != domain.ApprovalExpired || reply.calls.Load() != 1 {
		t.Fatalf("expiry row = %+v, %v; calls %d", got, err, reply.calls.Load())
	}

	b, err := env.st.CreateApproval(env.ctx, domain.Approval{Project: "demo", RunID: "old-run", Kind: "command", Title: "old", Command: "echo old", CWD: "/repo", Status: domain.ApprovalDeciding})
	if err != nil {
		t.Fatal(err)
	}
	if err := env.e.RecoverCommandApprovals(env.ctx); err != nil {
		t.Fatal(err)
	}
	got, err = env.st.GetApproval(env.ctx, b.ID)
	if err != nil || got.Status != domain.ApprovalInvalidated {
		t.Fatalf("recovered row = %+v, %v", got, err)
	}
}
