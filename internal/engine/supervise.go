package engine

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync/atomic"
	"time"

	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/harness"
)

// logFlushLines and logFlushEvery bound how long a log line waits before it is stored and
// published: whichever comes first.
const (
	logFlushLines = 50
	logFlushEvery = 300 * time.Millisecond
)

// supervise streams a session into the run's log (store + run.log events), enforces the stall
// and denial rules (cancelling the session and recording the reason on ar), waits for the
// session, and stores the run's final state. onEvent (may be nil) sees every event. It returns
// the harness result, the run's final status and the reason ("" for a normal end).
//
// Denials and stalls cancel the run's context (ar.cancel), which kills the session. The reason
// is recorded on ar first, so the status below reflects why the run ended.
//
// A run behind a shim has two more duties. It stores the shim stream offset of the last stored
// line, with last_output_at, after each flush, so a restarted onett can reattach without losing
// or repeating a line. And when onett shuts down (ar.detach) it lets go of the agent instead of
// killing it and returns domain.RunRunning without touching the run: it is still running. A run
// that ar.reattached is seeded with its stored last_activity_at, so the stall clock carries over
// independently of whether the harness emitted real output.
func (e *Engine) supervise(ctx context.Context, run domain.Run, sess harness.Session, ar *activeRun, onEvent func(harness.Event)) (harness.Result, domain.RunStatus, string) {
	bg := context.WithoutCancel(ctx)
	limits := e.Config().Limits
	stall := limits.StallTimeout.Duration

	started := run.StartedAt
	if started.IsZero() {
		started = e.d.Now()
	}
	lastRealOutput := run.LastOutputAt
	if lastRealOutput.IsZero() {
		lastRealOutput = started
	}
	lastOutputAt := atomic.Int64{} // unix nanos persisted for UI and reattach; synthetic notes do not advance it
	lastOutputAt.Store(lastRealOutput.UnixNano())
	lastActivity := atomic.Int64{} // watchdog clock; starts when supervision begins, after setup
	watchdogSeed := watchdogBaseline(run, ar.reattached, e.d.Now())
	lastActivity.Store(watchdogSeed.UnixNano())
	e.saveProgress(bg, run.ID, 0, time.Unix(0, lastOutputAt.Load()), watchdogSeed)
	done := make(chan struct{})

	// Kill the session when the run's context ends (timeout, cancellation, stall, denial), or
	// let it go on running when onett itself is shutting down.
	go func() {
		select {
		case <-ctx.Done():
			if d, ok := sess.(harness.Detacher); ok && ar.detach.Load() && d.Detach() {
				return
			}
			sess.Cancel()
		case <-done:
		}
	}()

	// Stall watchdog: no output for stall means the run is stuck.
	if stall > 0 {
		interval := min(time.Second, stall/4)
		go func() {
			tick := time.NewTicker(interval)
			defer tick.Stop()
			for {
				select {
				case <-done:
					return
				case <-ctx.Done():
					return
				case <-tick.C:
					idle := e.d.Now().Sub(time.Unix(0, lastActivity.Load()))
					if idle > stall {
						ar.reason.CompareAndSwap(nil, fmt.Sprintf("stalled: no output for %s", stall))
						ar.cancel()
						return
					}
				}
			}
		}()
	}

	// streamed is the shim offset after the last event received; saved is the last one stored.
	var streamed, saved int64
	flush := func(lines []domain.LogLine) {
		e.storeRunLogs(bg, run, lines)
		// The lines are stored now, so the offset after them may be too. A hard stop between the
		// two writes repeats at most this one batch after reattach, never skips one.
		if len(lines) > 0 || streamed > saved {
			saved = streamed
			e.saveProgress(bg, run.ID, saved, time.Unix(0, lastOutputAt.Load()), time.Unix(0, lastActivity.Load()))
		}
	}

	ticker := time.NewTicker(logFlushEvery)
	defer ticker.Stop()
	events := sess.Events()
	var batch []domain.LogLine
	savedSession := false
	// prompt sums the prompt tokens of the run's model requests so far; lastPrompt is the latest.
	var prompt, lastPrompt int64
	for events != nil {
		select {
		case ev, ok := <-events:
			if !ok {
				events = nil
				continue
			}
			now := e.d.Now()
			if !ev.Synthetic { // a harness note about silence is not output, or it would defeat the stall watchdog
				lastOutputAt.Store(now.UnixNano())
				lastActivity.Store(now.UnixNano())
			}
			if ev.Offset > streamed {
				streamed = ev.Offset
			}
			if ev.SessionID != "" && !savedSession {
				savedSession = true
				e.updateRun(bg, run.ID, func(r *domain.Run) error {
					r.SessionID = ev.SessionID
					return nil
				})
			}
			if ev.ContextTokens > 0 && ev.Kind == "" {
				// Live context size: not a log line, only the run's current fill. Each event is one
				// model request, so the sizes also add up to the input the run has used so far. An
				// adapter may report one request more than once; a repeat has the same size, which
				// two requests in a row do not, because the prompt grows with every answer.
				if ev.ContextTokens != lastPrompt {
					prompt += ev.ContextTokens
					lastPrompt = ev.ContextTokens
				}
				soFar := e.costSoFar(run.Harness, prompt)
				e.updateRun(bg, run.ID, func(r *domain.Run) error {
					r.ContextTokens = ev.ContextTokens
					// Never lowered: after a restart the sum starts again from the reattach point.
					if soFar > r.CostUSD {
						r.CostUSD, r.CostEstimated = soFar, true
					}
					return nil
				})
				continue
			}
			if ev.Kind == domain.LogDenial {
				ar.reason.CompareAndSwap(nil, "denied: "+ev.Text)
				ar.cancel()
			}
			at := ev.Time
			if at.IsZero() {
				at = now
			}
			batch = append(batch, domain.LogLine{RunID: run.ID, Time: at, Kind: ev.Kind, Text: ev.Text, ToolID: ev.ToolID})
			if onEvent != nil {
				onEvent(ev)
			}
			if len(batch) >= logFlushLines {
				flush(batch)
				batch = nil
			}
		case <-ticker.C:
			flush(batch)
			batch = nil
		}
	}
	flush(batch)

	res, err := sess.Wait()
	close(done)
	if errors.Is(err, harness.ErrDetached) {
		return res, domain.RunRunning, ""
	}

	reason := reasonOf(ar)
	if reason == "" && errors.Is(ctx.Err(), context.DeadlineExceeded) {
		reason = fmt.Sprintf("timed out after %s", limits.RunTimeout.Duration)
	}

	status := domain.RunSucceeded
	switch {
	case strings.HasPrefix(reason, "denied"):
		status = domain.RunDenied
	case strings.HasPrefix(reason, "stalled"):
		status = domain.RunStalled
	case strings.HasPrefix(reason, "timed out"):
		status = domain.RunTimedOut
	case reason != "":
		status = domain.RunCancelled
	case len(res.Denials) > 0:
		status = domain.RunDenied
		reason = "denied: " + strings.Join(res.Denials, "; ")
	case res.RateLimit != nil:
		// Not a failure: the harness's limit ended the run. The caller holds the harness and
		// re-queues the task (or tells the chat). Recorded as cancelled, with the harness's words.
		status = domain.RunCancelled
		reason = "rate limited: " + res.RateLimit.Message
	case err != nil || res.IsError:
		status = domain.RunFailed
	}
	if res.RateLimit == nil && status == domain.RunSucceeded {
		e.clearHold(ctx, run.Harness)
	}

	var errMsg string
	switch {
	case status != domain.RunFailed:
		errMsg = reason
	case err != nil:
		errMsg = err.Error()
	case res.FinalText != "":
		errMsg = "agent ended with an error: " + lastChars(res.FinalText, 1000)
	default:
		errMsg = fmt.Sprintf("agent exited with code %d", res.ExitCode)
	}

	endedAt := e.d.Now().UTC()
	lastOut := time.Unix(0, lastOutputAt.Load()).UTC()
	e.updateRun(bg, run.ID, func(r *domain.Run) error {
		r.Status = status
		r.EndedAt = &endedAt
		r.ExitCode = res.ExitCode
		r.Billing = res.Billing
		if b := e.Config().Harness[run.Harness].Billing; b == harness.BillingMetered || b == harness.BillingSubscription {
			r.Billing = b
		}
		// A run that ends without a cost or tokens to estimate one from (stopped, stalled, timed
		// out) keeps its cost so far: the money was spent.
		if res.CostUSD > 0 {
			r.CostUSD, r.CostEstimated = res.CostUSD, false
		} else if p := e.Config().Harness[run.Harness].Price; p != nil {
			if est := p.Estimate(res.InputTokens, res.CachedInputTokens, res.OutputTokens); est > 0 {
				r.CostUSD, r.CostEstimated = est, true
			}
		}
		r.InputTokens = res.InputTokens
		r.OutputTokens = res.OutputTokens
		r.CachedInputTokens = res.CachedInputTokens
		r.CacheWriteTokens = res.CacheWriteTokens
		if res.ContextTokens > 0 {
			r.ContextTokens = res.ContextTokens // else keep the live value streamed during the run
		}
		r.ContextWindow = res.ContextWindow
		if res.SessionID != "" {
			r.SessionID = res.SessionID
		}
		r.Error = errMsg
		r.LastOutputAt = lastOut
		r.LastActivityAt = time.Unix(0, lastActivity.Load()).UTC()
		return nil
	})
	return res, status, reason
}

