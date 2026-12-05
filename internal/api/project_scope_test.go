package api

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bobbyrc/onett/internal/auth"
	"github.com/bobbyrc/onett/internal/config"
	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/store"
)

func seedScopeProjects(t *testing.T, x *harness) (domain.ProjectIdentity, domain.ProjectIdentity) {
	t.Helper()
	x.ctl.cfg.Projects["other"] = &config.Project{Name: "other", Repo: "acme/other", Path: "/tmp/other"}
	require.NoError(t, x.st.ReconcileProjects(context.Background(), []domain.ProjectIdentity{
		{Name: "onett", Repo: "bobbyrc/onett", Path: "/tmp/onett"},
		{Name: "other", Repo: "acme/other", Path: "/tmp/other"},
	}))
	a, err := x.st.GetProjectIdentity(context.Background(), "onett")
	require.NoError(t, err)
	b, err := x.st.GetProjectIdentity(context.Background(), "other")
	require.NoError(t, err)
	return a, b
}

func scopedAgentToken(project, conversation string) string {
	return auth.ProjectConversationToken(agentTok, project, conversation)
}

func TestScopedProjectChatRestrictsReadsAndDelegatedActions(t *testing.T) {
	x := newHarness(t)
	a, b := seedScopeProjects(t, x)
	ctx := context.Background()
	convA, err := x.st.CreateConversation(ctx, domain.Conversation{Title: "A", Project: a.Name, ProjectID: a.ID})
	require.NoError(t, err)
	convB, err := x.st.CreateConversation(ctx, domain.Conversation{Title: "B", Project: b.Name, ProjectID: b.ID})
	require.NoError(t, err)
	taskA, err := x.st.CreateTask(ctx, domain.Task{Project: a.Name, ProjectID: a.ID, Scoped: true, Status: domain.TaskQueued, Title: "A task"})
	require.NoError(t, err)
	taskB, err := x.st.CreateTask(ctx, domain.Task{Project: b.Name, ProjectID: b.ID, Status: domain.TaskQueued, Title: "B task"})
	require.NoError(t, err)
	crossChild, err := x.st.CreateTask(ctx, domain.Task{Project: b.Name, ProjectID: b.ID, ParentID: taskA.ID, Kind: domain.KindReview, Status: domain.TaskQueued, Title: "B review of A"})
	require.NoError(t, err)
	runA, err := x.st.CreateRun(ctx, domain.Run{Project: a.Name, ProjectID: a.ID, TaskID: taskA.ID, Status: domain.RunRunning})
	require.NoError(t, err)
	runB, err := x.st.CreateRun(ctx, domain.Run{Project: b.Name, ProjectID: b.ID, TaskID: taskB.ID, Status: domain.RunRunning})
	require.NoError(t, err)
	factoryGoalConv, err := x.st.CreateConversation(ctx, domain.Conversation{Title: "Factory goal", Project: a.Name})
	require.NoError(t, err)
	_, err = x.st.CreateRun(ctx, domain.Run{Project: a.Name, ProjectID: a.ID, ConversationID: factoryGoalConv.ID, Status: domain.RunRunning})
	require.NoError(t, err)
	goalB, err := x.st.CreateGoal(ctx, domain.Goal{Project: b.Name, ProjectID: b.ID, Title: "B goal", Status: domain.GoalActive})
	require.NoError(t, err)
	token := scopedAgentToken(a.ID, convA.ID)

	list := x.authReq(t, http.MethodGet, "/api/v1/conversations", "", withToken(token))
	require.Equal(t, http.StatusOK, list.Code, list.Body.String())
	var conversations []domain.Conversation
	decode(t, list, &conversations)
	require.Len(t, conversations, 1)
	assert.Equal(t, convA.ID, conversations[0].ID)

	gotA := x.authReq(t, http.MethodGet, "/api/v1/conversations/"+convA.ID, "", withToken(token))
	assert.Equal(t, http.StatusOK, gotA.Code, gotA.Body.String())
	gotB := x.authReq(t, http.MethodGet, "/api/v1/conversations/"+convB.ID, "", withToken(token))
	assert.Equal(t, http.StatusForbidden, gotB.Code, gotB.Body.String())
	assert.Contains(t, gotB.Body.String(), "Factory chat")

	listA := x.authReq(t, http.MethodGet, "/api/v1/tasks?project="+url.QueryEscape(a.Name), "", withToken(token))
	require.Equal(t, http.StatusOK, listA.Code, listA.Body.String())
	var tasks []domain.Task
	decode(t, listA, &tasks)
	require.Len(t, tasks, 1)
	assert.Equal(t, taskA.ID, tasks[0].ID)
	listB := x.authReq(t, http.MethodGet, "/api/v1/tasks?project="+url.QueryEscape(b.Name), "", withToken(token))
	assert.Equal(t, http.StatusForbidden, listB.Code, listB.Body.String())
	assert.Equal(t, http.StatusForbidden, x.authReq(t, http.MethodGet, "/api/v1/tasks/"+taskB.ID, "", withToken(token)).Code)
	assert.Equal(t, http.StatusOK, x.authReq(t, http.MethodGet, "/api/v1/tasks/"+taskA.ID, "", withToken(token)).Code)
	callsBeforeCancel := len(x.ctl.calls)
	assert.Equal(t, http.StatusForbidden, x.authReq(t, http.MethodPost, "/api/v1/tasks/"+taskA.ID+"/cancel", `{}`, withToken(token)).Code)
	assert.Len(t, x.ctl.calls, callsBeforeCancel, "cross-project descendants prevent any cascade side effect")
	_, err = x.st.UpdateTask(ctx, taskA.ID, func(task *domain.Task) error { task.Status = domain.TaskBlocked; return nil })
	require.NoError(t, err)
	assert.Equal(t, http.StatusForbidden, x.authReq(t, http.MethodPost, "/api/v1/tasks/"+taskA.ID+"/retry", `{}`, withToken(token)).Code)
	assert.Len(t, x.ctl.calls, callsBeforeCancel, "cross-project review descendants prevent retry cleanup")
	assert.Equal(t, taskA.ID, crossChild.ParentID)
	dependent, err := x.st.CreateTask(ctx, domain.Task{Project: b.Name, ProjectID: b.ID, WaitingOn: []string{taskA.ID}, Status: domain.TaskQueued, Title: "B waits on A"})
	require.NoError(t, err)
	callsBeforeWaitCancel := len(x.ctl.calls)
	assert.Equal(t, http.StatusForbidden, x.authReq(t, http.MethodPost, "/api/v1/tasks/"+taskA.ID+"/cancel", `{}`, withToken(token)).Code)
	assert.Len(t, x.ctl.calls, callsBeforeWaitCancel, "foreign waiters prevent cancellation before side effects")
	assert.Equal(t, taskA.ID, dependent.WaitingOn[0])
	cleanRoot, err := x.st.CreateTask(ctx, domain.Task{Project: a.Name, ProjectID: a.ID, Status: domain.TaskQueued, Title: "clean root"})
	require.NoError(t, err)
	waiter1, err := x.st.CreateTask(ctx, domain.Task{Project: a.Name, ProjectID: a.ID, WaitingOn: []string{cleanRoot.ID}, Status: domain.TaskQueued, Title: "local waiter"})
	require.NoError(t, err)
	_, err = x.st.CreateTask(ctx, domain.Task{Project: b.Name, ProjectID: b.ID, WaitingOn: []string{waiter1.ID}, Status: domain.TaskQueued, Title: "transitive foreign waiter"})
	require.NoError(t, err)
	beforeClosureCancel := len(x.ctl.calls)
	assert.Equal(t, http.StatusForbidden, x.authReq(t, http.MethodPost, "/api/v1/tasks/"+cleanRoot.ID+"/cancel", `{}`, withToken(token)).Code)
	assert.Len(t, x.ctl.calls, beforeClosureCancel, "transitive foreign waiters prevent cancellation before side effects")
	assert.Equal(t, http.StatusForbidden, x.authReq(t, http.MethodPost, "/api/v1/tasks", `{"project":"onett","kind":"feature","title":"bad parent","parent_id":"`+taskB.ID+`"}`, withToken(token)).Code)
	assert.Equal(t, http.StatusForbidden, x.authReq(t, http.MethodPost, "/api/v1/tasks", `{"project":"onett","kind":"feature","title":"bad wait","waiting_on":["`+taskB.ID+`"]}`, withToken(token)).Code)
	assert.Equal(t, http.StatusForbidden, x.authReq(t, http.MethodPost, "/api/v1/goals", `{"project":"other","title":"bad"}`, withToken(token)).Code)
	assert.Equal(t, http.StatusForbidden, x.authReq(t, http.MethodGet, "/api/v1/goals/"+goalB.ID, "", withToken(token)).Code)
	runs := x.authReq(t, http.MethodGet, "/api/v1/runs?project="+url.QueryEscape(a.Name), "", withToken(token))
	require.Equal(t, http.StatusOK, runs.Code, runs.Body.String())
	var listedRuns []domain.Run
	decode(t, runs, &listedRuns)
	require.Len(t, listedRuns, 1)
	assert.Equal(t, runA.ID, listedRuns[0].ID)
	assert.Equal(t, http.StatusForbidden, x.authReq(t, http.MethodGet, "/api/v1/runs/"+runB.ID, "", withToken(token)).Code)

	calls := len(x.ctl.calls)
	createB := x.authReq(t, http.MethodPost, "/api/v1/tasks", `{"project":"other","kind":"feature","title":"bad"}`, withToken(token))
	assert.Equal(t, http.StatusForbidden, createB.Code, createB.Body.String())
	assert.Len(t, x.ctl.calls, calls, "cross-project create must have no controller side effect")
	createA := x.authReq(t, http.MethodPost, "/api/v1/tasks", `{"project":"onett","kind":"feature","title":"good"}`, withToken(token))
	assert.Equal(t, http.StatusCreated, createA.Code, createA.Body.String())
	assert.Equal(t, a.ID, x.ctl.created.ProjectID)
	assert.True(t, x.ctl.created.Scoped)
	assert.Equal(t, domain.SourceChatPrefix+convA.ID, x.ctl.created.Source)
	assert.Equal(t, http.StatusForbidden, x.authReq(t, http.MethodPost, "/api/v1/tasks", `{"project":"onett","kind":"feature","title":"forged source","source":"chat:`+convB.ID+`"}`, withToken(token)).Code)
	createGoal := x.authReq(t, http.MethodPost, "/api/v1/goals", `{"project":"onett","title":"scoped goal"}`, withToken(token))
	require.Equal(t, http.StatusCreated, createGoal.Code, createGoal.Body.String())
	var scopedGoal domain.Goal
	decode(t, createGoal, &scopedGoal)
	assert.Equal(t, a.ID, scopedGoal.ProjectID)
	assert.True(t, scopedGoal.Scoped)

	assert.Equal(t, http.StatusForbidden, x.authReq(t, http.MethodGet, "/api/v1/stats", "", withToken(token)).Code,
		"factory-wide data is not visible to a project token")
	assert.Equal(t, http.StatusForbidden, x.authReq(t, http.MethodPost, "/api/v1/conversations", `{"project":"other"}`, withToken(token)).Code)

	// The ordinary agent token retains Factory chat behavior.
	factory := x.authReq(t, http.MethodGet, "/api/v1/conversations", "", withToken(agentTok))
	assert.Equal(t, http.StatusOK, factory.Code)

	// Removal archives the old identity. Re-adding the same name creates a distinct identity;
	// the original project token stays refused while an owner can still read the old history.
	require.NoError(t, x.st.ReconcileProjects(ctx, []domain.ProjectIdentity{{Name: b.Name, Repo: b.Repo, Path: b.Path}}))
	assert.Equal(t, http.StatusForbidden, x.authReq(t, http.MethodGet, "/api/v1/conversations/"+convA.ID, "", withToken(token)).Code)
	assert.Equal(t, http.StatusOK, x.authReq(t, http.MethodGet, "/api/v1/conversations/"+convA.ID, "", withToken(testToken)).Code)
	require.NoError(t, x.st.ReconcileProjects(ctx, []domain.ProjectIdentity{
		{Name: a.Name, Repo: a.Repo, Path: a.Path}, {Name: b.Name, Repo: b.Repo, Path: b.Path},
	}))
	readded, err := x.st.GetProjectIdentity(ctx, a.Name)
	require.NoError(t, err)
	assert.NotEqual(t, a.ID, readded.ID)
	assert.Equal(t, http.StatusForbidden, x.authReq(t, http.MethodGet, "/api/v1/conversations/"+convA.ID, "", withToken(scopedAgentToken(readded.ID, convA.ID))).Code)
}

