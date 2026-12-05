package codex

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/harness"
)

// sessState is where an appSession is in the life of its process.
type sessState int

const (
	stNew            sessState = iota // nothing sent yet
	stInitializing                    // initialize sent
	stThreadStarting                  // initialized; thread/start or thread/resume sent
	stIdle                            // a thread exists and no turn is running
	stTurn                            // a turn/start was sent and turn/completed has not come
	stDead                            // a request failed for good; the process is of no more use
)

// defaultSteerWait is how long steer waits for the server's answer to a turn/steer.
const defaultSteerWait = 5 * time.Second

// queuedTurn is the first prompt, held until the thread exists.
type queuedTurn struct {
	prompt string
	images []string
}

// pendingReq is a request of ours whose response somebody is waiting for. Only steers wait; the
// other responses are interpreted by the kind in their id, so a replay (which has no pending
// requests, because stdin is never logged) reads them the same way.
type pendingReq struct{ done chan error }

// turnAcc is what one turn accumulates for its Result.
type turnAcc struct {
	finalText string // the last agentMessage with phase "final_answer"
	lastText  string // the last agentMessage of any phase
	denials   []string

	haveBase bool
	// base is the thread's running total before the turn's first model request:
	// first.total - first.last. The turn's own usage is the latest total minus it, so a resume
	// or a restart cannot count an earlier turn twice.
	base    tokenCounts
	total   tokenCounts // the latest running total
	context int64       // the last request's prompt size
	window  int64
}

// appSession is the client side of one app-server process. All of it is rebuilt by feeding the
// process's stdout log through respond, so it holds no state the log does not imply, except the
// live settings (which the shim keeps in its conv.live file) and the first prompt.
type appSession struct {
	mu   sync.Mutex // respond runs on the reader goroutine; encode, steer and retune on callers'
	cfg  harness.Config
	spec harness.Spec // the spec of the turn that created the process
	iso  *isolation   // the denylist of an isolated harness, nil otherwise
	live liveSettings // model, effort, permission mode as of the next turn/start
	next int          // next request number
	// write sends bytes to the process's stdin (Proc.WriteStdin); set by attach.
	write func([]byte) error
	// billing says how runs are paid for (runner.billing); nil leaves Result.Billing empty.
	billing func() string
	// now is the clock for events whose notification carries no time of its own.
	now func() time.Time
	// steerWait is how long steer waits for the server's answer; tests shorten it.
	steerWait time.Duration

	state    sessState
	threadID string
	turnID   string // the turn in flight, "" when idle or before its turn/start answer
	queued   *queuedTurn
	// resumed is set when the process resumes a thread: the thread keeps the developer
	// instructions it was created with, so the first turn of this process carries the spec's
	// again (design, "Resumed thread"). instrPending is true until that turn is sent.
	resumed      bool
	instrPending bool
	pending      map[string]pendingReq // steers awaiting a response, by id
	asked        map[string]struct{}   // server request ids seen and not yet "resolved"
	turn         turnAcc
	items        map[string]*itemState
	userAgent    string
	// limits is the rate-limit state the account/rateLimits/updated notifications add up to.
	limits rateSnapshot
	// lastErr is the latest `error` notification the server will not retry, for a turn whose
	// turn/completed carries no error of its own.
	lastErr *turnError
}

func newAppSession(cfg harness.Config, spec harness.Spec) *appSession {
	return &appSession{
		cfg:          cfg,
		spec:         spec,
		live:         liveFromSpec(spec),
		next:         1,
		now:          time.Now,
		steerWait:    defaultSteerWait,
		resumed:      spec.ResumeSessionID != "",
		instrPending: spec.ResumeSessionID != "" && spec.Instructions != "",
		pending:      map[string]pendingReq{},
		asked:        map[string]struct{}{},
		items:        map[string]*itemState{},
	}
}

// attach gives the session the process it writes to. Steer needs it; the rest of the machine
// answers through respond's reply.
func (s *appSession) attach(p *harness.Proc) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.write = p.WriteStdin
}

// alloc returns the next request id of the given kind.
func (s *appSession) alloc(kind string) string {
	id := reqID(kind, s.next)
	s.next++
	return id
}

// observe notes a request number seen in a response, so a session rebuilt from a log numbers its
// next request after the highest one the process has answered.
func (s *appSession) observe(n int) {
	if n >= s.next {
		s.next = n + 1
	}
}

// encodeTurn is ConvStart.Encode. For a new session it holds the prompt and returns the
// initialize request, which starts the exchange the server's replies then drive. For an idle one
// it returns one turn/start built from the current live settings.
func (s *appSession) encodeTurn(prompt string) ([]byte, error) {
	return s.encodeTurnImages(prompt, nil)
}

