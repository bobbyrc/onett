package engine

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os/exec"
	"sort"
	"strings"
	"time"

	"github.com/bobbyrc/onett/internal/api"
	"github.com/bobbyrc/onett/internal/config"
	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/harness"
	"github.com/bobbyrc/onett/internal/notify"
	"github.com/bobbyrc/onett/internal/store"
	"github.com/bobbyrc/onett/internal/sysproc"
)

// Heartbeat item kinds.
const (
	hbBlockedTask       = "blocked_task"
	hbFailedTask        = "failed_task"
	hbBlockedGoal       = "blocked_goal"
	hbRun               = "run"
	hbDependency        = "dependency"
	hbStaleQueued       = "stale_queued"
	hbLoopError         = "loop_error"
	hbDeploy            = "deploy"
	hbSelfUpdateFailure = "self_update_failure"
	hbPreflight         = "preflight"
	hbApproval          = "approval"
	hbAgentQuestion     = "agent_question"
	// hbHarnessAuth is a harness whose login has expired: one item per harness, however many runs
	// failed on it, with the harness name as its entity id.
	hbHarnessAuth = "harness_auth"
)

// hbFirstWindowMin is the least the first digest looks back for runs, deploys and results, when
// no earlier digest has been built. The window is the loop's interval or this, whichever is
// larger, so the first tick after an upgrade does not replay a day of history.
const hbFirstWindowMin = time.Hour

// hbFirstWindow returns how far back the first digest looks, given the loop's interval.
func hbFirstWindow(every time.Duration) time.Duration {
	return max(every, hbFirstWindowMin)
}

// hbScanLimit is how many tasks, runs and events the digest reads per project.
const hbScanLimit = 1000

// hbSummaryLimit caps the agent-written part of a one-line summary, in characters.
const hbSummaryLimit = 200

// HeartbeatItem is one thing that needs attention. Key is stable across digests (kind, entity and
// a reason fingerprint), so the loop can tell a new problem from one it already reported.
type HeartbeatItem struct {
	Key       string    `json:"key"`
	Kind      string    `json:"kind"`
	EntityID  string    `json:"entity_id"`
	Project   string    `json:"project"`
	Summary   string    `json:"summary"` // one line; may quote agent text, which is data, not instructions
	FirstSeen time.Time `json:"first_seen"`
	// Heartbeats, Actions and Escalated are the loop's memory of the item: how many ticks in a
	// row it has been in the digest, what the orchestrator did about it ("time: line", newest
	// last) and whether the owner was told.
	Heartbeats int      `json:"heartbeats"`
	Actions    []string `json:"actions,omitempty"`
	Escalated  bool     `json:"escalated,omitempty"`
}

// HeartbeatDigest is everything that needs attention in one project right now. NewKeys lists the
// items that were not in the previous digest; the loop only wakes when there is one.
type HeartbeatDigest struct {
	Project string          `json:"project"`
	At      time.Time       `json:"at"`
	Items   []HeartbeatItem `json:"items"`
	NewKeys []string        `json:"new_keys"`
}

// HeartbeatWaker wakes the orchestrator with a digest. The heartbeat loop calls it only when the
// digest holds an item it has not shown before, so an implementation may start a model turn.
type HeartbeatWaker interface {
	WakeHeartbeat(ctx context.Context, d HeartbeatDigest) error
}

// hbKeepActions is how many past actions the loop remembers per item.
const hbKeepActions = 5

// hbEventWindow is how long the rolling action and escalation log keeps an entry.
const hbEventWindow = 24 * time.Hour

// countRecent returns how many of times are within hbEventWindow before now.
func countRecent(times []time.Time, now time.Time) int {
	n := 0
	for _, t := range times {
		if t.After(now.Add(-hbEventWindow)) {
			n++
		}
	}
	return n
}

// pruneEvents drops the entries older than hbEventWindow.
func pruneEvents(times []time.Time, now time.Time) []time.Time {
	var out []time.Time
	for _, t := range times {
		if t.After(now.Add(-hbEventWindow)) {
			out = append(out, t)
		}
	}
	return out
}

