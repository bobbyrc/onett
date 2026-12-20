/* Direction "Pulse": onett tells you how things are. A headline says it, the room's light shows
   it, a deck holds what needs you, and each task carries its own journey. Mockup code only. */
(() => {
  'use strict';
  const { sim, theme, router, chat, demo, el, reduced } = Proto;
  const $ = (s, r = document) => r.querySelector(s);
  const SHAPE = { go: 'dot', good: 'tick', warn: 'tri', bad: 'sq', idle: 'ring' };
  const cards = new Map(), deck = new Map();
  let openTask = '', offlineAt = 0, offlineTimer = 0, mood = 'go';
  const shape = (tone) => { const s = el('span', 'shape'); s.dataset.shape = SHAPE[tone]; s.setAttribute('aria-hidden', 'true'); return s; };

  /* ── the room: slow light whose colour and speed are the state of the line ── */
  const aurora = (() => {
    const c = $('[data-aurora]'); const g = c.getContext('2d');
    const MOODS = { go: [[50, 120, 255], [0, 190, 170], 1], warn: [[255, 170, 30], [255, 110, 60], 0.6], bad: [[255, 60, 70], [210, 40, 130], 1.7], idle: [[125, 130, 150], [150, 150, 165], 0] };
    let cur = [[50, 120, 255], [0, 190, 170]], speed = 1, t = 0, last = 0, dark = false;
    const draw = (now) => {
      requestAnimationFrame(draw);
      if (now - last < 33) return;
      const target = MOODS[mood]; const k = reduced.matches ? 1 : 0.04;
      cur = cur.map((col, i) => col.map((v, j) => v + (target[i][j] - v) * k));
      speed += (target[2] - speed) * 0.04;
      if (!reduced.matches) t += ((now - last) / 1000) * speed;
      last = now;
      const w = c.width = Math.ceil(innerWidth / 8), h = c.height = Math.ceil(innerHeight / 8);
      g.clearRect(0, 0, w, h);
      /* two lights per colour; alpha is capped so text over the canvas keeps its contrast */
      [[0.22, 0.18, 0.0, 0], [0.78, 0.12, 2.1, 1], [0.55, 0.6, 4.0, 0], [0.12, 0.8, 5.2, 1]].forEach(([x, y, ph, ci]) => {
        const cx = (x + Math.sin(t * 0.23 + ph) * 0.12) * w, cy = (y + Math.cos(t * 0.19 + ph) * 0.1) * h, r = Math.max(w, h) * 0.42;
        const grad = g.createRadialGradient(cx, cy, 0, cx, cy, r);
        const [R, G, B] = cur[ci].map(Math.round);
        grad.addColorStop(0, `rgba(${R},${G},${B},${dark ? 0.2 : 0.12})`); grad.addColorStop(1, `rgba(${R},${G},${B},0)`);
        g.fillStyle = grad; g.fillRect(0, 0, w, h);
      });
    };
    requestAnimationFrame(draw);
    return { theme(d) { dark = d; } };
  })();

  /* ── just happened: every event is a labelled blip that drifts away ── */
  const SAY = {
    'null>queued': ['New task', 'idle'], 'queued>run': ['Agent started', 'go'], 'run>pr': ['PR opened', 'go'], 'pr>ci': ['Checks started', 'go'],
    'ci>review': ['CI passed', 'good'], 'review>merge': ['Review passed', 'good'], 'merge>deploy': ['Merged', 'good'], 'deploy>health': ['Released', 'go'], 'health>done': ['Live and healthy', 'good'],
  };
  const blip = (text, tone, task) => {
    const b = el('a', `blip tone-${tone}`); if (task) b.href = `#/task/${task.id}`;
    b.append(shape(tone), el('strong', '', text)); if (task) b.append(el('span', '', task.title));
    const strip = $('[data-strip]'); strip.append(b);
    [...strip.querySelectorAll('.blip')].slice(0, -4).forEach((old) => old.remove());
  };

  /* ── a task card with its own journey ── */
  const rail = (task) => {
    const at = sim.stageIndex(task.stage); const tone = sim.tone(task);
    const ol = el('ol', 'rail'); ol.style.setProperty('--p', at / 8);
    ol.setAttribute('aria-label', `Step ${at + 1} of 9: ${sim.describe(task)}`);
    sim.STAGES.forEach(([, name], i) => { const li = el('li', i < at ? 'is-past' : i === at ? `is-now tone-${tone}` : 'is-next'); li.title = name; li.append(el('span', 'rail-name', name)); ol.append(li); });
    return ol;
  };
  const fill = (card, task) => {
    const tone = sim.tone(task);
    card.className = `jcard tone-${tone} state-${task.state} stage-${task.stage}`;
    const state = el('p', 'jstate'); state.append(shape(tone), sim.describe(task));
    const a = el('a', 'jtitle', task.title); a.href = `#/task/${task.id}`;
    const live = el('p', 'jlive', task.stage === 'run' && task.state === 'ok' ? (task.log.at(-1) || 'Starting the agent') : sim.STAGES[sim.stageIndex(task.stage)][2]);
    if (task.stage === 'run' && task.state === 'ok') live.classList.add('is-typing');
    card.replaceChildren(state, a, el('p', 'meta', `${task.project} · ${task.role} · PR #${task.pr}`), rail(task), live);
    if (task.stage === 'done') { const burst = el('span', 'burst'); burst.setAttribute('aria-hidden', 'true'); for (let i = 0; i < 10; i++) { const p = el('i'); p.style.setProperty('--i', i); burst.append(p); } card.append(burst); }
  };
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
  const grid = () => {
    const ul = $('[data-grid]');
    const list = [...sim.tasks.values()].filter((x) => x.stage !== 'queued' && !['waiting', 'blocked', 'rolledback'].includes(x.state) && !x.left).sort((a, b) => sim.stageIndex(b.stage) - sim.stageIndex(a.stage));
    for (const [id, card] of cards) if (!list.some((x) => x.id === id)) { cards.delete(id); card.remove(); }
    list.forEach((task) => { const fresh = !cards.has(task.id); if (fresh) cards.set(task.id, el('li')); const card = cards.get(task.id); fill(card, task); if (fresh) card.classList.add('is-fresh'); ul.append(card); });
    $('[data-idle]').hidden = list.length > 0;
    const next = [...sim.tasks.values()].filter((x) => x.stage === 'queued');
    $('[data-next]').replaceChildren(...next.map((task) => { const li = el('li', 'tone-idle'); const a = el('a', '', task.title); a.href = `#/task/${task.id}`; li.append(shape('idle'), a, el('span', 'meta', task.project)); return li; }));
    if (!next.length) $('[data-next]').append(el('li', 'meta', 'The queue is empty.'));
  };

  /* ── the deck: what needs you, one card on top ── */
  const NEED = {
    waiting: ['Approve this merge', [['Approve merge', 'primary', (t) => sim.approve(t.id)]]],
    blocked: ['An agent was blocked', [['Retry task', 'primary', (t) => sim.retry(t.id)]]],
    rolledback: ['A release was rolled back', []],
  };
  const actions = (task, box, withOpen) => {
    (NEED[task.state]?.[1] || []).forEach(([label, cls, fn]) => { const b = el('button', `btn ${cls}`, label); b.type = 'button'; b.addEventListener('click', () => fn(task)); box.append(b); });
    if (withOpen) { const a = el('a', 'btn', 'Open task'); a.href = `#/task/${task.id}`; box.append(a); }
  };
  const needs = () => {
    const list = sim.needs().sort((a, b) => b.since - a.since); const ul = $('[data-needs]');
    for (const [id, card] of deck) if (!list.some((x) => x.id === id && x.state === card.dataset.state)) {
      deck.delete(id);
      /* done with it: the card flies off to the right */
      if (reduced.matches) card.remove(); else { card.style.zIndex = 9; card.animate([{ opacity: 1, transform: getComputedStyle(card).transform }, { opacity: 0, transform: 'translate(60%, -10%) rotate(8deg)' }], { duration: 380, easing: 'ease-in' }).finished.then(() => card.remove()); }
    }
    list.forEach((task) => {
      if (deck.has(task.id)) return;
      const tone = sim.tone(task); const card = el('li', `need tone-${tone}`); card.dataset.state = task.state;
      const kind = el('p', 'need-kind'); kind.append(shape(tone), NEED[task.state][0]);
      const acts = el('div', 'acts'); actions(task, acts, true);
      card.append(kind, el('h3', '', task.title), el('p', 'need-note', task.note), el('p', 'meta', `${task.project} · PR #${task.pr} · ${task.risk} risk`), acts);
      ul.append(card); deck.set(task.id, card);
    });
    list.forEach((task, i) => { const card = deck.get(task.id); card.style.setProperty('--i', i); card.inert = i > 0; card.classList.toggle('is-top', i === 0); });
    $('[data-needs-count]').textContent = list.length; $('[data-clear]').hidden = list.length > 0;
    ul.style.setProperty('--n', Math.min(list.length, 3));
    mood = !sim.online || sim.paused ? 'idle' : list.some((x) => x.state !== 'waiting') ? 'bad' : list.length ? 'warn' : 'go';
    document.body.dataset.mood = mood;
  };

  const NUM = ['No', 'One', 'Two', 'Three', 'Four', 'Five'];
  const headline = () => {
    const n = sim.needs().length; const h = $('[data-headline]');
    const text = !sim.online ? 'Connection lost.' : sim.paused ? 'The line is paused.' : n ? `${NUM[n] || n} ${n === 1 ? 'thing needs' : 'things need'} you.` : 'All clear.';
    if (h.textContent !== text) { h.textContent = text; h.classList.remove('pop'); void h.offsetWidth; h.classList.add('pop'); }
    const m = sim.moving().length;
    $('[data-sub]').textContent = !sim.online ? 'What you see may be old. Onett is reconnecting.' : sim.paused ? 'Running work finishes. Nothing new starts until you resume.' : n ? 'Everything else is moving by itself.' : m ? `${m} ${m === 1 ? 'task is' : 'tasks are'} moving by ${m === 1 ? 'itself' : 'themselves'}.` : 'Nothing is running.';
    const set = (k, v) => { const d = $(`[data-v="${k}"]`); if (d.textContent !== String(v)) { d.textContent = v; d.classList.remove('bump'); void d.offsetWidth; d.classList.add('bump'); } };
    set('moving', m); set('queued', [...sim.tasks.values()].filter((x) => x.stage === 'queued').length); set('shipped', sim.shipped);
    $('[data-v="cost"]').textContent = `$${sim.cost.toFixed(2)}`;
  };

  /* ── a task ── */
  const taskView = (id) => {
    const box = $('[data-task]'); const task = sim.tasks.get(id);
    if (!task) { box.replaceChildren(el('p', 'stub', 'This task is not in the prototype.')); return; }
    const tone = sim.tone(task); const at = sim.stageIndex(task.stage);
    const back = el('a', 'btn back', 'Overview'); back.href = '#/';
    const state = el('p', `jstate big pill tone-${tone}`); state.append(shape(tone), sim.describe(task));
    const acts = el('div', 'acts'); actions(task, acts, false);
    const head = el('header', `task-head tone-${tone}`); head.append(state, el('h1', '', task.title), el('p', 'meta', `${task.project} · ${task.role} · PR #${task.pr} · ${task.risk} risk · attempt 1 of 3`));
    if (task.note) head.append(el('p', 'task-note', task.note));
    head.append(acts);
    const steps = el('ol', 'steps'); steps.style.setProperty('--p', at / 8);
    sim.STAGES.forEach(([, name, what], i) => {
      const li = el('li', i < at ? 'is-past tone-good' : i === at ? `is-now tone-${tone}` : 'is-next tone-idle');
      li.append(shape(i < at ? 'good' : i === at ? tone : 'idle'), el('strong', '', name), el('span', 'step-what', i === at && task.note ? task.note : what), el('span', 'step-time', i < at ? 'Done' : i === at ? 'Now' : ''));
      steps.append(li);
    });
    const log = el('section', 'panel'); const pre = el('pre', 'log'); pre.tabIndex = 0; pre.dataset.log = id; pre.textContent = task.log.length ? task.log.join('\n') : 'No agent output yet.';
    log.append(el('h2', '', 'Agent output'), pre);
    const cols = el('div', 'task-cols'); const left = el('section', 'panel'); left.append(el('h2', '', 'Journey'), steps); cols.append(left, log);
    box.replaceChildren(back, head, cols);
  };

  const lineState = () => {
    const off = !sim.online; const box = $('[data-line-state]');
    box.dataset.state = off ? 'off' : sim.paused ? 'paused' : 'run';
    $('[data-line-word]').textContent = off ? 'Offline' : sim.paused ? 'Line paused' : 'Line running';
    $('[data-pause]').textContent = sim.paused ? 'Resume the line' : 'Pause the line';
    $('[data-pause]').classList.toggle('primary', sim.paused);
    document.body.classList.toggle('is-paused', sim.paused); document.body.classList.toggle('is-offline', off);
  };
  const banner = (text, tone) => { const b = $('[data-banner]'); b.hidden = !text; b.textContent = text; b.dataset.tone = tone || ''; };
  const units = () => [[$('.strip')], ...[...document.querySelectorAll('.sec-h')].map((n) => [n]), ...[...cards.values()].map((n) => [n]), [$('[data-next]')]];
  const all = () => { flip(units, () => { needs(); headline(); grid(); lineState(); }); if (openTask) taskView(openTask); };

  sim.on((e) => {
    if (e.type === 'theme') aurora.theme(e.dark);
    if (e.type === 'reset') { cards.forEach((c) => c.remove()); cards.clear(); deck.forEach((c) => c.remove()); deck.clear(); $('[data-strip]').querySelectorAll('.blip').forEach((b) => b.remove()); all(); return; }
    if (e.type === 'task') {
      const t = e.task; const key = `${e.from}>${t.stage}`;
      if (t.state === 'waiting') blip('Needs your approval', 'warn', t); else if (t.state === 'blocked') blip('Agent denied', 'bad', t);
      else if (t.state === 'failed') blip('Health check failed', 'bad', t); else if (t.state === 'rollback') blip('Rolling back', 'bad', t);
      else if (t.state === 'rolledback') blip('Rolled back', 'bad', t); else if (SAY[key]) blip(SAY[key][0], SAY[key][1], t);
      /* a shipped task celebrates, then leaves the grid for the "Shipped today" number */
      if (t.stage === 'done') setTimeout(() => { if (sim.tasks.get(t.id) === t && t.stage === 'done') { t.left = true; all(); } }, 3200);
      all();
    }
    if (e.type === 'approved') blip('Approved by you', 'good', e.task);
    if (e.type === 'log') {
      const live = cards.get(e.task.id)?.querySelector('.jlive'); if (live) live.textContent = e.line;
      const pre = $(`[data-log="${e.task.id}"]`); if (pre) { pre.textContent = e.task.log.join('\n'); pre.scrollTop = pre.scrollHeight; }
      $('[data-v="cost"]').textContent = `$${sim.cost.toFixed(2)}`;
    }
    if (e.type === 'line') { blip(e.paused ? 'Line paused by you' : 'Line resumed by you', e.paused ? 'warn' : 'good'); all(); }
    if (e.type === 'conn') {
      clearInterval(offlineTimer);
      if (!e.online) { offlineAt = Date.now(); const say = () => banner(`Connection lost. This is what onett knew ${Math.round((Date.now() - offlineAt) / 1000)}s ago. Reconnecting.`, 'bad'); say(); offlineTimer = setInterval(say, 1000); }
      else { banner('Back online. Catching up.', 'good'); setTimeout(() => { if (sim.online) banner(''); }, 2400); }
      needs(); headline(); lineState();
    }
  });

  $('[data-pause]').addEventListener('click', () => sim.setPaused(!sim.paused));
  theme.init(); demo(); chat.mount($('[data-chat]'));
  sim.start();
  router.init((r) => {
    openTask = r.view === 'task' ? r.arg : '';
    if (r.view === 'task') taskView(r.arg);
    if (r.view === 'chat' && !chat.msgs.children.length) chat.play();
    $('.account').open = false;
  });
})();