// encodeTurnImages is ConvStart.EncodeImages: encodeTurn with the turn's image paths.
func (s *appSession) encodeTurnImages(prompt string, images []string) ([]byte, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	switch s.state {
	case stNew:
		s.queued = &queuedTurn{prompt: prompt, images: images}
		s.state = stInitializing
		return encodeRequest(s.alloc(idInit), "initialize", initializeParams{ClientInfo: clientInfo{Name: "onett", Version: "0"}})
	case stIdle:
		return s.startTurn(prompt, images)
	case stDead:
		return nil, errors.New("app-server: the session has failed")
	}
	return nil, errors.New("app-server: a turn is already in progress")
}

// startTurn builds a turn/start and moves to stTurn. The caller holds s.mu and the thread exists.
func (s *appSession) startTurn(prompt string, images []string) ([]byte, error) {
	if s.instrPending {
		// A resumed thread ignores new developer instructions, so an edited role prompt reaches
		// the model in front of the first prompt, as stdinText does for exec.
		prompt = s.spec.Instructions + instructionSeparator + prompt
		s.instrPending = false
	}
	pol := policyFor(s.cfg, s.spec, s.live)
	b, err := encodeRequest(s.alloc(idTurn), "turn/start", turnStartParams{
		ThreadID:       s.threadID,
		Input:          turnInputs(prompt, images),
		Model:          s.live.Model,
		Effort:         s.live.Effort,
		ApprovalPolicy: pol.ApprovalPolicy,
		SandboxPolicy:  pol.SandboxPolicy,
		Cwd:            s.spec.Workdir,
	})
	if err != nil {
		return nil, err
	}
	s.state = stTurn
	s.turnID = ""
	s.turn = turnAcc{}
	s.items = map[string]*itemState{}
	return b, nil
}

// steer is ConvStart.Steer: it adds text to the turn in progress. ErrInputClosed means no turn is
// running, or it ended before the server saw the steer, and the engine then queues the message
// for the next turn.
func (s *appSession) steer(text string) error {
	s.mu.Lock()
	if s.state != stTurn || s.turnID == "" || s.write == nil {
		s.mu.Unlock()
		return harness.ErrInputClosed
	}
	id := s.alloc(idSteer)
	b, err := encodeRequest(id, "turn/steer", turnSteerParams{ThreadID: s.threadID, ExpectedTurnID: s.turnID, Input: textInputs(text)})
	if err != nil {
		s.mu.Unlock()
		return err
	}
	done := make(chan error, 1)
	s.pending[id] = pendingReq{done: done}
	write := s.write
	s.mu.Unlock()

	forget := func() {
		s.mu.Lock()
		delete(s.pending, id)
		s.mu.Unlock()
	}
	if err := write(b); err != nil {
		forget()
		return err
	}
	timer := time.NewTimer(s.steerWait)
	defer timer.Stop()
	select {
	case err := <-done:
		return err
	case <-timer.C:
		forget()
		return errors.New("steer: no answer")
	}
}

// retune is ConvStart.Retune: it keeps the new live settings for the next turn/start. No bytes
// are written, because the values travel on that request.
func (s *appSession) retune(_ string, live liveSettings) ([]byte, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.live = live
	return nil, true
}

// respond is ProcSpec.Respond. It moves the machine by one server line and returns the line's
// events and the bytes to send in answer. replay lines move the machine the same way; the caller
// discards their reply.
func (s *appSession) respond(line string, replay bool) ([]harness.Event, []byte) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var m rpcMsg
	if err := json.Unmarshal([]byte(line), &m); err != nil || (m.Method == "" && len(m.ID) == 0) {
		return []harness.Event{event(domain.LogSystem, harness.Truncate(line, maxRawChars))}, nil
	}
	switch {
	case m.Method != "" && len(m.ID) > 0:
		return s.onServerRequest(m, replay)
	case m.Method != "":
		return s.onNotification(m, line), nil
	}
	return s.onResponse(m, line)
}