// hbItemMemory is what the loop remembers about one item while it stays in the digest.
type hbItemMemory struct {
	EntityID   string    `json:"entity_id"`
	FirstSeen  time.Time `json:"first_seen"`
	Heartbeats int       `json:"heartbeats"`        // consecutive ticks (outside quiet hours) in the digest
	Actions    []string  `json:"actions,omitempty"` // "RFC3339 time: line", newest last
	Escalated  bool      `json:"escalated,omitempty"`
	// EscalatedAt is when the owner was told. Zero for an item escalated before the time was kept.
	EscalatedAt time.Time `json:"escalated_at,omitzero"`
	// Unwoken marks an item the orchestrator has not been shown because the wake failed. It stays
	// new, so the next tick wakes again, while its heartbeats still count towards escalation.
	Unwoken bool `json:"unwoken,omitempty"`
}

// heartbeatState is the loop's memory, kept in LoopState.Cursor: what it knows about each
// reported item (so an unchanged digest does not wake again after a restart, and an action is not
// repeated), when the digest was last built (the start of the window for runs, deploys and
// results), and how far into the Operations conversation it has read. Only the loop writes it.
type heartbeatState struct {
	Items   map[string]hbItemMemory `json:"items,omitempty"`
	BuiltAt time.Time               `json:"built_at"`
	// RepliesAt is the time of the newest orchestrator reply already read.
	RepliesAt time.Time `json:"replies_at,omitempty"`
	// ActionTimes and EscalationTimes log each parsed action line and each escalation sent, so
	// the status card can count them after the items they were about are forgotten. Pruned to
	// hbEventWindow.
	ActionTimes     []time.Time `json:"action_times,omitempty"`
	EscalationTimes []time.Time `json:"escalation_times,omitempty"`
	// Seen is the old format (first-seen time per key). It is read and migrated into Items, and
	// never written.
	Seen map[string]time.Time `json:"seen,omitempty"`
}

// loadHeartbeatState reads a cursor. One that does not parse is dropped: the worst case is one
// repeated wake.
func loadHeartbeatState(cursor string) heartbeatState {
	var s heartbeatState
	if cursor != "" {
		if err := json.Unmarshal([]byte(cursor), &s); err != nil {
			s = heartbeatState{}
		}
	}
	if s.Items == nil {
		s.Items = map[string]hbItemMemory{}
	}
	for key, first := range s.Seen {
		if _, ok := s.Items[key]; ok {
			continue
		}
		// Keys are kind:entity:fingerprint, and an entity id may hold colons.
		id := key
		if i := strings.Index(key, ":"); i >= 0 {
			id = key[i+1:]
		}
		if i := strings.LastIndex(id, ":"); i >= 0 {
			id = id[:i]
		}
		s.Items[key] = hbItemMemory{EntityID: id, FirstSeen: first, Heartbeats: 1}
	}
	s.Seen = nil
	return s
}

// parseHeartbeatReplies finds the "<entity id>: <text>" lines of an orchestrator reply whose id is
// in ids. The id may be wrapped in backticks or bold and the line may start with a list bullet
// or number. Any other line is ignored.
func parseHeartbeatReplies(text string, ids map[string]bool) []hbReplyLine {
	var out []hbReplyLine
	for _, line := range strings.Split(text, "\n") {
		line = strings.TrimSpace(line)
		line = strings.TrimLeft(line, "-*+• \t")
		if i := strings.IndexAny(line, ".)"); i > 0 && i <= 3 && strings.Trim(line[:i], "0123456789") == "" {
			line = strings.TrimSpace(line[i+1:])
		}
		id, rest, ok := strings.Cut(line, ":")
		if !ok {
			continue
		}
		id = strings.Trim(strings.TrimSpace(id), "`*_")
		rest = strings.TrimSpace(strings.TrimLeft(rest, "`*_ "))
		if rest == "" || !ids[id] {
			continue
		}
		out = append(out, hbReplyLine{ID: id, Text: rest})
	}
	return out
}

// hbReplyLine is one parsed line: what the orchestrator said about an entity.
type hbReplyLine struct{ ID, Text string }

// isEscalation reports whether the line asks for the owner.
func (l hbReplyLine) isEscalation() bool {
	return strings.HasPrefix(strings.ToLower(l.Text), "escalate:")
}

