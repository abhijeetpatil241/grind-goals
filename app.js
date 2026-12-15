(() => {
'use strict';

const KEY = 'grind.v1';
const MAX_GOALS = 5;
const COLORS = ['#C8623D', '#6F8F3A', '#C9962A', '#4A76A8', '#8E5584', '#2E8C7E'];
const $app = document.getElementById('app');

/* ---------------- dates: local days stored as YYYY-MM-DD ---------------- */
const pad = n => String(n).padStart(2, '0');
const keyOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parts = k => k.split('-').map(Number);
const parseKey = k => { const [y, m, d] = parts(k); return new Date(y, m - 1, d); };
const today = () => keyOf(new Date());
const addDays = (k, n) => { const d = parseKey(k); d.setDate(d.getDate() + n); return keyOf(d); };
const addMonths = (k, n) => {
  const [y, m, d] = parts(k);
  const t = new Date(y, m - 1 + n, 1);
  t.setDate(Math.min(d, new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate()));
  return keyOf(t);
};
const diffDays = (a, b) => {
  const [y1, m1, d1] = parts(a), [y2, m2, d2] = parts(b);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
};
const weekStart = k => addDays(k, -((parseKey(k).getDay() + 6) % 7));
const fmt = (k, o) => parseKey(k).toLocaleDateString(undefined, o);
const fmtShort = k => fmt(k, { day: 'numeric', month: 'short' });
const fmtLong = k => fmt(k, { weekday: 'long', day: 'numeric', month: 'long' });
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/* ---------------- state ---------------- */
const blank = () => ({ version: 2, season: null, goals: [], reviews: [], lastExport: null });
function migrate(s) {
  s.version = 2;
  s.reviews = Array.isArray(s.reviews) ? s.reviews : [];
  s.goals.forEach(g => {
    g.log = g.log || {};
    for (const k of Object.keys(g.log)) if (g.log[k] === true) g.log[k] = { d: 1 };
    g.milestones = g.milestones || [];
  });
  if (!s.season && s.goals.length) {
    const first = s.goals.map(g => g.start).filter(Boolean).sort()[0] || today();
    s.season = { start: first, months: s.goals[0].months || 6 };
  }
  if (s.season) s.goals.forEach(g => fitMilestones(g, s.season.months));
  return s;
}
function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && Array.isArray(s.goals)) return migrate(s);
  } catch (e) { /* start fresh */ }
  return blank();
}
let state = load();
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); }
  catch (e) { toast('Could not save. Phone storage may be full.'); }
}
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const goalById = id => state.goals.find(g => g.id === id);
function fitMilestones(g, months) {
  g.milestones = Array.from({ length: months }, (_, i) => g.milestones[i] || { title: '', done: false, doneAt: null });
}

/* ---------------- season (one shared finish line for every goal) ---------------- */
const S = () => state.season;
const seasonEnd = () => addDays(addMonths(S().start, S().months), -1);
const seasonDays = () => diffDays(S().start, seasonEnd()) + 1;
const seasonDay = () => diffDays(S().start, today()) + 1;           // 1-based, may be <1 or > total
const inSeason = (k = today()) => S() && k >= S().start && k <= seasonEnd();
const msDue = i => i === S().months - 1 ? seasonEnd() : addDays(addMonths(S().start, i + 1), -1);
function monthIndex(k = today()) {
  if (k < S().start) return -1;
  for (let i = 0; i < S().months; i++) if (k <= msDue(i)) return i;
  return S().months;
}

/* ---------------- per-goal numbers ---------------- */
const entry = (g, k) => g.log[k] || null;
const isDone = (g, k) => !!(g.log[k] && g.log[k].d);
const isExtra = (g, k) => !!(g.log[k] && g.log[k].x);
function setEntry(g, k, patch) {
  const e = Object.assign({}, g.log[k] || {}, patch);
  if (e.x) e.d = 1;
  if (!e.d) delete e.x;
  if (!e.d && !e.n) delete g.log[k]; else g.log[k] = e;
  for (const f of ['d', 'x', 'n']) if (g.log[k] && !g.log[k][f]) delete g.log[k][f];
}