// onResponse handles a response to one of our requests, by the kind in its id.
func (s *appSession) onResponse(m rpcMsg, line string) ([]harness.Event, []byte) {
	kind, n, ok := parseReqID(m.ID)
	if !ok {
		return []harness.Event{event(domain.LogSystem, harness.Truncate(line, maxRawChars))}, nil
	}
	s.observe(n)
	if m.Error != nil {
		return s.onResponseError(kind, m)
	}
	switch kind {
	case idInit:
		var r initializeResult
		_ = json.Unmarshal(m.Result, &r)
		s.userAgent = r.UserAgent
		s.state = stThreadStarting
		return nil, s.threadRequest()
	case idThread:
		var r threadResult
		if json.Unmarshal(m.Result, &r) != nil || r.Thread.ID == "" {
			return s.fail("app-server: thread response has no thread id")
		}
		s.threadID = r.Thread.ID
		started := event(domain.LogSystem, "session started (thread "+s.threadID+")")
		started.SessionID = s.threadID
		evs := []harness.Event{started}
		if s.queued == nil {
			s.state = stIdle // rebuilt from a log: no first prompt, nothing more to send
			return evs, nil
		}
		q := s.queued
		s.queued = nil
		b, err := s.startTurn(q.prompt, q.images)
		if err != nil {
			e, _ := s.fail(err.Error())
			return append(evs, e...), nil
		}
		return evs, b
	case idTurn:
		var r turnResult
		if json.Unmarshal(m.Result, &r) == nil && r.Turn.ID != "" {
			s.turnID = r.Turn.ID
			s.state = stTurn
		}
	case idSteer:
		s.settle(m, nil)
	}
	return nil, nil
}

// onResponseError handles an error response. A failed initialize, thread or turn ends the turn
// as an error with the server's message (a resume of an unknown thread must not quietly start a
// new one). A steer's error goes to its waiter and never to the log.
func (s *appSession) onResponseError(kind string, m rpcMsg) ([]harness.Event, []byte) {
	msg := m.Error.Message
	switch kind {
	case idSteer:
		err := fmt.Errorf("steer: %s", msg)
		if strings.Contains(msg, "no active turn") || strings.Contains(msg, "expected active turn id") {
			err = harness.ErrInputClosed // the turn ended between our check and the server's
		}
		s.settle(m, err)
		return nil, nil
	case idInterrupt, idLimits:
		return nil, nil
	case idTurn:
		s.state = stIdle // the thread is fine; only this turn did not start
	default:
		s.state = stDead
	}
	s.turnID = ""
	return s.failEvents(msg), nil
}

// settle answers the waiter of the steer that m responds to.
func (s *appSession) settle(m rpcMsg, err error) {
	var id string
	if json.Unmarshal(m.ID, &id) != nil {
		return
	}
	if p, ok := s.pending[id]; ok {
		delete(s.pending, id)
		p.done <- err
	}
}

// fail ends the turn with an error that did not come from the server and kills the session.
func (s *appSession) fail(msg string) ([]harness.Event, []byte) {
	s.state = stDead
	return s.failEvents(msg), nil
}

// failEvents is an error line and a turn result that carries it.
func (s *appSession) failEvents(msg string) []harness.Event {
	return []harness.Event{
		event(domain.LogError, msg),
		{TurnResult: &harness.Result{SessionID: s.sessionID(), FinalText: msg, IsError: true, Billing: s.billingValue()}},
	}
}

// sessionID is the thread the session works on, or the one it was asked to resume.
func (s *appSession) sessionID() string {
	if s.threadID != "" {
		return s.threadID
	}
	return s.spec.ResumeSessionID
}

func (s *appSession) billingValue() string {
	if s.billing == nil {
		return ""
	}
	return s.billing()
}

// threadRequest is what follows the initialize response: the initialized notification and the
// thread request, a thread/resume when the spec names a session and a thread/start otherwise.
func (s *appSession) threadRequest() []byte {
	out, err := encodeNotification("initialized", nil)
	if err != nil {
		return nil
	}
	pol := policyFor(s.cfg, s.spec, s.live)
	id := s.alloc(idThread)
	var req []byte
	if s.resumed {
		// developerInstructions are not sent: a resumed thread ignores them.
		req, err = encodeRequest(id, "thread/resume", threadResumeParams{
			ThreadID: s.spec.ResumeSessionID, Cwd: s.spec.Workdir, ApprovalPolicy: pol.ApprovalPolicy,
			ApprovalsReviewer: "user", Sandbox: pol.Sandbox, ExcludeTurns: true,
		})
	} else {
		req, err = encodeRequest(id, "thread/start", threadStartParams{
			Cwd: s.spec.Workdir, Model: s.spec.Model, ApprovalPolicy: pol.ApprovalPolicy,
			ApprovalsReviewer: "user", Sandbox: pol.Sandbox, DeveloperInstructions: s.spec.Instructions,
			ServiceName: "onett", Config: s.iso.threadConfig(),
		})
	}
	if err != nil {
		return nil
	}
	return append(out, req...)
}

