// Package engine is onett's brain: the scheduler and run supervisor (scheduler.go,
// runner.go, supervise.go), the recurring loops (loop_*.go), and the api.Controller
// implementation (controller.go, chat.go). This file and helpers.go are the shared contract
// those files build on.
package engine

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os/exec"
	"sync"
	"sync/atomic"
	"time"

	"github.com/bobbyrc/onett/internal/attach"
	"github.com/bobbyrc/onett/internal/config"
	"github.com/bobbyrc/onett/internal/deploy"
	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/events"
	"github.com/bobbyrc/onett/internal/harness"
	"github.com/bobbyrc/onett/internal/notify"
	"github.com/bobbyrc/onett/internal/observe"
	"github.com/bobbyrc/onett/internal/scm"
	"github.com/bobbyrc/onett/internal/store"
	"github.com/bobbyrc/onett/internal/workspace"
)

// Deps are the engine's collaborators. The *For factories exist so tests can inject fakes;
// cmd/onett wires the real implementations.
type Deps struct {
	Config     *config.Config
	Store      store.Store
	Bus        events.Bus
	Notifier   notify.Notifier
	Workspaces *workspace.Manager
	// Attachments stores the files attached to chat. Nil turns attachments off.
	Attachments *attach.Manager
	Logger      *slog.Logger

	SCMFor       func(p *config.Project) (scm.SCM, error)
	HarnessFor   func(name string, h config.Harness) (harness.Harness, error)
	DeployerFor  func(p *config.Project) (deploy.Deployer, error)
	ObserversFor func(p *config.Project) (map[string]observe.Observer, error)
	// ReloadConfig re-reads the config file (config.Load on the current path by default).
	ReloadConfig func(path string) (*config.Config, error)
	// AfterReload applies the parts of a new config that live outside the engine (notifiers,
	// chat channels). It runs after the new config is in place, so an error means the config
	// was saved and swapped in but part of it is not running; ReloadConfig returns it.
	AfterReload func(ctx context.Context, cfg *config.Config) error

	// AgentEnv is added to every agent session (e.g. PATH, and the read-only worker token). It
	// must not hold the owner or agent token: worker agents may not act on onett, or one could
	// approve its own work.
	AgentEnv map[string]string
	// OrchestratorEnv is added only to orchestrator (chat) sessions: ONETT_API and
	// ONETT_TOKEN, so the orchestrator can run the `onett` CLI.
	OrchestratorEnv map[string]string
	// Version is the running build's version (`onett version`); the self_update loop compares
	// it with the newest release. Empty or "dev..." means a build that never self-updates.
	Version string
	// StartUpdater starts the self-update command and returns its PID and a function that waits
	// for it. Default: cmd.Start and cmd.Wait. Tests replace it.
	StartUpdater func(cmd *exec.Cmd) (pid int, wait func() error, err error)
	// Heartbeat is woken by the heartbeat loop when its digest has a new item. Default: a turn in the Operations conversation.
	Heartbeat HeartbeatWaker
	// HarnessLoggedIn reports whether a harness's login works, without starting an agent turn. The
	// heartbeat asks it while a login-failure item is open, so the item clears once the owner logs
	// in again even if no other run happens. known is false when the harness type has no such
	// check. Default: the adapter's own probe when it has one (harness.LoginChecker, e.g. codex),
	// else `claude auth status` for claude-code. Tests replace it.
	HarnessLoggedIn func(ctx context.Context, h config.Harness) (loggedIn, known bool)
	// Now defaults to time.Now.
	Now func() time.Time
	// SchedulerTick is how often the scheduler looks for work without being woken (default 5s).
	SchedulerTick time.Duration
}

