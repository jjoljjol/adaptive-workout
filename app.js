import { BRAND, formatPageTitle } from './app-core.js';
import {
  EQUIPMENT, CONDITIONS, MUSCLES,
  normalizeState, buildSession, verifySession, validateExercises,
} from './session-core.js';
import {
  formatDate, createTracker, toggleSet, addSet, removeSet, resetTracker,
  canAddSet, setCaps, countSets,
  trackerProgress, finishWorkout, addLog, weeklySummary, exportData, importData, mergeLogs,
} from './tracker-core.js';

const STORE_STATE = 'adaptive-workout:state';
const STORE_LOGS = 'adaptive-workout:logs';

const CONDITION_TEXT = {
  fresh: 'Fresh: more sets, shorter rest, up to 8 exercises.',
  normal: 'Normal: standard sets and rest.',
  tired: 'Tired: fewer sets and reps, longer rest.',
  sore: 'Sore: light volume, long rest, fewer exercises. Sets are capped at 2 per exercise and 8 in total.',
};
const MUSCLE_TEXT = { chest: 'Chest', back: 'Back', legs: 'Legs', shoulders: 'Shoulders', arms: 'Arms', core: 'Core' };
const DAY_TEXT = { A: 'Day A · Push + Core', B: 'Day B · Pull + Core', C: 'Day C · Legs + Core' };
const WARNING_TEXT = {
  'all-day-muscles-excluded': 'Every muscle of this split day is marked to skip, so the plan switched to other muscle groups.',
  'rest-day': 'Every muscle group is marked to skip. Take a rest day and come back when you feel better.',
  'sore-set-growth-capped': 'Sore mode: sets were not increased to keep today light. Pick Normal or Fresh if you want more sets.',
  'sore-set-cap-reached': 'Sore mode cap reached: up to 2 sets per exercise and 8 sets in total. Pick Normal or Fresh if you want more sets.',
};

/** One phrasing for reps and hold seconds, shared by the session, progress, summary and log. */
function volumeText(reps, sec) {
  const parts = [];
  if (reps) parts.push(`${reps} reps`);
  if (sec) parts.push(`${sec} sec`);
  return parts.length ? parts.join(' · ') : '0 reps';
}

function prescriptionText(entry) {
  const work = entry.unit === 'sec'
    ? `${entry.reps * entry.spr} sec`
    : `${entry.reps} reps`;
  return `${entry.done.length} sets × ${work} · ${entry.restSec}s rest`;
}

function $(id) { return document.getElementById(id); }

function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = String(text);
  return node;
}

function fmtTime(sec) {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

function readJSON(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const value = JSON.parse(raw);
    return value == null ? fallback : value;
  } catch {
    return fallback;
  }
}

function writeJSON(key, value) {
  try { window.localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}

let db = [];
let logs = [];
let state = normalizeState({});
let session = null;
let tracker = null;
let timerId = null;
let timerEnd = 0;
let timerHideId = null;

/* ---------- builder chips ---------- */

function setPressed(container, attr, values) {
  for (const btn of container.querySelectorAll(`[${attr}]`)) {
    btn.setAttribute('aria-pressed', values.includes(btn.getAttribute(attr)) ? 'true' : 'false');
  }
}

function syncBuilder() {
  setPressed($('gear-chips'), 'data-gear', state.gear);
  setPressed($('minute-chips'), 'data-minutes', [String(state.minutes)]);
  setPressed($('condition-chips'), 'data-condition', [state.condition]);
  setPressed($('split-chips'), 'data-split', [state.splitDay]);
  for (const box of $('pain-chips').querySelectorAll('[data-pain]')) {
    box.checked = state.pain.includes(box.getAttribute('data-pain'));
    box.closest('.chip').classList.toggle('checked', box.checked);
  }
  $('minutes-custom').value = String(state.minutes);
  $('condition-hint').textContent = CONDITION_TEXT[state.condition];
  const nextDay = ['A', 'B', 'C'][logs.length % 3];
  $('split-hint').textContent = state.splitDay === 'auto'
    ? `Auto picks day ${nextDay} today (rotates with each saved workout).`
    : `${DAY_TEXT[state.splitDay]} selected manually.`;
}

function saveState() {
  writeJSON(STORE_STATE, {
    gear: state.gear, minutes: state.minutes, condition: state.condition,
    splitDay: state.splitDay, pain: state.pain,
  });
}

/** Every chip change saves, syncs the chips and rebuilds the session immediately. */
function applyBuilderChange() {
  saveState();
  syncBuilder();
  if (db.length) build();
}

/* ---------- events: builder ---------- */

$('gear-chips').addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-gear]');
  if (!btn) return;
  const g = btn.getAttribute('data-gear');
  const next = state.gear.includes(g) ? state.gear.filter((x) => x !== g) : [...state.gear, g];
  state = normalizeState({ ...state, gear: next });
  applyBuilderChange();
});

