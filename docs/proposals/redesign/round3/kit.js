/* Shared interface pieces for the round 3 prototypes: a decision with its evidence, a task's story,
   the flow strip, the task page and the page chrome. The two directions arrange these differently;
   that arrangement is what is being compared. Mockup code only. */
(() => {
  'use strict';
  const { sim, el, reduced } = Proto;
  const $ = (s, r = document) => r.querySelector(s);
  const SHAPE = { go: 'dot', good: 'tick', warn: 'tri', bad: 'sq', idle: 'ring' };
  const shape = (tone) => { const s = el('span', 'tk-shape'); s.dataset.shape = SHAPE[tone]; s.setAttribute('aria-hidden', 'true'); return s; };
  const money = (n) => `$${n.toFixed(2)}`;
  const kind = (task) => task.state === 'waiting' ? (task.ask === 'command' ? 'Approve a command' : 'Approve this merge')
    : task.state === 'blocked' ? (task.block === 'setup' ? 'Setup failed' : 'An agent was blocked')
    : task.state === 'rolledback' ? 'A release was rolled back' : sim.describe(task);
  const meta = (task) => [task.project, sim.stageIndex(task.stage) >= 2 && task.pr ? `PR #${task.pr}` : '', `${task.risk} risk`, task.attempt > 1 ? `attempt ${task.attempt} of 3` : ''].filter(Boolean).join(' · ');
  const stateClass = (task) => `tone-${sim.tone(task)} stage-${task.stage} state-${task.state}`;

  /* nothing jumps: when a change moves things, each one slides from where it was (FLIP: measure,
     change, play the difference) */
  const flip = (units, change) => {
    const before = new Map(units().map((n) => [n, n.getBoundingClientRect()]));
    change();
    if (reduced.matches) return;
    units().forEach((n) => {
      const a = before.get(n); if (!a) return; const b = n.getBoundingClientRect();
      const dx = a.left - b.left, dy = a.top - b.top;
      if ((dx || dy) && b.width) n.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(0.2,0.8,0.2,1)' });
    });
  };
  /* something goes from here to there: a small copy flies across, so you see where it went */
  const fly = (from, to, text, tone = 'go') => {
    if (reduced.matches || !from || !to) return;
    const a = from.getBoundingClientRect(), b = to.getBoundingClientRect(); if (!b.width) return;
    const g = el('span', `ghost tone-${tone}`, text); document.body.append(g);
    g.animate([{ transform: `translate(${a.left}px,${a.top}px)`, opacity: 1 }, { transform: `translate(${b.left + b.width / 2 - 30}px,${b.top}px) scale(0.5)`, opacity: 0.3 }], { duration: 700, easing: 'cubic-bezier(0.6,0,0.2,1)' }).finished.then(() => g.remove());
  };

  /* ── a decision, complete enough to decide where it is shown ── */
  const btn = (label, act, id, key, cls = '') => { const b = el('button', `btn ${cls}`, label); b.type = 'button'; b.dataset.act = act; b.dataset.id = id; if (key) { b.dataset.key = key; b.setAttribute('aria-keyshortcuts', key.toUpperCase()); const k = el('kbd', '', key.toUpperCase()); k.setAttribute('aria-hidden', 'true'); b.append(k); } return b; };
  const sec = (title, ...kids) => { const s = el('section', 'ev'); s.append(el('h3', '', title), ...kids); return s; };
  const mono = (text) => { const p = el('pre', 'cmd', text); p.tabIndex = 0; return p; };
  const decision = (task, { link = true } = {}) => {
    const ev = sim.evidence(task); const box = el('article', `dec ${stateClass(task)}`); box.dataset.decision = task.id;
    const head = el('header', 'dec-head'); const k = el('p', 'dec-kind'); k.append(shape(sim.tone(task)), kind(task));
    const h = el('h2', '', task.title); h.tabIndex = -1; head.append(k, h, el('p', 'meta', meta(task)));
    box.append(head);
    const acts = el('footer', 'dec-acts');
    if (ev?.type === 'merge') {
      const rules = el('ul', 'rules'); ev.rules.forEach(([level, name, text]) => { const li = el('li'); li.append(el('span', `risk tone-${level === 'High' ? 'bad' : 'warn'}`, `${level} risk`), el('b', '', name), el('span', '', text)); rules.append(li); });
      const add = ev.files.reduce((n, f) => n + f[1], 0), del = ev.files.reduce((n, f) => n + f[2], 0), most = Math.max(...ev.files.map((f) => f[1] + f[2]));
      const files = el('ul', 'files'); ev.files.forEach(([path, a, d]) => {
        const li = el('li'); const num = el('span', 'num'); num.append(el('span', 'add', `+${a}`), ' ', el('span', 'del', `−${d}`));
        const bar = el('span', 'bar'); bar.setAttribute('aria-hidden', 'true'); const ia = el('i', 'add'), id = el('i', 'del'); ia.style.setProperty('--w', (a / most) * 100); id.style.setProperty('--w', (d / most) * 100); bar.append(ia, id);
        li.append(el('code', '', path), num, bar); files.append(li);
      });
      const checks = el('ul', 'checks'); ev.checks.forEach(([name, time], i) => { const li = el('li', 'tone-good'); li.style.setProperty('--i', i); li.append(shape('good'), el('span', 'vh', 'Passed: '), el('span', '', name), el('span', 'num', time)); checks.append(li); });
      const two = el('div', 'ev-two'); const rv = el('p'); rv.append(el('b', '', `${ev.review[0]}. `), ev.review[1]);
      two.append(sec(`Checks · ${ev.checks.length} of ${ev.checks.length} passed`, checks), sec('Review', rv));
      const pin = el('p', 'pin'); pin.append('Your approval covers commit ', el('code', '', ev.sha), '. A new push withdraws it.');
      box.append(sec('Why onett asks you', rules), sec(`What changed · ${ev.files.length} files, +${add} −${del}`, el('p', '', ev.summary), files), two, pin);
      acts.append(btn('Approve merge', 'approve', task.id, 'a', 'primary'), btn('Reject', 'reject', task.id, 'x', 'danger'));
    } else if (ev?.type === 'command') {
      box.append(sec('The agent wants to run', mono(ev.cmd)), sec('Why it asks', el('p', '', ev.why)), sec('If you approve', el('p', '', ev.effect)));
      acts.append(btn('Approve once', 'approve', task.id, 'a', 'primary'), btn('Deny', 'reject', task.id, 'x', 'danger'));
    } else if (ev?.type === 'blocked') {
      const opts = el('ul', 'opts'); ev.options.forEach(([label, text]) => { const li = el('li'); li.append(el('b', '', `${label}. `), text); opts.append(li); });
      box.append(sec('What happened', el('p', '', ev.lead), mono(ev.what)), sec('Why', el('p', '', ev.why)), sec('What you can do', opts));
      acts.append(btn(ev.options[0][0], 'retry', task.id, 'r', 'primary'), btn('Cancel task', 'cancel', task.id, 'x', 'danger'));
    } else if (ev?.type === 'rolledback') {
      const steps = el('ol', 'story'); ev.steps.forEach(([t, text]) => { const li = el('li', 'tone-bad'); li.append(el('time', '', sim.clock(t)), shape('bad'), el('span', '', text)); steps.append(li); });
      box.append(sec('What happened', steps), sec('Now', el('p', '', ev.now)), sec('What to do next', el('p', '', ev.next)));
      acts.append(btn('Acknowledge', 'dismiss', task.id, 'a', 'primary'));
      if (sim.tasks.has('f')) { const a = el('a', 'btn', 'Open the incident task'); a.href = '#/task/f'; acts.append(a); }
    }
    box.append(acts);
    if (link) { const p = el('p', 'dec-more'); const a = el('a', '', 'Open the task\'s whole story'); a.href = `#/task/${task.id}`; p.append(a); box.append(p); }
    return box;
  };
  /* pressing a decision stamps it, so you see it was taken before the card goes */
  const WORD = { approve: ['Approved', 'good'], reject: ['Rejected', 'bad'], retry: ['Retrying', 'go'], cancel: ['Cancelled', 'idle'], dismiss: ['Acknowledged', 'good'] };
  const act = (what, id, box) => {
    if (!sim[what] || (box && box.inert)) return;
    if (!box || reduced.matches) return sim[what](id);
    box.inert = true; const s = el('div', `stamp tone-${WORD[what][1]}`); s.append(el('b', '', WORD[what][0])); box.append(s);
    setTimeout(() => sim[what](id), 560);
  };
  document.addEventListener('click', (e) => { const b = e.target.closest('[data-act]'); if (b) act(b.dataset.act, b.dataset.id, b.closest('[data-decision]')); });

  /* ── a task's whole story, oldest first ── */
  const story = (task) => {
    const ol = el('ol', 'story');
    task.history.forEach((h, i) => { const li = el('li', `tone-${h.tone}${i === task.history.length - 1 ? ' is-now' : ''}`); li.append(el('time', '', sim.clock(h.t)), shape(i === task.history.length - 1 ? sim.tone(task) : h.tone === 'idle' ? 'good' : h.tone), el('span', '', h.text)); ol.append(li); });
    return ol;
  };

  /* ── the flow strip: how many tasks are at each stage; a spark travels when one moves ── */
  const ICON = {
    queued: '<path d="M4 6h12M4 10h12M4 14h8"/>', run: '<path d="M11 2 4 11h5l-1 7 7-9h-5z"/>', pr: '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="15" r="2"/><circle cx="14" cy="15" r="2"/><path d="M6 7v6M14 13V9a3 3 0 0 0-3-3H9"/>',
    ci: '<circle cx="10" cy="10" r="7"/><path d="m7 10 2 2 4-4"/>', review: '<path d="M2 10s3-5 8-5 8 5 8 5-3 5-8 5-8-5-8-5z"/><circle cx="10" cy="10" r="2.5"/>', merge: '<path d="M4 3v14M16 3v14M4 8h12M4 12h12"/>',
    deploy: '<path d="M10 14V3M6 7l4-4 4 4M4 17h12"/>', health: '<path d="M2 10h4l2-5 4 10 2-5h4"/>', done: '<path d="m4 10 4 4 8-9"/>',
  };
  const flow = (root) => {
    const cells = new Map(); let open = null;
    const belt = el('span', 'belt'); belt.setAttribute('aria-hidden', 'true'); belt.append(el('i'));
    const ol = el('ol', 'flow-row'); const list = el('div', 'flow-list'); list.hidden = true;
    sim.STAGES.forEach(([key, name, what]) => {
      const li = el('li'); li.dataset.stage = key; const b = el('button', 'flow-btn'); b.type = 'button'; b.setAttribute('aria-expanded', 'false');
      const node = el('span', 'node'); const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('viewBox', '0 0 20 20'); svg.setAttribute('aria-hidden', 'true'); svg.innerHTML = ICON[key]; node.append(svg);
      const n = el('strong', 'flow-n', '0'); const stop = el('span', 'flow-stop'); stop.hidden = true;
      b.append(node, el('span', 'flow-name', key === 'done' ? 'Shipped today' : name), n, stop, el('span', 'flow-what', what));
      b.addEventListener('click', () => { open = open === key ? null : key; update(); });
      li.append(b); ol.append(li); cells.set(key, { li, b, n, stop });
    });
    root.append(belt, ol, list);
    const update = () => {
      root.classList.toggle('is-teaching', sim.tasks.size === 0);
      for (const [key, c] of cells) {
        const here = sim.at(key); const count = key === 'done' ? sim.shipped : here.length;
        if (c.n.textContent !== String(count)) { c.n.textContent = count; c.n.classList.remove('bump'); void c.n.offsetWidth; c.n.classList.add('bump'); }
        const wait = here.filter((x) => x.state === 'waiting').length, bad = here.filter((x) => ['blocked', 'failed', 'rollback', 'rolledback'].includes(x.state)).length;
        c.li.className = bad ? 'is-bad' : wait ? 'is-wait' : here.some((x) => x.state === 'ok') && key !== 'queued' ? 'is-busy' : '';
        c.stop.hidden = !(bad || wait); c.stop.className = `flow-stop tone-${bad ? 'bad' : 'warn'}`;
        if (bad || wait) c.stop.replaceChildren(shape(bad ? 'bad' : 'warn'), bad ? `${bad} stopped` : `${wait} for you`);
        c.b.setAttribute('aria-expanded', String(open === key));
      }
      list.hidden = !open;
      if (open) {
        const here = open === 'done' ? [...sim.tasks.values()].filter((x) => x.stage === 'done') : sim.at(open);
        const name = sim.STAGES[sim.stageIndex(open)][1];
        list.replaceChildren(el('p', 'meta', here.length ? `${name}: ${here.length} ${here.length === 1 ? 'task' : 'tasks'}` : `${name}: nothing here right now.`), rows(here));
      }
    };
    const spark = (from, to, tone) => {
      const a = cells.get(from)?.li.querySelector('.node'), b = cells.get(to)?.li.querySelector('.node'); if (reduced.matches || !a || !b || root.offsetParent === null) return;
      const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect(); const s = el('span', `spark tone-${tone}`); document.body.append(s);
      s.animate([{ transform: `translate(${ra.left + ra.width / 2 - 6}px,${ra.top + ra.height / 2 - 6}px) scale(0.6)` }, { transform: `translate(${(ra.left + rb.left) / 2 + ra.width / 2 - 6}px,${Math.min(ra.top, rb.top) - 14}px) scale(1.4)`, offset: 0.5 }, { transform: `translate(${rb.left + rb.width / 2 - 6}px,${rb.top + rb.height / 2 - 6}px) scale(0.6)` }], { duration: 720, easing: 'cubic-bezier(0.6,0,0.2,1)' }).finished.then(() => { s.remove(); b.classList.remove('hit'); void b.offsetWidth; b.classList.add('hit'); });
    };
    sim.on((e) => {
      if (e.type === 'reset') open = null;
      if (e.type === 'task' && e.from && e.from !== e.task.stage && document.visibilityState === 'visible') spark(e.from, e.task.stage, sim.tone(e.task));
      if (e.type === 'task' || e.type === 'reset') update();
    });
    update();
    return { update, cell: (key) => cells.get(key)?.li };
  };

  /* ── compact task rows, used for "moving by itself" and for a stage's list ── */
  const row = (task) => {
    const a = el('a', `mv-row ${stateClass(task)}`); a.href = `#/task/${task.id}`;
    a.append(shape(sim.tone(task)), el('span', 't', task.title), el('span', 's', sim.describe(task)));
    return a;
  };
  const rows = (tasks) => { const d = el('div', 'mv'); tasks.forEach((x) => d.append(row(x))); return d; };
  /* tasks that need nobody, grouped by project */
  const moving = (root) => {
    const all = [...sim.moving(), ...sim.queued()];
    root.replaceChildren(...sim.projects.filter((p) => all.some((x) => x.project === p)).flatMap((p) => { const mine = all.filter((x) => x.project === p); return [el('h3', '', `${p} · ${mine.length}`), rows(mine)]; }));
    return all.length;
  };

  /* ── a task's page: what it needs, where it is, and its whole story ── */
  let pageKey = '';
  const taskPage = (root, id) => {
    const task = sim.tasks.get(id);
    if (!task) { pageKey = ''; const b = el('a', 'btn back', 'Home'); b.href = '#/'; root.replaceChildren(b, el('h1', '', 'This task is not in the prototype\'s data any more.')); return; }
    const key = `${id}:${task.history.length}:${task.state}`;
    if (key !== pageKey) {
      pageKey = key; const tone = sim.tone(task), i = sim.stageIndex(task.stage);
      const back = el('a', 'btn back', 'Home'); back.href = '#/';
      const head = el('header', 'task-head'); const pill = el('p', `pill tone-${tone}`); pill.append(shape(tone), sim.describe(task));
      head.append(pill, el('h1', '', task.title), el('p', 'meta', `${meta(task)} · ${task.role}`));
      const rail = el('ol', 'journey');
      sim.STAGES.forEach(([key2, name, what], n) => { const li = el('li', `step ${n < i ? 'is-past' : n === i ? `is-now tone-${tone}` : 'is-next'}`); li.append(shape(n < i ? 'good' : n === i ? tone : 'idle'), el('strong', '', name), el('span', 'step-what', n === i ? sim.describe(task) : what)); rail.append(li); });
      const cols = el('div', 'task-cols'); const st = el('section', 'panel'); st.append(el('h2', '', 'Story'), story(task));
      const out = el('section', 'panel log'); const pre = el('pre'); pre.tabIndex = 0; pre.dataset.log = ''; out.append(el('h2', '', 'Agent output'), pre); cols.append(st, out);
      root.replaceChildren(back, head, ...(sim.needs().includes(task) ? [decision(task, { link: false })] : []), rail, cols);
    }
    const pre = $('[data-log]', root); pre.textContent = task.log.length ? task.log.join('\n') : task.stage === 'queued' ? 'No agent has run this task yet.' : 'No agent is running now. Earlier output is in the task\'s runs.';
    if (task.stage === 'run') pre.scrollTop = pre.scrollHeight;
  };

  /* ── the sentence that says how things are, and the mood it sets ── */
  const NUM = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
  const headline = () => {
    const n = sim.needs().length, m = sim.moving().length, q = sim.queued().length;
    const bad = sim.needs().some((x) => x.state !== 'waiting') || [...sim.tasks.values()].some((x) => ['failed', 'rollback'].includes(x.state));
    const mood = !sim.online || sim.paused ? 'idle' : bad ? 'bad' : n ? 'warn' : 'go';
    const text = !sim.online ? 'Connection lost' : sim.paused ? 'The line is paused' : !sim.projects.length ? 'Onett is ready' : n ? `${NUM[n] || n} ${n === 1 ? 'thing needs' : 'things need'} you` : m ? 'Everything is moving by itself' : 'Nothing is running';
    const used = sim.cost / sim.BUDGET;
    const sub = !sim.projects.length ? 'No project yet. Add one and give it a first task.' : `${m} in flight · ${q} queued · ${sim.shipped} shipped today · ${money(sim.cost)} of ${money(sim.BUDGET)} today${used >= 0.8 ? ` (${Math.round(used * 100)}% of the daily budget)` : ''}`;
    return { text, sub, mood, n };
  };

  /* ── chrome every page has: the line's state, pause, the offline bar ── */
  const chrome = (onChange) => {
    let offlineAt = 0, timer = 0;
    const banner = (text, tone) => { const b = $('[data-banner]'); b.hidden = !text; b.textContent = text; b.dataset.tone = tone || ''; };
    const paint = () => {
      const off = !sim.online, h = headline();
      const box = $('[data-line-state]'); box.dataset.state = off ? 'off' : sim.paused ? 'paused' : 'run';
      $('[data-line-word]').textContent = off ? 'Offline' : sim.paused ? 'Line paused' : 'Line running';
      document.querySelectorAll('[data-pause]').forEach((b) => { b.textContent = sim.paused ? 'Resume the line' : 'Pause the line'; b.classList.toggle('primary', sim.paused); });
      document.body.classList.toggle('is-paused', sim.paused); document.body.classList.toggle('is-offline', off); document.body.dataset.mood = h.mood;
      document.querySelectorAll('[data-headline]').forEach((n) => { if (n.textContent !== h.text) { n.textContent = h.text; n.parentElement.classList.remove('pop'); void n.offsetWidth; n.parentElement.classList.add('pop'); } });
      document.querySelectorAll('[data-hero-mark]').forEach((n) => { n.dataset.shape = SHAPE[h.mood]; n.className = `hero-mark tk-shape tone-${h.mood}`; });
      document.querySelectorAll('[data-sub]').forEach((n) => { n.textContent = h.sub; });
      document.title = `${h.n ? `(${h.n}) ` : ''}onett`;
    };
    document.querySelectorAll('[data-pause]').forEach((b) => b.addEventListener('click', () => sim.setPaused(!sim.paused)));
    sim.on((e) => {
      if (e.type === 'conn') {
        clearInterval(timer);
        if (!e.online) { offlineAt = Date.now(); const say = () => banner(`Connection lost. This is what onett knew ${Math.round((Date.now() - offlineAt) / 1000)}s ago. Reconnecting.`, 'bad'); say(); timer = setInterval(say, 1000); }
        else { banner('Reconnected. Catching up on what you missed.', 'good'); setTimeout(() => banner(''), 2400); }
      }
      if (e.type === 'reset') { clearInterval(timer); banner(''); }
      if (e.type !== 'theme') { paint(); onChange?.(e); }
    });
  };

  window.Kit = { $, shape, kind, meta, stateClass, flip, fly, decision, story, flow, row, rows, moving, taskPage, headline, chrome, money };
})();