// Engine runs the factory. Create with New, then Run.
type Engine struct {
	d Deps

	cfgMu sync.RWMutex
	cfg   *config.Config

	pre *preflight // preflight.go

	selfUpd selfUpdateState // loop_self_update.go

	// holds are the harnesses held for a rate limit; see hold.go.
	holds holdTable

	paused atomic.Bool
	// pauseInfo is why the factory is paused (nil when running or when the pause predates
	// reasons). Persisted as LoopState {Name: pauseReasonLoop}.
	pauseInfo atomic.Pointer[domain.PauseInfo]
	wake      chan struct{}

	// convMu serialises the steps that decide how a task agent conversation continues, so two
	// messages cannot both start a follow-up or both create the conversation.
	convMu sync.Mutex
	// taskTreeMu keeps task creation from changing a parent/child tree during cancellation or retry.
	taskTreeMu sync.Mutex

	runsMu sync.Mutex
	active map[string]*activeRun // by run ID

	// loopMu serialises each (loop, project) pair so a manual RunLoop never overlaps a tick.
	loopMu    sync.Mutex
	loopLocks map[string]*sync.Mutex

	// kicks holds one channel per loop name; loops.go creates them in startLoops.
	kickMu sync.Mutex
	kicks  map[string]chan string

	// projPaused holds projects paused at runtime by the owner (persisted as LoopState
	// {Name: controlLoop, Project: name, Cursor: "paused"}). Guarded by projMu.
	projMu     sync.Mutex
	projPaused map[string]bool

	// mergeRetryMu guards mergeRetries: transient merge failures seen per task and head commit
	// (see mergeRefused). Kept in memory; a restart only grants a few more tries.
	mergeRetryMu sync.Mutex
	mergeRetries map[string]int
	// changeMu guards changes: what the shepherd last read about each task's pull request, by
	// task ID (see task_change.go). Kept in memory; after a restart the next pass fills it again.
	changeMu sync.Mutex
	changes  map[string]taskChangeEntry

	// followups tracks tasks delegated from chat; see chat_followup.go.
	followups *chatFollowups
	// opsMu serialises finding or creating the Operations conversation.
	opsMu sync.Mutex
	// trigMu serialises finding or creating a trigger's conversation.
	trigMu sync.Mutex

	// budgetMu guards budgetDay, the local date the daily-budget notice was last sent.
	budgetMu  sync.Mutex
	budgetDay string

	// issueReportLocks holds one mutex per task ID (*sync.Mutex), making reportToIssue's
	// read-comment-save of its cursor one step per task. Each terminal write starts its own
	// goroutine, so two writes of the same status would otherwise both read an empty cursor and
	// both post. A single lock for all tasks would let one slow GitHub call hold up every report.
	issueReportLocks sync.Map

	// baseCtx is Run's context: work not tied to a request (chat replies) derives from it so
	// shutdown cancels it. Set at the start of Run; nil before.
	baseCtx context.Context

	// lifeMu guards stopped; goTracked refuses new goroutines once Run is shutting down.
	lifeMu  sync.Mutex
	stopped bool
	wg      sync.WaitGroup
}

// activeRun is a live harness session the engine can cancel.
type activeRun struct {
	runID   string
	taskID  string // "" for chat runs
	project string
	cancel  context.CancelFunc
	// reason is set before cancel to say why (shown in the run's error and the task's
	// blocked reason): "cancelled by user", "stalled: no output for 15m", ...
	reason atomic.Value // string

	// detach is set at shutdown on a run whose agent may outlive onett: supervise then lets go of
	// the agent instead of killing it, and the next start reattaches. See reattach.go.
	detach atomic.Bool
	// reattached marks a run picked up again after a restart; supervise seeds its stall clock
	// from the stored last_output_at instead of the time of the restart.
	reattached bool

	// sess is the live harness session, set once Start succeeds; guarded by sessMu.
	sessMu sync.Mutex
	sess   harness.Session

	// continueRoot is set by runTask when its run succeeded: the root of the conversation to
	// continue once the run is no longer registered as live. Written and read by the run's own
	// goroutine only.
	continueRoot string
}

// New validates deps and returns an engine. It does not start anything.
func New(d Deps) (*Engine, error) {
	if d.Config == nil || d.Store == nil || d.Bus == nil || d.Workspaces == nil {
		return nil, errors.New("engine: Config, Store, Bus and Workspaces are required")
	}
	if d.SCMFor == nil || d.HarnessFor == nil {
		return nil, errors.New("engine: SCMFor and HarnessFor are required")
	}
	if d.Logger == nil {
		d.Logger = slog.Default()
	}
	if d.Notifier == nil {
		d.Notifier = noopNotifier{}
	}
	if d.Now == nil {
		d.Now = time.Now
	}
	if err := d.Store.ReconcileProjects(context.Background(), configuredProjectIdentities(d.Config)); err != nil {
		return nil, fmt.Errorf("engine: import project identities: %w", err)
	}
	if d.SchedulerTick == 0 {
		d.SchedulerTick = 5 * time.Second
	}
	e := &Engine{
		d:            d,
		pre:          newPreflight(),
		cfg:          d.Config,
		wake:         make(chan struct{}, 1),
		active:       map[string]*activeRun{},
		loopLocks:    map[string]*sync.Mutex{},
		kicks:        map[string]chan string{},
		projPaused:   map[string]bool{},
		mergeRetries: map[string]int{},
		changes:      map[string]taskChangeEntry{},
		followups:    newChatFollowups(),
	}
	if d.Heartbeat == nil {
		e.d.Heartbeat = operationsWaker{e}
	}
	if d.HarnessLoggedIn == nil {
		e.d.HarnessLoggedIn = harnessLoggedIn
	}
	return e, nil
}