$('minute-chips').addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-minutes]');
  if (!btn) return;
  state = normalizeState({ ...state, minutes: Number(btn.getAttribute('data-minutes')) });
  applyBuilderChange();
});

$('minutes-custom').addEventListener('change', (ev) => {
  state = normalizeState({ ...state, minutes: ev.target.value });
  applyBuilderChange();
});

$('condition-chips').addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-condition]');
  if (!btn) return;
  state = normalizeState({ ...state, condition: btn.getAttribute('data-condition') });
  applyBuilderChange();
});

$('split-chips').addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-split]');
  if (!btn) return;
  state = normalizeState({ ...state, splitDay: btn.getAttribute('data-split') });
  applyBuilderChange();
});

$('pain-chips').addEventListener('change', () => {
  const pain = [];
  for (const box of $('pain-chips').querySelectorAll('[data-pain]')) {
    if (box.checked) pain.push(box.getAttribute('data-pain'));
  }
  state = normalizeState({ ...state, pain });
  applyBuilderChange();
});

/* ---------- session ---------- */

function stopTimer() {
  if (timerId !== null) { window.clearInterval(timerId); timerId = null; }
  if (timerHideId !== null) { window.clearTimeout(timerHideId); timerHideId = null; }
}

function hideRest() {
  stopTimer();
  $('rest-box').hidden = true;
}

function tickRest() {
  const left = Math.max(0, Math.ceil((timerEnd - Date.now()) / 1000));
  $('rest-label').textContent = 'Rest';
  $('rest-time').textContent = fmtTime(left);
  if (left <= 0) {
    stopTimer();
    $('rest-label').textContent = 'Rest complete — next set';
    timerHideId = window.setTimeout(() => { $('rest-box').hidden = true; timerHideId = null; }, 2500);
  }
}

function startRest(sec) {
  stopTimer();
  timerEnd = Date.now() + sec * 1000;
  $('rest-box').hidden = false;
  tickRest();
  if (timerEnd > Date.now()) timerId = window.setInterval(tickRest, 250);
}

$('rest-skip').addEventListener('click', hideRest);

