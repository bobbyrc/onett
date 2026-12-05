package codex

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/harness"
	"github.com/bobbyrc/onett/internal/runshim"
)

// A chat conversation on Codex's app-server: one long-lived `codex app-server` process per
// conversation, driven through harness.StartConvTurn like Claude's persistent process. See
// docs/design/codex-app-server.md, sections 4 (steering, cancel, retune) and 5 (reattach).

// appSessions maps a conversation (harness.ConvRunID) to the session of its live process. Only
// Retune needs it: it comes from the current turn's call, but the settings must reach the session
// of the process that call did not start. A session is registered once its process runs and
// removed when it exits.
var appSessions sync.Map

// sessionFor returns the live session of the conversation, or nil.
func sessionFor(convID string) *appSession {
	if v, ok := appSessions.Load(harness.ConvRunID(convID)); ok {
		return v.(*appSession)
	}
	return nil
}

func registerSession(convID string, s *appSession) { appSessions.Store(harness.ConvRunID(convID), s) }

// unregisterSession removes the conversation's entry only if it is still s, so a process that
// replaced it is not forgotten when the old one finally exits.
func unregisterSession(convID string, s *appSession) {
	appSessions.CompareAndDelete(harness.ConvRunID(convID), s)
}

// useAppServer says whether a conversation turn runs on the app-server, and when it does not, why
// (the reason is shown in the run's log, unless the flag is simply off). Every "no" is the exec
// path unchanged, so a run can always start.
func (r *runner) useAppServer(ctx context.Context, spec harness.Spec) (bool, string) {
	if !r.cfg.AppServer {
		return false, "codex.app_server is off"
	}
	// `codex app-server` has no --ignore-user-config; isolate is a denylist of the owner's hooks
	// and MCP servers, which needs the server names. Without them, fail closed (design,
	// "Isolate").
	if _, err := r.isolationFor(spec); err != nil {
		return false, "isolate is on and " + err.Error() + "; using codex exec"
	}
	v, ok := r.codexVersion(ctx)
	if !ok {
		return false, "could not read the codex version; using codex exec"
	}
	if !appServerSupported(v) {
		return false, "codex " + v + " is not a version onett has verified for app-server; using codex exec"
	}
	return true, ""
}

// liveKey is ConvStart.Live for the settings: they change between turns without a new process.
func liveKey(l liveSettings) string {
	b, _ := json.Marshal(l)
	return string(b)
}

// appServerFingerprint is everything fixed when the process starts: its command line, directory,
// environment (without ONETT_RUN_ID, a new value each turn that a running process cannot be
// told) and a hash of the instructions, which a thread keeps from its creation. Model, effort,
// permission mode and network are in liveKey instead. FullAccess is the profile's and picks the
// default sandbox, so a changed profile replaces the process.
func (r *runner) appServerFingerprint(spec harness.Spec, iso *isolation) string {
	env := mergeEnv(r.cfg.Env, spec.Env)
	delete(env, "ONETT_RUN_ID")
	sum := sha256.Sum256([]byte(spec.Instructions))
	b, _ := json.Marshal(struct {
		Args      []string // includes the profile's and spec's sandbox flags
		Dir       string
		Env       map[string]string // encoding/json sorts map keys
		Full      bool
		InstrHash string
	}{buildAppServerArgs(r.cfg, spec, iso), spec.Workdir, env, r.cfg.FullAccess, hex.EncodeToString(sum[:])})
	return string(b)
}

// newSession is a session for one process of spec's conversation.
func (r *runner) newSession(spec harness.Spec, iso *isolation) *appSession {
	s := newAppSession(r.cfg, spec)
	s.iso = iso
	s.billing = func() string { return r.billing(spec) }
	return s
}

// stateNow is the session's state, read under its lock.
func (s *appSession) stateNow() sessState {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.state
}

// adopt gives a session rebuilt from a shim's log the process it follows. The process already
// ran its first turn, so the instructions are not prepended to the next one again.
func (s *appSession) adopt(p *harness.Proc) {
	s.mu.Lock()
	s.instrPending = false
	s.write = p.WriteStdin
	s.mu.Unlock()
}

// replayWait bounds how long an adopted process's session may take to read its log.
const replayWait = 5 * time.Second

// waitIdle waits until the session has rebuilt an idle process from its log, or d passes.
func (s *appSession) waitIdle(d time.Duration) {
	for deadline := time.Now().Add(d); time.Now().Before(deadline); time.Sleep(time.Millisecond) {
		if s.stateNow() == stIdle {
			return
		}
	}
}

// appServerProcSpec is the process spec of a conversation's app-server. Each process or
// reattachment gets its own session, so one spec serves one process only.
func (r *runner) appServerProcSpec(spec harness.Spec, s *appSession, proc **harness.Proc) harness.ProcSpec {
	return harness.ProcSpec{
		Command:       buildAppServerArgs(r.cfg, spec, s.iso),
		Dir:           spec.Workdir,
		Env:           mergeEnv(r.cfg.Env, spec.Env),
		InheritEnv:    r.cfg.InheritEnv,
		KeepStdinOpen: true,
		Respond:       s.respond,
		QuietEvery:    quietEvery,
		QuietActive:   func() bool { return s.stateNow() == stTurn },
		OnExit: func(exitCode int, _ error) (harness.Result, error) {
			unregisterSession(spec.ConversationID, s)
			s.mu.Lock()
			res := harness.Result{SessionID: s.sessionID()}
			s.mu.Unlock()
			if exitCode != 0 && *proc != nil {
				res.FinalText = strings.Join((*proc).StderrTail(), "\n")
			}
			return res, nil
		},
	}
}