// Run recovers state left by a previous process, then runs the scheduler and every loop until
// ctx is cancelled. It cancels live runs and waits for them before returning.
func (e *Engine) Run(ctx context.Context) error {
	e.lifeMu.Lock()
	e.baseCtx = ctx
	e.lifeMu.Unlock()
	if err := e.recover(ctx); err != nil {
		return fmt.Errorf("engine recover: %w", err)
	}
	e.reportSelfUpdate(ctx) // loop_self_update.go
	// Worktrees from runs that ended in an earlier process are swept in the background, so a
	// large project's cleanup does not delay the scheduler.
	for _, p := range e.Config().Projects {
		e.goTracked(func() { e.sweepWorktrees(ctx, p) })
	}
	e.goTracked(func() { e.sweepRunScratch(ctx) }) // run_scratch.go
	e.goTracked(func() { e.housekeepLoop(ctx) })   // housekeeping.go
	e.wg.Add(1)
	go func() {
		defer e.wg.Done()
		e.runScheduler(ctx) // scheduler.go
	}()
	e.startLoops(ctx)                               // loops.go
	e.goTracked(func() { e.chatFollowupLoop(ctx) }) // chat_followup.go
	<-ctx.Done()
	e.lifeMu.Lock()
	e.stopped = true
	e.lifeMu.Unlock()
	e.cancelAllRuns("onett is shutting down")
	e.wg.Wait()
	harness.StopConversations() // idle long-lived chat agents; a busy one was cancelled above
	return nil
}

// errStopped is returned by work refused because the engine is shutting down.
var errStopped = errors.New("onett is shutting down")

// goTracked runs fn in a goroutine that Run waits for. It returns false (and does not run fn)
// once Run has begun shutting down, so no goroutine starts after wg.Wait.
func (e *Engine) goTracked(fn func()) bool {
	e.lifeMu.Lock()
	defer e.lifeMu.Unlock()
	if e.stopped {
		return false
	}
	e.wg.Add(1)
	go func() {
		defer e.wg.Done()
		fn()
	}()
	return true
}

