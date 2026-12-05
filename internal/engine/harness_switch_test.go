package engine

import (
	"context"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bobbyrc/onett/internal/config"
	"github.com/bobbyrc/onett/internal/domain"
	_ "github.com/bobbyrc/onett/internal/harness/codex" // registers the "codex" harness type
	"github.com/bobbyrc/onett/internal/store"
)

// These tests cover the owner moving an agent to another harness (claude to codex, say) while
// work is in flight. A session ID means nothing to another agent CLI, and only the harness that
// started a run can parse its output.

// retagRuns marks every stored run as started on harness name, as if the agent had used it before
// the owner switched.
func retagRuns(t *testing.T, st store.Store, name string) {
	t.Helper()
	runs, err := st.ListRuns(context.Background(), store.RunFilter{Limit: 100})
	require.NoError(t, err)
	for _, r := range runs {
		_, err := st.UpdateRun(context.Background(), r.ID, func(r *domain.Run) error {
			r.Harness = name
			return nil
		})
		require.NoError(t, err)
	}
}

func TestFollowUpAfterHarnessSwitchStartsAFreshSession(t *testing.T) {
	env, rec, _, _ := fuEnv(t)
	task := env.create(domain.Task{Body: "[fake:block] the task body"})
	env.waitStatus(task.ID, domain.TaskBlocked)
	fuWaitRuns(t, env, task.ID, 1)
	retagRuns(t, env.st, "old-harness")

	_, err := env.e.SendTaskMessage(env.ctx, task.ID, "carry on", "")
	require.NoError(t, err)
	fuWaitRuns(t, env, task.ID, 2)

	got := rec.all()[1]
	assert.Empty(t, got.ResumeSessionID, "the old harness's session is not handed to the new one")
	assert.Contains(t, got.Prompt, "the task body", "a fresh session gets the whole task prompt")
	assert.Contains(t, got.Prompt, "carry on")
}

func TestChatTurnAfterHarnessSwitchStartsAFreshSession(t *testing.T) {
	h := llHarness()
	r, e, convID := cqRig(t, h)
	r.cfg.Chat.SessionIdleTimeout.Duration = -1 // a process per turn, as after a restart

	llSend(t, r, e, convID, "first")
	retagRuns(t, r.st, "old-harness")
	llSend(t, r, e, convID, "second")
	llSend(t, r, e, convID, "third")

	turns := h.Turns()
	require.Len(t, turns, 3)
	assert.Empty(t, turns[1].Resume, "the old harness's session is not resumed")
	assert.True(t, strings.HasPrefix(turns[1].Prompt, harnessSwitchNote), "the agent is told it lost the history")
	assert.Equal(t, "sess-1", turns[2].Resume, "the new harness's own session is resumed from then on")
	assert.NotContains(t, turns[2].Prompt, harnessSwitchNote)
}

func TestReattachAfterHarnessSwitchReadsTheRunWithItsOwnHarness(t *testing.T) {
	f := newReattachFixture(t, time.Hour, time.Hour)
	e1, stop1 := f.engine(time.Now)
	task := f.create(e1)
	run := f.waitStoredBothLines(task.ID)
	stop1()

	// While onett is down the owner moves the agent to a codex harness. The old harness stays in
	// the config, so the running agent can still be read: codex's parser would drop its lines.
	f.cfg.Harness["new"] = config.Harness{Type: "codex", Command: []string{"false"}}
	a := f.cfg.Agents[run.Role]
	a.Harness = "new"
	f.cfg.Agents[run.Role] = a

	require.NoError(t, os.WriteFile(f.gate, nil, 0o644))
	_, _ = f.engine(time.Now)
	f.waitTask(task.ID, domain.TaskDone)
	assert.Equal(t, []string{"line one", "line two", "line three", "line four"}, f.logTexts(run.ID),
		"the reattached run was parsed by the harness that started it")
	assert.Equal(t, domain.RunSucceeded, f.run(task.ID).Status)
	f.waitShimGone(run.ID)
}
