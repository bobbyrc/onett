package sqlite

import (
	"context"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/store"
)

func TestReconcileProjectsReplacesIdentityWhenRepositoryChanges(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "onett.db")
	s, err := Open(path)
	require.NoError(t, err)
	require.NoError(t, s.ReconcileProjects(ctx, []domain.ProjectIdentity{{Name: "alpha", Repo: "org/alpha", Path: "/a"}}))
	original, err := s.GetProjectIdentity(ctx, "alpha")
	require.NoError(t, err)
	require.NoError(t, s.ReconcileProjects(ctx, []domain.ProjectIdentity{{Name: "alpha", Repo: "org/alpha2", Path: "/a2"}}))
	updated, err := s.GetProjectIdentity(ctx, "alpha")
	require.NoError(t, err)
	assert.NotEqual(t, original.ID, updated.ID)
	assert.Equal(t, "org/alpha2", updated.Repo)
	archived, err := s.GetProjectIdentityByID(ctx, original.ID)
	require.NoError(t, err)
	assert.True(t, archived.Archived)
	require.NoError(t, s.Close())

	s, err = Open(path)
	require.NoError(t, err)
	t.Cleanup(func() { _ = s.Close() })
	reopened, err := s.GetProjectIdentity(ctx, "alpha")
	require.NoError(t, err)
	assert.Equal(t, updated, reopened)
}

func TestReconcileProjectsArchivesAndReaddGetsNewIdentity(t *testing.T) {
	s := newStore(t)
	ctx := context.Background()
	require.NoError(t, s.ReconcileProjects(ctx, []domain.ProjectIdentity{{Name: "alpha", Repo: "org/repo"}}))
	first, err := s.GetProjectIdentity(ctx, "alpha")
	require.NoError(t, err)
	require.NoError(t, s.ReconcileProjects(ctx, nil))
	archived, err := s.GetProjectIdentityByID(ctx, first.ID)
	require.NoError(t, err)
	assert.True(t, archived.Archived)
	_, err = s.GetProjectIdentity(ctx, "alpha")
	assert.ErrorIs(t, err, store.ErrNotFound)

	require.NoError(t, s.ReconcileProjects(ctx, []domain.ProjectIdentity{{Name: "alpha", Repo: "org/repo"}}))
	second, err := s.GetProjectIdentity(ctx, "alpha")
	require.NoError(t, err)
	assert.NotEqual(t, first.ID, second.ID)
	assert.Equal(t, "org/repo", archived.Repo, "archived records retain their original fields")
}

func TestRenameProjectIdentityPreservesIdentity(t *testing.T) {
	s := newStore(t)
	ctx := context.Background()
	require.NoError(t, s.ReconcileProjects(ctx, []domain.ProjectIdentity{{Name: "old", Repo: "org/repo", Path: "/repo"}}))
	old, err := s.GetProjectIdentity(ctx, "old")
	require.NoError(t, err)
	conv, err := s.CreateConversation(ctx, domain.Conversation{Project: "old", ProjectID: old.ID, Title: "linked"})
	require.NoError(t, err)
	trigger, err := s.CreateTrigger(ctx, domain.Trigger{ID: "trigger-old", Name: "release", Project: "old", Prompt: "check release", Kind: domain.TriggerSchedule})
	require.NoError(t, err)
	firing, err := s.CreateTriggerFiring(ctx, domain.TriggerFiring{ID: "firing-old", TriggerID: trigger.ID, Cause: domain.FiringCauseManual, Outcome: domain.FiringStarted})
	require.NoError(t, err)
	require.NoError(t, s.SaveLoopState(ctx, domain.LoopState{Name: "heartbeat", Project: "old", Cursor: "cursor-1", LastError: "kept"}))
	renamed, err := s.RenameProjectIdentity(ctx, "old", "new")
	require.NoError(t, err)
	assert.Equal(t, old.ID, renamed.ID)
	assert.Equal(t, "new", renamed.Name)
	assert.Equal(t, "/repo", renamed.Path)
	_, err = s.GetProjectIdentity(ctx, "old")
	assert.ErrorIs(t, err, store.ErrNotFound)
	got, err := s.GetProjectIdentity(ctx, "new")
	require.NoError(t, err)
	assert.Equal(t, old.ID, got.ID)
	renamedConv, err := s.GetConversation(ctx, conv.ID)
	require.NoError(t, err)
	assert.Equal(t, conv.ID, renamedConv.ID)
	assert.Equal(t, old.ID, renamedConv.ProjectID)
	assert.Equal(t, "new", renamedConv.Project)
	renamedTrigger, err := s.GetTrigger(ctx, trigger.ID)
	require.NoError(t, err)
	assert.Equal(t, trigger.ID, renamedTrigger.ID)
	assert.Equal(t, "new", renamedTrigger.Project)
	assert.Equal(t, trigger.Prompt, renamedTrigger.Prompt)
	firings, err := s.ListTriggerFirings(ctx, trigger.ID, 10)
	require.NoError(t, err)
	require.Len(t, firings, 1)
	assert.Equal(t, firing.ID, firings[0].ID)
	state, err := s.GetLoopState(ctx, "heartbeat", "new")
	require.NoError(t, err)
	assert.Equal(t, "cursor-1", state.Cursor)
	assert.Equal(t, "kept", state.LastError)
	oldState, err := s.GetLoopState(ctx, "heartbeat", "old")
	require.NoError(t, err)
	assert.Empty(t, oldState.Cursor)
}