// readHeartbeatReplies folds the orchestrator's replies in the Operations conversation since the
// last tick into the items' memory. It returns the keys a reply escalated.
func (e *Engine) readHeartbeatReplies(ctx context.Context, st *heartbeatState) (map[string]bool, error) {
	escalate := map[string]bool{}
	convs, err := e.d.Store.ListConversations(ctx, 10000)
	if err != nil {
		return nil, err
	}
	var ops string
	for _, c := range convs {
		if c.Kind == domain.ConversationOperations {
			ops = c.ID
			break
		}
	}
	if ops == "" {
		return escalate, nil
	}
	msgs, err := e.d.Store.ListChatMessages(ctx, ops)
	if err != nil {
		return nil, err
	}
	ids := map[string]bool{}
	for _, m := range st.Items {
		ids[m.EntityID] = true
	}
	for _, m := range msgs {
		if m.Role != "assistant" || !m.CreatedAt.After(st.RepliesAt) {
			continue
		}
		st.RepliesAt = m.CreatedAt
		for _, l := range parseHeartbeatReplies(m.Text, ids) {
			st.ActionTimes = append(st.ActionTimes, m.CreatedAt.UTC())
			for key, mem := range st.Items {
				if mem.EntityID != l.ID {
					continue
				}
				mem.Actions = append(mem.Actions, m.CreatedAt.UTC().Format(time.RFC3339)+": "+l.Text)
				if len(mem.Actions) > hbKeepActions {
					mem.Actions = mem.Actions[len(mem.Actions)-hbKeepActions:]
				}
				st.Items[key] = mem
				if l.isEscalation() {
					escalate[key] = true
				}
			}
		}
	}
	return escalate, nil
}