// Streak with grace: one missed day a week does not break it; two in a row does.
function streaks(g) {
  const t = today();
  let run = 0, best = 0, miss = 0, grace = null, graceNow = false;
  for (let k = S().start; k <= t && k <= seasonEnd(); k = addDays(k, 1)) {
    if (isDone(g, k)) { run++; miss = 0; best = Math.max(best, run); continue; }
    if (k === t) continue;
    miss++;
    if (miss === 1 && run > 0 && (grace === null || diffDays(grace, k) >= 7)) grace = k;
    else { run = 0; grace = null; }
  }
  graceNow = run > 0 && !isDone(g, t) && grace === addDays(t, -1);
  return { current: run, best, graceNow };
}
const countedDays = () => {
  if (!S()) return 0;
  const n = clamp(seasonDay(), 0, seasonDays());
  return n;
};
function consistency(g) {
  const t = today(), n = countedDays();
  if (n <= 0) return null;
  let done = 0;
  for (let i = 0; i < n; i++) if (isDone(g, addDays(S().start, i))) done++;
  const denom = isDone(g, t) ? n : n - 1;                 // today only counts once it is done
  return denom > 0 ? Math.round(done / denom * 100) : (done ? 100 : null);
}
const extraDays = g => Object.keys(g.log).filter(k => g.log[k].x && inSeason(k)).length;
const msDone = g => g.milestones.filter(m => m.done).length;
function pace(g) {
  const passed = clamp(monthIndex(), 0, S().months);      // months fully behind us
  const diff = msDone(g) - passed;
  if (seasonDay() < 1) return { text: 'Not started', cls: '' };
  if (diff > 0) return { text: `${diff} ahead`, cls: 'pace-ok' };
  if (diff === 0) return { text: 'On pace', cls: 'pace-ok' };
  return { text: `${-diff} milestone${diff === -1 ? '' : 's'} behind`, cls: 'warn' };
}

/* ---------------- small helpers ---------------- */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const I = {
  check: '<svg viewBox="0 0 24 24"><path d="M5.5 12.5l4.2 4.2L18.5 7.8"/></svg>',
  flame: '<svg viewBox="0 0 24 24"><path class="fill" d="M12 2.8c.6 3.2-1.7 4.9-3.2 6.8-1.4 1.8-2.1 3.3-2.1 5a5.3 5.3 0 0 0 10.6.1c0-2.4-1.3-3.8-2.2-4.9-.3 1.5-1.1 2.4-1.9 2.8.1-3.5.2-7.1-1.2-9.8z"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  back: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
  edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16v4z"/></svg>',
  gear: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 2.8v2.4M12 18.8v2.4M4.2 7.5l2 1.2M17.8 15.3l2 1.2M4.2 16.5l2-1.2M17.8 8.7l2-1.2"/></svg>',
  chev: '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>',
  pen: '<svg viewBox="0 0 24 24"><path d="M5 19h14M7 15l8.5-8.5 2 2L9 17H7v-2z"/></svg>',
  down: '<svg viewBox="0 0 24 24"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>',
  up: '<svg viewBox="0 0 24 24"><path d="M12 15V4M7 9l5-5 5 5M5 20h14"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V5h4v2M7 7l1 13h8l1-13"/></svg>',
  cal: '<svg viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="15" rx="3"/><path d="M4 10h16M9 3v4M15 3v4"/></svg>',
  bolt: '<svg viewBox="0 0 24 24"><path class="fill" d="M13.5 2.5L5 13.5h6l-1 8 8.5-11h-6z"/></svg>',
};

let toastTimer;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
}
const buzz = () => { try { navigator.vibrate && navigator.vibrate(12); } catch (e) {} };

/* ---------------- weekly review ---------------- */
const reviewWeek = () => { const ws = weekStart(today()); return parseKey(today()).getDay() === 1 ? addDays(ws, -7) : ws; };
const reviewFor = ws => state.reviews.find(r => r.week === ws);
function reviewDue() {
  if (!S() || !state.goals.length) return false;
  const dow = parseKey(today()).getDay();
  const ws = reviewWeek();
  return [0, 1, 6].includes(dow) && addDays(ws, 6) >= S().start && !reviewFor(ws);
}

/* ---------------- views ---------------- */
function seasonLine() {
  const total = seasonDays(), day = seasonDay();
  const left = diffDays(today(), seasonEnd());
  let a, b;
  if (day < 1) { a = `Starts ${fmtShort(S().start)}`; b = `${plural(1 - day, 'day')} to go`; }
  else if (day > total) { a = 'Season finished'; b = `Ended ${fmtShort(seasonEnd())}`; }
  else { a = `<b>Day ${day}</b> of ${total}`; b = `<b>${left}</b> days left · ends ${esc(fmtShort(seasonEnd()))}`; }
  return `<div class="season"><div class="season-bar"><i style="width:${clamp(day / total, 0, 1) * 100}%"></i></div><div class="season-meta"><span>${a}</span><span>${b}</span></div></div>`;
}