func TestProjectRenameIntentRecoversAcrossConfigWrite(t *testing.T) {
	s := newStore(t)
	ctx := context.Background()
	require.NoError(t, s.ReconcileProjects(ctx, []domain.ProjectIdentity{{Name: "old", Repo: "acme/old", Path: "/repo"}}))
	before, err := s.GetProjectIdentity(ctx, "old")
	require.NoError(t, err)
	require.NoError(t, s.BeginProjectRename(ctx, "old", "new"))
	// Simulate a process exit after the YAML write but before the explicit SQLite update.
	require.NoError(t, s.ReconcileProjects(ctx, []domain.ProjectIdentity{{Name: "new", Repo: "acme/old", Path: "/repo"}}))
	after, err := s.GetProjectIdentity(ctx, "new")
	require.NoError(t, err)
	assert.Equal(t, before.ID, after.ID)
}

func TestProjectIDBackfillAndNameReuseStayIsolated(t *testing.T) {
	s := newStore(t)
	ctx := context.Background()
	legacy, err := s.CreateTask(ctx, domain.Task{Project: "alpha", Title: "legacy", Status: domain.TaskQueued})
	require.NoError(t, err)
	legacyGoal, err := s.CreateGoal(ctx, domain.Goal{Project: "alpha", Title: "legacy goal", Status: domain.GoalActive})
	require.NoError(t, err)
	legacyRun, err := s.CreateRun(ctx, domain.Run{TaskID: legacy.ID, Project: "alpha", Status: domain.RunRunning})
	require.NoError(t, err)
	assert.Empty(t, legacy.ProjectID)
	require.NoError(t, s.ReconcileProjects(ctx, []domain.ProjectIdentity{{Name: "alpha"}}))
	first, err := s.GetProjectIdentity(ctx, "alpha")
	require.NoError(t, err)
	backfilled, err := s.GetTask(ctx, legacy.ID)
	require.NoError(t, err)
	assert.Equal(t, first.ID, backfilled.ProjectID)
	backfilledGoal, err := s.GetGoal(ctx, legacyGoal.ID)
	require.NoError(t, err)
	assert.Equal(t, first.ID, backfilledGoal.ProjectID)
	backfilledRun, err := s.GetRun(ctx, legacyRun.ID)
	require.NoError(t, err)
	assert.Equal(t, first.ID, backfilledRun.ProjectID)

	require.NoError(t, s.ReconcileProjects(ctx, nil))
	require.NoError(t, s.ReconcileProjects(ctx, []domain.ProjectIdentity{{Name: "alpha"}}))
	second, err := s.GetProjectIdentity(ctx, "alpha")
	require.NoError(t, err)
	assert.NotEqual(t, first.ID, second.ID)
	current, err := s.CreateTask(ctx, domain.Task{Project: "alpha", Title: "current", Status: domain.TaskQueued})
	require.NoError(t, err)
	assert.Equal(t, second.ID, current.ProjectID)
	currentGoal, err := s.CreateGoal(ctx, domain.Goal{Project: "alpha", Title: "current goal", Status: domain.GoalActive})
	require.NoError(t, err)
	assert.Equal(t, second.ID, currentGoal.ProjectID)
	oldRows, err := s.ListTasks(ctx, store.TaskFilter{ProjectID: first.ID})
	require.NoError(t, err)
	require.Len(t, oldRows, 1)
	assert.Equal(t, legacy.ID, oldRows[0].ID)
	newRows, err := s.ListTasks(ctx, store.TaskFilter{ProjectID: second.ID})
	require.NoError(t, err)
	require.Len(t, newRows, 1)
	assert.Equal(t, current.ID, newRows[0].ID)
	oldGoals, err := s.ListGoals(ctx, store.GoalFilter{ProjectID: first.ID})
	require.NoError(t, err)
	require.Len(t, oldGoals, 1)
	assert.Equal(t, legacyGoal.ID, oldGoals[0].ID)
	newGoals, err := s.ListGoals(ctx, store.GoalFilter{ProjectID: second.ID})
	require.NoError(t, err)
	require.Len(t, newGoals, 1)
	assert.Equal(t, currentGoal.ID, newGoals[0].ID)

	run, err := s.CreateRun(ctx, domain.Run{TaskID: current.ID, Project: "alpha", Status: domain.RunRunning})
	require.NoError(t, err)
	assert.Equal(t, second.ID, run.ProjectID)
	oldRuns, err := s.ListRuns(ctx, store.RunFilter{ProjectID: first.ID})
	require.NoError(t, err)
	require.Len(t, oldRuns, 1)
	assert.Equal(t, legacyRun.ID, oldRuns[0].ID)
	newRuns, err := s.ListRuns(ctx, store.RunFilter{ProjectID: second.ID})
	require.NoError(t, err)
	require.Len(t, newRuns, 1)
	assert.Equal(t, run.ID, newRuns[0].ID)
}