// heartbeatLoop builds the project's attention digest and wakes the orchestrator when it holds
// an item not reported before. It does nothing during quiet hours, and no model call when the
// digest is unchanged. It also keeps the per-item memory and escalates to the notifiers an item
// that stays open for escalate_after heartbeats, or that the orchestrator escalated. A failed wake
// does not stop the tick: it still counts, escalates and saves, and then reports the error.
func (e *Engine) heartbeatLoop(ctx context.Context, p *config.Project) error {
	now := e.d.Now()
	hb := e.Config().LoopsFor(p.Name).Heartbeat
	st, err := e.d.Store.GetLoopState(ctx, loopHeartbeat, p.Name)
	if err != nil {
		return fmt.Errorf("heartbeat: loop state: %w", err)
	}
	next := now.Add(hb.Every.Duration).UTC()
	st.NextRunAt = &next

	quiet, err := config.ParseQuietHours(hb.QuietHours)
	if err != nil {
		return fmt.Errorf("heartbeat: quiet_hours: %w", err)
	}
	if quiet.Contains(now.Local()) {
		return e.saveHeartbeat(ctx, st)
	}

	prev := loadHeartbeatState(st.Cursor)
	escalateNow, err := e.readHeartbeatReplies(ctx, &prev)
	if err != nil {
		return fmt.Errorf("heartbeat: read replies: %w", err)
	}
	since := prev.BuiltAt
	if since.IsZero() {
		since = now.Add(-hbFirstWindow(hb.Every.Duration))
	}
	items, err := e.heartbeatItems(ctx, p, hb.StaleQueued.Duration, since)
	if err != nil {
		return fmt.Errorf("heartbeat: %w", err)
	}

	// An item that left the digest is resolved, so it is forgotten.
	digest := HeartbeatDigest{Project: p.Name, At: now.UTC()}
	cur := heartbeatState{Items: map[string]hbItemMemory{}, BuiltAt: now.UTC(), RepliesAt: prev.RepliesAt,
		ActionTimes: pruneEvents(prev.ActionTimes, now), EscalationTimes: pruneEvents(prev.EscalationTimes, now)}
	for _, it := range items {
		mem, known := prev.Items[it.Key]
		if !known {
			mem = hbItemMemory{FirstSeen: now.UTC()}
		}
		if !known || mem.Unwoken {
			digest.NewKeys = append(digest.NewKeys, it.Key)
		}
		mem.Unwoken = false
		mem.EntityID = it.EntityID
		mem.Heartbeats++
		cur.Items[it.Key] = mem
		it.FirstSeen, it.Heartbeats, it.Actions, it.Escalated = mem.FirstSeen, mem.Heartbeats, mem.Actions, mem.Escalated
		digest.Items = append(digest.Items, it)
	}
	st.ItemCount = len(items)

	var wakeErr error
	if len(digest.NewKeys) > 0 && e.heartbeatHarnessBlocked(p, digest.Items) {
		// The orchestrator's own harness cannot log in, so a turn would fail at once and add one
		// more failed run. The items stay new and wake it once the login item clears.
		for _, key := range digest.NewKeys {
			mem := cur.Items[key]
			mem.Unwoken = true
			cur.Items[key] = mem
		}
		cur.BuiltAt = since
	} else if len(digest.NewKeys) > 0 {
		if wakeErr = e.d.Heartbeat.WakeHeartbeat(ctx, digest); wakeErr != nil {
			// The orchestrator has not seen the new items, so they stay new and the next tick wakes
			// again; the window for one-off things (runs, deploys, results) stays where it was, so
			// they are still in that digest. The tick itself goes on: counting and escalation are
			// plain code, and a broken model call must not hide an open item from the owner.
			for _, key := range digest.NewKeys {
				mem := cur.Items[key]
				mem.Unwoken = true
				cur.Items[key] = mem
			}
			// since, not prev.BuiltAt: before the first digest that is zero, and the window would
			// be worked out afresh, and so slide forward, on every failed tick.
			cur.BuiltAt = since
		}
	}

	limit := hb.EscalateAfter
	if limit <= 0 {
		limit = 3
	}
	for _, it := range digest.Items {
		mem := cur.Items[it.Key]
		need := limit
		if it.Kind == hbHarnessAuth {
			need = 1 // only the owner can log in again, so there is nothing to wait for
		}
		if mem.Escalated || (mem.Heartbeats < need && !escalateNow[it.Key]) {
			continue
		}
		mem.Escalated = true
		mem.EscalatedAt = now.UTC()
		cur.Items[it.Key] = mem
		e.escalateHeartbeat(ctx, p, it, mem, now)
		cur.EscalationTimes = append(cur.EscalationTimes, now.UTC())
	}
	raw, err := json.Marshal(cur)
	if err != nil {
		return err
	}
	st.Cursor = string(raw)
	if err := e.saveHeartbeat(ctx, st); err != nil {
		return err
	}
	if wakeErr != nil {
		// Reported after the state is saved, so the loop still shows as failing and tries again.
		return fmt.Errorf("heartbeat: wake: %w", wakeErr)
	}
	return nil
}

// fillHeartbeatView adds the heartbeat-only fields of GET /loops from the loop's state.
func (e *Engine) fillHeartbeatView(ctx context.Context, v *api.LoopView, st domain.LoopState, quietHours string) {
	now := e.d.Now()
	hs := loadHeartbeatState(st.Cursor)
	v.Actions24h = countRecent(hs.ActionTimes, now)
	v.Escalations24h = countRecent(hs.EscalationTimes, now)
	if q, err := config.ParseQuietHours(quietHours); err == nil {
		v.QuietNow = q.Contains(now.Local())
	}
	if convs, err := e.d.Store.ListConversations(ctx, 10000); err == nil {
		for _, c := range convs {
			if c.Kind == domain.ConversationOperations {
				v.OperationsConversationID = c.ID
				break
			}
		}
	}
}

// escalateHeartbeat tells the owner, once, that an item is still open. The text quotes agent
// output, so it is redacted like any other evidence.
func (e *Engine) escalateHeartbeat(ctx context.Context, p *config.Project, it HeartbeatItem, mem hbItemMemory, now time.Time) {
	env := evidenceEnv(p)
	var b strings.Builder
	fmt.Fprintf(&b, "%s\nOpen for %s (%d heartbeats).", firstRunes(redactSecrets(oneLineText(it.Summary), env), hbSummaryLimit),
		now.Sub(mem.FirstSeen).Round(time.Minute), mem.Heartbeats)
	if len(mem.Actions) == 0 {
		b.WriteString("\nNo action tried yet.")
	} else {
		b.WriteString("\nTried:")
		for _, a := range mem.Actions {
			b.WriteString("\n- " + firstRunes(redactSecrets(oneLineText(a), env), hbSummaryLimit))
		}
	}
	path := "/chat"
	if convs, err := e.d.Store.ListConversations(ctx, 10000); err == nil {
		for _, c := range convs {
			if c.Kind == domain.ConversationOperations {
				path = "/chat/" + c.ID
				break
			}
		}
	}
	e.notify(ctx, notify.PriorityHigh, fmt.Sprintf("Needs you: %s %s (%s)", it.Kind, it.EntityID, p.Name), b.String(), path)
}