func TestScopedFirstSendIsIdempotentAndRequiresProjectID(t *testing.T) {
	x := newHarness(t)
	a, _ := seedScopeProjects(t, x)
	ctx := context.Background()
	bad := x.authReq(t, http.MethodPost, "/api/v1/conversations", `{"project":"onett","first_message":"hello","idempotency_key":"k"}`, withToken(testToken))
	assert.Equal(t, http.StatusBadRequest, bad.Code, bad.Body.String())

	body := `{"title":"","project":"onett","project_id":"` + a.ID + `","first_message":"hello","idempotency_key":"first-send-1"}`
	first := x.authReq(t, http.MethodPost, "/api/v1/conversations", body, withToken(testToken))
	assert.Equal(t, http.StatusForbidden, first.Code, first.Body.String())
	operator := x.newUserSession(t, "operator", domain.RoleOperator)
	assert.Equal(t, http.StatusForbidden, x.authReq(t, http.MethodPost, "/api/v1/conversations", body, withCookie(operator)).Code)
	cookie := x.newUserSession(t, "owner", domain.RoleOwner)
	first = x.authReq(t, http.MethodPost, "/api/v1/conversations", body, withCookie(cookie))
	require.Equal(t, http.StatusCreated, first.Code, first.Body.String())
	var one struct {
		Conversation domain.Conversation `json:"conversation"`
		Message      domain.ChatMessage  `json:"message"`
		Created      bool                `json:"created"`
	}
	decode(t, first, &one)
	assert.True(t, one.Created)
	assert.Equal(t, a.ID, one.Conversation.ProjectID)
	assert.Equal(t, "hello", one.Conversation.Title)
	assert.Equal(t, one.Conversation.ID, one.Message.ConversationID)

	second := x.authReq(t, http.MethodPost, "/api/v1/conversations", body, withCookie(cookie))
	require.Equal(t, http.StatusOK, second.Code, second.Body.String())
	var two struct {
		Conversation domain.Conversation `json:"conversation"`
		Message      domain.ChatMessage  `json:"message"`
		Created      bool                `json:"created"`
	}
	decode(t, second, &two)
	assert.False(t, two.Created)
	assert.Equal(t, one.Conversation.ID, two.Conversation.ID)
	assert.Equal(t, one.Message.ID, two.Message.ID)
	convs, err := x.st.ListConversations(ctx, 10)
	require.NoError(t, err)
	require.Len(t, convs, 1)
	messages, err := x.st.ListChatMessages(ctx, one.Conversation.ID)
	require.NoError(t, err)
	require.Len(t, messages, 1)
	assert.Equal(t, 2, len(x.ctl.calls), "start is invoked on first accept and retry; the engine de-duplicates it")

	legacy := x.authReq(t, http.MethodPost, "/api/v1/conversations", `{"title":"Old","project":"onett"}`, withToken(testToken))
	require.Equal(t, http.StatusCreated, legacy.Code, legacy.Body.String())
	var old domain.Conversation
	decode(t, legacy, &old)
	assert.Empty(t, old.ProjectID, "legacy default-project requests keep their old unscoped semantics")
}

