// React Query hooks for every route. Lists refetch every 30 seconds as a fallback to events.
import { useMemo } from 'react';
import { useMutation, useQueries, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import * as api from './api';
import { ApiError } from './api';
import type { ConfigChange, ConversationSettings, Deployment, NewProjectRequest, NewTask, Role, Run, Stats, TaskChange, TaskDetail } from './types';
import { keys } from './keys';
import { normaliseProject } from './lib/projects';
import { getAuthSessionGeneration } from './auth';

export const LIST_REFRESH_MS = 30_000;
/** The most deployments one list asks for; a full list may be missing older ones. */
export const DEPLOYMENT_LIMIT = 200;

/** Retries transient failures twice, but never a 4xx such as an expired session. */
export function retryPolicy(failureCount: number, error: Error): boolean {
  if (error instanceof ApiError && error.status >= 400 && error.status < 500) return false;
  return failureCount < 2;
}

function invalidate(qc: QueryClient, ...queryKeys: readonly (readonly unknown[])[]): void {
  for (const queryKey of queryKeys) void qc.invalidateQueries({ queryKey });
}

export interface TaskFilters {
  project?: string;
  status?: string;
  kind?: string;
  /** "created" for newest created first; the server's default is pickup order. */
  sort?: string;
  limit?: number;
}

export interface RunFilters {
  project?: string;
  status?: string;
  task_id?: string;
  limit?: number;
}

// ---- queries ----

export function useStats() {
  return useQuery({
    queryKey: keys.stats,
    queryFn: () => api.getStats(),
    refetchInterval: LIST_REFRESH_MS,
  });
}

export function useControl() {
  return useQuery({
    queryKey: keys.control,
    queryFn: () => api.getControl(),
    // While paused, the runs a drain waits on change without an event for this key.
    refetchInterval: (query) => (query.state.data?.paused ? 10_000 : false),
  });
}

export function useProjects() {
  return useQuery({
    queryKey: keys.projectsAll,
    queryFn: async () => (await api.listProjects()).map(normaliseProject),
    refetchInterval: LIST_REFRESH_MS,
  });
}

/** Names of the projects paused in onett.yaml. Their queued tasks do not start. */
export function usePausedProjects(): string[] {
  const projects = useProjects();
  return useMemo(() => (projects.data ?? []).filter((p) => p.paused).map((p) => p.name), [projects.data]);
}

export function useTasks(filters: TaskFilters) {
  return useQuery({
    queryKey: keys.taskList(filters),
    queryFn: () => api.listTasks(filters),
    refetchInterval: LIST_REFRESH_MS,
  });
}

export function useTask(id: string) {
  return useQuery<TaskDetail>({
    queryKey: keys.task(id),
    queryFn: () => api.getTask(id),
    enabled: id !== '',
  });
}

export function useTaskChange(id: string, enabled: boolean) {
  return useQuery<TaskChange>({
    queryKey: keys.taskChange(id),
    queryFn: () => api.getTaskChange(id),
    retry: false,
    refetchInterval: LIST_REFRESH_MS,
    enabled: enabled && id !== '',
  });
}

export function useGoals(filters: { project?: string; status?: string }) {
  return useQuery({
    queryKey: keys.goalList(filters),
    queryFn: () => api.listGoals(filters),
    refetchInterval: LIST_REFRESH_MS,
  });
}

export function useGoal(id: string) {
  return useQuery({
    queryKey: keys.goal(id),
    queryFn: () => api.getGoal(id),
    enabled: id !== '',
  });
}

export function useSetGoalStatus(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { action: 'pause' | 'resume' | 'done' | 'block'; text?: string }) =>
      api.setGoalStatus(id, vars.action, vars.text),
    onSuccess: () => invalidate(qc, keys.goalsAll, keys.goal(id)),
  });
}

export function useCreateGoal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (goal: { project: string; title: string; body: string }) => api.createGoal(goal),
    onSuccess: () => invalidate(qc, keys.goalsAll, keys.stats),
  });
}