// saveHeartbeat stores the loop state it filled in. runLoopOnce reloads it afterwards and sets
// the run time and error, keeping these fields.
func (e *Engine) saveHeartbeat(ctx context.Context, st domain.LoopState) error {
	if err := e.d.Store.SaveLoopState(ctx, st); err != nil {
		return fmt.Errorf("heartbeat: save state: %w", err)
	}
	return nil
}

// hbTaskSettled reports whether a task is past needing attention, so its failed runs are history.
func hbTaskSettled(s domain.TaskStatus) bool {
	switch s {
	case domain.TaskDone, domain.TaskMerged, domain.TaskDeploying, domain.TaskCancelled:
		return true
	}
	return false
}

// heartbeatItems collects every attention item of project p, sorted by kind then entity. since
// starts the window for things that happen once (runs, deploys, results).
func (e *Engine) heartbeatItems(ctx context.Context, p *config.Project, stale time.Duration, since time.Time) ([]HeartbeatItem, error) {
	env := evidenceEnv(p)
	now := e.d.Now()
	var items []HeartbeatItem
	add := func(kind, id, reason, summary string) {
		items = append(items, HeartbeatItem{
			Key: kind + ":" + id + ":" + reasonKey(reason), Kind: kind, EntityID: id, Project: p.Name,
			Summary: summary,
		})
	}
	quote := func(s string) string { return firstRunes(oneLine(s, env), hbSummaryLimit) }

	tasks, err := e.d.Store.ListTasks(ctx, store.TaskFilter{Project: p.Name, Limit: hbScanLimit})
	if err != nil {
		return nil, fmt.Errorf("list tasks: %w", err)
	}
	byID := make(map[string]domain.Task, len(tasks))
	for _, t := range tasks {
		byID[t.ID] = t
	}
	// Work in an active goal belongs to that goal's orchestrator, which the goals loop wakes when
	// its tasks settle; the heartbeat leaves it alone so two orchestrators never act on one task.
	// Statuses are loaded once per tick. A task whose goal is blocked, paused or done stays here.
	activeGoals, err := e.d.Store.ListGoals(ctx, store.GoalFilter{Project: p.Name, Statuses: []domain.GoalStatus{domain.GoalActive}, Limit: hbScanLimit})
	if err != nil {
		return nil, fmt.Errorf("list active goals: %w", err)
	}
	goalOwned := make(map[string]bool, len(activeGoals))
	for _, g := range activeGoals {
		goalOwned[g.ID] = true
	}
	for _, t := range tasks {
		if t.GoalID != "" && goalOwned[t.GoalID] {
			continue
		}
		switch t.Status {
		case domain.TaskBlocked, domain.TaskFailed:
			kind := hbBlockedTask
			if t.Status == domain.TaskFailed {
				kind = hbFailedTask
			}
			add(kind, t.ID, t.BlockedReason, fmt.Sprintf("task %q is %s after %d of %d attempts: %s",
				t.Title, t.Status, t.Attempts, t.MaxAttempts, quote(t.BlockedReason)))
		case domain.TaskQueued:
			if len(t.WaitingOn) == 0 && stale > 0 && now.Sub(t.UpdatedAt) >= stale {
				add(hbStaleQueued, t.ID, "", fmt.Sprintf("task %q has been queued for %s", t.Title, now.Sub(t.UpdatedAt).Round(time.Minute)))
			}
			for _, depID := range t.WaitingOn {
				dep, ok := byID[depID]
				if !ok {
					if dep, err = e.d.Store.GetTask(ctx, depID); err != nil {
						if errors.Is(err, store.ErrNotFound) {
							continue
						}
						return nil, fmt.Errorf("get task %s: %w", depID, err)
					}
				}
				if why := hbDependencyProblem(dep.Status); why != "" {
					add(hbDependency, t.ID, depID+" "+string(dep.Status), fmt.Sprintf("task %q waits on %s (%q), which is %s: %s",
						t.Title, depID, dep.Title, dep.Status, why))
				}
			}
		}
		if hbAsksForHuman(t) && !t.UpdatedAt.Before(since) {
			add(hbAgentQuestion, t.ID, t.Summary, fmt.Sprintf("task %q result needs the owner: %s", t.Title, quote(t.Summary)))
		}
	}

	goals, err := e.d.Store.ListGoals(ctx, store.GoalFilter{Project: p.Name, Statuses: []domain.GoalStatus{domain.GoalBlocked}})
	if err != nil {
		return nil, fmt.Errorf("list goals: %w", err)
	}
	for _, g := range goals {
		add(hbBlockedGoal, g.ID, g.Summary, fmt.Sprintf("goal %q is blocked: %s", g.Title, quote(g.Summary)))
	}

	authItems, err := e.harnessAuthItems(ctx, p.Name)
	if err != nil {
		return nil, err
	}
	for _, a := range authItems {
		add(hbHarnessAuth, a.harness, "", fmt.Sprintf("%s login failed on %d run(s) since %s, and no run has worked since: log in again (for claude: `claude auth login`)",
			a.harness, a.count, a.first.UTC().Format("2006-01-02 15:04 MST")))
	}

	runs, err := e.d.Store.ListRuns(ctx, store.RunFilter{
		Project: p.Name, Limit: hbScanLimit,
		Statuses: []domain.RunStatus{domain.RunStalled, domain.RunDenied, domain.RunFailed, domain.RunTimedOut},
	})
	if err != nil {
		return nil, fmt.Errorf("list runs: %w", err)
	}
	for _, r := range runs {
		ended := r.StartedAt
		if r.EndedAt != nil {
			ended = *r.EndedAt
		}
		if ended.Before(since) || runAuthFailure(r) {
			continue
		}
		// A run of a task that later succeeded or was abandoned needs no action.
		t, ok := byID[r.TaskID]
		if !ok {
			if t, err = e.d.Store.GetTask(ctx, r.TaskID); err == nil {
				ok = true
			} else if !errors.Is(err, store.ErrNotFound) {
				return nil, fmt.Errorf("get task %s: %w", r.TaskID, err)
			}
		}
		if ok && hbTaskSettled(t.Status) {
			continue
		}
		title := r.TaskID
		if ok {
			title = fmt.Sprintf("%s (%s)", t.Title, r.TaskID)
		}
		add(hbRun, r.ID, string(r.Status), fmt.Sprintf("%s run of %s %s: %s", r.Role, title, r.Status, quote(r.Error)))
	}

	approvals, err := e.d.Store.ListApprovals(ctx, domain.ApprovalPending)
	if err != nil {
		return nil, fmt.Errorf("list approvals: %w", err)
	}
	for _, a := range approvals {
		if a.Kind == "command" {
			continue
		}
		if a.Project == p.Name {
			add(hbApproval, a.ID, "", fmt.Sprintf("%s approval pending for task %s: %s", a.Kind, a.TaskID, quote(a.Title)))
		}
	}

	deps, err := e.d.Store.ListDeployments(ctx, p.Name, 50)
	if err != nil {
		return nil, fmt.Errorf("list deployments: %w", err)
	}
	for _, d := range deps {
		if (d.State == domain.DeployFailed || d.State == domain.DeployRolledBack) && !d.UpdatedAt.Before(since) {
			add(hbDeploy, d.ID, string(d.State), fmt.Sprintf("deploy of %s %s: %s", shortSHA(d.Ref), d.State, quote(d.Notes)))
		}
	}

	states, err := e.d.Store.ListLoopStates(ctx)
	if err != nil {
		return nil, fmt.Errorf("list loop states: %w", err)
	}
	for _, s := range states {
		if s.Project == p.Name && s.LastError != "" && s.Name != loopHeartbeat {
			add(hbLoopError, s.Name, s.LastError, fmt.Sprintf("loop %s is failing: %s", s.Name, quote(s.LastError)))
		}
	}

	// A failed self-update is kept by the self_update loop and stays here until the daemon runs
	// another version. It is not found from its event: that ages out while the failure is open.
	if f, ok, err := e.openSelfUpdateFailure(ctx, p.Name); err != nil {
		return nil, fmt.Errorf("self-update failure: %w", err)
	} else if ok {
		add(hbSelfUpdateFailure, shortSHA(f.Ref), "", quote(f.Message))
	}

	for _, pf := range e.Preflight() {
		if pf.Project == p.Name && !pf.OK {
			add(hbPreflight, p.Name, pf.Path+" "+pf.Error, "preflight failing: "+quote(pf.Summary()))
		}
	}

	sort.SliceStable(items, func(i, j int) bool {
		if items[i].Kind != items[j].Kind {
			return items[i].Kind < items[j].Kind
		}
		return items[i].EntityID < items[j].EntityID
	})
	return items, nil
}