func TestLastHealthyDeploymentFiltersReusedProjectNameByIdentity(t *testing.T) {
	s := newStore(t)
	ctx := context.Background()
	require.NoError(t, s.ReconcileProjects(ctx, []domain.ProjectIdentity{{Name: "alpha", Repo: "acme/old", Path: "/old"}}))
	oldIdentity, err := s.GetProjectIdentity(ctx, "alpha")
	require.NoError(t, err)
	old, err := s.CreateDeployment(ctx, domain.Deployment{Project: "alpha", ProjectID: oldIdentity.ID,
		Ref: "old-ref", State: domain.DeployHealthy, StartedAt: time.Unix(1, 0)})
	require.NoError(t, err)
	require.NoError(t, s.ReconcileProjects(ctx, nil))
	require.NoError(t, s.ReconcileProjects(ctx, []domain.ProjectIdentity{{Name: "alpha", Repo: "acme/new", Path: "/new"}}))
	newIdentity, err := s.GetProjectIdentity(ctx, "alpha")
	require.NoError(t, err)
	_, err = s.CreateDeployment(ctx, domain.Deployment{Project: "alpha", ProjectID: newIdentity.ID,
		Ref: "new-ref", State: domain.DeployHealthy, StartedAt: time.Unix(2, 0)})
	require.NoError(t, err)
	got, err := s.LastHealthyDeployment(ctx, "alpha", newIdentity.ID)
	require.NoError(t, err)
	assert.NotEqual(t, old.ID, got.ID)
	assert.Equal(t, "new-ref", got.Ref)
}

