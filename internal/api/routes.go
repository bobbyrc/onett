package api

import (
	"net/http"

	"github.com/go-chi/chi/v5"

	"github.com/bobbyrc/onett/internal/auth"
	"github.com/bobbyrc/onett/internal/domain"
)

// apiRoutes mounts the routes that need a principal. Each route names the action it needs
// through read, operate or administer; see those helpers and auth.Action.
func (s *server) apiRoutes(r chi.Router) {
	s.read(r, "/events", s.events)
	s.read(r, "/ws", s.eventsWS)
	s.read(r, "/events/history", s.eventHistory)
	s.read(r, "/stats", s.stats)
	s.read(r, "/problems", s.listProblems)

	s.read(r, "/control", s.getControl)
	s.operate(r, http.MethodPost, "/control/pause", s.setPaused(true))
	s.operate(r, http.MethodPost, "/control/resume", s.setPaused(false))

	s.read(r, "/projects", s.listProjects)
	s.operate(r, http.MethodPost, "/projects/{name}/pause", s.setProjectPaused(true))
	s.operate(r, http.MethodPost, "/projects/{name}/resume", s.setProjectPaused(false))
	s.read(r, "/agents", s.listAgents)

	s.readWorker(r, "/tasks", s.listTasks)
	s.operate(r, http.MethodPost, "/tasks", s.createTask)
	s.readWorker(r, "/tasks/{id}", s.getTask)
	s.read(r, "/tasks/{id}/conversation", s.taskConversation)
	s.read(r, "/tasks/{id}/change", s.taskChange)
	s.read(r, "/agent-conversations", s.agentConversations)
	s.operate(r, http.MethodPost, "/tasks/{id}/messages", s.sendTaskMessage)
	s.operate(r, http.MethodPost, "/tasks/{id}/conversation/flush", s.flushTaskMessages)
	s.operate(r, http.MethodPost, "/tasks/{id}/conversation/close", s.closeTaskConversation)
	s.operate(r, http.MethodPost, "/tasks/{id}/conversation/reopen", s.reopenTaskConversation)
	s.operate(r, http.MethodPost, "/tasks/{id}/cancel", s.cancelTask)
	s.operate(r, http.MethodPost, "/tasks/{id}/retry", s.retryTask)

	s.readWorker(r, "/goals", s.listGoals)
	s.operate(r, http.MethodPost, "/goals", s.createGoal)
	s.readWorker(r, "/goals/{id}", s.getGoal)
	s.operate(r, http.MethodPost, "/goals/{id}/pause", s.goalStatus(domain.GoalPaused))
	s.operate(r, http.MethodPost, "/goals/{id}/resume", s.goalStatus(domain.GoalActive))
	s.operate(r, http.MethodPost, "/goals/{id}/done", s.goalStatus(domain.GoalDone))
	s.operate(r, http.MethodPost, "/goals/{id}/block", s.goalStatus(domain.GoalBlocked))

	s.read(r, "/runs", s.listRuns)
	s.read(r, "/runs/{id}", s.getRun)
	s.read(r, "/runs/{id}/logs", s.runLogs)
	s.operate(r, http.MethodPost, "/runs/{id}/cancel", s.cancelRun)

	s.read(r, "/approvals", s.listApprovals)
	s.operate(r, http.MethodPost, "/approvals/{id}/decide", s.decideApproval)
	s.administer(r, http.MethodPost, "/approvals/{id}/command-decision", s.decideCommandApproval)

	s.readWorker(r, "/deployments", s.listDeployments)
	s.read(r, "/signals", s.listSignals)
	s.read(r, "/friction", s.listFriction)

	s.read(r, "/loops", s.listLoops)
	s.operate(r, http.MethodPost, "/loops/{name}/run", s.runLoop)

	s.read(r, "/config", s.getConfig)
	s.operate(r, http.MethodPost, "/config/reload", s.reloadConfig)
	s.administer(r, http.MethodPost, "/restart", s.restart)
	s.administer(r, http.MethodPost, "/projects", s.createProject)
	s.administer(r, http.MethodPost, "/projects/inspect", s.inspectProject)
	s.administer(r, http.MethodDelete, "/projects/inspect/{name}", s.discardInspect)
	s.administer(r, http.MethodGet, "/github/repos", s.listGithubRepos)
	s.administer(r, http.MethodDelete, "/projects/{name}", s.deleteProject)
	s.administer(r, http.MethodPost, "/projects/{name}/rename", s.renameProject)
	s.administer(r, http.MethodGet, "/config/file", s.getConfigFile)
	s.administer(r, http.MethodPut, "/config/file", s.putConfigFile)
	s.administer(r, http.MethodGet, "/config/document", s.getConfigDocument)
	s.administer(r, http.MethodPatch, "/config/document", s.patchConfigDocument)
	s.administer(r, http.MethodGet, "/secrets", s.listSecrets)
	s.administer(r, http.MethodPut, "/secrets/{name}", s.putSecret)
	s.administer(r, http.MethodDelete, "/secrets/{name}", s.deleteSecret)

	s.administer(r, http.MethodPost, "/notify/test", s.testNotifier)
	s.administer(r, http.MethodPost, "/channels/test", s.testChannel)

	s.administer(r, http.MethodGet, "/users", s.listUsers)
	s.administer(r, http.MethodPost, "/users", s.createUser)
	s.administer(r, http.MethodPost, "/users/{name}/role", s.setUserRole)
	s.administer(r, http.MethodPost, "/users/{name}/password", s.setUserPassword)
	s.administer(r, http.MethodDelete, "/users/{name}", s.deleteUser)

	s.read(r, "/conversations", s.listConversations)
	s.operate(r, http.MethodPost, "/conversations", s.createConversation)
	s.read(r, "/conversations/{id}", s.getConversation)
	s.operate(r, http.MethodPost, "/conversations/{id}/messages", s.sendMessage)
	s.operate(r, http.MethodPost, "/conversations/{id}/flush", s.flushConversation)
	s.operate(r, http.MethodPost, "/conversations/{id}/retry", s.retryConversation)
	s.read(r, "/conversations/{id}/settings", s.getConversationSettings)
	s.read(r, "/new-conversation/settings", s.newConversationSettings)
	s.operate(r, http.MethodPut, "/conversations/{id}/settings", s.putConversationSettings)
	s.operate(r, http.MethodPost, "/conversations/{id}/attachments", s.uploadAttachment)
	s.read(r, "/conversations/{id}/attachments/{aid}", s.downloadAttachment)
	s.operate(r, http.MethodPatch, "/messages/{id}", s.editMessage)
	s.operate(r, http.MethodDelete, "/messages/{id}", s.cancelMessage)

	// Triggers start orchestrator turns by themselves, so only a signed-in owner may change or
	// fire one: every mutating route is administer, which the API token never has.
	s.read(r, "/triggers", s.listTriggers)
	s.administer(r, http.MethodPost, "/triggers", s.createTrigger)
	s.read(r, "/triggers/{id}", s.getTrigger)
	s.administer(r, http.MethodPatch, "/triggers/{id}", s.patchTrigger)
	s.administer(r, http.MethodDelete, "/triggers/{id}", s.deleteTrigger)
	s.administer(r, http.MethodPost, "/triggers/{id}/run", s.runTrigger)
	s.read(r, "/triggers/{id}/firings", s.listTriggerFirings)
	s.read(r, "/trigger-firings", s.listAllTriggerFirings)
}

// read, operate and administer mount a handler under the action it needs. Every route in
// apiRoutes goes through one of them, so a route cannot be added without choosing its action.
func (s *server) read(r chi.Router, path string, h http.HandlerFunc) {
	r.With(s.need(auth.Read)).Get(path, h)
}

// readWorker is read for a route the worker token may also call: the state a worker needs to do
// its task (other tasks, goals, deployments). Keep it to routes that show no secrets and no
// config, because worker agents run code from the repository they work on.
func (s *server) readWorker(r chi.Router, path string, h http.HandlerFunc) {
	r.With(s.needFor(auth.Read, true)).Get(path, h)
}

func (s *server) operate(r chi.Router, method, path string, h http.HandlerFunc) {
	r.With(s.need(auth.Operate)).Method(method, path, h)
}

func (s *server) administer(r chi.Router, method, path string, h http.HandlerFunc) {
	r.With(s.need(auth.Administer)).Method(method, path, h)
}
