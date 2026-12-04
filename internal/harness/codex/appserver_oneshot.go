package codex

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"sync"

	"github.com/bobbyrc/onett/internal/harness"
	"github.com/bobbyrc/onett/internal/runshim"
)

// A one-shot run (a task's worker, reviewer or loop agent) on Codex's app-server: one process,
// one turn. Unlike a chat turn nothing keeps the process afterwards: stdin is closed when the turn
// ends, the server exits on it, and OnExit hands the engine the Result the session machine built.
// See docs/design/codex-app-server.md, sections 5 (one-shot reattach) and 10, task 9.

// oneShot holds the end of a one-turn process: the Result the machine produced and the process
// whose stdin must be closed once it has. Either may arrive first (a reattach replays the log
// before its Proc is returned), so each side finishes the job if the other is already there.
type oneShot struct {
	mu   sync.Mutex
	res  *harness.Result
	proc *harness.Proc
}

// done records the turn's result and, if the process is known, lets it go.
func (o *oneShot) done(res harness.Result) {
	o.mu.Lock()
	o.res = &res
	p := o.proc
	o.mu.Unlock()
	if p != nil {
		p.CloseStdin()
	}
}

// attach gives the oneShot its process; a turn already seen in the log ends it at once.
func (o *oneShot) attach(p *harness.Proc) {
	o.mu.Lock()
	o.proc = p
	ended := o.res != nil
	o.mu.Unlock()
	if ended {
		p.CloseStdin()
	}
}

func (o *oneShot) result() (harness.Result, bool) {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.res == nil {
		return harness.Result{}, false
	}
	return *o.res, true
}

// respond is ProcSpec.Respond for the session: the machine's lines, with its turn result taken out
// of the event stream. A one-shot run's engine reads the Result from Wait, and a result event
// with no log line would show up in its log as an empty line.
func (o *oneShot) respond(s *appSession) func(string, bool) ([]harness.Event, []byte) {
	return func(line string, replay bool) ([]harness.Event, []byte) {
		evs, reply := s.respond(line, replay)
		out := make([]harness.Event, 0, len(evs))
		for _, ev := range evs {
			if ev.TurnResult != nil {
				o.done(*ev.TurnResult)
				continue
			}
			out = append(out, ev)
		}
		return out, reply
	}
}

// exitResult is the Result of a process that ended: the turn's own when it finished, else an
// error saying the server left before it did.
func (o *oneShot) exitResult(s *appSession, tail []string) harness.Result {
	if res, ok := o.result(); ok {
		return res
	}
	s.mu.Lock()
	res := harness.Result{SessionID: s.sessionID(), IsError: true, Billing: s.billingValue()}
	s.mu.Unlock()
	res.FinalText = "codex app-server exited before the turn finished"
	if len(tail) > 0 {
		res.FinalText += ": " + strings.Join(tail, "\n")
	}
	return res
}

// oneShotProcSpec is the process spec of a one-shot run's app-server. Each process or
// reattachment gets its own session and oneShot, so one spec serves one process only.
func (r *runner) oneShotProcSpec(spec harness.Spec, s *appSession, o *oneShot, proc **harness.Proc) harness.ProcSpec {
	return harness.ProcSpec{
		Command:       buildAppServerArgs(r.cfg, spec, s.iso),
		Dir:           spec.Workdir,
		Env:           mergeEnv(r.cfg.Env, spec.Env),
		InheritEnv:    r.cfg.InheritEnv,
		KeepStdinOpen: true,
		Respond:       o.respond(s),
		QuietEvery:    quietEvery,
		RunID:         spec.RunID,
		Shim:          r.cfg.Shim,
		OnExit: func(int, error) (harness.Result, error) {
			var tail []string
			if *proc != nil {
				tail = (*proc).StderrTail()
			}
			return o.exitResult(s, tail), nil
		},
	}
}

// startAppServerRun runs spec as one turn on its own app-server process.
func (r *runner) startAppServerRun(ctx context.Context, spec harness.Spec) (harness.Session, error) {
	iso, err := r.isolationFor(spec)
	if err != nil {
		return nil, fmt.Errorf("isolate: %w", err)
	}
	s := r.newSession(spec, iso)
	first, err := s.encodeTurn(spec.Prompt) // the initialize request; the server's replies drive the rest
	if err != nil {
		return nil, err
	}
	o := &oneShot{}
	var proc *harness.Proc
	ps := r.oneShotProcSpec(spec, s, o, &proc)
	ps.Stdin = string(first)
	p, err := harness.StartProcess(ctx, ps)
	if err != nil {
		return nil, err
	}
	proc = p
	o.attach(p)
	return p, nil
}

// reattachAppServerRun follows an app-server run that an earlier onett started behind the shim.
func (r *runner) reattachAppServerRun(ctx context.Context, spec harness.Spec, from int64) (harness.Session, error) {
	// A reattached process is already running with its flags; a denylist that cannot be read
	// now only affects the session's thread/start payload, which a running process never resends.
	iso, _ := r.isolationFor(spec)
	s := r.newSession(spec, iso)
	o := &oneShot{}
	var proc *harness.Proc
	p, err := harness.ReattachProcess(ctx, r.oneShotProcSpec(spec, s, o, &proc), from)
	if err != nil {
		return nil, err
	}
	proc = p
	o.attach(p) // a turn that ended before the restart, with stdin still open, ends now
	return p, nil
}

// replayAppServerRun parses a dead shim's log with a fresh session.
func (r *runner) replayAppServerRun(spec harness.Spec, from int64) ([]harness.Event, error) {
	s := r.newSession(spec, nil)
	return harness.ReplayProcessLog(harness.ProcSpec{
		RunID: spec.RunID, Shim: r.cfg.Shim, Respond: (&oneShot{}).respond(s),
	}, from)
}

// appServerWanted is the setting-based guess for a run that has written nothing: app-server is on
// and, when isolated, the owner's MCP servers can be listed (else Start fell back to exec).
func (r *runner) appServerWanted(spec harness.Spec) bool {
	if !r.cfg.AppServer {
		return false
	}
	_, err := r.isolationFor(spec)
	return err == nil
}

// isAppServerRun says whether the run behind the shim is an app-server process: the first line it
// wrote is the response to our initialize request, where an exec run's is an event of its own. A
// run that has written nothing yet is judged by the current settings.
func (r *runner) isAppServerRun(spec harness.Spec) bool {
	if r.cfg.Shim == nil || spec.RunID == "" {
		return r.appServerWanted(spec)
	}
	f, err := os.Open(runshim.StreamPath(runshim.RunDir(r.cfg.Shim.DataDir, spec.RunID)))
	if err != nil {
		return r.appServerWanted(spec)
	}
	defer f.Close()
	line, _ := bufio.NewReaderSize(f, 64<<10).ReadString('\n')
	var m rpcMsg
	if json.Unmarshal([]byte(strings.TrimSpace(line)), &m) != nil || len(m.ID) == 0 {
		return strings.TrimSpace(line) == "" && r.appServerWanted(spec)
	}
	kind, _, ok := parseReqID(m.ID)
	return ok && kind == idInit
}