func watchdogBaseline(run domain.Run, reattached bool, now time.Time) time.Time {
	if reattached {
		if !run.LastActivityAt.IsZero() {
			return run.LastActivityAt
		}
		if !run.LastOutputAt.IsZero() { // runs saved before last_activity_at existed
			return run.LastOutputAt
		}
	}
	return now
}

// costSoFar estimates what a run in flight has cost from the prompt tokens of its model requests
// so far, so that the daily budget can count it before it ends. Every token is priced as cached
// input, the cheapest kind, and output is left out, so the figure stays at or below the cost the
// run reports when it ends and the budget never stops runs on a guess that is too high. It is
// therefore 0 unless the harness's price has a cached-input rate (the full input rate can be ten
// times too high for a run that reads mostly from cache), and 0 for a harness set to subscription
// billing, which the budget leaves out.
func (e *Engine) costSoFar(harnessName string, promptTokens int64) float64 {
	h := e.Config().Harness[harnessName]
	if h.Price == nil || h.Price.CachedInputPerMTok <= 0 || h.Billing == harness.BillingSubscription {
		return 0
	}
	return float64(promptTokens) * h.Price.CachedInputPerMTok / 1e6
}

// saveProgress stores how far into the run's shim output the log goes, when it last produced real
// output, and the watchdog baseline. It publishes nothing.
func (e *Engine) saveProgress(ctx context.Context, runID string, offset int64, lastOutput, lastActivity time.Time) {
	_, err := e.d.Store.UpdateRun(ctx, runID, func(r *domain.Run) error {
		if offset > r.StreamOffset {
			r.StreamOffset = offset
		}
		if lastOutput.After(r.LastOutputAt) || r.LastOutputAt.IsZero() {
			r.LastOutputAt = lastOutput.UTC()
		}
		if lastActivity.After(r.LastActivityAt) || r.LastActivityAt.IsZero() {
			r.LastActivityAt = lastActivity.UTC()
		}
		return nil
	})
	if err != nil {
		e.d.Logger.Error("save run progress", "run", runID, "err", err)
	}
}

// storeRunLogs appends lines to the run's log and tells subscribers. It logs a failure and also
// returns it, for callers that must not move on past lines that were not stored.
func (e *Engine) storeRunLogs(ctx context.Context, run domain.Run, lines []domain.LogLine) error {
	if len(lines) == 0 {
		return nil
	}
	stored, err := e.d.Store.AppendRunLogs(ctx, run.ID, lines)
	if err != nil {
		e.d.Logger.Error("store run log", "run", run.ID, "err", err)
		return err
	}
	e.d.Bus.Emit(ctx, domain.EvRunLog, run.Project, run.TaskID, run.ID, "", stored)
	return nil
}

// appendRunLog stores one line of kind on the run's log, as supervise does for agent output.
func (e *Engine) appendRunLog(ctx context.Context, runID string, kind domain.LogKind, text string) {
	run, err := e.d.Store.GetRun(ctx, runID)
	if err != nil {
		e.d.Logger.Error("store run log: read run", "run", runID, "err", err)
		return
	}
	e.storeRunLogs(ctx, run, []domain.LogLine{{RunID: runID, Time: e.d.Now(), Kind: kind, Text: text}})
}