// recover fixes state a crashed or restarted process left behind: runs still marked live are
// ended (unless their agent is still running behind a shim and reattachRun takes them over): a
// task run whose agent is gone is interrupted and its task resumes without using an attempt, any
// other run is failed. Running tasks are re-queued, busy conversations released, and the pause switch restored.
func (e *Engine) recover(ctx context.Context) error {
	st, err := e.d.Store.GetLoopState(ctx, controlLoop, "")
	if err != nil {
		return err
	}
	e.paused.Store(st.Cursor == "paused")
	if st.Cursor == "paused" {
		if ps, err := e.d.Store.GetLoopState(ctx, pauseReasonLoop, ""); err == nil && ps.Cursor != "" {
			var info domain.PauseInfo
			if json.Unmarshal([]byte(ps.Cursor), &info) == nil {
				e.pauseInfo.Store(&info)
			}
		}
	}
	states, err := e.d.Store.ListLoopStates(ctx)
	if err != nil {
		return err
	}
	e.projMu.Lock()
	for _, s := range states {
		if s.Name == controlLoop && s.Project != "" && s.Cursor == "paused" {
			e.projPaused[s.Project] = true
		}
	}
	e.projMu.Unlock()
	e.restoreHolds(states)

	runs, err := e.d.Store.ListRuns(ctx, store.RunFilter{
		Statuses: []domain.RunStatus{domain.RunStarting, domain.RunRunning}, Limit: 1000,
	})
	if err != nil {
		return err
	}
	// reattached holds the tasks whose run was picked up again: they are still running.
	reattached := map[string]bool{}
	reattachedRuns := map[string]bool{} // by run ID: includes orchestrator turns, which have no task
	for _, r := range runs {
		if e.reattachRun(ctx, r) {
			reattached[r.TaskID] = true
			reattachedRuns[r.ID] = true
			continue
		}
		status, msg := domain.RunFailed, restartedRunError
		if e.interruptible(ctx, r) {
			status, msg = domain.RunInterrupted, "onett restarted and the agent's shim is gone; the run resumes from its session"
			e.ingestStreamLog(ctx, r)
		}
		now := e.d.Now().UTC()
		if _, err := e.d.Store.UpdateRun(ctx, r.ID, func(r *domain.Run) error {
			r.Status, r.Error, r.EndedAt = status, msg, &now
			return nil
		}); err != nil {
			return err
		}
	}

	// No run is live at startup, so every running task is orphaned — including one claimed by
	// the scheduler just before a crash, before its run row existed.
	tasks, err := e.d.Store.ListTasks(ctx, store.TaskFilter{
		Statuses: []domain.TaskStatus{domain.TaskRunning}, Limit: 10000,
	})
	if err != nil {
		return err
	}
	for _, t := range tasks {
		if reattached[t.ID] {
			continue
		}
		resume, err := e.interruptedByRestart(ctx, t.ID)
		if err != nil {
			return err
		}
		if resume {
			// The restart, not the agent, ended the run: give the attempt back and resume.
			if _, _, err := e.setTaskFrom(ctx, t.ID, []domain.TaskStatus{domain.TaskRunning},
				"re-queued to resume after restart", func(t *domain.Task) error {
					t.Status = domain.TaskQueued
					if t.Attempts > 0 {
						t.Attempts--
					}
					return nil
				}); err != nil {
				return err
			}
			continue
		}
		if t.Attempts >= t.MaxAttempts {
			// The attempt that was running counted, so this task has no attempts left.
			e.blockTaskFrom(context.WithoutCancel(ctx), t.ID, []domain.TaskStatus{domain.TaskRunning},
				"onett restarted during the last attempt and attempts are exhausted")
			continue
		}
		if _, _, err := e.setTaskFrom(ctx, t.ID, []domain.TaskStatus{domain.TaskRunning},
			"re-queued after restart", func(t *domain.Task) error {
				t.Status = domain.TaskQueued
				return nil
			}); err != nil {
			return err
		}
	}

	convs, err := e.d.Store.ListConversations(ctx, 1000)
	if err != nil {
		return err
	}
	for _, c := range convs {
		if c.Busy && reattachedRuns[c.ActiveRunID] {
			continue // its turn went on running behind its shim and has been taken over
		}
		if c.Busy {
			// An orchestrator turn that lost its agent is run again; any other busy
			// conversation is released. Whether a restart ended the turn's run is read from the
			// stored run, so a start that failed after ending the run is finished by the next one.
			ended, err := e.turnEndedByRestart(ctx, c.ActiveRunID)
			if err != nil {
				return err
			}
			if e.rerunInterrupted(ctx, c, map[string]bool{c.ActiveRunID: ended}) {
				continue
			}
			if _, err := e.d.Store.UpdateConversation(ctx, c.ID, func(c *domain.Conversation) error {
				c.Busy = false
				c.ActiveRunID = ""
				return nil
			}); err != nil {
				return err
			}
		}
	}
	return nil
}

// interruptedByRestart reports whether the latest run of a running task ended interrupted. Only
// recover ends a run that way, and it re-queues the task next, so a task still running behind an
// interrupted run is one whose recovery stopped between those two writes: on this start, or on an
// earlier one that failed or was killed. It is read from the run row, not kept in memory, so the
// next start finishes what a failed one began. It also holds for a task the scheduler claimed
// again after an interruption when onett died before the new run row existed: no agent ran on
// that claim either.
func (e *Engine) interruptedByRestart(ctx context.Context, taskID string) (bool, error) {
	runs, err := e.d.Store.ListRuns(ctx, store.RunFilter{TaskID: taskID, Limit: 1}) // newest first
	if err != nil {
		return false, err
	}
	return len(runs) == 1 && runs[0].Status == domain.RunInterrupted, nil
}

// turnEndedByRestart reports whether recover ended the run of a busy conversation, on this start
// or on an earlier one that failed or was killed before it reached the conversation. A run that
// ended by itself (a crash between storing the reply and clearing the busy flag) finished its
// turn. Like interruptedByRestart, the answer is read from the run row, not kept in memory.
func (e *Engine) turnEndedByRestart(ctx context.Context, runID string) (bool, error) {
	if runID == "" {
		return false, nil
	}
	r, err := e.d.Store.GetRun(ctx, runID)
	if errors.Is(err, store.ErrNotFound) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return r.Status == domain.RunFailed && r.Error == restartedRunError, nil
}

// restartedRunError is the error recover gives a run it ends as failed. recover reads it back as
// well: see turnEndedByRestart.
const restartedRunError = "onett restarted during this run"

// controlLoop is the LoopState name that persists the pause switch (Cursor "paused").
const controlLoop = "control"

// pauseReasonLoop is the LoopState name that persists why the factory is paused (Cursor holds a
// domain.PauseInfo as JSON).
const pauseReasonLoop = "control_pause"

type noopNotifier struct{}

func (noopNotifier) Notify(context.Context, notify.Notification) error { return nil }
