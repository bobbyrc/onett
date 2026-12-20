/* Direction "Thread": the home screen is the conversation with the orchestrator. Onett posts what
   needs the owner into it as cards that can be decided in place; work appears as live objects. */
(() => {
  'use strict';
  const { sim, theme, router, chat, demo, el } = Proto;
  const { $, shape, kind, stateClass, decision, flow, moving, taskPage, chrome, headline } = Kit;

  const cards = new Map(), objs = new Map(); let openTask = null, pinned = true, chipKey = '';
  flow($('[data-flow]'));
  const msgs = $('[data-msgs]'), jump = $('[data-jump]');

  /* ── the thread follows the newest message unless you scrolled up to read ── */
  const bottom = () => scrollTo(0, document.documentElement.scrollHeight);
  const atBottom = () => innerHeight + scrollY > document.documentElement.scrollHeight - 160;
  const shown = () => $('.thread').offsetParent !== null;
  /* only the reader's own scrolling up lets go of the newest message */
  addEventListener('scroll', () => { if (atBottom()) { pinned = true; jump.hidden = true; } }, { passive: true });
  addEventListener('wheel', (e) => { if (e.deltaY < 0) pinned = false; }, { passive: true });
  addEventListener('touchmove', () => { pinned = false; }, { passive: true });
  addEventListener('keydown', (e) => { if (['ArrowUp', 'PageUp', 'Home'].includes(e.key) && !e.target.closest('textarea, select')) pinned = false; });
  new ResizeObserver(() => { if (pinned && shown()) bottom(); }).observe(msgs);
  chat.stick = () => { if (!shown()) return; if (pinned) bottom(); else jump.hidden = false; };
  jump.addEventListener('click', () => { pinned = true; jump.hidden = true; bottom(); });
  const post = (node) => { msgs.append(node); chat.stick(); return node; };

  const who = () => { const w = el('div', 'who'); w.append('onett'); return w; };
  const say = (...kids) => { const m = el('div', 'msg agent'); m.append(who(), ...kids); return post(m); };
  const line = (tone, ...kids) => { const p = el('p', 'sys'); p.append(el('time', '', sim.clock(sim.t)), shape(tone), (() => { const s = el('span'); s.append(...kids); return s; })()); return post(p); };
  const link = (task) => { const a = el('a', '', task.title); a.href = `#/task/${task.id}`; return a; };

  /* ── a live object: one task, kept up to date wherever it sits in the thread ── */
  const obj = (task) => {
    const a = el('a', 'obj'); a.href = `#/task/${task.id}`; const p = el('span', 'p'); p.append(el('i'));
    a.append(el('span', 'tk-shape'), el('span', 't', task.title), el('span', 's'), p);
    if (!objs.has(task.id)) objs.set(task.id, new Set()); objs.get(task.id).add(a); paint(task);
    return a;
  };
  const paint = (task) => objs.get(task.id)?.forEach((a) => {
    a.className = `obj ${stateClass(task)}`; a.firstChild.replaceWith(shape(sim.tone(task)));
    $('.s', a).textContent = sim.describe(task); $('.p i', a).style.setProperty('--p', task.state === 'stopped' ? 0 : sim.stageIndex(task.stage) / 8);
  });

  /* ── something needs the owner: onett posts the whole decision; once taken it folds to a receipt ── */
  const needs = () => {
    const list = sim.needs();
    list.forEach((task) => {
      const had = cards.get(task.id);
      if (had && had.state === task.state) return;
      const node = decision(task); if (had) had.node.replaceWith(node); else say(node);
      cards.set(task.id, { node, state: task.state });
    });
    for (const [id, c] of cards) if (!list.some((x) => x.id === id)) {
      const task = sim.tasks.get(id); const r = el('p', `receipt tone-${task ? sim.tone(task) : 'idle'}`);
      const last = task?.history.at(-1); r.append(shape(task && task.state === 'ok' ? 'good' : 'idle'), el('b', '', last ? last.text : 'Decided'), el('span', 'meta', last ? `· ${sim.clock(last.t)} · ` : ''), ...(task ? [link(task)] : []));
      c.node.replaceWith(r); cards.delete(id);
    }
    /* the tray keeps what is waiting in reach, however far the thread has moved on */
    const tray = $('[data-tray]'); tray.hidden = !list.length;
    const label = el('span', 'tray-label tone-warn'); label.append(shape(list.some((x) => x.state !== 'waiting') ? 'bad' : 'warn'), `${list.length} ${list.length === 1 ? 'needs' : 'need'} you`);
    tray.replaceChildren(label, ...list.map((task) => { const b = el('button', `chip need tone-${sim.tone(task)}`); b.type = 'button'; b.append(shape(sim.tone(task)), el('span', '', `${kind(task)}: ${task.title}`)); b.addEventListener('click', () => show(task.id)); return b; }));
    const ul = $('[data-rail-needs]');
    ul.replaceChildren(...list.map((task) => { const li = el('li'); const b = el('button', `tone-${sim.tone(task)}`); b.type = 'button'; b.append(shape(sim.tone(task)), el('span', 'k', kind(task)), el('span', 't', task.title)); b.addEventListener('click', () => show(task.id)); li.append(b); return li; }));
    $('[data-needs-count]').textContent = list.length; $('[data-clear]').hidden = list.length > 0;
  };
  const show = (id) => {
    if (router.parse().view !== 'home') location.hash = '#/';
    setTimeout(() => { const n = cards.get(id)?.node; if (!n) return; pinned = false; n.scrollIntoView({ block: 'center', behavior: Proto.reduced.matches ? 'auto' : 'smooth' }); n.classList.remove('flashed'); void n.offsetWidth; n.classList.add('flashed'); n.querySelector('button')?.focus({ preventScroll: true }); }, 60);
  };

  /* ── things you could say next, from what is true right now ── */
  const chips = () => {
    const blocked = sim.needs().find((x) => x.state === 'blocked');
    const list = !sim.projects.length ? [] : sim.tasks.size === 0 ? ['Fix the flaky cache test', 'Add a /healthz endpoint'] : [blocked ? `Why is "${blocked.title}" blocked?` : null, 'What shipped today?', 'Add a /healthz endpoint to widgets'].filter(Boolean);
    if (list.join() === chipKey) return; chipKey = list.join();
    $('[data-chips]').replaceChildren(...list.map((t) => { const b = el('button', 'chip'); b.type = 'button'; b.append(el('span', '', t)); b.addEventListener('click', () => { if (!chat.busy) chat.send(t, onSend); }); return b; }));
  };

  /* ── what a message does. Approving is never done by typing: only a person's click on a card
        approves, because the orchestrator agent is not allowed to take that decision. ── */
  const addProject = () => { const b = el('button', 'btn primary', 'Add a project'); b.type = 'button'; b.addEventListener('click', () => sim.addProject('widgets')); const d = el('div'); d.append(b); return d; };
  const onSend = (text) => {
    pinned = true;
    if (!sim.projects.length) return chat.reply([['text', 'I need a project before I can take work: a GitHub repository I may work on.'], ['node', addProject]]);
    if (/approve|merge it|reject/i.test(text)) return chat.reply([['text', 'I cannot take that decision for you. Use the buttons on the card: it shows what changed, why it is risky and what the checks said.']]);
    if (/^why|blocked\?/i.test(text)) {
      const task = sim.needs().find((x) => x.state === 'blocked');
      if (!task) return chat.reply([['text', 'Nothing is blocked right now.']]);
      return chat.reply([['tool', 'Read', `run log of "${task.title}"`, 900], ['text', `The agent finished its change and then tried \`git push\`. Agents are never allowed to push, so the run was stopped and the task is blocked. Its work is saved. Retry it and it will leave the push to me.`], ['node', () => { const d = el('div', 'try'); const b = el('button', 'btn primary', 'Retry task'); b.type = 'button'; b.dataset.act = 'retry'; b.dataset.id = task.id; const c = el('button', 'btn', 'Show the card'); c.type = 'button'; c.addEventListener('click', () => show(task.id)); d.append(b, c); return d; }]]);
    }
    if (/shipped/i.test(text)) {
      const done = [...sim.tasks.values()].filter((x) => x.stage === 'done');
      return chat.reply([['tool', 'onett', 'deploys --since today', 600], ['text', `${sim.shipped} changes shipped today and all are healthy.${done.length ? ' The latest:' : ''}`], ['node', () => { const d = el('div', 'objs'); done.slice(-3).forEach((x) => d.append(obj(x))); return d; }]]);
    }
    if (/\?$|^(what|how|which|when|who|show)\b/i.test(text)) return chat.reply(chat.FIRST);
    const project = $('[data-project]').value;
    return chat.reply([['tool', 'onett', `task add --project ${project}`, 500], ['node', () => obj(sim.addTask({ title: text, project }))], ['text', `Queued on \`${project}\`. It updates here as it moves, and I will tell you when it ships or needs you.`]]);
  };

  /* ── the opening message: where things stand ── */
  const brief = () => {
    msgs.replaceChildren(); cards.clear(); objs.clear(); chipKey = null; pinned = true;
    if (!sim.projects.length) return say(el('p', 'prose', 'Welcome. I am onett\'s orchestrator. Tell me what you want built or fixed; I hand it to coding agents and carry their work through review, merge, deploy and a health check. You decide only what is risky, and I ask you here.'), el('p', 'prose', 'I have nothing to work on yet. First, add a project: a GitHub repository I may work on.'), addProject());
    const h = headline(), mv = sim.moving(), d = el('div', 'objs'); mv.slice(0, 3).forEach((x) => d.append(obj(x)));
    say(el('p', 'prose', `${h.text}. ${h.sub}.`), ...(mv.length ? [d] : []), ...(mv.length > 3 ? [el('p', 'meta', `And ${mv.length - 3} more in the factory panel.`)] : []));
  };

  const projects = () => { const s = $('[data-project]'); const keep = s.value; s.replaceChildren(...sim.projects.map((p) => { const o = el('option', '', p); o.value = p; return o; })); if (sim.projects.includes(keep)) s.value = keep; s.hidden = !sim.projects.length; };
  const rail = () => { const n = moving($('[data-moving]')); $('[data-moving-count]').textContent = n; $('[data-idle]').hidden = n > 0; };

  chrome((e) => {
    if (e.type === 'reset') { brief(); projects(); }
    if (e.type === 'project') { projects(); say(el('p', 'receipt tone-good', null)).lastChild.append(shape('good'), el('b', '', `Project added: ${e.name}`), el('span', 'meta', '· github.com/bcraig/widgets')); say(el('p', 'prose', 'Now give me a first task, in plain words. Type it below, or pick one of the suggestions.')); }
    if (e.type === 'log') { if (openTask === e.task.id) taskPage($('[data-task]'), openTask); return; }
    if (e.type === 'task') {
      const t = e.task; paint(t);
      /* only what a person would want to be told is said; routine stage moves show on the objects */
      if (!e.from && !t.mine) line('idle', 'New task queued: ', link(t));
      else if (t.stage === 'done' && e.from !== 'done') line('good', el('b', '', 'Shipped. '), link(t), ' is live and healthy.');
      else if (t.state === 'failed') line('bad', el('b', '', 'Health check failed '), 'on ', link(t), '. Rolling back.');
    }
    needs(); chips(); rail();
    if (openTask) taskPage($('[data-task]'), openTask);
  });
  theme.init(); demo();
  chat.mount($('[data-chat]'), onSend);
  sim.start();
  router.init((r) => {
    openTask = r.view === 'task' ? r.arg : null;
    document.body.classList.toggle('is-factory', r.view === 'factory');
    if (openTask) taskPage($('[data-task]'), openTask);
    if (r.view === 'home') { pinned = true; setTimeout(bottom, 0); }
  });
})();