export function useRuns(filters: RunFilters) {
  return useQuery({
    queryKey: keys.runList(filters),
    queryFn: () => api.listRuns(filters),
    refetchInterval: LIST_REFRESH_MS,
  });
}

export function useRun(id: string) {
  return useQuery({
    queryKey: keys.run(id),
    queryFn: () => api.getRun(id),
    enabled: id !== '',
  });
}

/** Several runs by id (the same cached reads as useRun), for a transcript that says why each ended. */
export function useRunsMap(ids: string[]): Record<string, Run> {
  const results = useQueries({
    queries: ids.map((id) => ({ queryKey: keys.run(id), queryFn: () => api.getRun(id) })),
  });
  const out: Record<string, Run> = {};
  ids.forEach((id, i) => {
    const run = results[i]?.data;
    if (run) out[id] = run;
  });
  return out;
}

export function useApprovals(status: 'pending' | 'all') {
  return useQuery({
    queryKey: keys.approvalList(status),
    queryFn: () => api.listApprovals(status),
    refetchInterval: LIST_REFRESH_MS,
  });
}

export function useDeployments(project: string, account = '') {
  return useQuery({
    queryKey: keys.deploymentList({ project, ...(account ? { account } : {}) }),
    queryFn: () => api.listDeployments({ project, limit: DEPLOYMENT_LIMIT }),
    refetchInterval: LIST_REFRESH_MS,
  });
}

/** Rows or an access-related marker cached for a project filter on the Deploys page. */
export type DeploymentsPageResult = { kind: 'rows'; rows: Deployment[] } | { kind: 'denied' } | { kind: 'superseded' };
type DeploymentsDenial = { epoch: number; denied: boolean };

export function useDeploymentsPage(project: string, account = '') {
  const qc = useQueryClient();
  const session = getAuthSessionGeneration();
  const denialKey = ['deployments', 'denial', account, session] as const;
  // The app clears the query client when the session ends. Keep this account-level marker for
  // that whole session so query garbage collection cannot make a prior 403 disappear.
  qc.setQueryDefaults(['deployments', 'denial'], { gcTime: Infinity });
  // Observe the account marker separately from each filter's discarded result. A filter may
  // remain marked denied after another filter has already restored access for this session.
  const denial = useQuery<DeploymentsDenial>({
    queryKey: denialKey,
    queryFn: async () => ({ epoch: 0, denied: false }),
    enabled: false,
    initialData: { epoch: 0, denied: false },
    staleTime: Infinity,
    gcTime: Infinity,
  });
  const listKey = keys.deploymentPageList({ project, ...(account ? { account } : {}), session });
  const deployments = useQuery<DeploymentsPageResult>({
    queryKey: listKey,
    queryFn: async () => {
      const denial = qc.getQueryData<DeploymentsDenial>(denialKey) ?? { epoch: 0, denied: false };
      try {
        const rows = await api.listDeployments({ project, limit: DEPLOYMENT_LIMIT });
        // A request that began before a denial cannot restore data after it, even if it finishes
        // later. The endpoint authorizes before applying its project filter, so denial is scoped
        // to the account and clears every filter's cached result.
        const currentDenial = qc.getQueryData<DeploymentsDenial>(denialKey) ?? { epoch: 0, denied: false };
        if (currentDenial.epoch !== denial.epoch) {
          // This result was started before access changed. Keep it discarded, but make
          // the filter visibly recoverable once another current-generation request succeeds.
          return { kind: 'superseded' };
        }
        if (currentDenial.denied) qc.setQueryData<DeploymentsDenial>(denialKey, { ...currentDenial, denied: false });
        return { kind: 'rows', rows };
      } catch (error) {
        // A denial applies to every project filter for this account. Keep it authoritative
        // across filter changes and offline polling until a request succeeds.
        const currentDenial = qc.getQueryData<DeploymentsDenial>(denialKey) ?? denial;
        if (error instanceof ApiError && error.status === 403) {
          // Every 403 supersedes requests already in flight, even when access was denied
          // earlier. A late success may only restore rows after the most recent denial.
          qc.setQueryData<DeploymentsDenial>(denialKey, { epoch: currentDenial.epoch + 1, denied: true });
          qc.setQueriesData<DeploymentsPageResult>({
            queryKey: ['deployments', 'page'],
            predicate: (query) => {
              const filters = query.queryKey[2] as { account?: string; project?: string; session?: number } | undefined;
              return (filters?.account ?? '') === account && filters?.session === session;
            },
          }, { kind: 'denied' });
          return { kind: 'denied' };
        }
        // Keep this filter's recoverable failure in React Query. The account-level denial
        // remains the visible state until a current request succeeds, after which this error
        // can be shown with its retry action instead of leaving a blank denied marker.
        throw error;
      }
    },
    initialData: () => {
      const denial = qc.getQueryData<DeploymentsDenial>(denialKey);
      return denial?.denied ? { kind: 'denied' } : undefined;
    },
    refetchInterval: LIST_REFRESH_MS,
  });
  return { ...deployments, sessionDenied: denial.data.denied };
}