func TestScopedChatCannotReadOrSteerFactoryTaskConversation(t *testing.T) {
	x := newHarness(t)
	a, _ := seedScopeProjects(t, x)
	ctx := context.Background()
	conv, err := x.st.CreateConversation(ctx, domain.Conversation{Title: "A", Project: a.Name, ProjectID: a.ID})
	require.NoError(t, err)
	legacyTask, err := x.st.CreateTask(ctx, domain.Task{Project: a.Name, ProjectID: a.ID, Source: domain.SourceChatPrefix + conv.ID, Status: domain.TaskRunning})
	require.NoError(t, err)
	legacyTask.Scoped = false // ownership is not delegated authority
	_, err = x.st.UpdateTask(ctx, legacyTask.ID, func(task *domain.Task) error { task.Scoped = false; return nil })
	require.NoError(t, err)
	token := scopedAgentToken(a.ID, conv.ID)
	assert.Equal(t, http.StatusForbidden, x.authReq(t, http.MethodGet, "/api/v1/tasks/"+legacyTask.ID+"/conversation", "", withToken(token)).Code)
	assert.Equal(t, http.StatusForbidden, x.authReq(t, http.MethodPost, "/api/v1/tasks/"+legacyTask.ID+"/messages", `{"text":"steer"}`, withToken(token)).Code)
}