// hbDependencyProblem says what is wrong with a task another task waits on, or "" when nothing is.
func hbDependencyProblem(s domain.TaskStatus) string {
	switch s {
	case domain.TaskBlocked, domain.TaskFailed, domain.TaskCancelled:
		return "it will not land without help"
	case domain.TaskMerged, domain.TaskDeploying, domain.TaskDone:
		return "it already landed, so the wait should have cleared"
	}
	return ""
}

// hbAsksForHuman reports whether a task's latest result needs the owner. Blocked, failed, queued,
// running and cancelled tasks have their own items.
func hbAsksForHuman(t domain.Task) bool {
	switch t.Status {
	case domain.TaskBlocked, domain.TaskFailed, domain.TaskQueued, domain.TaskRunning, domain.TaskCancelled:
		return false
	}
	return t.Kind != domain.KindQuestion && resultNeedsHuman(t.Summary)
}

// humanPhrases are the words an agent uses when it cannot go on without a person.
var humanPhrases = []string{
	"needs a human", "need a human", "needs human", "need human",
	"needs the owner", "need the owner", "needs an owner", "need an owner",
	"waiting for the owner", "waiting on the owner", "owner decision", "owner to decide",
	"human intervention", "human review needed",
}

// resultNeedsHuman reports whether an agent's result text says it needs a human or ends with a
// question to the owner. It is conservative: a question that does not address the owner or the
// reader ("why does this fail?") does not count.
func resultNeedsHuman(text string) bool {
	text = strings.ToLower(strings.TrimSpace(text))
	if text == "" {
		return false
	}
	for _, ph := range humanPhrases {
		if strings.Contains(text, ph) {
			return true
		}
	}
	lines := strings.Split(text, "\n")
	last := strings.TrimSpace(lines[len(lines)-1])
	if !strings.HasSuffix(last, "?") {
		return false
	}
	// Only the last sentence: an earlier "you" does not make the final question the owner's.
	if i := strings.LastIndexAny(strings.TrimSuffix(last, "?"), ".!"); i >= 0 {
		last = last[i+1:]
	}
	for _, w := range strings.FieldsFunc(last, func(r rune) bool { return !(r >= 'a' && r <= 'z') }) {
		switch w {
		case "owner", "you", "your", "yours":
			return true
		}
	}
	return false
}