export function useSignals(project: string) {
  return useQuery({
    queryKey: keys.signalList({ project }),
    queryFn: () => api.listSignals({ project, limit: 200 }),
    refetchInterval: LIST_REFRESH_MS,
  });
}

export function useFriction(project: string) {
  return useQuery({
    queryKey: keys.frictionList({ project }),
    queryFn: () => api.listFriction({ project, limit: 200 }),
    refetchInterval: LIST_REFRESH_MS,
  });
}

export function useLoops() {
  return useQuery({
    queryKey: keys.loopsAll,
    queryFn: () => api.listLoops(),
    refetchInterval: LIST_REFRESH_MS,
  });
}

export function useAgents() {
  return useQuery({
    queryKey: keys.agentsAll,
    queryFn: () => api.listAgents(),
    refetchInterval: LIST_REFRESH_MS,
  });
}

export function useConfig() {
  return useQuery({ queryKey: keys.configAll, queryFn: () => api.getConfig() });
}

export function useConversations() {
  return useQuery({
    queryKey: keys.conversationsAll,
    queryFn: () => api.listConversations(),
    refetchInterval: LIST_REFRESH_MS,
  });
}

export function useConversation(id: string) {
  return useQuery({
    queryKey: keys.conversation(id),
    queryFn: () => api.getConversation(id),
    refetchInterval: LIST_REFRESH_MS,
  });
}

export function useAgentConversations() {
  return useQuery({
    queryKey: keys.agentConversations,
    queryFn: () => api.listAgentConversations(),
    refetchInterval: LIST_REFRESH_MS,
  });
}

export function useTaskConversation(taskId: string) {
  return useQuery({
    queryKey: keys.taskConversation(taskId),
    queryFn: () => api.getTaskConversation(taskId),
    refetchInterval: LIST_REFRESH_MS,
  });
}

// ---- mutations: each invalidates the keys its change can touch ----

export function useCreateTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (task: NewTask) => api.createTask(task),
    onSuccess: () => invalidate(qc, keys.tasksAll, keys.stats),
  });
}

export function useCancelTask(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.cancelTask(id),
    onSuccess: () => invalidate(qc, keys.tasksAll, keys.task(id), keys.runsAll, keys.stats),
  });
}

export function useRetryTask(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (note: string) => api.retryTask(id, note),
    onSuccess: () => invalidate(qc, keys.tasksAll, keys.task(id), keys.stats),
  });
}

export function useCancelRun(runId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.cancelRun(runId),
    onSuccess: () => invalidate(qc, keys.runsAll, keys.run(runId), keys.tasksAll, keys.stats),
  });
}

export function useDecideApproval(approvalId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { approve: boolean; note: string }) =>
      api.decideApproval(approvalId, vars.approve, vars.note),
    onSuccess: (approval) => {
      invalidate(qc, keys.approvalsAll, keys.stats, keys.tasksAll);
      invalidate(qc, keys.task(approval.task_id));
    },
  });
}