func TestProjectWorkerTokenReadsOnlyItsProject(t *testing.T) {
	x := newHarness(t)
	a, b := seedScopeProjects(t, x)
	ctx := context.Background()
	taskA, err := x.st.CreateTask(ctx, domain.Task{Project: a.Name, ProjectID: a.ID, Status: domain.TaskQueued, Title: "A"})
	require.NoError(t, err)
	taskB, err := x.st.CreateTask(ctx, domain.Task{Project: b.Name, ProjectID: b.ID, Status: domain.TaskQueued, Title: "B"})
	require.NoError(t, err)
	token := auth.ProjectWorkerToken(auth.WorkerToken(testToken), a.ID)
	rec := x.authReq(t, http.MethodGet, "/api/v1/tasks", "", withToken(token))
	require.Equal(t, http.StatusOK, rec.Code)
	assert.Contains(t, rec.Body.String(), taskA.ID)
	assert.NotContains(t, rec.Body.String(), taskB.ID)
	rec = x.authReq(t, http.MethodGet, "/api/v1/tasks?project="+b.Name, "", withToken(token))
	assert.Equal(t, http.StatusForbidden, rec.Code)
	rec = x.authReq(t, http.MethodGet, "/api/v1/tasks/"+taskB.ID, "", withToken(token))
	assert.Equal(t, http.StatusForbidden, rec.Code)
}