// reasonKey fingerprints a reason so a changed reason is a new item. An empty reason has none.
func reasonKey(reason string) string {
	reason = strings.Join(strings.Fields(reason), " ")
	if reason == "" {
		return "-"
	}
	sum := sha256.Sum256([]byte(reason))
	return hex.EncodeToString(sum[:4])
}

// runAuthFailure reports whether a run failed because its harness could not log in. The Claude CLI
// ends such a run at once with "Failed to authenticate: ...", and no retry can succeed until the
// owner logs in again, so it is a credentials problem and not an ordinary failed run.
func runAuthFailure(r domain.Run) bool {
	return r.Status == domain.RunFailed && isAuthFailureText(r.Error)
}

// isAuthFailureText recognises the two ways a logged-out CLI reports itself: Claude's
// "Failed to authenticate", and Codex's 401 once its retries run out ("unexpected status 401
// Unauthorized: Missing bearer or basic authentication in header").
func isAuthFailureText(s string) bool {
	if strings.Contains(s, "Failed to authenticate") {
		return true
	}
	return strings.Contains(s, "401 Unauthorized") && strings.Contains(s, "Missing bearer")
}

// hbAuth is one harness with an open login failure.
type hbAuth struct {
	harness string
	count   int       // failed runs since the last good one
	first   time.Time // when the oldest of them started
}

