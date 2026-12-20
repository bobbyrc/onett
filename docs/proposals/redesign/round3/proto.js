/* Shared engine for the round 3 prototypes: scripted fake data (a normal day, a busy day and a
   first run), the evidence behind each decision, the theme switch, the router and the chat stream.
   Mockup code only; nothing here is product code. No network requests. */
(() => {
  'use strict';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

  /* ── the line: stages a task moves through ── */
  const STAGES = [
    ['queued', 'Queued', 'Waiting for a free agent'],
    ['run', 'Agent run', 'An agent is writing the change'],
    ['pr', 'PR open', 'Onett opened the pull request'],
    ['ci', 'CI', 'Checks are running'],
    ['review', 'Review', 'A second agent reviews the diff'],
    ['merge', 'Merge', 'Risk policy decides: merge, or ask you'],
    ['deploy', 'Deploy', 'Releasing the merged change'],
    ['health', 'Health check', 'Watching the release'],
    ['done', 'Live', 'Shipped and healthy'],
  ];
  const stageIndex = (s) => STAGES.findIndex((x) => x[0] === s);
  const SAID = { queued: 'Queued', run: 'An agent started work', pr: 'Onett opened the pull request', ci: 'Checks started', review: 'Checks passed. Review started', merge: 'Review passed. Merging', deploy: 'Merged. Deploying', health: 'Released. Watching its health', done: 'Healthy. Shipped' };
  const GAP = { run: 1.5, pr: 5, ci: 3, review: 4, merge: 3, deploy: 2, health: 3, done: 3 };
  const BUDGET = 25;

  /* ── the evidence a person needs to decide, by case ── */
  const EVIDENCE = {
    credentials: { type: 'merge', sha: '9f2c1ab',
      rules: [['High', 'Rule "secrets"', 'The change touches infra/secrets/**.'], ['Medium', 'Agent\'s own rating', 'It replaces a credential that is in use.']],
      summary: 'Rotates the backup bucket access key: adds the new key, points the backup script at it, and removes the old key only after a test backup passes.',
      files: [['infra/secrets/backup.sops.yaml', 6, 6], ['scripts/backup.sh', 14, 5], ['docs/runbooks/backup.md', 18, 2], ['.github/workflows/backup-test.yml', 9, 0]],
      checks: [['lint', '12s'], ['backup-test (dry run)', '1m 04s'], ['shellcheck', '8s']],
      review: ['Reviewer agent approves', 'The old key is removed only after the test backup passes. One note: the runbook still names the old bucket policy.'] },
    defaults: { type: 'merge', sha: '41d07be',
      rules: [['High', 'Built-in rule', 'The change touches internal/config/defaults.go.']],
      summary: 'Raises the default stall timeout from 5 to 10 minutes and updates the example config and its test.',
      files: [['internal/config/defaults.go', 1, 1], ['onett.example.yaml', 1, 1], ['internal/config/defaults_test.go', 4, 4], ['README.md', 2, 2]],
      checks: [['go vet', '9s'], ['go test -race', '2m 31s'], ['web build', '48s']],
      review: ['Reviewer agent approves', 'A one-value change with its test and docs. Long builds will no longer be cut off; a truly stuck agent is noticed 5 minutes later.'] },
    command: { type: 'command', cmd: 'brew bundle install --file=Brewfile',
      why: 'This command is not on the allowlist for the dotfiles project, so the agent stopped and asked.',
      effect: 'Approving lets it run this one command, once, in this run. It installs the packages listed in the Brewfile on the machine that runs onett. The request expires 5 minutes after it was asked; after that the agent goes on without it.' },
    denial: { type: 'blocked', lead: 'The agent tried to run this and was denied:', what: 'Bash(git push origin HEAD)',
      why: 'Agents never push. Onett pushes the branch itself after the run, so the agent\'s work so far is safe in its worktree.',
      options: [['Retry task', 'The agent runs again, is told not to push, and continues from its saved work. This is the usual fix.'], ['Cancel task', 'Stops the task for good. Nothing is merged.']] },
    setup: { type: 'blocked', lead: 'The project\'s setup command failed before any agent ran:', what: 'npm ci\nnpm error code ERESOLVE\nnpm error peer react@"^18" from widget-kit@4.2.0',
      why: 'The workspace could not be prepared, so no agent started. This is a problem in the repository, not in the task.',
      options: [['Check again', 'Runs setup once more. Use it after the dependency conflict is fixed on the main branch.'], ['Cancel task', 'Stops the task for good.']] },
  };
  const rolledBack = (task) => ({ type: 'rolledback',
    steps: task.history.filter((h) => /Health check failed|Rolling back|Rolled back/.test(h.text)).map((h) => [h.t, h.text]),
    now: 'The previous release is live and healthy. Nothing is broken right now.',
    next: 'Onett queued an incident task to find the cause. Read its report when the agent finishes; acknowledge this to clear it.' });

  const seedNormal = () => [
    { id: 'a', title: 'Fix flaky widget cache test', project: 'widgets', stage: 'run', pr: 141 },
    { id: 'b', title: 'Show elapsed time on running tool rows', project: 'onett', stage: 'review', pr: 297 },
    { id: 'c', title: 'Rotate the backup bucket credentials', project: 'home-lab', risk: 'high', stage: 'merge', state: 'waiting', ask: 'merge', ev: 'credentials', pr: 58, note: 'Touches infra/secrets/** (rule: secrets). High risk needs your approval.' },
    { id: 'd', title: 'Publish agent screenshots into the PR body', project: 'onett', role: 'Principal Staff Engineer', stage: 'queued', pr: 298 },
    { id: 'e', title: 'Cap shepherd retry backoff at 10 minutes', project: 'onett', stage: 'queued', pr: 299 },
  ];
  const BUSY = [
    ['Show which rule raised the risk on the task page', 'onett', 'queued'], ['Fold repeated loop errors into one row', 'onett', 'queued'], ['Add a dry-run flag to onett deploy', 'onett', 'queued'],
    ['Paginate the widget gallery', 'widgets', 'queued'], ['Cache rendered widget thumbnails', 'widgets', 'queued'], ['Alert when the NAS disk passes 85%', 'home-lab', 'queued'], ['Sort zsh aliases by use', 'dotfiles', 'queued'],
    ['Fix flaky widget cache test', 'widgets', 'run'], ['Cap shepherd retry backoff at 10 minutes', 'onett', 'run'], ['Move DNS records into Terraform', 'home-lab', 'run'], ['Pin the mise tool versions', 'dotfiles', 'run'], ['Group blocked tasks by cause in the CLI', 'onett', 'queued'], ['Document the staging release', 'onett', 'queued'], ['Add a dark icon to the widget toolbar', 'widgets', 'queued'],
    ['Explain stale data on the Overview', 'onett', 'pr'], ['Add keyboard focus to the widget picker', 'widgets', 'pr'],
    ['Retry webhook deliveries with backoff', 'onett', 'ci'], ['Drop the legacy widget theme', 'widgets', 'ci'], ['Rotate the Grafana admin password', 'home-lab', 'ci'],
    ['Show elapsed time on running tool rows', 'onett', 'review'], ['Validate widget JSON on save', 'widgets', 'review'], ['Back up the Home Assistant config nightly', 'home-lab', 'review'],
    ['Trim the SSE replay buffer', 'onett', 'merge'], ['Lazy-load widget previews', 'widgets', 'deploy'], ['Renew the wildcard certificate', 'home-lab', 'health'],
  ];
  const seedBusy = () => [
    { id: 'd', title: 'Publish agent screenshots into the PR body', project: 'onett', stage: 'run', state: 'blocked', block: 'denial', pr: 298, note: 'The agent was denied: Bash(git push origin HEAD) is not allowed. Onett pushes branches itself; the agent must not.' },
    { id: 'g', title: 'Upgrade the widget renderer to the new layout API', project: 'widgets', stage: 'queued', state: 'blocked', block: 'setup', pr: 0, note: 'Workspace setup failed: npm ci could not resolve the dependencies.' },
    { id: 'c', title: 'Rotate the backup bucket credentials', project: 'home-lab', risk: 'high', stage: 'merge', state: 'waiting', ask: 'merge', ev: 'credentials', pr: 58, note: 'Touches infra/secrets/** (rule: secrets). High risk needs your approval.' },
    { id: 'h', title: 'Change the default stall timeout to 10 minutes', project: 'onett', risk: 'high', stage: 'merge', state: 'waiting', ask: 'merge', ev: 'defaults', pr: 301, note: 'Touches internal/config/defaults.go (built-in rule). High risk needs your approval.' },
    { id: 'i', title: 'Add a brew bundle check to CI', project: 'dotfiles', stage: 'run', state: 'waiting', ask: 'command', ev: 'command', pr: 0, note: 'The agent asks to run: brew bundle install --file=Brewfile' },
    ...BUSY.map(([title, project, stage], n) => ({ id: `t${n}`, title, project, stage, pr: 310 + n })),
  ];
  const TOOLS = ['Read internal/engine/loop_shepherd.go', 'Grep "backoff(" internal/engine', 'Edit internal/engine/helpers.go', 'Bash go test ./internal/engine/', 'Read web/src/components/Transcript.tsx', 'Edit web/src/lib/status.ts', 'Bash npm test', 'Bash go vet ./...'];

  const listeners = new Set();
  const emit = (e) => { if (!sim.online) { held.push(e); return; } listeners.forEach((f) => f(e)); };
  let queue = [], held = [], raf = 0, last = 0, toolN = 0, logAt = 0, madeN = 0, turn = 0;
  const at = (time, fn) => { queue.push([time, fn]); queue.sort((x, y) => x[0] - y[0]); };
  const after = (dt, fn) => at(sim.t + dt, fn);

  /* a task as the prototypes read it; a seeded task gets the story of how it got where it is */
  const make = (x) => {
    const task = { role: 'Senior Engineer', risk: 'low', state: 'ok', note: '', log: [], since: sim.t, attempt: 1, gen: 0, history: [], ...x };
    const i = stageIndex(task.stage);
    for (let k = 0; k <= i; k++) task.history.push({ t: sim.t - (i - k) * 190 - (i ? 45 : 0), text: SAID[STAGES[k][0]], tone: 'idle' });
    if (task.state !== 'ok') task.history.push({ t: sim.t - 30, text: task.state === 'waiting' ? (task.ask === 'command' ? 'The agent asked to run a command' : 'Onett asked for your approval') : task.note, tone: sim.tone(task) });
    return task;
  };
  const move = (id, stage, state = 'ok', note = '', text) => {
    const task = sim.tasks.get(id); if (!task) return;
    const from = task.stage, fromState = task.state;
    Object.assign(task, { stage, state, note, since: sim.t });
    task.history.push({ t: sim.t, text: text || (state === 'ok' ? SAID[stage] : note), tone: sim.tone(task) });
    if (stage === 'done') sim.shipped += 1;
    emit({ type: 'task', task, from, fromState });
  };
  const add = (x) => { const task = make(x); sim.tasks.set(task.id, task); emit({ type: 'task', task, from: null }); return task; };
  const ship = (id, t0) => { after(t0, () => move(id, 'merge')); after(t0 + 2, () => move(id, 'deploy')); after(t0 + 5, () => move(id, 'health')); after(t0 + 8, () => move(id, 'done')); };
  /* carry a task from where it is to shipped, unless something stops it or it is restarted */
  const flowOn = (id, t0 = 0) => {
    const task = sim.tasks.get(id); if (!task) return;
    const gen = ++task.gen; let t = t0;
    for (let k = stageIndex(task.stage) + 1; k < STAGES.length; k++) { const s = STAGES[k][0]; t += GAP[s]; after(t, () => { const x = sim.tasks.get(id); if (x && x.state === 'ok' && x.gen === gen) move(id, s); }); }
  };

  const SCRIPTS = {
    /* the same day as round 2 */
    normal() {
      at(1.5, () => move('d', 'run'));
      ship('b', 4);
      at(7, () => move('a', 'pr')); at(10, () => move('a', 'ci')); at(15, () => move('a', 'review'));
      at(13, () => { sim.tasks.get('d').block = 'denial'; move('d', 'run', 'blocked', 'The agent was denied: Bash(git push origin HEAD) is not allowed. Onett pushes branches itself; the agent must not.'); });
      at(17, () => sim.approve('c'));
      at(19, () => move('e', 'run'));
      ship('a', 29);
      at(27, () => move('e', 'pr')); at(31, () => move('e', 'ci')); at(36, () => move('e', 'review'));
      at(44, () => sim.restart());
    },
    /* a busy day: about 30 tasks on 4 projects drift forward; five things wait for the owner */
    busy() {
      let n = 0;
      for (let k = 1; k < 26; k++) at(k * 2.2, () => {
        const flying = [...sim.tasks.values()].filter((x) => x.state === 'ok' && x.stage !== 'done' && x.stage !== 'queued' && x.gen === 0);
        const waiting = [...sim.tasks.values()].filter((x) => x.state === 'ok' && x.stage === 'queued' && x.gen === 0);
        if (flying.filter((x) => x.stage === 'run').length < 3 && waiting.length) return move(waiting[0].id, 'run');
        const task = flying[n++ % flying.length]; if (task) move(task.id, STAGES[stageIndex(task.stage) + 1][0]);
      });
      at(60, () => sim.restart());
    },
    /* first run: nothing is set up, nothing happens until the owner acts */
    empty() {},
  };

  const frame = (now) => {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (!sim.playing || sim.paused) return;
    sim.t += dt * sim.speed;
    while (queue.length && queue[0][0] <= sim.t) queue.shift()[1]();
    if (sim.t >= logAt) {
      logAt = sim.t + 0.9;
      for (const task of sim.tasks.values()) if (task.stage === 'run' && task.state === 'ok') {
        const line = TOOLS[toolN++ % TOOLS.length];
        task.log.push(line); if (task.log.length > 40) task.log.shift();
        sim.cost += 0.02;
        emit({ type: 'log', task, line });
      }
    }
  };

  const decide = (id, what, stage, state, note, text) => { const task = sim.tasks.get(id); move(id, stage || task.stage, state, note, text); emit({ type: 'decided', task, what }); };
  const sim = {
    STAGES, stageIndex, BUDGET, tasks: new Map(), projects: [], scenario: 'normal', t: 0, speed: 1, playing: true, paused: false, online: true, shipped: 6, cost: 18.42,
    on(fn) { listeners.add(fn); },
    reset() {
      queue = []; held = []; toolN = 0; logAt = 0; turn += 1;
      const busy = sim.scenario === 'busy', empty = sim.scenario === 'empty';
      Object.assign(sim, { t: 0, paused: false, online: true, shipped: empty ? 0 : busy ? 11 : 6, cost: empty ? 0 : busy ? 21.8 : 18.42, projects: empty ? [] : ['onett', 'widgets', 'home-lab', 'dotfiles'] });
      sim.tasks = new Map((empty ? [] : busy ? seedBusy() : seedNormal()).map((x) => [x.id, make(x)]));
      SCRIPTS[sim.scenario]();
    },
    start() { sim.reset(); listeners.forEach((f) => f({ type: 'reset' })); cancelAnimationFrame(raf); last = performance.now(); raf = requestAnimationFrame(frame); },
    restart() { sim.reset(); listeners.forEach((f) => f({ type: 'reset' })); },
    setScenario(name) { sim.scenario = name; sim.restart(); },
    /* jump the script forward, for screenshots: every event up to `time` fires at once */
    seek(time) { while (queue.length && queue[0][0] <= time) { sim.t = queue[0][0]; queue.shift()[1](); } sim.t = time; },
    clock(t) { const s = Math.round(14 * 3600 + 120 + t), p = (n) => String(n).padStart(2, '0'); return `${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}`; },
    evidence(task) { return task.state === 'rolledback' ? rolledBack(task) : task.state === 'blocked' ? EVIDENCE[task.block || 'denial'] : EVIDENCE[task.ev] || null; },
    approve(id) {
      const task = sim.tasks.get(id); if (!task || task.state !== 'waiting') return;
      if (task.ask === 'command') { decide(id, 'approve', null, 'ok', '', 'You approved the command, once'); return flowOn(id, 2); }
      decide(id, 'approve', 'merge', 'ok', '', 'You approved the merge'); emit({ type: 'approved', task });
      if (id !== 'c') return flowOn(id);
      /* this release fails its health check, so onett rolls it back and opens an incident task */
      const mine = turn, then = (dt, fn) => after(dt, () => { if (mine === turn) fn(); });
      then(2, () => move(id, 'deploy')); then(5, () => move(id, 'health'));
      then(8, () => move(id, 'health', 'failed', 'Health check failed: /healthz returned 503 three times in 30s.'));
      then(9.5, () => move(id, 'deploy', 'rollback', 'Rolling back to the previous release.'));
      then(12.5, () => {
        move(id, 'deploy', 'rolledback', 'Rolled back. The previous release is live and healthy. An incident task is queued.');
        add({ id: 'f', title: 'Incident: health check failed after deploying the credential rotation', project: 'home-lab', risk: 'medium', stage: 'queued', pr: 59 });
      });
    },
    reject(id) { const task = sim.tasks.get(id); if (task?.state === 'waiting') decide(id, 'reject', null, 'stopped', task.ask === 'command' ? 'You denied the command. The task is stopped.' : 'You rejected the merge. The task is stopped.'); },
    retry(id) { const task = sim.tasks.get(id); if (task?.state !== 'blocked') return; task.attempt += 1; decide(id, 'retry', 'run', 'ok', '', `You retried the task (attempt ${task.attempt} of 3)`); flowOn(id, 3); },
    cancel(id) { if (sim.tasks.get(id)?.state === 'blocked') decide(id, 'cancel', null, 'stopped', 'You cancelled the task.'); },
    dismiss(id) { if (sim.tasks.get(id)?.state === 'rolledback') decide(id, 'dismiss', null, 'stopped', 'Rolled back. You acknowledged it; the incident task carries on.'); },
    addProject(name) { if (!sim.projects.includes(name)) { sim.projects.push(name); emit({ type: 'project', name }); } },
    addTask({ title, project, kind = 'task' }) { const task = add({ id: `n${++madeN}`, title, project: project || sim.projects[0], kind, stage: 'queued', pr: 320 + madeN, mine: true }); flowOn(task.id); return task; },
    setPaused(v) { sim.paused = v; emit({ type: 'line', paused: v }); },
    setOnline(v) {
      if (v === sim.online) return;
      if (!v) { listeners.forEach((f) => f({ type: 'conn', online: false })); sim.online = false; return; }
      sim.online = true; listeners.forEach((f) => f({ type: 'conn', online: true }));
      /* catch up: replay what happened while the stream was down, quickly and in order */
      held.splice(0).forEach((e, i) => setTimeout(() => listeners.forEach((f) => f(e)), 120 * i));
    },
    /* what waits on the owner: stops first (they block work), then approvals, each oldest first */
    needs() { const rank = { blocked: 0, rolledback: 1, waiting: 2 }; return [...sim.tasks.values()].filter((x) => x.state in rank).sort((x, y) => rank[x.state] - rank[y.state] || x.since - y.since); },
    moving() { return [...sim.tasks.values()].filter((x) => x.state === 'ok' && x.stage !== 'done' && x.stage !== 'queued'); },
    queued() { return [...sim.tasks.values()].filter((x) => x.state === 'ok' && x.stage === 'queued'); },
    at(stage) { return [...sim.tasks.values()].filter((x) => x.stage === stage && x.state !== 'stopped' && stage !== 'done'); },
    describe(task) {
      if (task.state === 'waiting') return task.ask === 'command' ? 'Waiting for you to approve a command' : 'Waiting for your approval';
      if (task.state === 'blocked') return task.block === 'setup' ? 'Blocked: setup failed' : 'Blocked: an agent was denied';
      if (task.state === 'failed') return 'Health check failed';
      if (task.state === 'rollback') return 'Rolling back';
      if (task.state === 'rolledback') return 'Rolled back';
      if (task.state === 'stopped') return 'Stopped';
      return STAGES[stageIndex(task.stage)][1];
    },
    tone(task) { return { waiting: 'warn', blocked: 'bad', failed: 'bad', rollback: 'bad', rolledback: 'bad', stopped: 'idle' }[task.state] || (task.stage === 'done' ? 'good' : task.stage === 'queued' ? 'idle' : 'go'); },
  };

  /* ── theme: light, dark or system, remembered in this browser ── */
  const theme = {
    key: 'onett-mock-theme',
    get() { try { return localStorage.getItem(theme.key) || 'system'; } catch { return 'system'; } },
    apply(choice) {
      const dark = choice === 'dark' || (choice === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
      document.documentElement.dataset.theme = dark ? 'dark' : 'light';
      document.querySelectorAll('[data-theme-choice]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.themeChoice === choice)));
      listeners.forEach((f) => f({ type: 'theme', dark }));
    },
    set(choice) {
      try { localStorage.setItem(theme.key, choice); } catch { /* private mode: not remembered */ }
      if (document.startViewTransition && !reduced.matches) document.startViewTransition(() => theme.apply(choice)); else theme.apply(choice);
    },
    init() {
      theme.apply(theme.get());
      document.querySelectorAll('[data-theme-choice]').forEach((b) => b.addEventListener('click', () => theme.set(b.dataset.themeChoice)));
      matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => theme.apply(theme.get()));
    },
  };

  /* ── router: #/<view>/<arg>. A section lists the views it serves in data-view; moving between
        two routes of one section (the next decision, say) does not replay the page transition ── */
  const router = {
    handlers: new Set(), cur: null,
    parse() { const [, view = '', arg = ''] = location.hash.split('/'); return { view: view || 'home', arg }; },
    show() {
      const r = router.parse();
      const next = [...document.querySelectorAll('[data-view]')].find((v) => v.dataset.view.split(' ').includes(r.view));
      const swap = () => {
        document.querySelectorAll('[data-view]').forEach((v) => { v.hidden = v !== next; });
        document.querySelectorAll('[data-nav]').forEach((a) => { if (a.dataset.nav.split(' ').includes(r.view)) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
        router.handlers.forEach((f) => f(r));
        if (next !== router.cur) scrollTo(0, 0);
        router.cur = next;
      };
      if (document.startViewTransition && !reduced.matches && router.cur && next !== router.cur) document.startViewTransition(swap); else swap();
    },
    init(fn) { if (fn) router.handlers.add(fn); addEventListener('hashchange', router.show); router.show(); },
  };

  /* ── chat: turns that stream, with tool calls ── */
  const wait = (ms) => new Promise((r) => setTimeout(r, ms / sim.speed));
  const chat = {
    /* onSend, when given, decides what a sent message does; otherwise the scripted follow-up plays */
    mount(root, onSend) {
      chat.root = root; chat.msgs = root.querySelector('[data-msgs]'); chat.turn = 0;
      root.querySelector('form').addEventListener('submit', (e) => {
        e.preventDefault();
        const input = root.querySelector('textarea'); const text = input.value.trim(); if (!text || chat.busy) return;
        input.value = ''; chat.send(text, onSend);
      });
      root.querySelector('textarea').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); root.querySelector('form').requestSubmit(); } });
      root.querySelector('[data-replay]')?.addEventListener('click', () => chat.play());
    },
    send(text, onSend) { chat.say(text); if (onSend) onSend(text); else chat.reply(chat.FOLLOW); },
    stick() { const s = chat.root.querySelector('[data-scroll]') || document.scrollingElement; s.scrollTop = s.scrollHeight; },
    say(text) { const m = el('div', 'msg user'); m.append(el('div', 'bubble', text)); chat.msgs.append(m); chat.stick(); },
    async tool(parent, name, arg, ms, out) {
      const row = el('div', 'tool is-running');
      const ico = el('span', 'tool-ico'); ico.setAttribute('aria-hidden', 'true');
      const time = el('span', 'tool-time', '0.0s');
      const state = el('span', 'vh', 'Running: ');
      row.append(ico, state, el('b', '', name), el('code', '', arg), time);
      parent.append(row); chat.stick();
      const t0 = performance.now();
      const tick = setInterval(() => { time.textContent = `${(((performance.now() - t0) / 1000) * 3.2).toFixed(1)}s`; }, 100);
      let pre;
      if (out) { pre = el('pre', 'tool-out'); pre.tabIndex = 0; parent.append(pre); for (const line of out) { await wait(ms / out.length); pre.textContent += `${line}\n`; chat.stick(); } } else await wait(ms);
      clearInterval(tick); row.classList.replace('is-running', 'is-done'); state.textContent = 'Done: ';
    },
    async stream(parent, html) {
      const p = el('p', 'prose'); parent.append(p);
      const caret = el('span', 'caret'); caret.setAttribute('aria-hidden', 'true');
      /* tokens are words; inline code arrives whole */
      const parts = html.split(/(`[^`]+`|\s+)/).filter(Boolean);
      for (const part of parts) {
        caret.remove();
        if (part[0] === '`') p.append(el('code', '', part.slice(1, -1))); else p.append(part);
        p.append(caret); chat.stick();
        if (part.trim()) await wait(reduced.matches ? 0 : 38);
      }
      caret.remove();
    },
    async reply(steps) {
      chat.busy = true; chat.root.classList.add('is-streaming');
      const m = el('div', 'msg agent'); m.append(el('div', 'who', 'Orchestrator')); chat.msgs.append(m);
      const think = el('div', 'thinking'); think.append(el('span', 'vh', 'Thinking'), el('i'), el('i'), el('i')); m.append(think); chat.stick();
      await wait(900); think.remove();
      for (const [kind, ...args] of steps) {
        if (kind === 'tool') await chat.tool(m, ...args);
        if (kind === 'text') await chat.stream(m, args[0]);
        if (kind === 'code') { const c = el('pre', 'code'); c.tabIndex = 0; c.textContent = args[0]; m.append(c); chat.stick(); await wait(300); }
        if (kind === 'node') { m.append(args[0]()); chat.stick(); await wait(200); }
        if (kind === 'task') { sim.addTask({ title: args[0], project: 'onett' }); const a = el('a', 'task-chip'); a.href = '#/'; a.append(el('span', 'chip-state', 'Queued'), el('span', 'chip-title', args[0]), el('span', 'chip-go', 'See it on the home screen')); m.append(a); chat.stick(); }
      }
      chat.busy = false; chat.root.classList.remove('is-streaming');
    },
    async play() {
      if (chat.busy) return;
      const mine = ++chat.turn; chat.msgs.replaceChildren();
      chat.say('Why does a conflicted PR keep retrying every tick?');
      await wait(500); if (mine !== chat.turn) return;
      await chat.reply(chat.FIRST);
    },
    FIRST: [
      ['tool', 'Read', 'internal/engine/loop_shepherd.go', 700],
      ['tool', 'Bash', 'go test ./internal/engine/ -run TestShepherd', 2600, ['=== RUN   TestShepherdRequeuesConflictedPR', '--- PASS: TestShepherdRequeuesConflictedPR (0.41s)', '=== RUN   TestShepherdBacksOffAfterDeniedMerge', '--- PASS: TestShepherdBacksOffAfterDeniedMerge (0.38s)', 'ok  	onett/internal/engine	8.112s']],
      ['text', 'The retry comes from `shepherdPR`: it re-reads the PR state on each tick and only backs off after a denied merge.'],
      ['code', 'if pr.State == scm.StateOpen && !pr.Mergeable {\n\treturn s.requeue(task, backoff(task.Attempts))\n}'],
      ['text', 'A conflicted PR is `Mergeable == false`, so it takes the requeue path. The backoff grows with each attempt and has no upper limit. Send me a message and I will open a task to cap it.'],
    ],
    FOLLOW: [
      ['tool', 'Grep', '"backoff(" internal/engine', 600],
      ['text', 'Done. I opened a task to cap the backoff at 10 minutes. It is queued on onett now.'],
      ['task', 'Cap the conflicted-PR requeue backoff'],
    ],
  };

  /* ── prototype controls (not part of the design) ── */
  const demo = () => {
    const scn = () => document.querySelectorAll('[data-scn]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.scn === sim.scenario)));
    document.querySelectorAll('[data-scn]').forEach((b) => b.addEventListener('click', () => { sim.setScenario(b.dataset.scn); scn(); }));
    scn();
    document.querySelectorAll('[data-demo]').forEach((b) => b.addEventListener('click', () => {
      const k = b.dataset.demo;
      if (k === 'restart') sim.restart();
      if (k === 'offline') { sim.setOnline(!sim.online); b.setAttribute('aria-pressed', String(!sim.online)); b.textContent = sim.online ? 'Drop the connection' : 'Reconnect'; }
      if (k === 'speed') { sim.speed = sim.speed === 1 ? 2.5 : 1; b.setAttribute('aria-pressed', String(sim.speed !== 1)); b.textContent = sim.speed === 1 ? 'Speed up' : 'Normal speed'; }
    }));
  };

  /* the account menu closes on Escape (focus goes back to its button) and on a click outside it */
  document.addEventListener('keydown', (e) => { if (e.key !== 'Escape') return; const d = document.querySelector('details[open]'); if (d) { d.open = false; d.querySelector('summary').focus(); } });
  document.addEventListener('click', (e) => document.querySelectorAll('details[open]').forEach((d) => { if (!d.contains(e.target)) d.open = false; }));

  window.Proto = { sim, theme, router, chat, demo, el, reduced };
})();