func TestReconcileRestoresFactoryAuthorityForLegacyGoalConversation(t *testing.T) {
	s := newStore(t)
	ctx := context.Background()
	require.NoError(t, s.ReconcileProjects(ctx, []domain.ProjectIdentity{{Name: "alpha", Repo: "org/alpha", Path: "/alpha"}}))
	identity, err := s.GetProjectIdentity(ctx, "alpha")
	require.NoError(t, err)
	goal, err := s.CreateGoal(ctx, domain.Goal{Project: "alpha", ProjectID: identity.ID, Title: "legacy", Status: domain.GoalActive})
	require.NoError(t, err)
	conv, err := s.CreateConversation(ctx, domain.Conversation{Project: "alpha", ProjectID: identity.ID, GoalID: goal.ID})
	require.NoError(t, err)
	_, err = s.UpdateGoal(ctx, goal.ID, func(g *domain.Goal) error { g.ConversationID = conv.ID; return nil })
	require.NoError(t, err)

	require.NoError(t, s.ReconcileProjects(ctx, []domain.ProjectIdentity{{Name: "alpha", Repo: "org/alpha", Path: "/alpha"}}))
	goal, err = s.GetGoal(ctx, goal.ID)
	require.NoError(t, err)
	assert.Equal(t, identity.ID, goal.ProjectID, "ownership remains attached to the project")
	assert.False(t, goal.Scoped, "legacy goals remain Factory-origin")
	conv, err = s.GetConversation(ctx, conv.ID)
	require.NoError(t, err)
	assert.Empty(t, conv.ProjectID, "legacy Factory goal authority is not narrowed by reconciliation")
}

func TestSignalAndFrictionDedupeKeysIncludeProjectIdentity(t *testing.T) {
	s := newStore(t)
	ctx := context.Background()
	oldSignal, _, err := s.UpsertSignal(ctx, domain.Signal{Project: "alpha", Source: "sentry", SignalObservation: domain.SignalObservation{Fingerprint: "same"}})
	require.NoError(t, err)
	oldFriction, _, err := s.UpsertFriction(ctx, domain.Friction{Project: "alpha", Fingerprint: "same"})
	require.NoError(t, err)
	require.NoError(t, s.ReconcileProjects(ctx, []domain.ProjectIdentity{{Name: "alpha"}}))
	first, err := s.GetProjectIdentity(ctx, "alpha")
	require.NoError(t, err)
	backfilledSignal, err := s.GetProjectIdentityByID(ctx, first.ID)
	require.NoError(t, err)
	assert.False(t, backfilledSignal.Archived)

	require.NoError(t, s.ReconcileProjects(ctx, nil))
	require.NoError(t, s.ReconcileProjects(ctx, []domain.ProjectIdentity{{Name: "alpha"}}))
	second, err := s.GetProjectIdentity(ctx, "alpha")
	require.NoError(t, err)
	newSignal, isNew, err := s.UpsertSignal(ctx, domain.Signal{Project: "alpha", Source: "sentry", SignalObservation: domain.SignalObservation{Fingerprint: "same"}})
	require.NoError(t, err)
	assert.True(t, isNew)
	assert.Equal(t, second.ID, newSignal.ProjectID)
	assert.NotEqual(t, oldSignal.ID, newSignal.ID)
	signals, err := s.ListSignals(ctx, "alpha", 20)
	require.NoError(t, err)
	assert.Len(t, signals, 2)

	newFriction, isNew, err := s.UpsertFriction(ctx, domain.Friction{Project: "alpha", Fingerprint: "same"})
	require.NoError(t, err)
	assert.True(t, isNew)
	assert.Equal(t, second.ID, newFriction.ProjectID)
	assert.NotEqual(t, oldFriction.ID, newFriction.ID)
	friction, err := s.ListFriction(ctx, "alpha", 20)
	require.NoError(t, err)
	assert.Len(t, friction, 2)
}