// onNotification is the dispatcher for server notifications. It maps the ones the client core
// knows and drops the bookkeeping ones; anything else is logged raw, so it never fails.
func (s *appSession) onNotification(m rpcMsg, line string) []harness.Event {
	at := s.at(m)
	switch m.Method {
	case "turn/started":
		var n turnNotification
		if json.Unmarshal(m.Params, &n) == nil && n.Turn.ID != "" {
			s.turnID = n.Turn.ID
			s.state = stTurn
			s.turn = turnAcc{}
			s.lastErr = nil
		}
		return nil
	case "turn/completed":
		return s.turnCompleted(m, line)
	case "item/started":
		if n, ok := s.itemParams(m); ok {
			return s.itemStarted(n.Item, at)
		}
		return nil
	case "item/completed":
		if n, ok := s.itemParams(m); ok {
			return s.itemCompleted(n.Item)
		}
		return nil
	case "thread/tokenUsage/updated":
		return s.tokenUsage(m)
	case "account/rateLimits/updated":
		s.noteRateLimits(m.Params)
		return nil
	case "error":
		return s.onErrorNotification(m, line)
	case "serverRequest/resolved":
		var r struct {
			RequestID json.RawMessage `json:"requestId"`
		}
		if json.Unmarshal(m.Params, &r) == nil {
			delete(s.asked, string(r.RequestID))
		}
		return nil
	}
	if isDelta(m.Method) {
		return s.heartbeat(m.Params, at)
	}
	if droppedNotification(m.Method) {
		return nil
	}
	return []harness.Event{event(domain.LogSystem, harness.Truncate(line, maxRawChars))}
}

// droppedNotification lists the notifications that only report state the client does not keep.
func droppedNotification(method string) bool {
	for _, p := range []string{"hook/", "mcpServer/", "thread/status/", "thread/readState/", "remoteControl/", "thread/goal/"} {
		if strings.HasPrefix(method, p) {
			return true
		}
	}
	switch method {
	case "turn/moderationMetadata", "account/updated", "thread/settings/updated", "thread/started":
		return true
	}
	return false
}

// itemParams decodes item/started and item/completed params.
func (s *appSession) itemParams(m rpcMsg) (itemNotification, bool) {
	var n itemNotification
	return n, json.Unmarshal(m.Params, &n) == nil && len(n.Item) > 0
}

// at is the time of a notification: the server's clock when it gave one, else ours.
func (s *appSession) at(m rpcMsg) time.Time {
	if m.EmittedAtMs > 0 {
		return time.UnixMilli(m.EmittedAtMs)
	}
	return s.now()
}

// tokenUsage handles thread/tokenUsage/updated for the turn in flight. An update for any other
// turn is ignored: one carrying the previous turn's numbers arrives right after a thread/resume,
// before the new turn exists.
func (s *appSession) tokenUsage(m rpcMsg) []harness.Event {
	var n tokenUsageNotification
	if json.Unmarshal(m.Params, &n) != nil || s.turnID == "" || n.TurnID != s.turnID {
		return nil
	}
	u := n.TokenUsage
	if !s.turn.haveBase {
		s.turn.base = u.Total.counts().minus(u.Last.counts())
		s.turn.haveBase = true
	}
	s.turn.total = u.Total.counts()
	s.turn.context = u.Last.InputTokens
	if u.ModelContextWindow != nil {
		s.turn.window = *u.ModelContextWindow
	}
	return []harness.Event{{ContextTokens: u.Last.InputTokens}}
}

// turnCompleted ends the turn: its Result is the last event of the line.
func (s *appSession) turnCompleted(m rpcMsg, line string) []harness.Event {
	var n turnNotification
	if json.Unmarshal(m.Params, &n) != nil || s.state != stTurn || (s.turnID != "" && n.Turn.ID != s.turnID) {
		return []harness.Event{event(domain.LogSystem, harness.Truncate(line, maxRawChars))}
	}
	t := s.turn
	used := t.total.minus(t.base)
	res := harness.Result{
		SessionID:         s.threadID,
		InputTokens:       used.Input,
		CachedInputTokens: used.Cached,
		CacheWriteTokens:  used.CacheWrite,
		OutputTokens:      used.Output,
		ContextTokens:     t.context,
		ContextWindow:     t.window,
		IsError:           n.Turn.Status == "failed" || n.Turn.Status == "interrupted",
		Denials:           t.denials,
		Billing:           s.billingValue(),
	}
	switch {
	case t.finalText != "":
		res.FinalText = t.finalText
	case t.lastText != "":
		res.FinalText = t.lastText
	case n.Turn.Error != nil:
		res.FinalText = n.Turn.Error.Message
	}
	if n.Turn.Status == "failed" {
		e := n.Turn.Error
		if e == nil {
			e = s.lastErr
			if e != nil && res.FinalText == "" {
				res.FinalText = e.Message
			}
		}
		s.failedTurn(&res, e)
	}
	if n.Turn.Status == "interrupted" {
		res.FinalText = "turn interrupted"
	}
	s.lastErr = nil
	s.state = stIdle
	s.turnID = ""
	s.turn = turnAcc{}
	s.items = map[string]*itemState{} // an item that never completed must not heartbeat in the next turn
	return []harness.Event{{TurnResult: &res}}
}