// harnessAuthItems finds the harnesses whose newest runs failed to log in. A harness is open until
// one of its runs next succeeds, so the item outlives the digest window, and the count and first
// time cover every failed run since the last success. Runs are read newest first.
func (e *Engine) harnessAuthItems(ctx context.Context, project string) ([]hbAuth, error) {
	runs, err := e.d.Store.ListRuns(ctx, store.RunFilter{Project: project, Limit: hbScanLimit})
	if err != nil {
		return nil, fmt.Errorf("list runs: %w", err)
	}
	done := map[string]bool{} // harness has had a run that worked, so older failures are history
	open := map[string]*hbAuth{}
	for _, r := range runs {
		if r.Harness == "" || done[r.Harness] {
			continue
		}
		switch {
		case r.Status == domain.RunSucceeded:
			done[r.Harness] = true
		case runAuthFailure(r):
			a := open[r.Harness]
			if a == nil {
				a = &hbAuth{harness: r.Harness}
				open[r.Harness] = a
			}
			a.count++
			a.first = r.StartedAt
		}
	}
	out := make([]hbAuth, 0, len(open))
	for name, a := range open {
		// While the item is open the heartbeat starts no turn on this harness, so a run may never
		// succeed to clear it. Ask the CLI whether the login works again instead.
		if h, ok := e.Config().Harness[name]; ok {
			if in, known := e.d.HarnessLoggedIn(ctx, h); known && in {
				continue
			}
		}
		out = append(out, *a)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].harness < out[j].harness })
	return out, nil
}

// harnessLoggedIn asks the harness's own adapter whether it is logged in (harness.LoginChecker),
// and falls back to the Claude probe for harness types whose adapter has none.
func harnessLoggedIn(ctx context.Context, h config.Harness) (loggedIn, known bool) {
	if hh, err := harness.New(harness.Config{
		Type: h.Type, Command: h.Command, Args: h.Args, Env: h.Env, InheritEnv: h.InheritEnv,
	}); err == nil {
		if lc, ok := hh.(harness.LoginChecker); ok {
			return lc.LoggedIn(ctx)
		}
	}
	return claudeLoggedIn(ctx, h)
}

// claudeLoggedIn runs `claude auth status`, which prints JSON with a loggedIn flag, with the
// agent environment (never onett's own). Other harness types have no such check.
func claudeLoggedIn(ctx context.Context, h config.Harness) (loggedIn, known bool) {
	if h.Type != "claude-code" {
		return false, false
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	args := append([]string(nil), h.Command...)
	if len(args) == 0 {
		args = []string{"claude"}
	}
	cmd := exec.CommandContext(ctx, args[0], append(args[1:], "auth", "status")...)
	cmd.Env = sysproc.AgentEnv(h.InheritEnv, h.Env)
	// A logged-out CLI may exit non-zero yet still print the JSON, so read the output either way.
	out, _ := cmd.Output()
	var st struct {
		LoggedIn *bool `json:"loggedIn"`
	}
	if json.Unmarshal(out, &st) != nil || st.LoggedIn == nil {
		return false, false
	}
	return *st.LoggedIn, true
}

// heartbeatHarnessBlocked reports whether the digest holds a login failure on the harness the
// orchestrator runs on: a wake would fail the same way.
func (e *Engine) heartbeatHarnessBlocked(p *config.Project, items []HeartbeatItem) bool {
	agent, ok := e.Config().AgentsFor(p.Name)[chatAgentName]
	if !ok {
		return false
	}
	for _, it := range items {
		if it.Kind == hbHarnessAuth && it.EntityID == agent.Harness {
			return true
		}
	}
	return false
}
