/* Direction "Inbox": what needs the owner is a queue; the selected item shows everything needed to
   decide it, and deciding moves on to the next. New work starts from one line at the top. */
(() => {
  'use strict';
  const { sim, theme, router, chat, demo, el } = Proto;
  const { $, shape, kind, meta, stateClass, flip, fly, decision, flow, moving, taskPage, chrome } = Kit;

  const rows = new Map(); let sel = null, paneKey = '', openTask = null, workKind = 'task';
  const strip = flow($('[data-flow]'));

  /* ── the queue ── */
  const queue = () => {
    const needs = sim.needs(); const ul = $('[data-needs]');
    for (const [id, li] of rows) if (!needs.some((x) => x.id === id)) { rows.delete(id); li.remove(); }
    needs.forEach((task) => {
      let li = rows.get(task.id);
      if (!li) { li = el('li'); const a = el('a', 'qrow'); a.href = `#/need/${task.id}`; a.append(el('span', 'tk-shape'), el('span', 'k'), el('span', 't', task.title), el('span', 'm')); li.append(a); rows.set(task.id, li); }
      const a = li.firstChild; a.className = `qrow ${stateClass(task)}`;
      const sh = shape(sim.tone(task)); a.firstChild.replaceWith(sh);
      $('.k', a).textContent = kind(task); $('.m', a).textContent = meta(task);
      if (task.id === sel) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
      ul.append(li);
    });
    $('[data-needs-count]').textContent = needs.length; $('[data-clear]').hidden = needs.length > 0;
    const n = moving($('[data-moving]')); $('[data-moving-count]').textContent = n; $('[data-idle]').hidden = n > 0;
  };

  /* ── the pane: the selected decision, or what to do when there is none ── */
  const calm = () => {
    const box = el('div', 'calm'); const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('viewBox', '0 0 40 40'); svg.setAttribute('aria-hidden', 'true'); svg.innerHTML = '<circle cx="20" cy="20" r="17" opacity="0.35"/><path d="m12 20 6 6 11-13"/>';
    box.append(svg, el('h2', '', 'Nothing needs you.'), el('p', '', 'Onett merges and ships low-risk work by itself. When a change is risky, an agent is stopped or a release fails, it appears here with what you need to decide, and you are notified.'));
    return box;
  };
  const first = () => {
    const has = sim.projects.length > 0; const box = el('div', 'first');
    box.append(el('h2', '', has ? 'One more step and the factory runs.' : 'Onett has nothing to work on yet.'), el('p', 'meta', 'Three steps. After that, work moves through the stages above by itself.'));
    const ol = el('ol', 'steps');
    const step = (state, title, text, ...extra) => { const li = el('li', state); li.append(el('b', '', title), el('span', '', text), ...extra); ol.append(li); };
    const addP = el('button', 'btn primary', 'Add a project'); addP.type = 'button'; addP.addEventListener('click', () => sim.addProject('widgets'));
    const done = el('span', 'tag', 'Done: widgets (github.com/bcraig/widgets)');
    step(has ? 'is-done' : 'is-next', 'Add a project', 'A GitHub repository onett may work on. Every agent gets its own copy of it, so nothing touches your checkout.', has ? done : (() => { const d = el('div', 'try'); d.append(addP); return d; })());
    const tries = el('div', 'try'); ['Fix the flaky cache test', 'Add a /healthz endpoint'].forEach((t) => { const b = el('button', 'btn', t); b.type = 'button'; b.addEventListener('click', () => start(t, b)); tries.append(b); });
    step(has ? 'is-next' : '', 'Give it a first task', `Type what you want in the bar at the top, in plain words. An agent starts within seconds.${has ? ' Or try one of these:' : ''}`, ...(has ? [tries] : []));
    step('', 'Decide when asked', 'Risky changes, stopped agents and failed releases wait in this spot with the evidence. Everything else ships by itself.');
    box.append(ol);
    return box;
  };
  const pane = () => {
    const needs = sim.needs(); const r = router.parse();
    sel = (r.view === 'need' && needs.find((x) => x.id === r.arg)) ? r.arg : needs[0]?.id || null;
    const task = sel && sim.tasks.get(sel);
    const teach = sim.scenario === 'empty' && sim.tasks.size === 0;
    const key = teach ? `first:${sim.projects.length}` : task ? `${task.id}:${task.state}` : 'calm';
    $('[data-pos]').textContent = task ? `Decision ${needs.indexOf(task) + 1} of ${needs.length}` : '';
    $('.pane').classList.toggle('no-pos', !task);
    if (key === paneKey) return;
    paneKey = key;
    $('[data-pane]').replaceChildren(teach ? first() : task ? decision(task) : calm());
  };

  /* ── new work ── */
  const NOTE = { task: 'Task: one change on one project. An agent starts within seconds.', goal: 'Goal: a bigger outcome. The orchestrator splits it into tasks and keeps going until it is met.', ask: 'Ask: a question or an instruction for the orchestrator. Opens the conversation.' };
  const note = (text) => { $('[data-new-note]').textContent = text || NOTE[workKind]; };
  const start = (text, from) => {
    const form = $('[data-new]');
    if (!sim.projects.length) { form.classList.remove('nope'); void form.offsetWidth; form.classList.add('nope'); return note('Add a project first: onett needs a repository to work on.'); }
    if (workKind === 'ask') { location.hash = '#/chat'; chat.msgs.replaceChildren(); return chat.send(text); }
    const project = $('[data-project]').value;
    const task = sim.addTask({ title: workKind === 'goal' ? `Goal: ${text}` : text, project, kind: workKind });
    fly(from, strip.cell('queued'), task.title);
    note(`Queued on ${project}. ${workKind === 'goal' ? 'The orchestrator is planning it.' : 'An agent picks it up in a moment.'}`);
    setTimeout(() => note(), 4000);
  };
  $('[data-new]').addEventListener('submit', (e) => { e.preventDefault(); const input = $('[data-new-text]'); const text = input.value.trim(); if (!text) return input.focus(); start(text, input); input.value = ''; });
  document.querySelectorAll('[data-kind]').forEach((b) => b.addEventListener('click', () => { workKind = b.dataset.kind; document.querySelectorAll('[data-kind]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); $('[data-project]').hidden = workKind === 'ask'; note(); $('[data-new-text]').focus(); }));
  $('[data-new-jump]').addEventListener('click', () => { if (router.parse().view !== 'home') location.hash = '#/'; setTimeout(() => { $('[data-new]').scrollIntoView({ block: 'center' }); $('[data-new-text]').focus(); }, 60); });
  const projects = () => { const s = $('[data-project]'); const keep = s.value; s.replaceChildren(...sim.projects.map((p) => { const o = el('option', '', p); o.value = p; return o; })); if (sim.projects.includes(keep)) s.value = keep; s.hidden = !sim.projects.length || workKind === 'ask'; };

  /* ── keys: J and K walk the queue, a decision's own letter takes it, N starts new work ── */
  addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.target.closest('input, textarea, select') || !['home', 'need'].includes(router.parse().view)) return;
    const k = e.key.toLowerCase(), needs = sim.needs(), i = needs.findIndex((x) => x.id === sel);
    if ((k === 'j' || k === 'k') && needs.length) { const next = needs[(i + (k === 'j' ? 1 : -1) + needs.length) % needs.length]; location.hash = `#/need/${next.id}`; }
    else if (k === 'n') { e.preventDefault(); $('[data-new-text]').focus(); }
    else $(`[data-pane] [data-key="${k}"]`)?.click();
  });

  /* opening a row with the keyboard or a click puts focus on its decision, so Tab goes to the buttons next */
  $('[data-needs]').addEventListener('click', (e) => { if (e.target.closest('.qrow')) setTimeout(() => $('[data-pane] h2')?.focus({ preventScroll: true }), 80); });

  const units = () => [...rows.values(), $('.sub-h'), $('[data-moving]')];
  const all = () => { flip(units, () => { pane(); queue(); }); if (openTask) taskPage($('[data-task]'), openTask); };

  chrome((e) => {
    if (e.type === 'reset') { rows.forEach((r) => r.remove()); rows.clear(); paneKey = ''; }
    if (e.type === 'reset' || e.type === 'project') projects();
    if (e.type === 'log') { if (openTask === e.task.id) taskPage($('[data-task]'), openTask); return; }
    all();
  });
  theme.init(); demo();
  chat.mount($('[data-chat]'));
  sim.start(); projects(); note();
  router.init((r) => {
    openTask = r.view === 'task' ? r.arg : null;
    const detail = r.view === 'need'; if (detail !== document.body.classList.contains('is-detail')) { document.body.classList.toggle('is-detail', detail); scrollTo(0, 0); }
    if (r.view === 'chat' && !chat.msgs.children.length) chat.play();
    all();
  });
})();
