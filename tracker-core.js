// Session tracker + local logs (pure, DOM-free). No network, no clock calls inside pure helpers.
import { SORE_MAX_SETS_PER_EXERCISE, SORE_MAX_TOTAL_SETS } from './session-core.js';
export { SORE_MAX_SETS_PER_EXERCISE, SORE_MAX_TOTAL_SETS };

export const LOG_APP = 'adaptive-workout';
export const MANUAL_MAX_SETS_PER_EXERCISE = 8;
export const LOG_VERSION = 1;
export const DAYS_WEEK = 7;

/** YYYY-MM-DD from a Date (local time). */
export function formatDate(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Shift a YYYY-MM-DD string by delta days. */
export function shiftDate(dateStr, delta) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + Number(delta || 0));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

/** Build a tracker from a generated session. */
export function createTracker(session, date) {
  if (!session || !Array.isArray(session.exercises)) throw new TypeError('session required');
  const entries = session.exercises.map((e) => ({
    id: e.id,
    name: e.name,
    muscle: e.muscle,
    unit: e.unit === 'sec' ? 'sec' : 'reps',
    reps: e.reps,
    restSec: e.restSec,
    spr: e.spr,
    sets: e.sets,
    plannedSets: e.sets,
    done: Array.from({ length: e.sets }, () => false),
  }));
  return {
    date: /^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) ? date : '1970-01-01',
    day: session.day,
    dayName: session.dayName || '',
    condition: session.condition || 'normal',
    minutes: session.minutes,
    entries,
    started: false,
    completed: false,
  };
}

function cloneTracker(tracker) {
  return {
    ...tracker,
    entries: tracker.entries.map((e) => ({ ...e, done: e.done.slice() })),
  };
}

function checkIndex(tracker, entryIdx, setIdx) {
  const entry = tracker && Array.isArray(tracker.entries) ? tracker.entries[entryIdx] : null;
  if (!entry) throw new RangeError(`no-entry:${entryIdx}`);
  if (!Number.isInteger(setIdx) || setIdx < 0 || setIdx >= entry.done.length) throw new RangeError(`no-set:${entryIdx}:${setIdx}`);
  return entry;
}

/** Toggle one set checkbox. Returns a new tracker. */
export function toggleSet(tracker, entryIdx, setIdx) {
  const entry = checkIndex(tracker, entryIdx, setIdx);
  const next = cloneTracker(tracker);
  next.entries[entryIdx].done[setIdx] = !entry.done[setIdx];
  next.started = true;
  next.completed = false;
  return next;
}

/** Set limits for a tracker: Sore mode caps each exercise at 2 sets and the whole session at 8 sets. */
export function setCaps(tracker) {
  if (tracker && tracker.condition === 'sore') {
    return { perExercise: SORE_MAX_SETS_PER_EXERCISE, total: SORE_MAX_TOTAL_SETS };
  }
  return { perExercise: MANUAL_MAX_SETS_PER_EXERCISE, total: Infinity };
}

/** Total number of sets across all entries (planned plus manually added). */
export function countSets(tracker) {
  if (!tracker || !Array.isArray(tracker.entries)) return 0;
  return tracker.entries.reduce((sum, entry) => sum + (Array.isArray(entry.done) ? entry.done.length : 0), 0);
}

/** True when one more set may be added to this entry without breaking the condition caps. */
export function canAddSet(tracker, entryIdx, maxSets = MANUAL_MAX_SETS_PER_EXERCISE) {
  if (!tracker || !Array.isArray(tracker.entries) || !tracker.entries[entryIdx]) return false;
  const entry = tracker.entries[entryIdx];
  const caps = setCaps(tracker);
  if (entry.done.length >= Math.min(maxSets, caps.perExercise)) return false;
  if (countSets(tracker) >= caps.total) return false;
  return true;
}

/** Add one set to an exercise (also adds an unchecked box). Capped by maxSets and the condition caps. */
export function addSet(tracker, entryIdx, maxSets = MANUAL_MAX_SETS_PER_EXERCISE) {
  if (!tracker || !Array.isArray(tracker.entries) || !tracker.entries[entryIdx]) throw new RangeError(`no-entry:${entryIdx}`);
  const next = cloneTracker(tracker);
  const entry = next.entries[entryIdx];
  if (!canAddSet(tracker, entryIdx, maxSets)) return next;
  entry.sets = entry.done.length + 1;
  entry.done.push(false);
  next.completed = false;
  return next;
}

