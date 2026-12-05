package engine

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bobbyrc/onett/internal/auth"
	"github.com/bobbyrc/onett/internal/config"
	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/store"
	"github.com/bobbyrc/onett/internal/workspace"
)

func TestProjectChatUsesConversationBoundTokenAndScopedContext(t *testing.T) {
	r := rtNewEngine(t, rtOpts{projects: []string{"alpha", "beta"}, editConfig: func(cfg *config.Config) {
		cfg.Projects["alpha"].Instructions = "Follow alpha's repository conventions."
	}})
	ctx := context.Background()
	identity, err := r.st.GetProjectIdentity(ctx, "alpha")
	require.NoError(t, err)
	conv, err := r.st.CreateConversation(ctx, domain.Conversation{Project: "alpha", ProjectID: identity.ID})
	require.NoError(t, err)
	r.e.d.OrchestratorEnv = map[string]string{"ONETT_TOKEN": "derived-agent-token"}

	env := r.e.chatEnv(conv, "run-id")
	projectID, conversationID, ok := auth.ParseProjectConversationToken(env["ONETT_TOKEN"], "derived-agent-token")
	require.True(t, ok)
	assert.Equal(t, identity.ID, projectID)
	assert.Equal(t, conv.ID, conversationID)
	assert.NotEqual(t, "derived-agent-token", env["ONETT_TOKEN"])

	snapshot := chatSnapshot(r.e.Config(), conv)
	assert.Contains(t, snapshot, "alpha")
	assert.Contains(t, snapshot, r.e.Config().Projects["alpha"].Repo)
	assert.Contains(t, snapshot, "Follow alpha's repository conventions.")
	assert.NotContains(t, snapshot, "beta")
	assert.NotContains(t, snapshot, "Agents:")
	assert.Contains(t, chatInstructions(conv, "ROLE"), "Factory-wide or other-project requests")

	factory := domain.Conversation{}
	assert.Equal(t, "derived-agent-token", r.e.chatEnv(factory, "run-id")["ONETT_TOKEN"])
	assert.Contains(t, chatSnapshot(r.e.Config(), factory), "The factory right now")
}

func TestProjectTaskEnvUsesProjectBoundReadOnlyWorkerToken(t *testing.T) {
	r := rtNewEngine(t, rtOpts{projects: []string{"alpha", "beta"}})
	identity, err := r.st.GetProjectIdentity(context.Background(), "alpha")
	require.NoError(t, err)
	r.e.d.AgentEnv = map[string]string{"ONETT_TOKEN": "worker-base"}
	env := r.e.taskEnv(domain.Task{ProjectID: identity.ID, Scoped: true}, domain.Run{}, r.e.Config().Projects["alpha"], workspace.Workspace{})
	projectID, ok := auth.ParseProjectWorkerToken(env["ONETT_TOKEN"], "worker-base")
	require.True(t, ok)
	assert.Equal(t, identity.ID, projectID)
	factory := r.e.taskEnv(domain.Task{ProjectID: identity.ID}, domain.Run{}, r.e.Config().Projects["alpha"], workspace.Workspace{})
	assert.Equal(t, "worker-base", factory["ONETT_TOKEN"], "Factory-created tasks retain the worker's existing authority")
}

func TestScopedConversationFollowUpPreservesWorkerScope(t *testing.T) {
	r := rtNewEngine(t, rtOpts{projects: []string{"alpha"}})
	ctx := context.Background()
	r.e.d.AgentEnv = map[string]string{"ONETT_TOKEN": "worker-base"}
	identity, err := r.st.GetProjectIdentity(ctx, "alpha")
	require.NoError(t, err)
	root, err := r.st.CreateTask(ctx, domain.Task{
		Project: "alpha", ProjectID: identity.ID, Scoped: true, Kind: domain.KindFeature,
		Title: "root", Status: domain.TaskDone,
	})
	require.NoError(t, err)
	newest, err := r.st.CreateTask(ctx, domain.Task{
		Project: "alpha", ProjectID: identity.ID, Scoped: true, Kind: domain.KindFeature,
		Title: "newest", Status: domain.TaskDone,
	})
	require.NoError(t, err)
	r.e.startFollowUp(ctx, root, newest)
	followups, err := r.st.ListTasks(ctx, store.TaskFilter{ParentID: newest.ID, Limit: 10})
	require.NoError(t, err)
	require.Len(t, followups, 1)
	assert.Equal(t, identity.ID, followups[0].ProjectID)
	assert.True(t, followups[0].Scoped)
	env := r.e.taskEnv(followups[0], domain.Run{}, r.e.Config().Projects["alpha"], workspace.Workspace{})
	projectID, ok := auth.ParseProjectWorkerToken(env["ONETT_TOKEN"], "worker-base")
	assert.True(t, ok)
	assert.Equal(t, identity.ID, projectID)
}

func TestScopedSuggestedFollowUpPreservesWorkerScope(t *testing.T) {
	r := rtNewEngine(t, rtOpts{projects: []string{"alpha"}})
	ctx := context.Background()
	identity, err := r.st.GetProjectIdentity(ctx, "alpha")
	require.NoError(t, err)
	parent, err := r.st.CreateTask(ctx, domain.Task{
		Project: "alpha", ProjectID: identity.ID, Scoped: true, Kind: domain.KindFeature,
		Title: "parent", Status: domain.TaskDone,
	})
	require.NoError(t, err)
	r.e.queueFollowups(ctx, parent, domain.RunResult{Followups: []domain.FollowupTask{{Title: "suggested"}}})
	followups, err := r.st.ListTasks(ctx, store.TaskFilter{ParentID: parent.ID, Limit: 10})
	require.NoError(t, err)
	require.Len(t, followups, 1)
	assert.Equal(t, identity.ID, followups[0].ProjectID)
	assert.True(t, followups[0].Scoped)
}