function renderSession() {
  const section = $('session');
  if (!session || !tracker) { section.hidden = true; return; }
  section.hidden = false;
  $('finish-note').textContent = '';
  const note = $('session-note');
  const notes = (session.warnings || []).map((w) => WARNING_TEXT[w]).filter(Boolean);
  if (!session.restDay && state.pain.length && !notes.length) {
    notes.push(`Skipped today: ${state.pain.map((m) => MUSCLE_TEXT[m]).join(', ')}.`);
  }
  note.textContent = notes.join(' ');
  note.hidden = notes.length === 0;
  const capNote = $('set-cap-note');
  const caps = setCaps(tracker);
  const capReached = tracker.condition === 'sore' && (countSets(tracker) >= caps.total || tracker.entries.some((e) => e.done.length >= caps.perExercise));
  capNote.textContent = capReached ? WARNING_TEXT['sore-set-cap-reached'] : '';
  capNote.hidden = !capReached;

  if (session.restDay) {
    capNote.hidden = true;
    $('session-summary').textContent = 'Rest day: every muscle group is marked to skip.';
    $('exercise-list').replaceChildren();
    $('progress-bar').value = 0;
    $('progress-text').textContent = '0 / 0 sets';
    $('finish-btn').disabled = true;
    $('reset-btn').disabled = true;
    hideRest();
    return;
  }
  $('finish-btn').disabled = false;
  $('reset-btn').disabled = false;
  $('session-summary').textContent = `${DAY_TEXT[session.day]} · about ${fmtTime(session.totalSec)} of your ${session.minutes} min budget · ${session.condition} · ${session.exercises.length} exercises`;

  const list = $('exercise-list');
  list.replaceChildren();
  const progress = trackerProgress(tracker);
  tracker.entries.forEach((entry, idx) => {
    const info = progress.doneByEntry[idx];
    const li = make('li', `exercise${info.complete ? ' done' : ''}`);
    const head = make('div', 'exercise-head');
    head.append(make('h3', 'exercise-name', entry.name), make('span', 'tag', MUSCLE_TEXT[entry.muscle] || entry.muscle));
    li.append(head);

    const src = session.exercises[idx];
    if (src && src.swapped) {
      const swapName = (db.find((e) => e.id === src.swappedFrom) || {}).name || src.swappedFrom;
      li.append(make('p', 'swap', `Swapped in for ${swapName} (gear you do not have)`));
    }
    li.append(make('p', 'prescription', prescriptionText(entry)));

    const sets = make('div', 'sets');
    entry.done.forEach((done, setIdx) => {
      const label = make('label', `set-box${done ? ' checked' : ''}`);
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = done;
      box.dataset.entry = String(idx);
      box.dataset.set = String(setIdx);
      box.setAttribute('aria-label', `${entry.name} set ${setIdx + 1}`);
      label.append(box, document.createTextNode(`Set ${setIdx + 1}`));
      sets.append(label);
    });
    const minus = make('button', 'set-btn', '−');
    minus.type = 'button';
    minus.dataset.action = 'remove';
    minus.dataset.entry = String(idx);
    minus.setAttribute('aria-label', `Remove one set from ${entry.name}`);
    minus.disabled = entry.done.length <= 1;
    const plus = make('button', 'set-btn', '+');
    plus.type = 'button';
    plus.dataset.action = 'add';
    plus.dataset.entry = String(idx);
    plus.setAttribute('aria-label', `Add one set to ${entry.name}`);
    plus.disabled = !canAddSet(tracker, idx);
    sets.append(minus, plus);
    li.append(sets);
    list.append(li);
  });
  renderProgress();
}

function renderProgress() {
  const p = trackerProgress(tracker);
  $('progress-bar').value = Math.round(p.ratio * 100);
  $('progress-text').textContent = `${p.doneSets} / ${p.totalSets} sets · ${volumeText(p.doneReps, p.doneSec)}${p.allDone ? ' · all done' : ''}`;
}

$('exercise-list').addEventListener('change', (ev) => {
  const box = ev.target.closest('input[type=checkbox][data-entry]');
  if (!box || !tracker) return;
  const idx = Number(box.dataset.entry);
  const setIdx = Number(box.dataset.set);
  tracker = toggleSet(tracker, idx, setIdx);
  const entry = tracker.entries[idx];
  if (entry.done[setIdx]) startRest(entry.restSec);
  else hideRest();
  renderSession();
});

$('exercise-list').addEventListener('click', (ev) => {
  const btn = ev.target.closest('button[data-action]');
  if (!btn || !tracker) return;
  const idx = Number(btn.dataset.entry);
  if (btn.dataset.action === 'add') {
    if (!canAddSet(tracker, idx)) { renderSession(); return; }
    tracker = addSet(tracker, idx);
  } else if (btn.dataset.action === 'remove') tracker = removeSet(tracker, idx);
  renderSession();
});

$('reset-btn').addEventListener('click', () => {
  if (!tracker) return;
  tracker = resetTracker(tracker);
  hideRest();
  renderSession();
});

$('finish-btn').addEventListener('click', () => {
  if (!tracker || !session || session.restDay) return;
  const out = finishWorkout(tracker, { completedAt: new Date().toISOString() });
  tracker = out.tracker;
  logs = addLog(logs, out.log);
  writeJSON(STORE_LOGS, logs);
  hideRest();
  renderSession();
  renderHistory();
  syncBuilder();
  $('finish-note').textContent = out.log.completed
    ? `Saved: all ${out.log.doneSets} sets done. Next auto day is ${['A', 'B', 'C'][logs.length % 3]}.`
    : `Saved with ${out.log.doneSets} of ${out.log.totalSets} sets done. You can build again any time.`;
});

function build(rerender = true) {
  const err = $('builder-error');
  err.hidden = true;
  const full = normalizeState({ ...state, dayIndex: logs.length });
  const next = buildSession(full, db);
  const check = verifySession(next, full, db);
  if (!check.ok) {
    err.textContent = `Could not build a valid session (${check.errors[0]}). Try a different time budget.`;
    err.hidden = false;
    return;
  }
  session = next;
  tracker = createTracker(session, formatDate(new Date()));
  hideRest();
  if (rerender) renderSession();
}