/** Remove the last set of an exercise. Keeps at least one set. */
export function removeSet(tracker, entryIdx) {
  if (!tracker || !Array.isArray(tracker.entries) || !tracker.entries[entryIdx]) throw new RangeError(`no-entry:${entryIdx}`);
  const next = cloneTracker(tracker);
  const entry = next.entries[entryIdx];
  if (entry.done.length <= 1) return next;
  entry.done.pop();
  entry.sets = entry.done.length;
  next.completed = false;
  return next;
}

/** Reset every check mark of the session. */
export function resetTracker(tracker) {
  const next = cloneTracker(tracker);
  for (const entry of next.entries) entry.done = entry.done.map(() => false);
  next.started = false;
  next.completed = false;
  return next;
}

/** Progress: done sets, total sets (includes added sets), ratio and which entries are complete.
 * Timed holds (unit 'sec') count toward doneSec instead of doneReps. */
export function trackerProgress(tracker) {
  let doneSets = 0;
  let totalSets = 0;
  let doneReps = 0;
  let doneSec = 0;
  const doneByEntry = [];
  for (const entry of tracker && Array.isArray(tracker.entries) ? tracker.entries : []) {
    const total = entry.done.length;
    const done = entry.done.filter(Boolean).length;
    totalSets += total;
    doneSets += done;
    if (entry.unit === 'sec') doneSec += done * entry.reps * entry.spr;
    else doneReps += done * entry.reps;
    doneByEntry.push({ done, total, complete: total > 0 && done === total });
  }
  return {
    doneSets,
    totalSets,
    doneReps,
    doneSec,
    ratio: totalSets ? doneSets / totalSets : 0,
    allDone: totalSets > 0 && doneSets === totalSets,
    doneByEntry,
  };
}

/** Build a log entry from the tracker state. */
export function finishWorkout(tracker, { completedAt = '' } = {}) {
  const progress = trackerProgress(tracker);
  const exercises = tracker.entries.map((entry) => ({
    id: entry.id,
    name: entry.name,
    muscle: entry.muscle,
    unit: entry.unit === 'sec' ? 'sec' : 'reps',
    reps: entry.reps,
    plannedSets: entry.plannedSets,
    doneSets: entry.done.filter(Boolean).length,
    totalSets: entry.done.length,
  }));
  const log = {
    date: tracker.date,
    day: tracker.day,
    condition: tracker.condition,
    minutes: tracker.minutes,
    completed: progress.allDone,
    doneSets: progress.doneSets,
    totalSets: progress.totalSets,
    doneReps: progress.doneReps,
    doneSec: progress.doneSec,
    completedAt: String(completedAt || '').slice(0, 40),
    exercises,
  };
  const next = cloneTracker(tracker);
  next.completed = true;
  return { log, tracker: next };
}

/** Append a log entry. A new log with the same date+day replaces the older one. */
export function addLog(logs, log) {
  const list = Array.isArray(logs) ? logs.slice() : [];
  const idx = list.findIndex((l) => l && l.date === log.date && l.day === log.day);
  if (idx >= 0) list[idx] = log;
  else list.push(log);
  return list;
}

/** Remove one log by date + day. */
export function removeLog(logs, date, day) {
  return (Array.isArray(logs) ? logs : []).filter((l) => !(l && l.date === date && l.day === day));
}