func TestConcurrentProjectReconcileKeepsOneIdentity(t *testing.T) {
	s := newStore(t)
	ctx := context.Background()
	const n = 12
	var wg sync.WaitGroup
	errs := make(chan error, n)
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			errs <- s.ReconcileProjects(ctx, []domain.ProjectIdentity{{Name: "alpha", Repo: "org/repo"}})
		}()
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		require.NoError(t, err)
	}
	got, err := s.GetProjectIdentity(ctx, "alpha")
	require.NoError(t, err)
	var count int
	require.NoError(t, s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM project_identities WHERE archived = 0`).Scan(&count))
	assert.Equal(t, 1, count)
	assert.NotEmpty(t, got.ID)
}

func TestProjectReconcileLeavesLegacyConversationHistoryUntouched(t *testing.T) {
	s := newStore(t)
	ctx := context.Background()
	conv, err := s.CreateConversation(ctx, domain.Conversation{ID: "legacy-id", Project: "alpha", Title: "legacy"})
	require.NoError(t, err)
	msg, err := s.AppendChatMessage(ctx, domain.ChatMessage{ID: "legacy-message", ConversationID: conv.ID, Role: "user", Text: "preserve"})
	require.NoError(t, err)
	require.NoError(t, s.ReconcileProjects(ctx, []domain.ProjectIdentity{{Name: "alpha", Repo: "org/repo"}}))
	got, err := s.GetConversation(ctx, conv.ID)
	require.NoError(t, err)
	assert.Equal(t, conv.ID, got.ID)
	assert.Equal(t, conv.Title, got.Title)
	assert.Empty(t, got.ProjectID, "legacy chat is not silently converted to fixed project scope")
	msgs, err := s.ListChatMessages(ctx, conv.ID)
	require.NoError(t, err)
	require.Len(t, msgs, 1)
	assert.Equal(t, msg.ID, msgs[0].ID)
	assert.Equal(t, msg.Text, msgs[0].Text)
}

func TestProjectIdentityMigrationPreservesExistingConversations(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	scopeVersion := 0
	for i, migration := range migrations {
		if strings.Contains(migration, "CREATE TABLE project_identities") {
			scopeVersion = i + 1
			break
		}
	}
	require.NotZero(t, scopeVersion)
	resetTo(t, s, scopeVersion-1)
	_, err := s.db.ExecContext(ctx, `INSERT INTO conversations (id, updated_at, data) VALUES
		('legacy-id', 1, '{"id":"legacy-id","project":"alpha","title":"legacy"}')`)
	require.NoError(t, err)
	_, err = s.db.ExecContext(ctx, `INSERT INTO chat_messages (id, conversation_id, created_at, data) VALUES
		('legacy-message', 'legacy-id', 1, '{"id":"legacy-message","conversation_id":"legacy-id","role":"user","text":"keep me"}')`)
	require.NoError(t, err)
	require.NoError(t, migrate(ctx, s.db))

	got, err := s.GetConversation(ctx, "legacy-id")
	require.NoError(t, err)
	assert.Equal(t, "legacy-id", got.ID)
	assert.Equal(t, "legacy", got.Title)
	assert.Empty(t, got.ProjectID)
	msgs, err := s.ListChatMessages(ctx, "legacy-id")
	require.NoError(t, err)
	require.Len(t, msgs, 1)
	assert.Equal(t, "legacy-message", msgs[0].ID)
	assert.Equal(t, "keep me", msgs[0].Text)
}

func TestCreateConversationWithFirstMessageIsIdempotent(t *testing.T) {
	s := newStore(t)
	ctx := context.Background()
	require.NoError(t, s.ReconcileProjects(ctx, []domain.ProjectIdentity{{Name: "alpha"}}))
	identity, err := s.GetProjectIdentity(ctx, "alpha")
	require.NoError(t, err)
	conv := domain.Conversation{Project: "alpha", ProjectID: identity.ID, Title: "first"}
	legacyConv, err := s.CreateConversation(ctx, domain.Conversation{Project: "alpha", Title: "legacy defaults"})
	require.NoError(t, err)
	assert.Empty(t, legacyConv.ProjectID)
	message := domain.ChatMessage{Role: "user", Text: "start", Queued: true}
	firstConv, firstMessage, created, err := s.CreateConversationWithFirstMessage(ctx, conv, message, "request-1")
	require.NoError(t, err)
	assert.True(t, created)
	assert.True(t, firstMessage.Queued)

	retryConv, retryMessage, created, err := s.CreateConversationWithFirstMessage(ctx, conv, domain.ChatMessage{Role: "user", Text: "different retry body"}, "request-1")
	require.NoError(t, err)
	assert.False(t, created)
	assert.Equal(t, firstConv.ID, retryConv.ID)
	assert.Equal(t, firstMessage.ID, retryMessage.ID)
	assert.Equal(t, "start", retryMessage.Text)
	convs, err := s.ListConversations(ctx, 20)
	require.NoError(t, err)
	assert.Len(t, convs, 2, "legacy default conversation and scoped conversation remain distinct")
	msgs, err := s.ListChatMessages(ctx, firstConv.ID)
	require.NoError(t, err)
	assert.Len(t, msgs, 1)
}

func TestCreateConversationWithFirstMessageRejectsStaleScope(t *testing.T) {
	s := newStore(t)
	ctx := context.Background()
	require.NoError(t, s.ReconcileProjects(ctx, []domain.ProjectIdentity{{Name: "alpha"}}))
	identity, err := s.GetProjectIdentity(ctx, "alpha")
	require.NoError(t, err)
	require.NoError(t, s.ReconcileProjects(ctx, nil))
	_, _, _, err = s.CreateConversationWithFirstMessage(ctx,
		domain.Conversation{Project: "alpha", ProjectID: identity.ID},
		domain.ChatMessage{Role: "user", Text: "no"}, "request-1")
	assert.ErrorIs(t, err, store.ErrNotFound)
}

func TestAppendMessageRejectsOwnerSendAfterProjectArchive(t *testing.T) {
	s := newStore(t)
	ctx := context.Background()
	require.NoError(t, s.ReconcileProjects(ctx, []domain.ProjectIdentity{{Name: "alpha"}}))
	identity, err := s.GetProjectIdentity(ctx, "alpha")
	require.NoError(t, err)
	conv, err := s.CreateConversation(ctx, domain.Conversation{Project: "alpha", ProjectID: identity.ID})
	require.NoError(t, err)
	require.NoError(t, s.ReconcileProjects(ctx, nil))
	_, err = s.AppendChatMessage(ctx, domain.ChatMessage{ConversationID: conv.ID, Role: "user", Text: "too late"})
	assert.ErrorIs(t, err, store.ErrNotFound)
	_, err = s.AppendChatMessage(ctx, domain.ChatMessage{ConversationID: conv.ID, Role: "assistant", Text: "archive remains readable"})
	require.NoError(t, err, "agent replies and turn errors can be archived after removal")
}

func TestAppendMessageKeepsLegacyMissingConversationBehavior(t *testing.T) {
	s := newStore(t)
	m, err := s.AppendChatMessage(context.Background(), domain.ChatMessage{
		ConversationID: "legacy-fixture", Role: "user", Text: "retained",
	})
	require.NoError(t, err)
	assert.Equal(t, "legacy-fixture", m.ConversationID)
	assert.Equal(t, "retained", m.Text)
}

func TestConcurrentFirstSendRetryCreatesOneConversationAndMessage(t *testing.T) {
	s := newStore(t)
	ctx := context.Background()
	require.NoError(t, s.ReconcileProjects(ctx, []domain.ProjectIdentity{{Name: "alpha"}}))
	identity, err := s.GetProjectIdentity(ctx, "alpha")
	require.NoError(t, err)
	const n = 12
	var wg sync.WaitGroup
	convIDs := make(chan string, n)
	messageIDs := make(chan string, n)
	createdCount := 0
	var mu sync.Mutex
	errs := make(chan error, n)
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			c, m, created, err := s.CreateConversationWithFirstMessage(ctx,
				domain.Conversation{Project: "alpha", ProjectID: identity.ID},
				domain.ChatMessage{Role: "user", Text: "start", Queued: true}, "same-key")
			if err != nil {
				errs <- err
				return
			}
			if created {
				mu.Lock()
				createdCount++
				mu.Unlock()
			}
			convIDs <- c.ID
			messageIDs <- m.ID
		}()
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		require.NoError(t, err)
	}
	close(convIDs)
	close(messageIDs)
	var convID, messageID string
	for id := range convIDs {
		if convID == "" {
			convID = id
		}
		assert.Equal(t, convID, id)
	}
	for id := range messageIDs {
		if messageID == "" {
			messageID = id
		}
		assert.Equal(t, messageID, id)
	}
	assert.Equal(t, 1, createdCount)
}
