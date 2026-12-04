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
	"github.com/bobbyrc/onett/internal/events"
	"github.com/bobbyrc/onett/internal/store"
)

type fakeCommandReply struct {
	calls    atomic.Int32
	err      error
	called   chan struct{}
	mu       sync.Mutex
	approved []bool
}

type blockingCommandReply struct {
	entered chan struct{}
	release chan struct{}
	calls   atomic.Int32
	mu      sync.Mutex
	values  []bool
}

type cancelingCommandReply struct {
	cancel context.CancelFunc
	calls  atomic.Int32
	values []bool
}

func (f *cancelingCommandReply) Reply(_ context.Context, approved bool) error {
	f.calls.Add(1)
	f.values = append(f.values, approved)
	f.cancel()
	return nil
}

func (f *blockingCommandReply) Reply(ctx context.Context, approved bool) error {
	f.calls.Add(1)
	f.mu.Lock()
	f.values = append(f.values, approved)
	f.mu.Unlock()
	close(f.entered)
	select {
	case <-f.release:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (f *fakeCommandReply) Reply(_ context.Context, approved bool) error {
	f.calls.Add(1)
	f.mu.Lock()
	f.approved = append(f.approved, approved)
	f.mu.Unlock()
	if f.called != nil {
		close(f.called)
	}
	return f.err
}

func TestCommandApprovalClaimsOneLiveReply(t *testing.T) {
	env := lpNewEngine(t, lpDoc(t, lpPath(t), "", ""))
	reply := &fakeCommandReply{}
	a, err := env.e.RegisterCommandApproval(env.ctx, domain.Approval{
		Project: "demo", RunID: "run-1", Kind: "command", Title: "Run command",
		Command: "echo onett-approval-check", CWD: "/repo", Reason: "agent requested permission",
	}, reply, nil)
	if err != nil {
		t.Fatal(err)
	}
	if a.Title != "Approve command" || a.Reason != "The command requires owner approval." {
		t.Fatalf("stored display text = title %q, reason %q; want fixed broker text", a.Title, a.Reason)
	}
	events, err := env.st.ListEvents(env.ctx, store.EventFilter{FromStart: true, Limit: 100})
	if err != nil || len(events) != 1 || events[0].Type != domain.EvCommandApprovalRequested || len(events[0].Data) != 0 {
		t.Fatalf("request event = %+v, %v; want a status-free refresh hint", events, err)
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
	if env.e.CommandApprovalVisible(a) {
		t.Fatal("consumed command approval remains visible through a stale pending snapshot")
	}
	if len(reply.approved) != 1 || !reply.approved[0] {
		t.Fatalf("reply decisions = %v, want [approve]", reply.approved)
	}
	if _, err := env.e.DecideCommandApproval(env.ctx, a.ID, "approve", "owner:alice"); !errors.Is(err, api.ErrConflict) {
		t.Fatalf("second decision error = %v, want conflict", err)
	}
}

func TestCommandApprovalRefusesRedactedCommandAndCWD(t *testing.T) {
	for _, approval := range []domain.Approval{
		{Project: "demo", RunID: "r", Kind: "command", Title: "cmd", Command: "echo knownsecret123", CWD: "/repo"},
		{Project: "demo", RunID: "r", Kind: "command", Title: "cmd", Command: "echo onett-approval-check", CWD: "/repo/knownsecret123"},
	} {
		env := lpNewEngine(t, lpDoc(t, lpPath(t), "", ""))
		_, err := env.e.RegisterCommandApproval(env.ctx, approval, &fakeCommandReply{}, []string{"ACCESS_TOKEN=knownsecret123"})
		if !errors.Is(err, api.ErrInvalid) {
			t.Fatalf("redacted display registration error = %v, want invalid", err)
		}
	}
	for _, command := range []string{
		`curl '-'uadmin:synthetic https://example.test`,
		`curl --'-user'=admin:synthetic https://example.test`,
		`curl "--user"=admin:synthetic https://example.test`,
		`curl -u'admin:synthetic' https://example.test`,
	} {
		env := lpNewEngine(t, lpDoc(t, lpPath(t), "", ""))
		_, err := env.e.RegisterCommandApproval(env.ctx, domain.Approval{Project: "demo", RunID: "r", Kind: "command", Title: "cmd", Command: command, CWD: "/repo"}, &fakeCommandReply{}, nil)
		if !errors.Is(err, api.ErrInvalid) {
			t.Errorf("ambiguous credential command %q error = %v, want invalid", command, err)
		}
	}
}

func TestCommandApprovalRejectsShortSuppliedSecretBeforePersistence(t *testing.T) {
	env := lpNewEngine(t, lpDoc(t, lpPath(t), "", ""))
	_, err := env.e.RegisterCommandApproval(env.ctx, domain.Approval{Project: "demo", RunID: "r", Kind: "command", Title: "cmd", Command: "echo onett-approval-check", CWD: "/repo"}, &fakeCommandReply{}, []string{"ACCESS_TOKEN=o"})
	if !errors.Is(err, api.ErrInvalid) {
		t.Fatalf("registration with short supplied secret error = %v, want invalid", err)
	}
	rows, err := env.st.ListApprovals(env.ctx, "")
	if err != nil || len(rows) != 0 {
		t.Fatalf("rows = %+v, %v; want none", rows, err)
	}
	rowsEvents, err := env.st.ListEvents(env.ctx, store.EventFilter{FromStart: true, Limit: 100})
	if err != nil || len(rowsEvents) != 0 {
		t.Fatalf("events = %+v, %v; want none", rowsEvents, err)
	}
}

type commandApprovalPublishGate struct {
	events.Bus
	published chan struct{}
	release   chan struct{}
}

func (b *commandApprovalPublishGate) Publish(ctx context.Context, event domain.Event) (domain.Event, error) {
	created, err := b.Bus.Publish(ctx, event)
	if err == nil && event.Type == domain.EvCommandApprovalRequested {
		close(b.published)
		<-b.release
	}
	return created, err
}

func (b *commandApprovalPublishGate) PublishIf(ctx context.Context, event domain.Event, eligible func() bool) (domain.Event, bool, error) {
	publisher := b.Bus.(events.ConditionalPublisher)
	created, published, err := publisher.PublishIf(ctx, event, eligible)
	if err == nil && published && event.Type == domain.EvCommandApprovalRequested {
		close(b.published)
		<-b.release
	}
	return created, published, err
}

type commandApprovalBeforePublishGate struct {
	events.Bus
	entered chan struct{}
	release chan struct{}
}

func (b *commandApprovalBeforePublishGate) Publish(ctx context.Context, event domain.Event) (domain.Event, error) {
	if event.Type == domain.EvCommandApprovalRequested {
		close(b.entered)
		<-b.release
	}
	return b.Bus.Publish(ctx, event)
}

func (b *commandApprovalBeforePublishGate) PublishIf(ctx context.Context, event domain.Event, eligible func() bool) (domain.Event, bool, error) {
	if event.Type == domain.EvCommandApprovalRequested {
		close(b.entered)
		<-b.release
	}
	publisher := b.Bus.(events.ConditionalPublisher)
	return publisher.PublishIf(ctx, event, eligible)
}

func TestCommandApprovalPublicationMakesRowVisibleBeforeInvalidation(t *testing.T) {
	env := lpNewEngine(t, lpDoc(t, lpPath(t), "", ""))
	expires := env.e.d.Now().Add(time.Minute)
	gate := &commandApprovalPublishGate{Bus: env.e.d.Bus, published: make(chan struct{}), release: make(chan struct{})}
	env.e.d.Bus = gate
	reply := &fakeCommandReply{}
	registered := make(chan error, 1)
	go func() {
		_, err := env.e.RegisterCommandApproval(env.ctx, domain.Approval{ID: "publish-race", Project: "demo", RunID: "r", Kind: "command", Title: "cmd", Command: "echo onett-approval-check", CWD: "/repo"}, reply, nil)
		registered <- err
	}()
	<-gate.published
	// A consumer may refresh while the event bus call remains stalled. The binding
	// is ready before publication, so the pending row is already discoverable.
	visible := make(chan bool, 1)
	go func() {
		visible <- env.e.CommandApprovalVisible(domain.Approval{ID: "publish-race", Status: domain.ApprovalPending, ExpiresAt: &expires})
	}()
	select {
	case got := <-visible:
		if !got {
			t.Fatal("visibility refresh missed ready approval during publication")
		}
	case <-time.After(time.Second):
		t.Fatal("visibility refresh blocked behind event publication")
	}
	eventsBeforeRelease, err := env.st.ListEvents(env.ctx, store.EventFilter{FromStart: true, Limit: 100})
	if err != nil || len(eventsBeforeRelease) != 1 || eventsBeforeRelease[0].Type != domain.EvCommandApprovalRequested {
		t.Fatalf("events before publication release = %+v, %v; want only requested", eventsBeforeRelease, err)
	}
	invalidated := make(chan error, 1)
	go func() { invalidated <- env.e.InvalidateCommandApproval(env.ctx, "publish-race") }()
	if err := <-invalidated; err != nil {
		t.Fatal(err)
	}
	if _, err := env.e.DecideCommandApproval(env.ctx, "publish-race", "approve", "owner:alice"); !errors.Is(err, api.ErrConflict) {
		t.Fatalf("decision after invalidation = %v, want conflict", err)
	}
	if reply.calls.Load() != 0 {
		t.Fatalf("reply calls before publication release = %d, want zero", reply.calls.Load())
	}
	close(gate.release)
	if err := <-registered; !errors.Is(err, api.ErrConflict) {
		t.Fatalf("registration error = %v, want conflict after invalidation", err)
	}
	ordered, err := env.st.ListEvents(env.ctx, store.EventFilter{FromStart: true, Limit: 100})
	if err != nil || len(ordered) != 2 || ordered[0].Type != domain.EvCommandApprovalRequested || ordered[1].Type != domain.EvApprovalDecided {
		t.Fatalf("events after invalidation = %+v, %v; want requested then terminal", ordered, err)
	}
}

func TestCommandApprovalReadinessTransitionSharesRevocationLock(t *testing.T) {
	env := lpNewEngine(t, lpDoc(t, lpPath(t), "", ""))
	binding := &commandReplyBinding{reply: &fakeCommandReply{}}
	registration := &commandRegistration{revokedCh: make(chan struct{})}
	commandReplies.Lock()
	commandReplies.m[env.e] = map[string]*commandReplyBinding{"readiness-transition": binding}
	commandReplies.registering[env.e] = map[string]*commandRegistration{"readiness-transition": registration}
	if !publishCommandReplyReadinessLocked(env.e, "readiness-transition", binding, registration, nil) || !binding.ready {
		commandReplies.Unlock()
		t.Fatal("live registration did not become ready")
	}
	// Force revocation at the final readiness boundary. This is the interleaving
	// that an unlock/check/write gap would allow; the transition must observe it.
	binding.ready = false
	if publishCommandReplyReadinessLocked(env.e, "readiness-transition", binding, registration, func() {
		revokeCommandReplyLocked(env.e, "readiness-transition")
	}) || binding.ready {
		commandReplies.Unlock()
		t.Fatal("registration revoked at readiness boundary became ready")
	}
	commandReplies.Unlock()
	deleteCommandReply(env.e, "readiness-transition")
}

func TestCommandApprovalExpiredWhileEventDeliveryBlockedIsNotVisibleOrActionable(t *testing.T) {
	env := lpNewEngine(t, lpDoc(t, lpPath(t), "", ""))
	expires := env.e.d.Now().Add(time.Minute)
	gate := &commandApprovalPublishGate{Bus: env.e.d.Bus, published: make(chan struct{}), release: make(chan struct{})}
	env.e.d.Bus = gate
	reply := &fakeCommandReply{}
	registered := make(chan error, 1)
	go func() {
		_, err := env.e.RegisterCommandApproval(env.ctx, domain.Approval{ID: "delayed-event-expiry", Project: "demo", RunID: "r", Kind: "command", Title: "cmd", Command: "echo onett-approval-check", CWD: "/repo", ExpiresAt: &expires}, reply, nil)
		registered <- err
	}()
	<-gate.published // The hint is persisted and fanned out; PublishIf has not returned.
	env.now = expires
	close(gate.release)
	if err := <-registered; !errors.Is(err, api.ErrConflict) {
		t.Fatalf("registration error = %v, want expired conflict", err)
	}
	row, err := env.st.GetApproval(env.ctx, "delayed-event-expiry")
	if err != nil || row.Status != domain.ApprovalExpired {
		t.Fatalf("row = %+v, %v; want expired", row, err)
	}
	if env.e.CommandApprovalVisible(domain.Approval{ID: row.ID, Status: domain.ApprovalPending, ExpiresAt: row.ExpiresAt}) {
		t.Fatal("late refresh hint exposed an expired pending snapshot")
	}
	if _, err := env.e.DecideCommandApproval(env.ctx, row.ID, "approve", "owner:alice"); !errors.Is(err, api.ErrConflict) {
		t.Fatalf("late decision error = %v, want conflict", err)
	}
	if reply.calls.Load() != 1 || len(reply.approved) != 1 || reply.approved[0] {
		t.Fatalf("replies = %v, want exactly one decline", reply.approved)
	}
	events, err := env.st.ListEvents(env.ctx, store.EventFilter{FromStart: true, Limit: 100})
	if err != nil || len(events) != 2 || events[0].Type != domain.EvCommandApprovalRequested || len(events[0].Data) != 0 || events[1].Type != domain.EvApprovalDecided {
		t.Fatalf("events = %+v, %v; want payload-free hint then terminal event", events, err)
	}
}

func TestCommandApprovalExpiresBeforePublicationWhenBusIsBlocked(t *testing.T) {
	env := lpNewEngine(t, lpDoc(t, lpPath(t), "", ""))
	expires := env.e.d.Now().Add(time.Minute)
	gate := &commandApprovalBeforePublishGate{Bus: env.e.d.Bus, entered: make(chan struct{}), release: make(chan struct{})}
	env.e.d.Bus = gate
	reply := &fakeCommandReply{}
	registered := make(chan error, 1)
	go func() {
		_, err := env.e.RegisterCommandApproval(env.ctx, domain.Approval{ID: "publish-expiry", Project: "demo", RunID: "r", Kind: "command", Title: "cmd", Command: "echo onett-approval-check", CWD: "/repo", ExpiresAt: &expires}, reply, nil)
		registered <- err
	}()
	<-gate.entered
	env.now = expires
	close(gate.release)
	if err := <-registered; !errors.Is(err, api.ErrConflict) {
		t.Fatalf("registration error = %v, want expired conflict", err)
	}
	row, err := env.st.GetApproval(env.ctx, "publish-expiry")
	if err != nil || row.Status != domain.ApprovalExpired {
		t.Fatalf("approval = %+v, %v; want expired", row, err)
	}
	if env.e.CommandApprovalVisible(domain.Approval{ID: "publish-expiry", Status: domain.ApprovalPending, ExpiresAt: &expires}) {
		t.Fatal("expired approval remained visible")
	}
	if _, err := env.e.DecideCommandApproval(env.ctx, "publish-expiry", "approve", "owner:alice"); !errors.Is(err, api.ErrConflict) {
		t.Fatalf("decision after publication expiry = %v, want conflict", err)
	}
	if reply.calls.Load() != 1 || len(reply.approved) != 1 || reply.approved[0] {
		t.Fatalf("expiry replies = %v; want one decline", reply.approved)
	}
	rows, err := env.st.ListEvents(env.ctx, store.EventFilter{FromStart: true, Limit: 100})
	if err != nil || len(rows) != 1 || rows[0].Type != domain.EvApprovalDecided {
		t.Fatalf("events = %+v, %v; want only terminal, no stale requested event", rows, err)
	}
}

func TestCommandApprovalStalledHintDoesNotBlockReadOrDecision(t *testing.T) {
	env := lpNewEngine(t, lpDoc(t, lpPath(t), "", ""))
	reply := &fakeCommandReply{called: make(chan struct{})}
	expires := env.e.d.Now().Add(time.Minute)
	gate := &commandApprovalAppendGateStore{Store: env.st, entered: make(chan struct{}), release: make(chan struct{})}
	env.e.d.Store = gate
	env.e.d.Bus = events.NewBus(gate, nil)
	registered := make(chan error, 1)
	go func() {
		_, err := env.e.RegisterCommandApproval(env.ctx, domain.Approval{ID: "readiness-race", Project: "demo", RunID: "r", Kind: "command", Title: "cmd", Command: "echo onett-approval-check", CWD: "/repo", ExpiresAt: &expires}, reply, nil)
		registered <- err
	}()
	<-gate.entered // Registration has readied the binding; only the hint append is stalled.
	visible := make(chan bool, 1)
	go func() {
		rows, err := gate.ListApprovals(env.ctx, domain.ApprovalPending)
		visible <- err == nil && len(rows) == 1 && env.e.CommandApprovalVisible(rows[0])
	}()
	select {
	case got := <-visible:
		if !got {
			t.Fatal("pending row was not visible while the status-free hint append was stalled")
		}
	case <-time.After(time.Second):
		t.Fatal("pending list blocked behind a stalled command approval hint")
	}
	decided := make(chan error, 1)
	go func() {
		_, err := env.e.DecideCommandApproval(env.ctx, "readiness-race", "approve", "owner:alice")
		decided <- err
	}()
	select {
	case <-reply.called:
	case <-time.After(time.Second):
		t.Fatal("owner decision could not claim and reply while hint append was stalled")
	}
	row, err := gate.GetApproval(env.ctx, "readiness-race")
	if err != nil || row.Status != domain.ApprovalApproved {
		t.Fatalf("durable decision while hint append was stalled = %+v, %v; want approved", row, err)
	}
	if reply.calls.Load() != 1 || len(reply.approved) != 1 || !reply.approved[0] {
		t.Fatalf("reply values = %v; want exactly one approval", reply.approved)
	}
	close(gate.release)
	if err := <-decided; err != nil {
		t.Fatalf("decision after hint append release: %v", err)
	}
	if err := <-registered; !errors.Is(err, api.ErrConflict) {
		t.Fatalf("registration after concurrent decision = %v, want conflict", err)
	}
	if reply.calls.Load() != 1 {
		t.Fatalf("reply calls = %d, want one", reply.calls.Load())
	}
}

func TestCommandApprovalRejectsCredentialLiteral(t *testing.T) {
	for _, command := range []string{
		"curl -H 'Authorization: Bearer abcdefghijklmnop' https://example.test",
		"curl -u admin:s3cretpass https://example.test",
		"curl -uadmin:s3cretpass https://example.test",
		`curl '-u'admin:s3cretpass https://example.test`,
		`curl "--user"'=admin:s3cretpass' https://example.test`,
		`curl '-'uadmin:s3cretpass https://example.test`,
		`curl --'-user'=admin:s3cretpass https://example.test`,
		"curl --user=admin:s3cretpass https://example.test",
		"curl --proxy-user fixture:synthetic https://example.test",
		"curl --proxy-user=fixture:synthetic https://example.test",
		`curl --user "admin:s3cret pass" https://example.test`,
		"curl -H 'Authorization: Basic YWRtaW46c2VjcmV0' https://example.test",
	} {
		env := lpNewEngine(t, lpDoc(t, lpPath(t), "", ""))
		_, err := env.e.RegisterCommandApproval(env.ctx, domain.Approval{Project: "demo", RunID: "r", Kind: "command", Title: "cmd", Command: command, CWD: "/repo"}, &fakeCommandReply{}, nil)
		if !errors.Is(err, api.ErrInvalid) {
			t.Errorf("credential-bearing command %q error = %v, want invalid", command, err)
		}
	}
}

func TestCommandApprovalAllowsOnlySupportedLiteralCommands(t *testing.T) {
	for _, command := range []string{
		"psql postgres://fixture:synthetic@db.example/test",
		"curl https://fixture:synthetic@example.test/",
		"python -c print",
		"sh -c echo hi",
		"go test ./...",
		"go test ./...; echo unsafe",
	} {
		env := lpNewEngine(t, lpDoc(t, lpPath(t), "", ""))
		_, err := env.e.RegisterCommandApproval(env.ctx, domain.Approval{Project: "demo", RunID: "r", Kind: "command", Title: "cmd", Command: command, CWD: "/repo", Reason: "untrusted reason with synthetic credentials"}, &fakeCommandReply{}, nil)
		if !errors.Is(err, api.ErrInvalid) {
			t.Fatalf("unsupported command %q error = %v, want invalid", command, err)
		}
		rows, err := env.st.ListApprovals(env.ctx, "")
		if err != nil || len(rows) != 0 {
			t.Fatalf("unsupported command persisted rows = %+v, %v", rows, err)
		}
		events, err := env.st.ListEvents(env.ctx, store.EventFilter{FromStart: true, Limit: 100})
		if err != nil || len(events) != 0 {
			t.Fatalf("unsupported command emitted events = %+v, %v", events, err)
		}
	}
	if !eligibleCommandDisplay("echo onett-approval-check") || eligibleCommandDisplay("go test ./...") {
		t.Fatal("command allowlist does not match the one supported literal")
	}
}

func TestCommandApprovalRepeatedInvalidationEmitsOneTerminalEvent(t *testing.T) {
	env := lpNewEngine(t, lpDoc(t, lpPath(t), "", ""))
	a, err := env.e.RegisterCommandApproval(env.ctx, domain.Approval{Project: "demo", RunID: "r", Kind: "command", Title: "cmd", Command: "echo onett-approval-check", CWD: "/repo"}, &fakeCommandReply{}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := env.e.InvalidateCommandApproval(env.ctx, a.ID); err != nil {
		t.Fatal(err)
	}
	if err := env.e.InvalidateCommandApproval(env.ctx, a.ID); err != nil {
		t.Fatal(err)
	}
	events, err := env.st.ListEvents(env.ctx, store.EventFilter{FromStart: true, Limit: 100})
	if err != nil || len(events) != 2 || events[1].Type != domain.EvApprovalDecided {
		t.Fatalf("events = %+v, %v; want requested and one terminal event", events, err)
	}
}

func TestCommandApprovalRejectsUnsupportedCommandWithoutPersistence(t *testing.T) {
	for _, command := range []string{"echo ghp_syntheticfixturetoken", "echo arbitrary", "curl https://user:password@example.test"} {
		env := lpNewEngine(t, lpDoc(t, lpPath(t), "", ""))
		_, err := env.e.RegisterCommandApproval(env.ctx, domain.Approval{Project: "demo", RunID: "r", Kind: "command", Title: "cmd", Command: command, CWD: "/repo"}, &fakeCommandReply{}, nil)
		if !errors.Is(err, api.ErrInvalid) {
			t.Errorf("unsupported command %q error = %v, want invalid", command, err)
		}
		rows, err := env.st.ListApprovals(env.ctx, "")
		if err != nil || len(rows) != 0 {
			t.Errorf("rows for %q = %+v, %v; want none", command, rows, err)
		}
		events, err := env.st.ListEvents(env.ctx, store.EventFilter{FromStart: true, Limit: 100})
		if err != nil || len(events) != 0 {
			t.Errorf("events for %q = %+v, %v; want none", command, events, err)
		}
	}
}

func TestCommandApprovalInvalidationDuringInsertRevokesRegistration(t *testing.T) {
	env := lpNewEngine(t, lpDoc(t, lpPath(t), "", ""))
	expires := env.e.d.Now().Add(time.Minute)
	gate := &commandApprovalInsertGate{Store: env.st, inserted: make(chan struct{}), release: make(chan struct{})}
	env.e.d.Store = gate
	reply := &fakeCommandReply{}
	registered := make(chan error, 1)
	go func() {
		_, err := env.e.RegisterCommandApproval(env.ctx, domain.Approval{ID: "inflight-command", Project: "demo", RunID: "r", Kind: "command", Title: "cmd", Command: "echo onett-approval-check", CWD: "/repo", ExpiresAt: &expires}, reply, nil)
		registered <- err
	}()
	<-gate.inserted
	if _, err := env.e.RegisterCommandApproval(env.ctx, domain.Approval{ID: "inflight-command", Project: "demo", RunID: "r2", Kind: "command", Title: "cmd", Command: "echo onett-approval-check", CWD: "/repo"}, &fakeCommandReply{}, nil); !errors.Is(err, api.ErrConflict) {
		t.Fatalf("duplicate registration error = %v, want conflict", err)
	}
	canceled, cancel := context.WithCancel(env.ctx)
	cancel()
	if err := env.e.InvalidateCommandApproval(canceled, "inflight-command"); err == nil {
		t.Fatal("invalidation with canceled context unexpectedly succeeded")
	}
	close(gate.release)
	if err := <-registered; !errors.Is(err, api.ErrConflict) {
		t.Fatalf("registration error = %v, want conflict", err)
	}
	if pending, err := env.st.ListApprovals(env.ctx, domain.ApprovalPending); err != nil || len(pending) != 0 {
		t.Fatalf("pending approvals after revoked registration cleanup = %+v, %v; want none", pending, err)
	}
	if rows, err := env.st.ListEvents(env.ctx, store.EventFilter{FromStart: true, Limit: 100}); err != nil || len(rows) != 1 || rows[0].Type != domain.EvApprovalDecided {
		t.Fatalf("events after revoked registration cleanup = %+v, %v; want one terminal event", rows, err)
	}
	if _, err := env.e.DecideCommandApproval(env.ctx, "inflight-command", "approve", "owner:alice"); !errors.Is(err, api.ErrConflict) {
		t.Fatalf("decision after invalidation = %v, want conflict", err)
	}
	if reply.calls.Load() != 0 {
		t.Fatalf("reply calls = %d, want zero", reply.calls.Load())
	}
}

type commandApprovalInsertGate struct {
	store.Store
	inserted chan struct{}
	release  chan struct{}
}

type commandApprovalListGate struct {
	store.Store
	listed  chan struct{}
	release chan struct{}
}

type commandApprovalUpdateFailureStore struct {
	store.Store
	fail atomic.Bool
}

type commandApprovalUpdateBarrierStore struct {
	store.Store
	entered chan struct{}
	release chan struct{}
}

type commandApprovalAppendGateStore struct {
	store.Store
	entered chan struct{}
	release chan struct{}
}

func (s *commandApprovalAppendGateStore) AppendEvent(ctx context.Context, event domain.Event) (domain.Event, error) {
	if event.Type == domain.EvCommandApprovalRequested {
		close(s.entered)
		<-s.release
	}
	return s.Store.AppendEvent(ctx, event)
}

func (s *commandApprovalUpdateBarrierStore) UpdateApproval(ctx context.Context, id string, fn func(*domain.Approval) error) (domain.Approval, error) {
	close(s.entered)
	<-s.release
	return s.Store.UpdateApproval(ctx, id, fn)
}

func TestCommandApprovalRacingDecisionAfterRevocationWritesNoReply(t *testing.T) {
	env := lpNewEngine(t, lpDoc(t, lpPath(t), "", ""))
	reply := &fakeCommandReply{}
	a, err := env.e.RegisterCommandApproval(env.ctx, domain.Approval{Project: "demo", RunID: "r", Kind: "command", Title: "cmd", Command: "echo onett-approval-check", CWD: "/repo"}, reply, nil)
	if err != nil {
		t.Fatal(err)
	}
	gate := &commandApprovalUpdateBarrierStore{Store: env.st, entered: make(chan struct{}), release: make(chan struct{})}
	env.e.d.Store = gate
	invalidated := make(chan error, 1)
	go func() { invalidated <- env.e.InvalidateCommandApproval(env.ctx, a.ID) }()
	<-gate.entered // Invalidation has revoked and removed the handle before its durable update.
	if _, err := env.e.DecideCommandApproval(env.ctx, a.ID, "approve", "owner:alice"); !errors.Is(err, api.ErrConflict) {
		t.Fatalf("racing decision error = %v, want conflict", err)
	}
	if got := reply.calls.Load(); got != 0 {
		t.Fatalf("reply calls before invalidation settles = %d, want zero", got)
	}
	close(gate.release)
	if err := <-invalidated; err != nil {
		t.Fatal(err)
	}
	if got := reply.calls.Load(); got != 0 {
		t.Fatalf("reply calls after invalidation = %d, want zero", got)
	}
}

func (s *commandApprovalUpdateFailureStore) UpdateApproval(ctx context.Context, id string, fn func(*domain.Approval) error) (domain.Approval, error) {
	if s.fail.Load() {
		return domain.Approval{}, errors.New("injected approval update failure")
	}
	return s.Store.UpdateApproval(ctx, id, fn)
}

func TestCommandApprovalFailedCleanupHidesPendingRowUntilReconciled(t *testing.T) {
	env := lpNewEngine(t, lpDoc(t, lpPath(t), "", ""))
	expires := env.e.d.Now().Add(time.Minute)
	reply := &fakeCommandReply{}
	a, err := env.e.RegisterCommandApproval(env.ctx, domain.Approval{Project: "demo", RunID: "r", Kind: "command", Title: "cmd", Command: "echo onett-approval-check", CWD: "/repo", ExpiresAt: &expires}, reply, nil)
	if err != nil {
		t.Fatal(err)
	}
	failing := &commandApprovalUpdateFailureStore{Store: env.st}
	failing.fail.Store(true)
	env.e.d.Store = failing
	if err := env.e.InvalidateCommandApproval(env.ctx, a.ID); err == nil {
		t.Fatal("invalidation unexpectedly succeeded with failed store update")
	}
	if env.e.CommandApprovalVisible(a) {
		t.Fatal("revoked row remains visible while durable cleanup is pending")
	}
	rows, err := env.st.ListApprovals(env.ctx, domain.ApprovalPending)
	if err != nil || len(rows) != 1 {
		t.Fatalf("durable pending rows = %+v, %v; want row retained for reconciliation", rows, err)
	}
	if _, err := env.e.DecideCommandApproval(env.ctx, a.ID, "approve", "owner:alice"); !errors.Is(err, api.ErrConflict) {
		t.Fatalf("decision after failed invalidation = %v, want conflict", err)
	}
	if got := reply.calls.Load(); got != 0 {
		t.Fatalf("reply calls = %d, want zero", got)
	}
	failing.fail.Store(false)
	if err := env.e.InvalidateCommandApproval(env.ctx, a.ID); err != nil {
		t.Fatal(err)
	}
	if !env.e.CommandApprovalVisible(domain.Approval{ID: a.ID, Status: domain.ApprovalInvalidated}) {
		t.Fatal("reconciled row remains hidden")
	}
	got, err := env.st.GetApproval(env.ctx, a.ID)
	if err != nil || got.Status != domain.ApprovalInvalidated {
		t.Fatalf("reconciled approval = %+v, %v; want invalidated", got, err)
	}
}

func TestCommandApprovalSettledStatusHidesStalePendingSnapshot(t *testing.T) {
	env := lpNewEngine(t, lpDoc(t, lpPath(t), "", ""))
	if env.e.CommandApprovalVisible(domain.Approval{ID: "settled-snapshot", Status: domain.ApprovalPending}) {
		t.Fatal("pending row without an exact live binding was visible")
	}
	if !env.e.CommandApprovalVisible(domain.Approval{ID: "settled-snapshot", Status: domain.ApprovalInvalidated}) {
		t.Fatal("fresh terminal row should remain visible")
	}
}

func (s *commandApprovalListGate) ListApprovals(ctx context.Context, status domain.ApprovalStatus) ([]domain.Approval, error) {
	rows, err := s.Store.ListApprovals(ctx, status)
	if err == nil {
		close(s.listed)
		<-s.release
	}
	return rows, err
}

func (s *commandApprovalInsertGate) CreateApproval(ctx context.Context, a domain.Approval) (domain.Approval, error) {
	created, err := s.Store.CreateApproval(ctx, a)
	if err == nil {
		close(s.inserted)
		<-s.release
	}
	return created, err
}

func TestCommandApprovalExpiresDuringInsertBeforeBindingWindow(t *testing.T) {
	env := lpNewEngine(t, lpDoc(t, lpPath(t), "", ""))
	expires := env.e.d.Now().Add(time.Minute)
	gate := &commandApprovalInsertGate{Store: env.st, inserted: make(chan struct{}), release: make(chan struct{})}
	env.e.d.Store = gate
	reply := &fakeCommandReply{}
	registered := make(chan error, 1)
	go func() {
		_, err := env.e.RegisterCommandApproval(env.ctx, domain.Approval{ID: "insert-window", Project: "demo", RunID: "r", Kind: "command", Title: "cmd", Command: "echo onett-approval-check", CWD: "/repo", ExpiresAt: &expires}, reply, nil)
		registered <- err
	}()
	<-gate.inserted
	env.now = expires
	if err := env.e.ExpireCommandApprovals(env.ctx); err != nil {
		t.Fatal(err)
	}
	close(gate.release)
	if err := <-registered; !errors.Is(err, api.ErrConflict) {
		t.Fatalf("registration error = %v, want expired conflict", err)
	}
	got, err := env.st.GetApproval(env.ctx, "insert-window")
	if err != nil || got.Status != domain.ApprovalExpired {
		t.Fatalf("row after expired registration = %+v, %v", got, err)
	}
	if env.e.CommandApprovalVisible(domain.Approval{ID: "insert-window", Status: domain.ApprovalPending, ExpiresAt: &expires}) {
		t.Fatal("expired registration became visible")
	}
	if reply.calls.Load() != 1 || len(reply.approved) != 1 || reply.approved[0] {
		t.Fatalf("expiry replies = %v, calls %d; want one decline", reply.approved, reply.calls.Load())
	}
	events, err := env.st.ListEvents(env.ctx, store.EventFilter{FromStart: true, Limit: 100})
	if err != nil || len(events) != 1 || events[0].Type != domain.EvApprovalDecided {
		t.Fatalf("expired registration events = %+v, %v; want only terminal", events, err)
	}
}

func TestCommandApprovalConcurrentInvalidationEmitsOneTerminalEvent(t *testing.T) {
	env := lpNewEngine(t, lpDoc(t, lpPath(t), "", ""))
	a, err := env.e.RegisterCommandApproval(env.ctx, domain.Approval{Project: "demo", RunID: "r", Kind: "command", Title: "cmd", Command: "echo onett-approval-check", CWD: "/repo"}, &fakeCommandReply{}, nil)
	if err != nil {
		t.Fatal(err)
	}
	start := make(chan struct{})
	var wg sync.WaitGroup
	for range 2 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-start
			if err := env.e.InvalidateCommandApproval(env.ctx, a.ID); err != nil {
				t.Errorf("invalidate command approval: %v", err)
			}
		}()
	}
	close(start)
	wg.Wait()
	events, err := env.st.ListEvents(env.ctx, store.EventFilter{FromStart: true, Limit: 100})
	if err != nil {
		t.Fatal(err)
	}
	settled := 0
	for _, event := range events {
		if event.Type == domain.EvApprovalDecided {
			settled++
		}
	}
	if settled != 1 {
		t.Fatalf("terminal events = %d, want exactly one; events %+v", settled, events)
	}
}

func TestCommandApprovalExpiryObservesBindingAndRegistrationAtomically(t *testing.T) {
	env := lpNewEngine(t, lpDoc(t, lpPath(t), "", ""))
	expires := env.e.d.Now().Add(time.Minute)
	reply := &fakeCommandReply{}
	a, err := env.e.RegisterCommandApproval(env.ctx, domain.Approval{Project: "demo", RunID: "r", Kind: "command", Title: "cmd", Command: "echo onett-approval-check", CWD: "/repo", ExpiresAt: &expires}, reply, nil)
	if err != nil {
		t.Fatal(err)
	}
	env.now = expires
	gate := &commandApprovalListGate{Store: env.st, listed: make(chan struct{}), release: make(chan struct{})}
	env.e.d.Store = gate
	expired := make(chan error, 1)
	go func() { expired <- env.e.ExpireCommandApprovals(env.ctx) }()
	<-gate.listed
	// Registration has completed before the sweep reads binding state. The binding and
	// registration marker must be observed together, never from separate lock windows.
	close(gate.release)
	if err := <-expired; err != nil {
		t.Fatal(err)
	}
	got, err := env.st.GetApproval(env.ctx, a.ID)
	if err != nil || got.Status != domain.ApprovalExpired {
		t.Fatalf("expired row = %+v, %v; want expired", got, err)
	}
	if len(reply.approved) != 1 || reply.approved[0] || reply.calls.Load() != 1 {
		t.Fatalf("expiry replies = %v, calls %d; want one decline", reply.approved, reply.calls.Load())
	}
}

func TestCommandApprovalConcurrentDecisionsWriteOnce(t *testing.T) {
	env := lpNewEngine(t, lpDoc(t, lpPath(t), "", ""))
	reply := &blockingCommandReply{entered: make(chan struct{}), release: make(chan struct{})}
	a, err := env.e.RegisterCommandApproval(env.ctx, domain.Approval{Project: "demo", RunID: "r", Kind: "command", Title: "cmd", Command: "echo onett-approval-check", CWD: "/repo"}, reply, nil)
	if err != nil {
		t.Fatal(err)
	}
	firstDone := make(chan error, 1)
	go func() {
		_, err := env.e.DecideCommandApproval(env.ctx, a.ID, "approve", "owner:alice")
		firstDone <- err
	}()
	<-reply.entered
	// A list request may already have fetched the pending row before the claim.
	// Its later visibility check must observe that the claim consumed the binding.
	if env.e.CommandApprovalVisible(a) {
		t.Fatal("claimed approval remained visible while its reply was blocked")
	}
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
	a, err := env.e.RegisterCommandApproval(env.ctx, domain.Approval{Project: "demo", RunID: "r", Kind: "command", Title: "cmd", Command: "echo onett-approval-check", CWD: "/repo", ExpiresAt: &expires}, reply, nil)
	if err != nil {
		t.Fatal(err)
	}
	got, err := env.e.DecideCommandApproval(env.ctx, a.ID, "decline", "owner:alice")
	if err == nil || got.Status != domain.ApprovalInvalidated || reply.calls.Load() != 1 || len(reply.approved) != 1 || reply.approved[0] {
		t.Fatalf("uncertain decision = %+v, %v; calls %d", got, err, reply.calls.Load())
	}

	expires = env.e.d.Now().Add(time.Minute)
	live := &fakeCommandReply{}
	b, err := env.e.RegisterCommandApproval(env.ctx, domain.Approval{Project: "demo", RunID: "r", Kind: "command", Title: "cmd", Command: "echo onett-approval-check", CWD: "/repo", ExpiresAt: &expires}, live, nil)
	if err != nil {
		t.Fatal(err)
	}
	env.now = expires
	if got, err := env.e.DecideCommandApproval(env.ctx, b.ID, "approve", "owner:alice"); err == nil || got.Status != domain.ApprovalExpired {
		t.Fatalf("expired decision = %+v, %v", got, err)
	}
	if live.calls.Load() != 1 || len(live.approved) != 1 || live.approved[0] {
		t.Fatalf("expired request replies = %v, calls %d; want one decline", live.approved, live.calls.Load())
	}
}

func TestCommandApprovalRevokesReplyWhenInvalidationStoreUpdateFails(t *testing.T) {
	env := lpNewEngine(t, lpDoc(t, lpPath(t), "", ""))
	reply := &fakeCommandReply{}
	expires := env.e.d.Now().Add(time.Minute)
	a, err := env.e.RegisterCommandApproval(env.ctx, domain.Approval{Project: "demo", RunID: "r", Kind: "command", Title: "cmd", Command: "echo onett-approval-check", CWD: "/repo", ExpiresAt: &expires}, reply, nil)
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
	a, err := env.e.RegisterCommandApproval(env.ctx, domain.Approval{Project: "demo", RunID: "r", Kind: "command", Title: "cmd", Command: "echo onett-approval-check", CWD: "/repo", ExpiresAt: &expires}, reply, nil)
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

func TestCommandApprovalExpiryEmitsTerminalEventAfterCallerCancellation(t *testing.T) {
	env := lpNewEngine(t, lpDoc(t, lpPath(t), "", ""))
	expires := env.e.d.Now().Add(time.Minute)
	ctx, cancel := context.WithCancel(env.ctx)
	reply := &cancelingCommandReply{cancel: cancel}
	a, err := env.e.RegisterCommandApproval(env.ctx, domain.Approval{Project: "demo", RunID: "r", Kind: "command", Title: "cmd", Command: "echo onett-approval-check", CWD: "/repo", ExpiresAt: &expires}, reply, nil)
	if err != nil {
		t.Fatal(err)
	}
	env.now = expires
	if err := env.e.ExpireCommandApprovals(ctx); err != nil {
		t.Fatal(err)
	}
	if reply.calls.Load() != 1 || len(reply.values) != 1 || reply.values[0] {
		t.Fatalf("expiry reply = %v, calls %d; want one decline", reply.values, reply.calls.Load())
	}
	got, err := env.st.GetApproval(env.ctx, a.ID)
	if err != nil || got.Status != domain.ApprovalExpired {
		t.Fatalf("approval = %+v, %v; want expired", got, err)
	}
	rows, err := env.st.ListEvents(env.ctx, store.EventFilter{FromStart: true, Limit: 100})
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 2 || rows[1].Type != domain.EvApprovalDecided {
		t.Fatalf("events = %+v; want requested and persisted terminal event", rows)
	}
}

func TestCommandApprovalExpiryClosesOrphanWithoutReply(t *testing.T) {
	env := lpNewEngine(t, lpDoc(t, lpPath(t), "", ""))
	expires := env.e.d.Now().Add(time.Minute)
	a, err := env.st.CreateApproval(env.ctx, domain.Approval{Project: "demo", RunID: "r", Kind: "command", Title: "cmd", Command: "echo onett-approval-check", CWD: "/repo", Status: domain.ApprovalPending, ExpiresAt: &expires})
	if err != nil {
		t.Fatal(err)
	}
	env.now = expires
	if err := env.e.ExpireCommandApprovals(env.ctx); err != nil {
		t.Fatal(err)
	}
	got, err := env.st.GetApproval(env.ctx, a.ID)
	if err != nil || got.Status != domain.ApprovalExpired {
		t.Fatalf("orphan expiry = %+v, %v; want expired", got, err)
	}
}