func TestExplicitProjectRenamePreservesIdentityAndConversationHistory(t *testing.T) {
	x := newHarness(t)
	ctx := context.Background()
	body := projectRenameFixture(t)
	x.ctl.cfg.Path = body
	x.ctl.cfg.Projects["old"] = &config.Project{Name: "old", Repo: "acme/old", Path: "/tmp/old"}
	require.NoError(t, x.st.ReconcileProjects(ctx, []domain.ProjectIdentity{{ID: "", Name: "old", Repo: "acme/old", Path: "/tmp/old"}}))
	oldIdentity, err := x.st.GetProjectIdentity(ctx, "old")
	require.NoError(t, err)
	require.NotEmpty(t, oldIdentity.ID)
	conv, err := x.st.CreateConversation(ctx, domain.Conversation{Title: "old thread", Project: "old", ProjectID: oldIdentity.ID})
	require.NoError(t, err)
	msg, err := x.st.AppendChatMessage(ctx, domain.ChatMessage{ConversationID: conv.ID, Role: "user", Text: "keep this"})
	require.NoError(t, err)
	cookie := x.newUserSession(t, "owner", domain.RoleOwner)

	rec := x.authReq(t, http.MethodPost, "/api/v1/projects/old/rename", `{"name":"renamed"}`, withCookie(cookie))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	newIdentity, err := x.st.GetProjectIdentity(ctx, "renamed")
	require.NoError(t, err)
	assert.Equal(t, oldIdentity.ID, newIdentity.ID)
	assert.ErrorIs(t, func() error { _, err := x.st.GetProjectIdentity(ctx, "old"); return err }(), store.ErrNotFound)

	file, err := os.ReadFile(body)
	require.NoError(t, err)
	newConfig, err := config.Parse(file, body)
	require.NoError(t, err)
	assert.Nil(t, newConfig.Projects["old"])
	assert.NotNil(t, newConfig.Projects["renamed"])
	assert.Equal(t, "renamed", newConfig.SelfProject)
	gotConv, err := x.st.GetConversation(ctx, conv.ID)
	require.NoError(t, err)
	assert.Equal(t, conv.ID, gotConv.ID)
	assert.Equal(t, oldIdentity.ID, gotConv.ProjectID)
	assert.Equal(t, "renamed", gotConv.Project)
	messages, err := x.st.ListChatMessages(ctx, conv.ID)
	require.NoError(t, err)
	require.Len(t, messages, 1)
	assert.Equal(t, msg.ID, messages[0].ID)
	assert.Equal(t, "keep this", messages[0].Text)
}