export function useRunLoop() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { name: string; project: string }) => api.runLoop(vars.name, vars.project),
    onSuccess: () => invalidate(qc, keys.loopsAll),
  });
}

export function useReloadConfig() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.reloadConfig(),
    onSuccess: () => invalidate(qc, keys.configAll, keys.loopsAll, keys.agentsAll, keys.projectsAll),
  });
}

export function useTogglePause() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (pause: boolean) => (pause ? api.pauseFactory() : api.resumeFactory()),
    onSuccess: (state) => {
      qc.setQueryData(keys.control, state);
      qc.setQueryData<Stats | undefined>(keys.stats, (prev) => (prev ? { ...prev, paused: state.paused, pause: state.pause } : prev));
      invalidate(qc, keys.stats, keys.projectsAll);
    },
  });
}

/** Pauses or resumes one project. Its card shows the pending state and error from the variables. */
export function useSetProjectPaused() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { name: string; pause: boolean }) =>
      vars.pause ? api.pauseProject(vars.name) : api.resumeProject(vars.name),
    onSuccess: () => invalidate(qc, keys.projectsAll, keys.stats),
  });
}

/** Adds a project to onett.yaml. The config and project lists are stale afterwards. */
export function useCreateProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: NewProjectRequest) => api.createProject(body),
    onSuccess: () => invalidate(qc, keys.projectsAll, keys.configAll, keys.stats),
  });
}

/** Removes a project from onett.yaml; `force` removes it even with queued or running tasks. */
export function useDeleteProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { name: string; force: boolean }) => api.deleteProject(vars.name, vars.force),
    onSuccess: () => invalidate(qc, keys.projectsAll, keys.configAll, keys.stats),
  });
}

export function useCreateConversation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (title: string) => api.createConversation(title),
    onSuccess: () => invalidate(qc, keys.conversationsAll),
  });
}

export function useSendMessage(conversationId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ text, attachments }: { text: string; attachments?: string[] }) =>
      api.sendMessage(conversationId, text, attachments),
    onSuccess: () => invalidate(qc, keys.conversation(conversationId), keys.conversationsAll),
  });
}

export function useConversationSettings(conversationId: string) {
  return useQuery({
    queryKey: keys.conversationSettings(conversationId),
    queryFn: () => api.getConversationSettings(conversationId),
  });
}

export function useNewConversationSettings() {
  return useQuery({ queryKey: keys.newConversationSettings, queryFn: api.getNewConversationSettings });
}

export function useUpdateConversationSettings(conversationId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ settings, confirmDangerous }: { settings: ConversationSettings; confirmDangerous?: boolean }) =>
      api.putConversationSettings(conversationId, settings, confirmDangerous),
    onSuccess: (view) => qc.setQueryData(keys.conversationSettings(conversationId), view),
  });
}

/** Stop: cancels whichever run is live in the open conversation. */
export function useStopRun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (runId: string) => api.cancelRun(runId),
    onSuccess: () =>
      invalidate(qc, keys.runsAll, keys.conversationsAll, keys.taskConversationsAll, keys.agentConversations, keys.tasksAll, keys.stats),
  });
}

/** Everything a change to a conversation's messages can touch, orchestrator or task agent. */
function invalidateChat(qc: QueryClient) {
  invalidate(qc, keys.conversationsAll, keys.taskConversationsAll, keys.agentConversations);
}

export function useEditMessage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { id: string; text: string }) => api.editMessage(vars.id, vars.text),
    onSuccess: () => invalidateChat(qc),
    // A message delivered in the meantime answers 409: show the new state either way.
    onError: () => invalidateChat(qc),
  });
}

export function useCancelMessage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.cancelMessage(id),
    onSuccess: () => invalidateChat(qc),
    onError: () => invalidateChat(qc),
  });
}

