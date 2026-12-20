/* Direction "Line": the task flow is a map, and every task is a token that moves along it.
   Mockup code only. */
(() => {
  'use strict';
  const { sim, theme, router, chat, demo, el, reduced } = Proto;
  const $ = (s, r = document) => r.querySelector(s);
  const tokens = new Map(); /* id -> { a, inner } */
  const cards = new Map();
  let openTask = '', offlineAt = 0, offlineTimer = 0;

  const SHAPE = { go: 'dot', good: 'tick', warn: 'tri', bad: 'sq', idle: 'ring' };
  const words = (task) => sim.describe(task);

  /* what happened, said at the station where it happened */
  const CAPTIONS = {
    'null>queued': ['queued', 'New task', 'idle'], 'queued>run': ['run', 'Agent started', 'go'], 'run>pr': ['pr', 'PR opened', 'go'],
    'pr>ci': ['ci', 'Checks started', 'go'], 'ci>review': ['ci', 'CI passed', 'good'], 'review>merge': ['review', 'Review passed', 'good'],
    'merge>deploy': ['merge', 'Merged', 'good'], 'deploy>health': ['deploy', 'Released', 'go'], 'health>done': ['health', 'Healthy', 'good'],
  };
  const HOLD = { waiting: ['Needs your approval', 'warn'], blocked: ['Agent denied', 'bad'], failed: ['Health check failed', 'bad'], rollback: ['Rolling back', 'bad'] };
  const caption = (stage, text, tone) => {
    const st = $(`.station[data-stage="${stage}"]`);
    const cap = $('[data-cap]', st);
    if (!cap.classList.contains('hold')) { cap.textContent = text; cap.dataset.tone = tone; }
    cap.getAnimations().forEach((a) => a.cancel());
    cap.classList.remove('show'); void cap.offsetWidth; cap.classList.add('show');
    const ring = el('span', `ripple tone-${tone}`); ring.setAttribute('aria-hidden', 'true');
    $('.node', st).append(ring); ring.addEventListener('animationend', () => ring.remove());
    if (tone === 'bad') { st.classList.remove('jolt'); void st.offsetWidth; st.classList.add('jolt'); }
  };

  /* a release went live and healthy: the counter celebrates */
  const burst = () => {
    const b = el('span', 'burst'); b.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 8; i++) { const p = el('i'); p.style.setProperty('--i', i); b.append(p); }
    $('.station[data-stage="done"] .node').append(b); setTimeout(() => b.remove(), 800);
  };

  /* ── tokens ── */
  const paint = (task) => {
    let t = tokens.get(task.id);
    if (!t) {
      const a = el('a', 'token is-new'); a.href = `#/task/${task.id}`;
      const inner = el('span', 'tk');
      inner.append(el('span', 'tk-shape'), el('span', 'tk-title'), el('span', 'tk-meta'));
      a.append(inner); $('[data-tokens]').append(a);
      a.addEventListener('mouseenter', () => link(task.id, true)); a.addEventListener('mouseleave', () => link(task.id, false));
      a.addEventListener('focus', () => link(task.id, true)); a.addEventListener('blur', () => link(task.id, false));
      t = { a, inner }; tokens.set(task.id, t);
      requestAnimationFrame(() => requestAnimationFrame(() => a.classList.remove('is-new')));
    }
    const tone = sim.tone(task);
    t.a.className = `token tone-${tone} state-${task.state} stage-${task.stage}${t.a.classList.contains('is-new') ? ' is-new' : ''}${t.a.classList.contains('is-gone') && task.stage === 'done' ? ' is-gone' : ''}`;
    $('.tk-shape', t.a).dataset.shape = SHAPE[tone];
    $('.tk-title', t.a).textContent = task.title;
    $('.tk-meta', t.a).textContent = `${task.project} · ${words(task)}`;
    if (t.stage && t.stage !== task.stage) { t.a.classList.add('is-moving'); setTimeout(() => t.a.classList.remove('is-moving'), 760); }
    t.stage = task.stage;
    if (task.stage === 'done') setTimeout(() => { if (sim.tasks.get(task.id)?.stage === 'done') { t.a.classList.add('is-gone'); all(); } }, 2600);
  };
  const lists = () => {
    const by = {};
    [...sim.tasks.values()].sort((x, y) => x.since - y.since).forEach((task) => (by[task.stage] ||= []).push(task));
    return [...document.querySelectorAll('.station')].map((st) => [st, (by[st.dataset.stage] || []).filter((x) => !tokens.get(x.id)?.a.classList.contains('is-gone'))]);
  };
  /* room first: on a phone a station is as tall as the tokens in it */
  const room = () => lists().forEach(([st, list]) => {
    st.style.setProperty('--n', list.length);
    st.classList.toggle('is-busy', list.some((x) => x.stage !== 'done'));
    st.classList.toggle('is-closed', list.some((x) => x.state === 'waiting'));
    st.classList.toggle('is-bad', list.some((x) => ['blocked', 'failed', 'rollback'].includes(x.state)));
    /* a stop is a state, not an event: its caption stays for as long as the task is stopped there */
    const held = list.find((x) => HOLD[x.state]); const cap = $('[data-cap]', st);
    if (held) { cap.getAnimations().forEach((a) => a.cancel()); cap.classList.remove('show'); cap.textContent = HOLD[held.state][0]; cap.dataset.tone = HOLD[held.state][1]; }
    else if (cap.classList.contains('hold')) cap.textContent = '';
    cap.classList.toggle('hold', !!held);
  });
  const place = () => {
    if ($('[data-view="overview"]').hidden) return;
    const base = $('[data-tokens]').getBoundingClientRect();
    lists().forEach(([st, list]) => {
      const r = $('.slots', st).getBoundingClientRect();
      list.forEach((task, n) => {
        const t = tokens.get(task.id); if (!t) return;
        t.a.style.width = `${r.width}px`;
        t.a.style.transform = `translate(${r.left - base.left}px, ${r.top - base.top + n * 68}px)`;
      });
    });
  };
  const link = (id, on) => { tokens.get(id)?.a.classList.toggle('is-linked', on); cards.get(id)?.classList.toggle('is-linked', on); };

  /* ── needs you ── */
  const NEED = {
    waiting: ['Approve this merge', [['Approve merge', 'primary', (t) => sim.approve(t.id)], ['Open task', '', (t) => { location.hash = `#/task/${t.id}`; }]]],
    blocked: ['An agent was blocked', [['Retry task', 'primary', (t) => sim.retry(t.id)], ['Open task', '', (t) => { location.hash = `#/task/${t.id}`; }]]],
    rolledback: ['A release was rolled back', [['Open task', '', (t) => { location.hash = `#/task/${t.id}`; }]]],
  };
  const actions = (task, box) => (NEED[task.state]?.[1] || []).forEach(([label, cls, fn]) => { const b = el('button', `btn ${cls}`, label); b.type = 'button'; b.addEventListener('click', () => fn(task)); box.append(b); });
  const needs = () => {
    const list = sim.needs(); const ul = $('[data-needs]');
    for (const [id, card] of cards) if (!list.some((x) => x.id === id && x.state === card.dataset.state)) {
      cards.delete(id);
      card.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateX(24px) scale(0.98)' }], { duration: 260, easing: 'ease-in' }).finished.then(() => card.remove());
    }
    list.forEach((task) => {
      if (cards.has(task.id)) return;
      const card = el('li', `card tone-${sim.tone(task)}`); card.dataset.state = task.state;
      const head = el('p', 'card-kind'); const shape = el('span', 'tk-shape'); shape.dataset.shape = SHAPE[sim.tone(task)]; head.append(shape, NEED[task.state][0]);
      const acts = el('div', 'card-acts'); actions(task, acts);
      card.append(head, el('h3', '', task.title), el('p', 'card-note', task.note), el('p', 'meta', `${task.project} · PR #${task.pr} · ${task.risk} risk`), acts);
      card.addEventListener('mouseenter', () => link(task.id, true)); card.addEventListener('mouseleave', () => link(task.id, false));
      ul.prepend(card); cards.set(task.id, card);
    });
    $('[data-needs-count]').textContent = list.length;
    $('[data-clear]').hidden = list.length > 0;
    document.body.dataset.mood = list.some((x) => x.state !== 'waiting') ? 'bad' : list.length ? 'warn' : 'go';
  };

  const headline = () => {
    const n = sim.needs().length; const h = $('[data-headline]');
    const text = !sim.online ? 'Connection lost' : sim.paused ? 'The line is paused' : n ? `${n} ${n === 1 ? 'thing needs' : 'things need'} you` : 'Everything is moving';
    const mark = $('[data-hero-mark]'); const mood = !sim.online || sim.paused ? 'idle' : document.body.dataset.mood;
    mark.dataset.shape = { go: 'dot', warn: 'tri', bad: 'sq', idle: 'ring' }[mood]; mark.className = `hero-mark tk-shape tone-${mood}`;
    if (h.textContent !== text) { h.textContent = text; h.parentElement.classList.remove('pop'); void h.offsetWidth; h.parentElement.classList.add('pop'); }
    const q = [...sim.tasks.values()].filter((x) => x.stage === 'queued').length;
    $('[data-sub]').textContent = `${sim.moving().length} in flight · ${q} queued · ${sim.shipped} shipped today · $${sim.cost.toFixed(2)} of $25.00`;
    const ship = $('[data-shipped]'); if (ship.textContent !== String(sim.shipped)) { ship.textContent = sim.shipped; ship.classList.remove('bump'); void ship.offsetWidth; ship.classList.add('bump'); }
  };

  const rows = new Map();
  const now = () => {
    const ul = $('[data-now]'); const list = sim.moving();
    for (const [id, li] of rows) if (!list.some((x) => x.id === id)) { rows.delete(id); li.remove(); }
    list.forEach((task) => {
      let li = rows.get(task.id);
      if (!li) { li = el('li'); li.dataset.id = task.id; const sh = el('span', 'tk-shape'); sh.dataset.shape = 'dot'; const a = el('a', 'now-title', task.title); a.href = `#/task/${task.id}`; li.append(sh, el('span', 'now-stage'), a, el('span', 'now-line')); rows.set(task.id, li); ul.append(li); }
      li.className = `now-row tone-${sim.tone(task)}`;
      $('.now-stage', li).textContent = words(task);
      const line = $('.now-line', li); const running = task.stage === 'run';
      if (!running || !line.textContent || line.dataset.stage !== task.stage) line.textContent = running ? (task.log.at(-1) || 'Starting the agent') : sim.STAGES[sim.stageIndex(task.stage)][2];
      line.dataset.stage = task.stage; line.classList.toggle('is-typing', running);
    });
    $('[data-now-empty]').hidden = list.length > 0;
  };

  /* ── a task: its own journey along the same line ── */
  const taskView = (id) => {
    const box = $('[data-task]'); const task = sim.tasks.get(id);
    if (!task) { box.replaceChildren(el('p', 'stub', 'This task is not in the prototype.')); return; }
    const tone = sim.tone(task); const at = sim.stageIndex(task.stage);
    const back = el('a', 'back', 'The line'); back.href = '#/';
    const pill = el('p', `pill tone-${tone}`); const shape = el('span', 'tk-shape'); shape.dataset.shape = SHAPE[tone]; pill.append(shape, words(task));
    const head = el('header', 'task-head'); const title = el('h1', '', task.title);
    const acts = el('div', 'card-acts'); actions(task, acts);
    [...acts.children].forEach((b) => { if (b.textContent === 'Open task') b.remove(); });
    head.append(pill, title, el('p', 'meta', `${task.project} · ${task.role} · PR #${task.pr} · ${task.risk} risk · attempt 1 of 3`), acts);
    const journey = el('ol', 'journey');
    sim.STAGES.forEach(([key, name, what], i) => {
      const bad = i === at && tone === 'bad'; const warn = i === at && tone === 'warn';
      const step = el('li', `step ${i < at ? 'is-past' : i === at ? 'is-now' : 'is-next'}${bad ? ' tone-bad' : warn ? ' tone-warn' : i === at ? ` tone-${tone}` : ''}`);
      const mark = el('span', 'tk-shape'); mark.dataset.shape = i < at ? 'tick' : i === at ? SHAPE[tone] : 'ring';
      const seen = task.history.find((h) => h[0] === key);
      step.append(mark, el('strong', '', name), el('span', 'step-what', i === at ? (task.note || what) : what), el('span', 'step-time', i < at ? 'Done' : i === at ? 'Now' : ''));
      if (!seen && i < at) step.classList.add('is-skipped');
      journey.append(step);
    });
    const log = el('section', 'panel log'); const pre = el('pre', ''); pre.tabIndex = 0; pre.dataset.log = id;
    pre.textContent = task.log.length ? task.log.join('\n') : 'No agent output yet.';
    log.append(el('h2', '', 'Agent output'), pre);
    box.replaceChildren(back, head, journey, log);
  };

  /* ── line state and connection ── */
  const lineState = () => {
    const off = !sim.online; const box = $('[data-line-state]');
    box.dataset.state = off ? 'off' : sim.paused ? 'paused' : 'run';
    $('[data-line-word]').textContent = off ? 'Offline' : sim.paused ? 'Line paused' : 'Line running';
    $('[data-pause]').textContent = sim.paused ? 'Resume the line' : 'Pause the line';
    $('[data-pause]').classList.toggle('primary', sim.paused);
    document.body.classList.toggle('is-paused', sim.paused); document.body.classList.toggle('is-offline', off);
    $('[data-veil]').hidden = !sim.paused;
  };
  const banner = (text, tone) => { const b = $('[data-banner]'); b.hidden = !text; b.textContent = text; b.dataset.tone = tone || ''; };

  /* nothing jumps: when a change moves things, each one slides from where it was (FLIP: measure,
     change, play the difference). A unit inside another unit only plays its own share. */
  const flip = (units, change) => {
    const before = new Map(units().map(([n]) => [n, n.getBoundingClientRect()]));
    change();
    if (reduced.matches) return;
    const now = units(); const d = new Map();
    now.forEach(([n]) => { const a = before.get(n); if (a) { const b = n.getBoundingClientRect(); d.set(n, [a.left - b.left, a.top - b.top]); } });
    now.forEach(([n, parent]) => {
      const v = d.get(n); if (!v) return; const p = (parent && d.get(parent)) || [0, 0];
      const dx = v[0] - p[0], dy = v[1] - p[1];
      if (dx || dy) n.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: 'none' }], { duration: 720, easing: 'cubic-bezier(0.6,0,0.2,1)' });
    });
  };
  const units = () => {
    const map = $('.map'), np = $('.needs'), wp = $('.now');
    return [[map], [np], [wp], ...[...document.querySelectorAll('.station')].map((n) => [n, map]), ...[...cards.values()].map((n) => [n, np]), ...[...rows.values()].map((n) => [n, wp])];
  };
  const all = () => { flip(units, () => { needs(); headline(); now(); lineState(); room(); }); place(); if (openTask) taskView(openTask); };

  sim.on((e) => {
    if (e.type === 'reset') { tokens.forEach((t) => t.a.remove()); tokens.clear(); cards.forEach((c) => c.remove()); cards.clear(); rows.forEach((r) => r.remove()); rows.clear(); sim.tasks.forEach(paint); all(); return; }
    if (e.type === 'task') {
      paint(e.task);
      const key = `${e.from}>${e.task.stage}`;
      if (e.task.state === 'waiting') caption('merge', 'Needs your approval', 'warn');
      else if (e.task.state === 'blocked') caption(e.task.stage, 'Agent denied', 'bad');
      else if (e.task.state === 'failed') caption('health', 'Health check failed', 'bad');
      else if (e.task.state === 'rollback') caption('deploy', 'Rolling back', 'bad');
      else if (e.task.state === 'rolledback') caption('deploy', 'Rolled back', 'bad');
      else if (CAPTIONS[key]) caption(...CAPTIONS[key]);
      if (key === 'health>done') burst();
      all();
    }
    if (e.type === 'approved') { const st = $('.station[data-stage="merge"]'); st.classList.remove('opening'); void st.offsetWidth; st.classList.add('opening'); caption('merge', 'Approved by you', 'good'); }
    if (e.type === 'log') {
      const line = $(`.now-row[data-id="${e.task.id}"] .now-line`); if (line) line.textContent = e.line;
      const pre = $(`[data-log="${e.task.id}"]`); if (pre) { pre.textContent = e.task.log.join('\n'); pre.scrollTop = pre.scrollHeight; }
      $('[data-sub]').textContent = $('[data-sub]').textContent.replace(/\$[\d.]+ of/, `$${sim.cost.toFixed(2)} of`);
    }
    if (e.type === 'line') { all(); }
    if (e.type === 'conn') {
      clearInterval(offlineTimer);
      if (!e.online) { offlineAt = Date.now(); const say = () => banner(`Connection lost. This is what onett knew ${Math.round((Date.now() - offlineAt) / 1000)}s ago. Reconnecting.`, 'bad'); say(); offlineTimer = setInterval(say, 1000); }
      else { banner('Back online. Catching up.', 'good'); setTimeout(() => { if (sim.online) banner(''); }, 2400); }
      lineState(); headline();
    }
  });

  $('[data-pause]').addEventListener('click', () => sim.setPaused(!sim.paused));
  addEventListener('resize', () => { document.body.classList.add('no-move'); room(); place(); requestAnimationFrame(() => document.body.classList.remove('no-move')); });
  document.fonts.ready.then(() => { room(); place(); });

  theme.init(); demo(); chat.mount($('[data-chat]'));
  sim.start();
  router.init((r) => {
    /* the token you clicked becomes the page title, and comes back when you return */
    const target = r.view === 'task' ? r.arg : openTask;
    tokens.forEach((t, id) => { t.inner.style.viewTransitionName = id === target ? 'task-hero' : ''; });
    openTask = r.view === 'task' ? r.arg : '';
    if (r.view === 'task') taskView(r.arg);
    if (r.view === 'overview') requestAnimationFrame(place);
    if (r.view === 'chat' && !chat.msgs.children.length) chat.play();
    $('.account').open = false;
  });
})();