func TestProjectRenameRollbackRecoversIdentityAfterReloadFailure(t *testing.T) {
	x := newHarness(t)
	ctx := context.Background()
	body := projectRenameFixture(t)
	x.ctl.cfg.Path = body
	x.ctl.cfg.Projects["old"] = &config.Project{Name: "old", Repo: "acme/old", Path: "/tmp/old"}
	projects := []domain.ProjectIdentity{{Name: "old", Repo: "acme/old", Path: "/tmp/old"}}
	require.NoError(t, x.st.ReconcileProjects(ctx, projects))
	original, err := x.st.GetProjectIdentity(ctx, "old")
	require.NoError(t, err)
	x.ctl.errs["ReloadConfig"] = errors.New("reload failed")
	cookie := x.newUserSession(t, "owner", domain.RoleOwner)
	rec := x.authReq(t, http.MethodPost, "/api/v1/projects/old/rename", `{"name":"renamed"}`, withCookie(cookie))
	require.Equal(t, http.StatusInternalServerError, rec.Code)

	file, err := os.ReadFile(body)
	require.NoError(t, err)
	oldConfig, err := config.Parse(file, body)
	require.NoError(t, err)
	require.NotNil(t, oldConfig.Projects["old"])
	// Startup reconciliation completes the durable reverse rename without replacing its identity.
	require.NoError(t, x.st.ReconcileProjects(ctx, projects))
	recovered, err := x.st.GetProjectIdentity(ctx, "old")
	require.NoError(t, err)
	assert.Equal(t, original.ID, recovered.ID)
}

func TestProjectRenameRollsBackConfigAndIdentityWhenReloadFails(t *testing.T) {
	x := newHarness(t)
	ctx := context.Background()
	path := projectRenameFixture(t)
	x.ctl.cfg.Path = path
	x.ctl.cfg.Projects["old"] = &config.Project{Name: "old", Repo: "acme/old", Path: "/tmp/old"}
	require.NoError(t, x.st.ReconcileProjects(ctx, []domain.ProjectIdentity{{Name: "old", Repo: "acme/old", Path: "/tmp/old"}}))
	before, err := os.ReadFile(path)
	require.NoError(t, err)
	cookie := x.newUserSession(t, "owner", domain.RoleOwner)
	x.ctl.errs["ReloadConfig"] = errors.New("reload failed")

	rec := x.authReq(t, http.MethodPost, "/api/v1/projects/old/rename", `{"name":"renamed"}`, withCookie(cookie))
	require.Equal(t, http.StatusInternalServerError, rec.Code, rec.Body.String())
	after, err := os.ReadFile(path)
	require.NoError(t, err)
	assert.Equal(t, string(before), string(after))
	identity, err := x.st.GetProjectIdentity(ctx, "old")
	require.NoError(t, err)
	assert.False(t, identity.Archived)
	assert.ErrorIs(t, func() error { _, err := x.st.GetProjectIdentity(ctx, "renamed"); return err }(), store.ErrNotFound)
}

func projectRenameFixture(t *testing.T) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "onett.yaml")
	text := "server:\n  data_dir: /tmp/onett-test-data\nprojects:\n  old:\n    repo: acme/old\n    path: /tmp/old\nself_project: old\n"
	require.NoError(t, os.WriteFile(path, []byte(text), 0o600))
	return path
}