export function useRetryTurn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (conversationId: string) => api.retryConversation(conversationId),
    // 409 when the turn was already retried elsewhere: show the new state either way.
    onSettled: () => invalidateChat(qc),
  });
}

export function useFlushQueued() {
  const qc = useQueryClient();
  return useMutation({
    // The orchestrator's queue is flushed by conversation id, a task agent's by task id.
    mutationFn: (target: { conversationId: string } | { taskId: string }) =>
      'taskId' in target ? api.flushTaskMessages(target.taskId) : api.flushConversation(target.conversationId),
    onSuccess: () => invalidateChat(qc),
  });
}

export function useSendTaskMessage(taskId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (text: string) => api.sendTaskMessage(taskId, text),
    onSuccess: () => invalidateChat(qc),
    onError: () => invalidateChat(qc),
  });
}

export function useCloseTaskConversation(taskId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (reason: string) => api.closeTaskConversation(taskId, reason),
    onSuccess: () => invalidateChat(qc),
  });
}

export function useReopenTaskConversation(taskId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.reopenTaskConversation(taskId),
    onSuccess: () => invalidateChat(qc),
  });
}

// ---- users (owner only) ----

export function useUsers() {
  return useQuery({ queryKey: keys.usersAll, queryFn: () => api.listUsers() });
}

export function useCreateUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { username: string; password: string; role: Role }) =>
      api.createUser(vars.username, vars.password, vars.role),
    onSuccess: () => invalidate(qc, keys.usersAll),
  });
}

export function useSetUserRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { name: string; role: Role }) => api.setUserRole(vars.name, vars.role),
    onSuccess: () => invalidate(qc, keys.usersAll),
  });
}

export function useSetUserPassword() {
  return useMutation({
    mutationFn: (vars: { name: string; password: string }) => api.setUserPassword(vars.name, vars.password),
  });
}

export function useDeleteUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => api.deleteUser(name),
    onSuccess: () => invalidate(qc, keys.usersAll),
  });
}

// ---- secrets (owner only) ----

export function useSecrets(enabled = true) {
  return useQuery({ queryKey: keys.secrets, queryFn: () => api.listSecrets(), enabled });
}

export function usePutSecret() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { name: string; value: string }) => api.putSecret(vars.name, vars.value),
    onSuccess: () => invalidate(qc, keys.secrets),
  });
}

export function useDeleteSecret() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => api.deleteSecret(name),
    onSuccess: () => invalidate(qc, keys.secrets),
  });
}

// ---- config editing (owner only). The document and the raw file are read fresh on demand, and
// saves never refetch them by themselves: the editor refetches after it has handled the result. ----

/**
 * The file as JSON with its schema, for the visual editor. No refetch on focus: edits are kept.
 * Owners only: the server refuses the document to anyone else, so pass `enabled` false for them.
 */
export function useConfigDocument(enabled = true) {
  return useQuery({
    queryKey: keys.configDocument,
    queryFn: () => api.getConfigDocument(),
    refetchOnWindowFocus: false,
    enabled,
  });
}

/** The raw text of the file, for the YAML tab. */
export function useConfigFile() {
  return useQuery({
    queryKey: keys.configFile,
    queryFn: () => api.getConfigFile(),
    refetchOnWindowFocus: false,
  });
}

export function useSaveConfigDocument() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { version: string; changes: ConfigChange[] }) =>
      api.patchConfigDocument(vars.version, vars.changes),
    onSuccess: () => invalidate(qc, keys.configAll, keys.loopsAll, keys.agentsAll, keys.projectsAll),
  });
}

/** Sends a test notification or chat message through one saved entry. */
export function useSendTest() {
  return useMutation({
    mutationFn: (vars: { kind: 'notify' | 'channels'; index: number }) => api.sendTest(vars.kind, vars.index),
  });
}

export function useSaveConfigFile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { version: string; text: string }) => api.putConfigFile(vars.version, vars.text),
    onSuccess: () => invalidate(qc, keys.configAll, keys.loopsAll, keys.agentsAll, keys.projectsAll),
  });
}