func TestProjectChatRejectsArchivedProjectBeforeStoringSend(t *testing.T) {
	r := rtNewEngine(t, rtOpts{projects: []string{"alpha", "beta"}})
	ctx := context.Background()
	identity, err := r.st.GetProjectIdentity(ctx, "alpha")
	require.NoError(t, err)
	conv, err := r.st.CreateConversation(ctx, domain.Conversation{Project: "alpha", ProjectID: identity.ID})
	require.NoError(t, err)

	require.NoError(t, r.st.ReconcileProjects(ctx, []domain.ProjectIdentity{{Name: "beta", Repo: r.e.Config().Projects["beta"].Repo, Path: r.e.Config().Projects["beta"].Path}}))
	_, err = r.e.SendChat(ctx, conv.ID, "must not persist")
	require.Error(t, err)
	messages, err := r.st.ListChatMessages(ctx, conv.ID)
	require.NoError(t, err)
	assert.Empty(t, messages)
	stored, err := r.st.GetConversation(ctx, conv.ID)
	require.NoError(t, err)
	assert.False(t, stored.Busy)
}

func TestProjectChatRejectsMismatchedStoredScope(t *testing.T) {
	r := rtNewEngine(t, rtOpts{projects: []string{"alpha", "beta"}})
	ctx := context.Background()
	a, err := r.st.GetProjectIdentity(ctx, "alpha")
	require.NoError(t, err)
	b, err := r.st.GetProjectIdentity(ctx, "beta")
	require.NoError(t, err)
	conv, err := r.st.CreateConversation(ctx, domain.Conversation{Project: "alpha", ProjectID: a.ID})
	require.NoError(t, err)
	_, err = r.st.UpdateConversation(ctx, conv.ID, func(c *domain.Conversation) error {
		c.ProjectID = b.ID
		return nil
	})
	require.NoError(t, err)

	_, err = r.e.SendChat(ctx, conv.ID, "must not persist")
	require.Error(t, err)
	messages, err := r.st.ListChatMessages(ctx, conv.ID)
	require.NoError(t, err)
	assert.Empty(t, messages)
}

func TestArchivedProjectDoesNotFlushPreviouslyQueuedMessage(t *testing.T) {
	r := rtNewEngine(t, rtOpts{projects: []string{"alpha", "beta"}})
	ctx := r.ctx
	identity, err := r.st.GetProjectIdentity(ctx, "alpha")
	require.NoError(t, err)
	conv, err := r.st.CreateConversation(ctx, domain.Conversation{Project: "alpha", ProjectID: identity.ID})
	require.NoError(t, err)

	_, err = r.e.SendChat(ctx, conv.ID, "[fake:stall] first turn")
	require.NoError(t, err)
	runID := ctActiveRunID(t, r.e)
	queued, err := r.e.SendChat(ctx, conv.ID, "wait for the next turn")
	require.NoError(t, err)
	require.True(t, queued.Queued)

	require.NoError(t, r.st.ReconcileProjects(ctx, []domain.ProjectIdentity{{
		Name: "beta", Repo: r.e.Config().Projects["beta"].Repo, Path: r.e.Config().Projects["beta"].Path,
	}}))
	require.NoError(t, r.e.CancelRun(ctx, runID))
	require.Eventually(t, func() bool {
		current, err := r.st.GetConversation(ctx, conv.ID)
		return err == nil && !current.Busy
	}, 5*time.Second, 10*time.Millisecond)

	require.Error(t, r.e.FlushChat(ctx, conv.ID))
	messages, err := r.st.ListChatMessages(ctx, conv.ID)
	require.NoError(t, err)
	assert.True(t, messages[1].Queued, "a lifecycle change must not deliver old queued work")
	runs, err := r.st.ListRuns(ctx, store.RunFilter{ConversationID: conv.ID, Limit: 10})
	require.NoError(t, err)
	assert.Len(t, runs, 1)
}

func TestStartStoredChatMessageIsIdempotentAndRecoversIdleMessage(t *testing.T) {
	r := rtNewEngine(t, rtOpts{projects: []string{"alpha"}})
	ctx := r.ctx
	identity, err := r.st.GetProjectIdentity(ctx, "alpha")
	require.NoError(t, err)
	conv, err := r.st.CreateConversation(ctx, domain.Conversation{Project: "alpha", ProjectID: identity.ID})
	require.NoError(t, err)
	message, err := r.st.AppendChatMessage(ctx, domain.ChatMessage{
		ConversationID: conv.ID, Role: "user", Text: "resume accepted message",
	})
	require.NoError(t, err)

	require.NoError(t, r.e.StartStoredChatMessage(ctx, conv.ID, message.ID))
	require.NoError(t, r.e.StartStoredChatMessage(ctx, conv.ID, message.ID))
	require.Eventually(t, func() bool {
		current, err := r.st.GetConversation(ctx, conv.ID)
		return err == nil && !current.Busy
	}, 5*time.Second, 10*time.Millisecond)

	require.NoError(t, r.e.StartStoredChatMessage(ctx, conv.ID, message.ID))
	messages, err := r.st.ListChatMessages(ctx, conv.ID)
	require.NoError(t, err)
	assert.Len(t, messages, 2)
	assert.NotEmpty(t, messages[0].RunID)
	runs, err := r.st.ListRuns(ctx, store.RunFilter{ConversationID: conv.ID, Limit: 10})
	require.NoError(t, err)
	assert.Len(t, runs, 1)
}