// startAppServerTurn runs spec as one turn of its conversation's long-lived app-server process;
// see harness.StartConvTurn. The process outlives ctx, which ends only the turn. Behind the run
// shim it also outlives onett, and the next turn after a restart adopts it if it was idle.
func (r *runner) startAppServerTurn(ctx context.Context, spec harness.Spec) (harness.Session, error) {
	conv := spec.ConversationID
	// cur is the session Encode and Steer address. A process this call starts or adopts replaces
	// it; closures kept by an earlier call's convProc keep pointing at that call's own session.
	iso, err := r.isolationFor(spec)
	if err != nil {
		return nil, fmt.Errorf("isolate: %w", err)
	}
	var cur atomic.Pointer[appSession]
	cur.Store(r.newSession(spec, iso))
	// forNextTurn is the session whose Encode takes a prompt: the live one while its process is
	// idle, else a fresh one that starts a new process.
	forNextTurn := func() *appSession {
		s := cur.Load()
		if st := s.stateNow(); st == stNew || (st == stIdle && sessionFor(conv) == s) {
			return s
		}
		s = r.newSession(spec, iso)
		cur.Store(s)
		return s
	}
	live := liveFromSpec(spec)
	cs := harness.ConvStart{
		Fingerprint: r.appServerFingerprint(spec, iso),
		Live:        liveKey(live),
		Retune: func(prev string) ([]byte, bool) {
			s := sessionFor(conv)
			if s == nil {
				return nil, false
			}
			return s.retune(prev, live)
		},
		Encode: func(prompt string) ([]byte, error) { return forNextTurn().encodeTurn(prompt) },
		EncodeImages: func(prompt string, images []string) ([]byte, error) {
			return forNextTurn().encodeTurnImages(prompt, images)
		},
		Steer: func(text string) error { return cur.Load().steer(text) },
	}
	shim := r.cfg.Shim
	runID := ""
	if shim != nil {
		runID = harness.ConvRunID(conv)
		cs.RunDir = runshim.RunDir(shim.DataDir, runID)
		// replayedIdle is what the last Replay found: the log ends with the process idle.
		var replayedIdle atomic.Bool
		cs.Replay = func() ([]harness.Event, error) {
			s := r.newSession(spec, iso)
			evs, err := harness.ReplayProcessLog(harness.ProcSpec{RunID: runID, Shim: shim, Respond: s.respond}, 0)
			replayedIdle.Store(s.stateNow() == stIdle)
			return idleReplay(evs, s, cs.RunDir), err
		}
		cs.Reattach = func(from int64) (*harness.Proc, error) {
			s := r.newSession(spec, iso)
			var proc *harness.Proc
			ps := r.appServerProcSpec(spec, s, &proc)
			ps.RunID, ps.Shim = runID, shim
			p, err := harness.ReattachProcess(context.Background(), ps, from)
			if err != nil {
				return nil, err
			}
			proc = p
			s.adopt(p)
			if replayedIdle.Load() {
				// ReattachProcess returns while its reader is still feeding the log through
				// the session. The next turn must find the session idle, not half rebuilt.
				s.waitIdle(replayWait)
			}
			registerSession(conv, s)
			cur.Store(s)
			return p, nil
		}
	}
	cs.Start = func(first []byte) (*harness.Proc, error) {
		s := cur.Load() // the session Encode just built the initialize request on
		var proc *harness.Proc
		ps := r.appServerProcSpec(spec, s, &proc)
		ps.RunID, ps.Shim, ps.Stdin = runID, shim, string(first)
		p, err := harness.StartProcess(context.Background(), ps)
		if err != nil {
			return nil, err
		}
		proc = p
		s.attach(p)
		registerSession(conv, s)
		return p, nil
	}
	return harness.StartConvTurn(ctx, spec, cs)
}

// idleReplay makes a replay of a shim's log that ends with the process idle read as "idle at the
// end of the log". reattachConv adopts a process only when the last replayed event is a turn
// result at the log's size; a line Codex writes after turn/completed that yields no event would
// otherwise leave the result short of the end and make an idle process look busy.
func idleReplay(evs []harness.Event, s *appSession, runDir string) []harness.Event {
	if s.stateNow() != stIdle {
		return evs
	}
	last := -1
	for i, ev := range evs {
		if ev.TurnResult != nil {
			last = i
		}
	}
	fi, err := os.Stat(runshim.StreamPath(runDir))
	if last < 0 || err != nil {
		return evs
	}
	evs = evs[:last+1]
	evs[last].Offset = fi.Size()
	return evs
}

// noticeSession is a session whose log starts with one system line. It tells the owner why a
// turn that asked for app-server ran on exec.
type noticeSession struct {
	harness.Session
	events chan harness.Event
}

func withNotice(s harness.Session, text string) harness.Session {
	n := &noticeSession{Session: s, events: make(chan harness.Event, 64)}
	go func() {
		n.events <- event(domain.LogSystem, text)
		for ev := range s.Events() {
			n.events <- ev
		}
		close(n.events)
	}()
	return n
}

func (n *noticeSession) Events() <-chan harness.Event { return n.events }