$('build-btn').addEventListener('click', () => {
  build();
  if (session) $('session').scrollIntoView({ behavior: 'smooth', block: 'start' });
});

/* ---------- history, weekly summary, export / import ---------- */

function renderHistory() {
  const today = formatDate(new Date());
  const summary = weeklySummary(logs, today);
  $('weekly-summary').textContent = summary.workouts
    ? `Last 7 days: ${summary.workouts} workout${summary.workouts === 1 ? '' : 's'} on ${summary.activeDays} day${summary.activeDays === 1 ? '' : 's'} · ${summary.doneSets} sets · ${volumeText(summary.doneReps, summary.doneSec)}`
    : 'No workouts logged yet this week. Build a session and press Finish to save it.';

  const days = $('week-days');
  days.replaceChildren();
  for (const d of summary.days) {
    const li = make('li', d.workouts ? 'has-work' : '');
    li.append(make('span', 'wd', d.date.slice(5)), document.createTextNode(d.workouts ? `${d.doneSets} sets` : '–'));
    days.append(li);
  }

  const list = $('log-list');
  list.replaceChildren();
  const recent = logs.slice().sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 12);
  if (!recent.length) {
    list.append(make('li', '', 'No saved workouts yet.'));
    return;
  }
  for (const log of recent) {
    const names = (log.exercises || []).map((e) => e.name).slice(0, 3).join(', ');
    const extra = (log.exercises || []).length > 3 ? ', …' : '';
    const status = log.completed ? 'complete' : 'partial';
    list.append(make('li', '', `${log.date} · Day ${log.day} · ${log.condition} · ${log.doneSets}/${log.totalSets} sets (${status})${names ? ` · ${names}${extra}` : ''}`));
  }
}

$('export-btn').addEventListener('click', () => {
  const text = exportData({ logs, settings: state });
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `adaptive-workout-${formatDate(new Date())}.json`;
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  $('io-note').textContent = `Exported ${logs.length} log${logs.length === 1 ? '' : 's'} as JSON.`;
});

$('import-input').addEventListener('change', async (ev) => {
  const file = ev.target.files && ev.target.files[0];
  const note = $('io-note');
  if (!file) return;
  try {
    const text = await file.text();
    const res = importData(text);
    if (!res.ok) {
      note.textContent = `Import failed: ${res.errors.join(', ')}. Logs were not changed.`;
    } else {
      logs = mergeLogs(logs, res.logs);
      writeJSON(STORE_LOGS, logs);
      const imported = normalizeState({ ...state, ...res.settings, dayIndex: 0 });
      state = normalizeState({ ...state, gear: imported.gear, minutes: imported.minutes, condition: imported.condition, splitDay: imported.splitDay, pain: imported.pain });
      saveState();
      syncBuilder();
      if (db.length) build();
      renderHistory();
      note.textContent = `Imported ${res.logs.length} log${res.logs.length === 1 ? '' : 's'}.`;
    }
  } catch {
    note.textContent = 'Import failed: the file could not be read.';
  }
  ev.target.value = '';
});

/* ---------- start ---------- */

async function start() {
  document.title = formatPageTitle(document.body.dataset.appTitle || document.title);
  for (const el of document.querySelectorAll('[data-brand]')) el.textContent = BRAND;

  const savedLogs = readJSON(STORE_LOGS, []);
  logs = Array.isArray(savedLogs) ? savedLogs : [];
  state = normalizeState(readJSON(STORE_STATE, {}));
  syncBuilder();
  renderHistory();

  try {
    const res = await fetch('./data/exercises.json');
    if (!res.ok) throw new Error(`status ${res.status}`);
    const doc = await res.json();
    const list = doc && Array.isArray(doc.exercises) ? doc.exercises : [];
    const errors = validateExercises(list);
    if (errors.length) throw new Error(errors[0]);
    db = list;
  } catch (error) {
    $('builder-error').textContent = 'The exercise database could not be loaded. Reload the page or check your connection once to cache it.';
    $('builder-error').hidden = false;
    $('build-btn').disabled = true;
    return;
  }
  build(false);
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

start();