/** Weekly summary over the 7 days ending on `today` (inclusive). */
export function weeklySummary(logs, today) {
  const end = /^\d{4}-\d{2}-\d{2}$/.test(String(today || '')) ? today : '1970-01-01';
  const start = shiftDate(end, -(DAYS_WEEK - 1));
  const inRange = (Array.isArray(logs) ? logs : []).filter((l) => l && l.date >= start && l.date <= end);
  const byDate = new Map();
  for (let i = 0; i < DAYS_WEEK; i += 1) {
    const date = shiftDate(start, i);
    byDate.set(date, { date, workouts: 0, doneSets: 0, doneReps: 0, doneSec: 0 });
  }
  let workouts = 0;
  let doneSets = 0;
  let doneReps = 0;
  let doneSec = 0;
  const days = new Set();
  for (const log of inRange) {
    const slot = byDate.get(log.date);
    if (!slot) continue;
    const sets = Number.isFinite(log.doneSets) ? log.doneSets : 0;
    const reps = Number.isFinite(log.doneReps) ? log.doneReps : 0;
    const sec = Number.isFinite(log.doneSec) ? log.doneSec : 0;
    slot.workouts += 1;
    slot.doneSets += sets;
    slot.doneReps += reps;
    slot.doneSec += sec;
    workouts += 1;
    doneSets += sets;
    doneReps += reps;
    doneSec += sec;
    if (sets > 0) days.add(log.date);
  }
  return {
    start,
    end,
    workouts,
    activeDays: days.size,
    doneSets,
    doneReps,
    doneSec,
    days: [...byDate.values()],
    allTime: (Array.isArray(logs) ? logs : []).length,
  };
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_VALUES = ['A', 'B', 'C'];

function cleanLog(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (!DATE_RE.test(String(raw.date || ''))) return null;
  if (!DAY_VALUES.includes(raw.day)) return null;
  const exercises = Array.isArray(raw.exercises)
    ? raw.exercises.filter((e) => e && typeof e.id === 'string').map((e) => ({
      id: e.id,
      name: String(e.name || e.id).slice(0, 80),
      muscle: String(e.muscle || '').slice(0, 20),
      unit: e.unit === 'sec' ? 'sec' : 'reps',
      reps: Math.max(0, Math.min(999, Number(e.reps) || 0)),
      plannedSets: Math.max(0, Math.min(99, Number(e.plannedSets) || 0)),
      doneSets: Math.max(0, Math.min(99, Number(e.doneSets) || 0)),
      totalSets: Math.max(0, Math.min(99, Number(e.totalSets) || 0)),
    }))
    : [];
  return {
    date: raw.date,
    day: raw.day,
    condition: ['fresh', 'normal', 'tired', 'sore'].includes(raw.condition) ? raw.condition : 'normal',
    minutes: Math.max(0, Math.min(999, Number(raw.minutes) || 0)),
    completed: Boolean(raw.completed),
    doneSets: Math.max(0, Math.min(9999, Number(raw.doneSets) || 0)),
    totalSets: Math.max(0, Math.min(9999, Number(raw.totalSets) || 0)),
    doneReps: Math.max(0, Math.min(99999, Number(raw.doneReps) || 0)),
    doneSec: Math.max(0, Math.min(99999, Number(raw.doneSec) || 0)),
    completedAt: String(raw.completedAt || '').slice(0, 40),
    exercises: exercises.slice(0, 60),
  };
}

/** Export logs + settings as a pretty JSON string. */
export function exportData({ logs = [], settings = {} } = {}) {
  const clean = (Array.isArray(logs) ? logs : []).map(cleanLog).filter(Boolean);
  return JSON.stringify({
    app: LOG_APP,
    version: LOG_VERSION,
    logs: clean,
    settings: settings && typeof settings === 'object' ? settings : {},
  }, null, 2);
}

/** Parse + validate an exported JSON string. Returns {ok, errors, logs, settings}. */
export function importData(text) {
  let data;
  try {
    data = JSON.parse(String(text || ''));
  } catch {
    return { ok: false, errors: ['invalid-json'], logs: [], settings: {} };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { ok: false, errors: ['not-an-object'], logs: [], settings: {} };
  const errors = [];
  if (data.app !== LOG_APP) errors.push('wrong-app');
  if (data.version !== LOG_VERSION) errors.push('wrong-version');
  if (!Array.isArray(data.logs)) errors.push('missing-logs');
  if (errors.length) return { ok: false, errors, logs: [], settings: {} };
  const cleaned = data.logs.map(cleanLog);
  const bad = cleaned.filter((l) => !l).length;
  if (bad) errors.push(`bad-logs:${bad}`);
  return {
    ok: errors.length === 0,
    errors,
    logs: cleaned.filter(Boolean),
    settings: data.settings && typeof data.settings === 'object' && !Array.isArray(data.settings) ? data.settings : {},
  };
}

/** Merge imported logs into existing logs (same date+day replaced). */
export function mergeLogs(existing, incoming) {
  let list = Array.isArray(existing) ? existing.slice() : [];
  for (const log of Array.isArray(incoming) ? incoming : []) {
    if (log) list = addLog(list, log);
  }
  return list;
}
