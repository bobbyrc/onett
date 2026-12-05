import { useEffect } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { loadAuthState, useAuthState, useCan } from './auth';
import { eventStream, invalidateFor, subscribe } from './events';
import { Shell } from './components/Shell';
import { Button } from './components/Button';
import { Agents } from './pages/Agents';
import { Approvals } from './pages/Approvals';
import { Chat } from './pages/Chat';
import { Config } from './pages/Config';
import { Deploys } from './pages/Deploys';
import { GoalDetail } from './pages/GoalDetail';
import { Goals } from './pages/Goals';
import { Friction } from './pages/Friction';
import { Loops } from './pages/Loops';
import { Projects } from './pages/Projects';
import { Overview } from './pages/Overview';
import { RunDetail } from './pages/RunDetail';
import { Runs } from './pages/Runs';
import { SignIn } from './pages/SignIn';
import { Signals } from './pages/Signals';
import { TaskDetail } from './pages/TaskDetail';
import { Tasks } from './pages/Tasks';
import { TriggerDetail } from './pages/TriggerDetail';
import { Triggers } from './pages/Triggers';
import { Users } from './pages/Users';

export function App() {
  const qc = useQueryClient();
  const auth = useAuthState();
  const administer = useCan('administer');
  const signedIn = auth.status === 'signed-in';

  // The event stream runs only for a signed-in user. Its cookie is what authenticates it.
  useEffect(() => {
    if (!signedIn) return;
    eventStream.start(qc);
    return () => eventStream.stop();
  }, [signedIn, qc]);

  // Every event refreshes the query keys it touches (see events.ts keysFor).
  useEffect(() => subscribe((ev) => invalidateFor(ev, qc)), [qc]);

  // Cached data belongs to the account that fetched it, so it goes when the session ends.
  useEffect(() => {
    if (auth.status === 'signed-out' || auth.status === 'setup') qc.clear();
  }, [auth.status, qc]);

  if (auth.status === 'loading') {
    return (
      <div className="connect" aria-live="polite" aria-atomic="true">
        <section className="card connect-card auth-card" aria-label="Connection status">
          <h1>{auth.delayed ? 'Still trying to reach onett' : 'Connecting to onett'}</h1>
          <p className="muted">{auth.delayed ? 'Check that onett is running and you can reach this address.' : 'Checking whether you’re signed in…'}</p>
          {auth.delayed ? <Button type="button" onClick={() => void loadAuthState()}>Retry connection</Button> : null}
        </section>
      </div>
    );
  }

  if (auth.status === 'setup' || auth.status === 'signed-out') {
    return <SignIn setup={auth.status === 'setup'} expired={auth.status === 'signed-out' && auth.expired} />;
  }

  return (
    <Shell>
      <Routes>
        <Route path="/" element={<Overview />} />
        <Route path="/projects" element={<Projects />} />
        <Route path="/chat" element={<Chat />} />
        <Route path="/chat/task/:taskId" element={<Chat />} />
        <Route path="/chat/:id" element={<Chat />} />
        <Route path="/goals" element={<Goals />} />
        <Route path="/goals/:id" element={<GoalDetail />} />
        <Route path="/tasks" element={<Tasks />} />
        <Route path="/tasks/:id" element={<TaskDetail />} />
        <Route path="/runs" element={<Runs />} />
        <Route path="/runs/:id" element={<RunDetail />} />
        <Route path="/approvals" element={<Approvals />} />
        <Route path="/deploys" element={<Deploys />} />
        <Route path="/signals" element={<Signals />} />
        <Route path="/friction" element={<Friction />} />
        <Route path="/loops" element={<Loops />} />
        <Route path="/triggers" element={<Triggers />} />
        <Route path="/triggers/:id" element={<TriggerDetail />} />
        <Route path="/agents" element={<Agents />} />
        <Route path="/config" element={<Config />} />
        <Route path="/secrets" element={<Navigate to="/config?mode=secrets" replace />} />
        <Route path="/users" element={administer ? <Users /> : <Navigate to="/" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Shell>
  );
}