function viewToday() {
  const t = today();
  const head = (extra = '') => `
    <header class="top"><div><p class="kicker">${esc(fmtLong(t))}</p><h1>${extra}</h1></div><a class="icon-btn" href="#settings" aria-label="Settings">${I.gear}</a></header>`;
  if (!state.goals.length) {
    return head('Six months.<br>A few big things.') + `
      <section class="welcome">
        <h3>How this works</h3>
        <ol>
          <li>Pick 4 or 5 goals you'd be proud to finish by ${esc(fmtShort(addDays(addMonths(t, 6), -1)))}.</li>
          <li>Give each one a small task you'll do every day.</li>
          <li>Set what should be true at the end of each month.</li>
          <li>Open this once a day and tick. Log extra when you do more.</li>
        </ol>
        <a class="btn" href="#new">${I.plus}Add your first goal</a>
      </section>`;
  }
  const doneN = state.goals.filter(g => isDone(g, t)).length;
  const total = state.goals.length;
  const title = !inSeason() ? (seasonDay() < 1 ? 'Almost time.' : 'You made it.')
    : doneN === total ? 'Done for today.' : doneN === 0 ? 'Today.' : `${doneN} of ${total} done.`;

  const mi = monthIndex();
  const rows = inSeason() ? state.goals.map(g => {
    const e = entry(g, t) || {}, st = streaks(g), m = g.milestones[mi];
    return `
      <div class="row ${e.d ? 'done' : ''}" style="--c:${g.color}" data-row="${g.id}">
        <button class="tick" data-act="tick" data-id="${g.id}" aria-pressed="${!!e.d}" aria-label="Mark ${esc(g.daily)} done">${I.check}</button>
        <button class="row-body" data-act="open" data-id="${g.id}">
          <span class="row-goal">${esc(g.title)}</span>
          <span class="row-task">${esc(g.daily)}</span>
          <span class="row-meta">
            ${st.current ? `<span class="streak">${I.flame}${st.current}</span>` : ''}
            ${e.x ? `<span class="chip">${I.bolt}Extra</span>` : ''}
            ${st.graceNow ? '<span class="warn">Missed yesterday. Today keeps the streak.</span>' : m && m.title && !e.x ? `<span>This month: ${esc(m.title)}</span>` : ''}
          </span>
          ${e.n ? `<span class="row-note">“${esc(e.n)}”</span>` : ''}
        </button>
      </div>`;
  }).join('') : '';

  return head(title) + seasonLine() + `
    ${rows ? `<div class="today-list">${rows}</div><p class="nudge">Tap the circle when it's done. Tap the task to log extra work or a note.</p>` : ''}
    ${reviewDue() ? `<a class="banner" href="#week">${I.cal}<span>Sunday check-in: two minutes on how the week went.</span>${I.chev}</a>` : ''}`;
}

function viewGoals() {
  const cards = state.goals.map(g => {
    const mi = monthIndex(), p = pace(g), st = streaks(g);
    const strip = g.milestones.map((m, i) => `<i class="${m.done ? 'on' : ''} ${i === mi ? 'now' : ''}"></i>`).join('');
    return `
      <a class="goal-card" href="#goal/${g.id}" style="--c:${g.color}">
        <div class="title"><i class="dot"></i>${esc(g.title)}</div>
        <div class="daily">Every day: ${esc(g.daily)}</div>
        <div class="ms-strip">${strip}</div>
        <div class="goal-foot"><span>${msDone(g)} of ${g.milestones.length} milestones · <span class="${p.cls}">${p.text}</span></span><span>${st.current ? `${plural(st.current, 'day')} streak` : ''}</span></div>
      </a>`;
  }).join('');
  const room = MAX_GOALS - state.goals.length;
  return `
    <header class="top"><div><p class="kicker">${S() ? `Until ${esc(fmt(seasonEnd(), { day: 'numeric', month: 'long', year: 'numeric' }))}` : 'Your season'}</p><h1>Goals</h1></div>
      ${room > 0 ? `<a class="icon-btn" href="#new" aria-label="Add goal">${I.plus}</a>` : ''}</header>
    ${state.goals.length ? cards : `<section class="welcome"><h3>Nothing here yet</h3><p>Start with the one that scares you a little.</p><a class="btn" href="#new">${I.plus}Add a goal</a></section>`}
    ${state.goals.length && room > 0 ? `<p class="note">Room for ${plural(room, 'more goal')}. Five is the limit, on purpose.</p>` : ''}
    ${room <= 0 ? '<p class="note">That\'s five. Finish these before adding more.</p>' : ''}`;
}

function heatmap(g) {
  const t = today(), s = S().start, e = seasonEnd();
  const first = weekStart(s), last = addDays(weekStart(e), 6);
  const n = diffDays(first, last) + 1;
  let cells = '', labels = '', lastMonth = -1;
  for (let i = 0; i < n; i++) {
    const k = addDays(first, i);
    if (i % 7 === 0) {
      const ref = k < s ? s : k, mo = parseKey(ref).getMonth();
      labels += `<span>${mo !== lastMonth && ref <= e ? esc(fmt(ref, { month: 'short' })) : ''}</span>`;
      if (ref <= e) lastMonth = mo;
    }
    let cls = 'cell';
    if (k < s || k > e) cls += ' out';
    else if (k > t) cls += ' future';
    else if (isExtra(g, k)) cls += ' extra';
    else if (isDone(g, k)) cls += ' done';
    if (k === t) cls += ' today';
    cells += `<button class="${cls}" data-act="day" data-id="${g.id}" data-k="${k}" aria-label="${esc(fmtShort(k))}"></button>`;
  }
  return `<div class="heat-card"><div class="heat-wrap" id="heat"><div class="month-labels">${labels}</div><div class="heat">${cells}</div></div>
    <div class="legend"><span><i style="background:color-mix(in srgb, var(--c) 55%, var(--paper))"></i>Done</span><span><i style="background:var(--c)"></i>Extra</span><span><i style="background:var(--sunk)"></i>Missed</span><span>Tap a past day to change it</span></div></div>`;
}

function viewGoal(id) {
  const g = goalById(id);
  if (!g) return viewGoals();
  const mi = monthIndex(), st = streaks(g), c = consistency(g), p = pace(g);
  const ms = g.milestones.map((m, i) => `
    <li class="ms ${m.done ? 'done' : ''} ${i === mi ? 'now' : ''}">
      <button class="ms-check" data-act="ms" data-id="${g.id}" data-i="${i}" aria-label="Milestone ${i + 1}">${I.check}</button>
      <div class="ms-body"><div class="ms-when">${i === mi ? 'This month · ' : ''}by ${esc(fmt(msDue(i), { day: 'numeric', month: 'long' }))}</div>
      <div class="ms-title ${m.title ? '' : 'empty'}">${m.title ? esc(m.title) : 'Not set yet'}</div></div>
    </li>`).join('');
  const notes = Object.keys(g.log).filter(k => g.log[k].n).sort().reverse().slice(0, 12)
    .map(k => `<li><time>${esc(fmtLong(k))}${g.log[k].x ? ' · extra' : ''}</time><p>${esc(g.log[k].n)}</p></li>`).join('');
  return `
    <a class="back" href="#goals">${I.back}Goals</a>
    <header class="top" style="--c:${g.color}"><div><p class="kicker"><span class="${p.cls}">${p.text}</span> · ${msDone(g)} of ${g.milestones.length} milestones</p><h1>${esc(g.title)}</h1></div>
      <a class="icon-btn" href="#edit/${g.id}" aria-label="Edit goal">${I.edit}</a></header>
    ${g.why ? `<p class="why" style="--c:${g.color}">${esc(g.why)}</p>` : ''}
    <div class="stats">
      <div class="stat"><b>${st.current}</b><span>Streak</span></div>
      <div class="stat"><b>${c === null ? '–' : c + '%'}</b><span>Days kept</span></div>
      <div class="stat"><b>${extraDays(g)}</b><span>Extra days</span></div>
    </div>
    <h2>Monthly milestones</h2>
    <ol class="timeline" style="--c:${g.color}">${ms}</ol>
    <h2>Every day · ${esc(g.daily)}</h2>
    <div style="--c:${g.color}">${heatmap(g)}</div>
    <p class="note">Your streak survives one missed day a week. Two missed days in a row starts it again.</p>
    ${notes ? `<h2>Your notes</h2><ul class="log">${notes}</ul>` : ''}`;
}

function viewEdit(id) {
  const g = id ? goalById(id) : null;
  if (id && !g) return viewGoals();
  if (!g && state.goals.length >= MAX_GOALS) return viewGoals();
  const color = g ? g.color : COLORS.find(c => !state.goals.some(x => x.color === c)) || COLORS[0];
  const d = g || { title: '', why: '', daily: '', color };
  const first = !S();
  return `
    <a class="back" href="${g ? `#goal/${g.id}` : '#goals'}">${I.back}${g ? 'Back' : 'Goals'}</a>
    <header class="top"><div><h1>${g ? 'Edit goal' : 'A new goal'}</h1></div></header>
    <form id="goal-form" autocomplete="off" novalidate>
      <label class="field"><span>What will you finish?</span><input class="big-input" type="text" name="title" maxlength="70" value="${esc(d.title)}" placeholder="Run a half marathon"></label>
      <label class="field"><span>Why does it matter to you?</span><textarea name="why" maxlength="280" placeholder="You'll see this on the days you want to skip.">${esc(d.why)}</textarea></label>
      <label class="field"><span>Your daily task</span><input type="text" name="daily" maxlength="90" value="${esc(d.daily)}" placeholder="Train for 30 minutes"><small>Small enough to do on a bad day. Anything beyond it counts as extra.</small></label>
      ${first ? `<div class="row2">
        <label class="field"><span>Start</span><input type="date" name="start" value="${today()}"></label>
        <label class="field"><span>Finish in</span><select name="months">${[3, 6, 9, 12].map(n => `<option value="${n}" ${n === 6 ? 'selected' : ''}>${n} months</option>`).join('')}</select></label>
      </div><small class="note" style="display:block;margin-top:8px">Every goal shares this finish line. You can change it later in Settings.</small>` : ''}
      <div class="field"><span>Monthly milestones</span><small style="margin:0 0 2px">What should be true at the end of each month? The last one is the goal itself.</small><div id="ms-inputs"></div></div>
      <div class="field"><span>Colour</span><div class="swatches">${COLORS.map(c => `<label><input type="radio" name="color" value="${c}" ${c === d.color ? 'checked' : ''} aria-label="Colour"><i style="--c:${c}"></i></label>`).join('')}</div></div>
      <div class="actions"><button class="btn block" type="submit">${g ? 'Save' : 'Add goal'}</button>
      ${g ? `<button class="btn danger block" type="button" data-act="delete" data-id="${g.id}">Delete goal</button>` : ''}</div>
    </form>`;
}
function renderMsInputs(form, values) {
  const start = form.elements.start ? (form.elements.start.value || today()) : S().start;
  const months = form.elements.months ? Number(form.elements.months.value) : S().months;
  const due = i => i === months - 1 ? addDays(addMonths(start, months), -1) : addDays(addMonths(start, i + 1), -1);
  form.querySelector('#ms-inputs').innerHTML = Array.from({ length: months }, (_, i) => `
    <label class="ms-input"><span>${esc(fmtShort(due(i)))}</span>
    <input type="text" name="ms" maxlength="90" value="${esc(values[i] || '')}" placeholder="${i === months - 1 ? 'The goal, done' : `Month ${i + 1}`}"></label>`).join('');
}

function viewWeek() {
  const ws = reviewWeek(), t = today(), r = reviewFor(ws) || {};
  const days = Array.from({ length: 7 }, (_, i) => addDays(ws, i));
  const head = `<div class="week-head"><span></span>${days.map(k => `<span>${esc(fmt(k, { weekday: 'narrow' }))}</span>`).join('')}<span></span></div>`;
  const rows = state.goals.map(g => {
    let done = 0, count = 0;
    const pips = days.map(k => {
      const live = inSeason(k) && k <= t;
      if (live && k !== t) count++;
      if (live && isDone(g, k)) { done++; if (k === t) count++; }
      return `<i class="p ${!live ? 'off' : isExtra(g, k) ? 'x' : isDone(g, k) ? 'on' : ''}"></i>`;
    }).join('');
    return `<div class="week-row" style="--c:${g.color}"><div class="name"><i class="dot"></i><span>${esc(g.title)}</span></div>${pips}<b>${done}/${count}</b></div>`;
  }).join('');
  const past = state.reviews.filter(x => x.week !== ws).sort((a, b) => b.week.localeCompare(a.week)).map(x => `
    <details class="past"><summary><span>Week of ${esc(fmtShort(x.week))}</span>${I.chev.replace('<svg', '<svg width="16" height="16"')}</summary>
      ${x.good ? `<p><b>What moved</b>${esc(x.good)}</p>` : ''}${x.blocked ? `<p><b>What got in the way</b>${esc(x.blocked)}</p>` : ''}${x.next ? `<p><b>Next week</b>${esc(x.next)}</p>` : ''}
    </details>`).join('');
  return `
    <header class="top"><div><p class="kicker">${esc(fmtShort(ws))} to ${esc(fmtShort(addDays(ws, 6)))}</p><h1>This week</h1></div></header>
    ${state.goals.length ? `<div class="week">${head}${rows}</div>` : '<p class="note">Your week shows up here once you add a goal.</p>'}
    <h2>Weekly check-in</h2>
    <form id="review-form">
      <label class="field" style="margin-top:0"><span>What moved forward?</span><textarea name="good" placeholder="Small wins count.">${esc(r.good)}</textarea></label>
      <label class="field"><span>What got in the way?</span><textarea name="blocked" placeholder="Honest, not harsh.">${esc(r.blocked)}</textarea></label>
      <label class="field"><span>The one thing for next week</span><textarea name="next" placeholder="Just one.">${esc(r.next)}</textarea></label>
      <div class="actions"><button class="btn block" type="submit">${r.week ? 'Update' : 'Save check-in'}</button></div>
    </form>
    ${past ? `<h2>Earlier weeks</h2>${past}` : ''}`;
}

const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
let installPrompt = null;
function viewSettings() {
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  return `
    <a class="back" href="#today">${I.back}Today</a>
    <header class="top"><div><h1>Settings</h1></div></header>
    ${standalone() ? '' : `<h2>Add to your home screen</h2><div class="card-text">
      ${ios ? '<p>In Safari, tap Share, then Add to Home Screen.</p><p class="muted">Then always open it from the home screen icon. On iPhone, the icon keeps its own data, separate from Safari.</p>'
            : '<p>In Chrome, open the ⋮ menu and tap Add to Home screen or Install app.</p>'}
      ${installPrompt ? '<p><button class="btn quiet" data-act="install" style="min-height:40px">Install now</button></p>' : ''}</div>`}
    ${S() ? `<h2>Season</h2><form id="season-form" class="card-text">
      <div class="row2"><label class="field" style="margin-top:0"><span>Start</span><input type="date" name="start" value="${S().start}"></label>
      <label class="field" style="margin-top:0"><span>Length</span><select name="months">${[3, 6, 9, 12].map(n => `<option value="${n}" ${n === S().months ? 'selected' : ''}>${n} months</option>`).join('')}</select></label></div>
      <p class="note">Ends ${esc(fmt(seasonEnd(), { day: 'numeric', month: 'long', year: 'numeric' }))}.</p>
      <button class="btn quiet block" type="submit" style="margin-top:12px">Update season</button></form>` : ''}
    <h2>Your data</h2>
    <div class="list">
      <button class="item" data-act="export">${I.down}<span>Export backup</span><small>${state.lastExport ? `Last on ${esc(fmtShort(state.lastExport))}` : 'Never'}</small></button>
      <label class="item" style="cursor:pointer">${I.up}<span>Import backup</span><input type="file" accept="application/json,.json" id="import" hidden></label>
      <button class="item danger" data-act="reset">${I.trash}<span>Erase everything</span></button>
    </div>
    <p class="note">Everything stays on this phone and works offline. Nothing is sent anywhere, so export a backup now and then, and before you change phones.</p>`;
}

/* ---------------- sheet: extra work + note for today ---------------- */
function openSheet(g, k = today()) {
  closeSheet();
  const e = entry(g, k) || {};
  const wrap = document.createElement('div');
  wrap.id = 'sheet';
  wrap.innerHTML = `
    <div class="sheet-back" data-act="close"></div>
    <div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(g.title)}" style="--c:${g.color}">
      <div class="grab"></div>
      <h3>${esc(g.daily)}</h3>
      <p class="sub">${esc(g.title)} · ${k === today() ? 'today' : esc(fmtLong(k))}</p>
      <button class="toggle ${e.d ? 'on' : ''}" data-act="s-done"><span class="box">${I.check}</span><span><b>Done</b><small>The daily task, as planned</small></span></button>
      <button class="toggle ${e.x ? 'on' : ''}" data-act="s-extra"><span class="box">${I.check}</span><span><b>Did extra</b><small>Went beyond the daily task</small></span></button>
      <label class="field"><span>Note</span><textarea id="s-note" maxlength="280" placeholder="What did you get done? A line is plenty.">${esc(e.n)}</textarea></label>
      <div class="actions"><button class="btn block" data-act="s-save">Save</button></div>
    </div>`;
  wrap.dataset.id = g.id; wrap.dataset.k = k;
  document.body.appendChild(wrap);
}
function closeSheet() { const s = document.getElementById('sheet'); if (s) s.remove(); }

/* ---------------- router ---------------- */
let lastHash = null;
function render(keepScroll) {
  const [name, id] = (location.hash.slice(1) || 'today').split('/');
  let html, tab = name;
  switch (name) {
    case 'goals': html = viewGoals(); break;
    case 'goal': html = viewGoal(id); tab = 'goals'; break;
    case 'new': html = viewEdit(null); tab = 'goals'; break;
    case 'edit': html = viewEdit(id); tab = 'goals'; break;
    case 'week': html = viewWeek(); break;
    case 'settings': html = viewSettings(); tab = 'today'; break;
    default: html = viewToday(); tab = 'today';
  }
  $app.innerHTML = html;
  document.querySelectorAll('.tabbar a').forEach(a => a.classList.toggle('on', a.dataset.tab === tab));
  const form = document.getElementById('goal-form');
  if (form) { const g = id && goalById(id); renderMsInputs(form, g ? g.milestones.map(m => m.title) : []); }
  const heat = document.getElementById('heat');
  if (heat) { const c = heat.querySelector('.today'); if (c) heat.scrollLeft = c.offsetLeft - heat.clientWidth / 2; }
  if (!keepScroll && location.hash !== lastHash) window.scrollTo(0, 0);
  lastHash = location.hash;
}

/* ---------------- events ---------------- */
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const g = el.dataset.id ? goalById(el.dataset.id) : null;
  const sheet = document.getElementById('sheet');
  const sg = sheet && goalById(sheet.dataset.id);
  switch (el.dataset.act) {
    case 'tick': {
      const t = today();
      if (!g || !inSeason()) return;
      const was = isDone(g, t);
      setEntry(g, t, { d: was ? 0 : 1, x: was ? 0 : (entry(g, t) || {}).x });
      save(); render(true);
      if (!was) {
        buzz();
        const row = document.querySelector(`[data-row="${g.id}"]`); if (row) row.classList.add('just');
        const all = state.goals.every(x => isDone(x, t));
        toast(all ? 'All done for today' : `${streaks(g).current} day streak`);
      }
      break;
    }
    case 'open': if (g && inSeason()) openSheet(g); break;
    case 'close': closeSheet(); break;
    case 's-done': el.classList.toggle('on'); if (!el.classList.contains('on')) sheet.querySelector('[data-act="s-extra"]').classList.remove('on'); break;
    case 's-extra': el.classList.toggle('on'); if (el.classList.contains('on')) sheet.querySelector('[data-act="s-done"]').classList.add('on'); break;
    case 's-save': {
      if (!sg) return closeSheet();
      const k = sheet.dataset.k, wasDone = isDone(sg, k);
      const d = sheet.querySelector('[data-act="s-done"]').classList.contains('on');
      const x = sheet.querySelector('[data-act="s-extra"]').classList.contains('on');
      setEntry(sg, k, { d: d ? 1 : 0, x: x ? 1 : 0, n: sheet.querySelector('#s-note').value.trim() });
      save(); closeSheet(); render(true);
      if (d && !wasDone) buzz();
      toast(x ? 'Extra logged. Nice.' : 'Saved');
      break;
    }
    case 'day': {
      const k = el.dataset.k;
      if (!g || k > today() || !inSeason(k)) return;
      openSheet(g, k);
      break;
    }
    case 'ms': {
      const m = g && g.milestones[Number(el.dataset.i)];
      if (!m) return;
      m.done = !m.done; m.doneAt = m.done ? today() : null;
      save(); render(true);
      if (m.done) { buzz(); toast(msDone(g) === g.milestones.length ? 'Goal finished. You did it.' : 'Milestone done'); }
      break;
    }
    case 'delete':
      if (g && confirm(`Delete "${g.title}" and all its history? This can't be undone.`)) {
        state.goals = state.goals.filter(x => x !== g);
        if (!state.goals.length) state.season = null;
        save(); location.hash = '#goals'; toast('Goal deleted');
      }
      break;
    case 'export': exportData(); break;
    case 'install':
      if (installPrompt) { installPrompt.prompt(); installPrompt.userChoice.finally(() => { installPrompt = null; render(true); }); }
      break;
    case 'reset':
      if (confirm('Erase every goal, note and check-in on this phone?') && confirm('Last chance. Export a backup first if you might want it.')) {
        state = blank(); save(); location.hash = '#today'; render(); toast('Everything erased');
      }
      break;
  }
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });

document.addEventListener('change', e => {
  const f = e.target.form;
  if (f && f.id === 'goal-form' && (e.target.name === 'months' || e.target.name === 'start')) {
    renderMsInputs(f, [...f.querySelectorAll('input[name=ms]')].map(i => i.value));
  }
  if (e.target.id === 'import') importData(e.target.files[0]);
});

document.addEventListener('submit', e => {
  e.preventDefault();
  const f = e.target;
  if (f.id === 'goal-form') {
    const title = f.elements.title.value.trim(), daily = f.elements.daily.value.trim();
    if (!title) { f.elements.title.focus(); return toast('Name the goal first'); }
    if (!daily) { f.elements.daily.focus(); return toast('Add a daily task'); }
    if (!S()) {
      const start = /^\d{4}-\d{2}-\d{2}$/.test(f.elements.start.value) ? f.elements.start.value : today();
      state.season = { start, months: Number(f.elements.months.value) || 6 };
    }
    const titles = [...f.querySelectorAll('input[name=ms]')].map(i => i.value.trim());
    const [, id] = location.hash.slice(1).split('/');
    let g = location.hash.startsWith('#edit/') ? goalById(id) : null;
    if (!g) {
      if (state.goals.length >= MAX_GOALS) return toast('Five goals is the limit');
      g = { id: uid(), log: {}, milestones: [], created: today() }; state.goals.push(g);
    }
    Object.assign(g, { title, daily, why: f.elements.why.value.trim(), color: (f.elements.color && f.elements.color.value) || COLORS[0] });
    fitMilestones(g, S().months);
    g.milestones.forEach((m, i) => { m.title = titles[i] || ''; });
    save();
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    location.hash = `#goal/${g.id}`;
    toast('Saved');
  }
  if (f.id === 'review-form') {
    const ws = reviewWeek();
    state.reviews = state.reviews.filter(x => x.week !== ws).concat({ week: ws, date: today(), good: f.elements.good.value.trim(), blocked: f.elements.blocked.value.trim(), next: f.elements.next.value.trim() });
    save(); render(true); toast('Check-in saved');
  }
  if (f.id === 'season-form') {
    const start = f.elements.start.value, months = Number(f.elements.months.value);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return toast('Pick a start date');
    state.season = { start, months };
    state.goals.forEach(g => fitMilestones(g, months));
    save(); render(true); toast('Season updated');
  }
});

/* ---------------- backup ---------------- */
async function exportData() {
  state.lastExport = today(); save();
  const name = `grind-backup-${today()}.json`;
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const file = typeof File === 'function' ? new File([blob], name, { type: 'application/json' }) : null;
  if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Grind backup' }); render(true); return; }
    catch (err) { if (err.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  render(true); toast('Backup saved');
}
function importData(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const s = JSON.parse(reader.result);
      if (!s || !Array.isArray(s.goals)) throw new Error('not a backup');
      if (!confirm(`Replace what's on this phone with this backup (${plural(s.goals.length, 'goal')})?`)) return;
      state = migrate(s); save(); location.hash = '#today'; render(); toast('Backup restored');
    } catch (err) { toast("That file isn't a Grind backup"); }
  };
  reader.readAsText(file);
}

/* ---------------- boot ---------------- */
window.addEventListener('hashchange', () => { closeSheet(); render(); });
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; if (location.hash === '#settings') render(true); });
let shownDay = today();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && today() !== shownDay) { shownDay = today(); render(true); }
});
window.addEventListener('storage', e => { if (e.key === KEY) { state = load(); render(true); } });
render();
if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
window.__grind = { streaks, consistency, pace, addMonths, seasonEnd, get state() { return state; } };
})();
