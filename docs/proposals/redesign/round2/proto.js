/* Shared engine for the round 2 prototypes: scripted fake data, the theme switch, the router and
   the chat stream. Mockup code only; nothing here is product code. No network requests. */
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

  const seed = () => [
    { id: 'a', title: 'Fix flaky widget cache test', project: 'widgets', role: 'Senior Engineer', risk: 'low', stage: 'run', state: 'ok', pr: 141 },
    { id: 'b', title: 'Show elapsed time on running tool rows', project: 'onett', role: 'Senior Engineer', risk: 'low', stage: 'review', state: 'ok', pr: 297 },
    { id: 'c', title: 'Rotate the backup bucket credentials', project: 'home-lab', role: 'Senior Engineer', risk: 'high', stage: 'merge', state: 'waiting', pr: 58,
      note: 'Touches infra/secrets/** (rule: secrets). High risk needs your approval.' },
    { id: 'd', title: 'Publish agent screenshots into the PR body', project: 'onett', role: 'Principal Staff Engineer', risk: 'low', stage: 'queued', state: 'ok', pr: 298 },
    { id: 'e', title: 'Cap shepherd retry backoff at 10 minutes', project: 'onett', role: 'Senior Engineer', risk: 'low', stage: 'queued', state: 'ok', pr: 299 },
  ];
  const TOOLS = ['Read internal/engine/loop_shepherd.go', 'Grep "backoff(" internal/engine', 'Edit internal/engine/helpers.go', 'Bash go test ./internal/engine/', 'Read web/src/components/Transcript.tsx', 'Edit web/src/lib/status.ts', 'Bash npm test', 'Bash go vet ./...'];

  const listeners = new Set();
  const emit = (e) => { if (!sim.online) { held.push(e); return; } listeners.forEach((f) => f(e)); };
  let queue = [], held = [], raf = 0, last = 0, toolN = 0, logAt = 0;
  const at = (time, fn) => { queue.push([time, fn]); queue.sort((x, y) => x[0] - y[0]); };
  const after = (dt, fn) => at(sim.t + dt, fn);

  const move = (id, stage, state = 'ok', note = '') => {
    const task = sim.tasks.get(id); if (!task) return;
    const from = task.stage, fromState = task.state;
    Object.assign(task, { stage, state, note, since: sim.t });
    task.history.push([stage, state, sim.t]);
    if (stage === 'done') sim.shipped += 1;
    emit({ type: 'task', task, from, fromState });
  };
  const add = (task) => { sim.tasks.set(task.id, { history: [[task.stage, task.state, sim.t]], log: [], since: sim.t, note: '', ...task }); emit({ type: 'task', task: sim.tasks.get(task.id), from: null }); };
  const ship = (id, t0) => { after(t0, () => move(id, 'merge')); after(t0 + 2, () => move(id, 'deploy')); after(t0 + 5, () => move(id, 'health')); after(t0 + 8, () => move(id, 'done')); };

  const script = () => {
    at(1.5, () => move('d', 'run'));
    ship('b', 4);
    at(7, () => move('a', 'pr')); at(10, () => move('a', 'ci')); at(15, () => move('a', 'review'));
    at(13, () => move('d', 'run', 'blocked', 'The agent was denied: Bash(git push origin HEAD) is not allowed. Onett pushes branches itself; the agent must not.'));
    at(17, () => sim.approve('c'));
    at(19, () => move('e', 'run'));
    ship('a', 29);
    at(27, () => move('e', 'pr')); at(31, () => move('e', 'ci')); at(36, () => move('e', 'review'));
    at(44, () => sim.restart());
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

  const sim = {
    STAGES, stageIndex, tasks: new Map(), t: 0, speed: 1, playing: true, paused: false, online: true, shipped: 6, cost: 18.42,
    on(fn) { listeners.add(fn); },
    reset() {
      queue = []; held = []; toolN = 0; logAt = 0;
      Object.assign(sim, { t: 0, paused: false, online: true, shipped: 6, cost: 18.42 });
      sim.tasks = new Map(seed().map((x) => [x.id, { history: [[x.stage, x.state, 0]], log: [], since: 0, note: '', ...x }]));
      script();
    },
    start() { sim.reset(); listeners.forEach((f) => f({ type: 'reset' })); cancelAnimationFrame(raf); last = performance.now(); raf = requestAnimationFrame(frame); },
    restart() { sim.reset(); listeners.forEach((f) => f({ type: 'reset' })); },
    /* jump the script forward, for screenshots: every event up to `time` fires at once */
    seek(time) { while (queue.length && queue[0][0] <= time) { sim.t = queue[0][0]; queue.shift()[1](); } sim.t = time; },
    approve(id) {
      const task = sim.tasks.get(id); if (!task || task.state !== 'waiting') return;
      move(id, 'merge', 'ok'); emit({ type: 'approved', task });
      after(2, () => move(id, 'deploy')); after(5, () => move(id, 'health'));
      /* this release fails its health check, so onett rolls it back and opens an incident task */
      after(8, () => move(id, 'health', 'failed', 'Health check failed: /healthz returned 503 three times in 30s.'));
      after(9.5, () => move(id, 'deploy', 'rollback', 'Rolling back to the previous release.'));
      after(12.5, () => {
        move(id, 'deploy', 'rolledback', 'Rolled back. The previous release is live and healthy. An incident task is queued.');
        add({ id: 'f', title: 'Incident: health check failed after deploying the credential rotation', project: 'home-lab', role: 'Senior Engineer', risk: 'medium', stage: 'queued', state: 'ok', pr: 59 });
      });
    },
    retry(id) {
      const task = sim.tasks.get(id); if (!task || task.state !== 'blocked') return;
      move(id, 'run'); after(5, () => move(id, 'pr')); after(8, () => move(id, 'ci')); after(12, () => move(id, 'review')); ship(id, 15);
    },
    addTask(title) { add({ id: `n${Date.now()}`, title, project: 'onett', role: 'Senior Engineer', risk: 'low', stage: 'queued', state: 'ok', pr: 300 }); },
    setPaused(v) { sim.paused = v; emit({ type: 'line', paused: v }); },
    setOnline(v) {
      if (v === sim.online) return;
      if (!v) { listeners.forEach((f) => f({ type: 'conn', online: false })); sim.online = false; return; }
      sim.online = true; listeners.forEach((f) => f({ type: 'conn', online: true }));
      /* catch up: replay what happened while the stream was down, quickly and in order */
      held.splice(0).forEach((e, i) => setTimeout(() => listeners.forEach((f) => f(e)), 120 * i));
    },
    needs() { return [...sim.tasks.values()].filter((x) => ['waiting', 'blocked', 'rolledback'].includes(x.state)); },
    moving() { return [...sim.tasks.values()].filter((x) => x.state === 'ok' && x.stage !== 'done' && x.stage !== 'queued'); },
    describe(task) {
      if (task.state === 'waiting') return 'Waiting for your approval';
      if (task.state === 'blocked') return 'Blocked: an agent was denied';
      if (task.state === 'failed') return 'Health check failed';
      if (task.state === 'rollback') return 'Rolling back';
      if (task.state === 'rolledback') return 'Rolled back';
      return STAGES[stageIndex(task.stage)][1];
    },
    tone(task) { return { waiting: 'warn', blocked: 'bad', failed: 'bad', rollback: 'bad', rolledback: 'bad' }[task.state] || (task.stage === 'done' ? 'good' : task.stage === 'queued' ? 'idle' : 'go'); },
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

  /* ── router: #/, #/task/<id>, #/chat; views swap inside a view transition ── */
  const router = {
    handlers: new Set(),
    parse() { const [, view = 'overview', arg = ''] = location.hash.split('/'); return { view: view || 'overview', arg }; },
    show() {
      const r = router.parse();
      const swap = () => {
        document.querySelectorAll('[data-view]').forEach((v) => { v.hidden = v.dataset.view !== r.view; });
        document.querySelectorAll('[data-nav]').forEach((a) => { if (a.dataset.nav === r.view || (r.view === 'task' && a.dataset.nav === 'overview')) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
        router.handlers.forEach((f) => f(r));
        scrollTo(0, 0);
      };
      if (document.startViewTransition && !reduced.matches && router.ready) document.startViewTransition(swap); else swap();
      router.ready = true;
    },
    init(fn) { if (fn) router.handlers.add(fn); addEventListener('hashchange', router.show); router.show(); },
  };

  /* ── chat: one scripted turn that streams, with tool calls ── */
  const wait = (ms) => new Promise((r) => setTimeout(r, ms / sim.speed));
  const chat = {
    mount(root) {
      chat.root = root; chat.msgs = root.querySelector('[data-msgs]'); chat.turn = 0;
      root.querySelector('form').addEventListener('submit', (e) => {
        e.preventDefault();
        const input = root.querySelector('textarea'); const text = input.value.trim(); if (!text || chat.busy) return;
        input.value = ''; chat.say(text); chat.reply(FOLLOW);
      });
      root.querySelector('textarea').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); root.querySelector('form').requestSubmit(); } });
      root.querySelector('[data-replay]')?.addEventListener('click', () => chat.play());
    },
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
        if (kind === 'task') { sim.addTask(args[0]); const a = el('a', 'task-chip'); a.href = '#/'; a.append(el('span', 'chip-state', 'Queued'), el('span', 'chip-title', args[0]), el('span', 'chip-go', 'See it on Overview')); m.append(a); chat.stick(); }
      }
      chat.busy = false; chat.root.classList.remove('is-streaming');
    },
    async play() {
      if (chat.busy) return;
      const mine = ++chat.turn; chat.msgs.replaceChildren();
      chat.say('Why does a conflicted PR keep retrying every tick?');
      await wait(500); if (mine !== chat.turn) return;
      await chat.reply(FIRST);
    },
  };
  const FIRST = [
    ['tool', 'Read', 'internal/engine/loop_shepherd.go', 700],
    ['tool', 'Bash', 'go test ./internal/engine/ -run TestShepherd', 2600, ['=== RUN   TestShepherdRequeuesConflictedPR', '--- PASS: TestShepherdRequeuesConflictedPR (0.41s)', '=== RUN   TestShepherdBacksOffAfterDeniedMerge', '--- PASS: TestShepherdBacksOffAfterDeniedMerge (0.38s)', 'ok  	onett/internal/engine	8.112s']],
    ['text', 'The retry comes from `shepherdPR`: it re-reads the PR state on each tick and only backs off after a denied merge.'],
    ['code', 'if pr.State == scm.StateOpen && !pr.Mergeable {\n\treturn s.requeue(task, backoff(task.Attempts))\n}'],
    ['text', 'A conflicted PR is `Mergeable == false`, so it takes the requeue path. The backoff grows with each attempt and has no upper limit. Send me a message and I will open a task to cap it.'],
  ];
  const FOLLOW = [
    ['tool', 'Grep', '"backoff(" internal/engine', 600],
    ['text', 'Done. I opened a task to cap the backoff at 10 minutes. It is queued on onett now.'],
    ['task', 'Cap the conflicted-PR requeue backoff'],
  ];

  /* ── prototype controls (not part of the design) ── */
  const demo = () => {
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
