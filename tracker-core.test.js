import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildSession } from './session-core.js';
import {
  LOG_APP, LOG_VERSION, formatDate, shiftDate, createTracker, toggleSet, addSet, removeSet,
  resetTracker, trackerProgress, finishWorkout, addLog, removeLog, weeklySummary,
  exportData, importData, mergeLogs, canAddSet, setCaps, countSets,
  SORE_MAX_SETS_PER_EXERCISE, SORE_MAX_TOTAL_SETS,
} from './tracker-core.js';

const db = JSON.parse(readFileSync(new URL('./data/exercises.json', import.meta.url), 'utf8')).exercises;
const state = { gear: ['dumbbell', 'bench', 'band'], minutes: 40, condition: 'normal', splitDay: 'A', pain: [], dayIndex: 0 };
const session = buildSession(state, db);

test('formatDate and shiftDate handle month and year borders', () => {
  assert.equal(formatDate(new Date(2026, 11, 19)), '2026-12-19');
  assert.equal(formatDate('2026-01-05T12:00:00'), '2026-01-05');
  assert.equal(formatDate('not a date'), '');
  assert.equal(shiftDate('2026-12-31', 1), '2027-01-01');
  assert.equal(shiftDate('2026-03-01', -1), '2026-02-28');
  assert.equal(shiftDate('2024-03-01', -1), '2024-02-29');
  assert.equal(shiftDate('2026-01-01', -1), '2025-12-31');
  assert.equal(shiftDate('2026-12-19', 0), '2026-12-19');
});

test('createTracker mirrors the session sets, reps and rest', () => {
  const t = createTracker(session, '2026-12-19');
  assert.equal(t.entries.length, session.exercises.length);
  session.exercises.forEach((e, i) => {
    assert.equal(t.entries[i].id, e.id);
    assert.equal(t.entries[i].reps, e.reps);
    assert.equal(t.entries[i].unit, e.unit === 'sec' ? 'sec' : 'reps');
    assert.equal(t.entries[i].restSec, e.restSec);
    assert.equal(t.entries[i].sets, e.sets);
    assert.equal(t.entries[i].done.length, e.sets);
    assert.equal(t.entries[i].done.every((d) => d === false), true);
  });
  assert.equal(t.completed, false);
  assert.throws(() => createTracker(null, '2026-12-19'), TypeError);
  assert.equal(createTracker(session, 'bad').date, '1970-01-01');
});

test('toggleSet flips one checkbox, is immutable and updates progress', () => {
  const t0 = createTracker(session, '2026-12-19');
  const t1 = toggleSet(t0, 0, 0);
  assert.notEqual(t0, t1);
  assert.equal(t0.entries[0].done[0], false);
  assert.equal(t1.entries[0].done[0], true);
  assert.equal(t1.started, true);
  let p = trackerProgress(t1);
  assert.equal(p.doneSets, 1);
  assert.equal(p.ratio, 1 / p.totalSets);
  const t2 = toggleSet(t1, 0, 0);
  assert.equal(t2.entries[0].done[0], false);
  assert.equal(trackerProgress(t2).doneSets, 0);
  assert.throws(() => toggleSet(t0, 99, 0), RangeError);
  assert.throws(() => toggleSet(t0, 0, 99), RangeError);
});

test('addSet and removeSet change the number of sets but keep at least one', () => {
  const t0 = createTracker(session, '2026-12-19');
  const before = t0.entries[0].done.length;
  const t1 = addSet(t0, 0);
  assert.equal(t1.entries[0].done.length, before + 1);
  assert.equal(t1.entries[0].sets, before + 1);
  assert.equal(t1.entries[0].done.at(-1), false);
  assert.equal(t0.entries[0].done.length, before);
  const t2 = removeSet(t1, 0);
  assert.equal(t2.entries[0].done.length, before);
  let t3 = t0;
  for (let i = 0; i < 20; i += 1) t3 = removeSet(t3, 0);
  assert.equal(t3.entries[0].done.length, 1);
  let t4 = t0;
  for (let i = 0; i < 20; i += 1) t4 = addSet(t4, 0);
  assert.equal(t4.entries[0].done.length, 8);
  assert.throws(() => addSet(t0, 99), RangeError);
  assert.throws(() => removeSet(t0, 99), RangeError);
});

test('sore tracker caps repeated add-set at 2 per exercise and 8 in total', () => {
  const sore = buildSession({ ...state, minutes: 60, condition: 'sore' }, db);
  const t0 = createTracker(sore, '2026-12-19');
  assert.equal(t0.condition, 'sore');
  assert.deepEqual(setCaps(t0), { perExercise: SORE_MAX_SETS_PER_EXERCISE, total: SORE_MAX_TOTAL_SETS });
  assert.equal(SORE_MAX_SETS_PER_EXERCISE, 2);
  assert.equal(SORE_MAX_TOTAL_SETS, 8);
  let t = t0;
  for (let round = 0; round < 10; round += 1) {
    for (let i = 0; i < t.entries.length; i += 1) {
      const before = t.entries[i].done.length;
      const next = addSet(t, i);
      if (before >= 2) assert.equal(next.entries[i].done.length, before, 'sore exercise cap holds');
      t = next;
      assert.ok(t.entries[i].done.length <= SORE_MAX_SETS_PER_EXERCISE);
      assert.ok(countSets(t) <= SORE_MAX_TOTAL_SETS);
      if (countSets(t) >= SORE_MAX_TOTAL_SETS) assert.equal(canAddSet(t, i), false);
    }
  }
  assert.equal(t.entries.every((e) => e.done.length === 2), true);
  assert.equal(countSets(t), 8);
  assert.equal(t.entries.some((_, i) => canAddSet(t, i)), false);
  const removed = removeSet(t, 0);
  assert.equal(canAddSet(removed, 0), true, 'one set can be added back after removing a set');
  assert.equal(countSets(addSet(removed, 0)), 8);
});

test('non-sore conditions keep free manual set growth per exercise', () => {
  for (const condition of ['fresh', 'normal', 'tired']) {
    const s = buildSession({ ...state, minutes: 40, condition }, db);
    let t = createTracker(s, '2026-12-19');
    assert.deepEqual(setCaps(t), { perExercise: 8, total: Infinity });
    for (let i = 0; i < t.entries.length; i += 1) {
      for (let n = 0; n < 20; n += 1) t = addSet(t, i);
      assert.equal(t.entries[i].done.length, 8, `${condition} can grow each exercise to 8 sets`);
      assert.equal(canAddSet(t, i), false);
    }
    assert.equal(countSets(t), t.entries.length * 8, `${condition} has no session-wide cap`);
  }
});

test('progress reaches 100% and finishWorkout produces a full log', () => {
  let t = createTracker(session, '2026-12-19');
  for (let i = 0; i < t.entries.length; i += 1) {
    for (let j = 0; j < t.entries[i].done.length; j += 1) t = toggleSet(t, i, j);
  }
  const p = trackerProgress(t);
  assert.equal(p.ratio, 1);
  assert.equal(p.allDone, true);
  assert.equal(p.doneSets, p.totalSets);
  assert.ok(p.doneReps > 0);
  const { log, tracker } = finishWorkout(t, { completedAt: '2026-12-19T10:00:00.000Z' });
  assert.equal(log.date, '2026-12-19');
  assert.equal(log.day, 'A');
  assert.equal(log.completed, true);
  assert.equal(log.doneSets, p.totalSets);
  assert.equal(log.doneReps, p.doneReps);
  assert.equal(log.exercises.length, t.entries.length);
  assert.equal(tracker.completed, true);
  // Partial finish still logs, with completed = false
  let partial = createTracker(session, '2026-12-19');
  partial = toggleSet(partial, 0, 0);
  const out = finishWorkout(partial);
  assert.equal(out.log.completed, false);
  assert.equal(out.log.doneSets, 1);
  assert.ok(out.log.totalSets > 1);
});

test('timed holds count toward doneSec, not doneReps', () => {
  const t0 = createTracker(session, '2026-12-19');
  const idx = t0.entries.findIndex((e) => e.unit === 'sec');
  assert.ok(idx >= 0, 'session should include a timed hold');
  const entry = t0.entries[idx];
  const t1 = toggleSet(t0, idx, 0);
  const p = trackerProgress(t1);
  assert.equal(p.doneSec, entry.reps * entry.spr);
  assert.equal(p.doneReps, 0);
  const { log } = finishWorkout(t1);
  assert.equal(log.doneSec, entry.reps * entry.spr);
  assert.equal(log.doneReps, 0);
  assert.equal(log.exercises.find((e) => e.id === entry.id).unit, 'sec');
  for (const e of log.exercises.filter((x) => x.id !== entry.id)) assert.equal(e.unit, 'reps');
});

test('resetTracker clears all check marks', () => {
  let t = createTracker(session, '2026-12-19');
  t = toggleSet(t, 0, 0);
  t = resetTracker(t);
  assert.equal(trackerProgress(t).doneSets, 0);
  assert.equal(t.started, false);
  assert.equal(t.completed, false);
  assert.equal(t.entries[0].done.length, session.exercises[0].sets);
});

test('addLog replaces the same date+day and removeLog deletes it', () => {
  let t = createTracker(session, '2026-12-19');
  t = toggleSet(t, 0, 0);
  const log1 = finishWorkout(t).log;
  let logs = addLog([], log1);
  assert.equal(logs.length, 1);
  logs = addLog(logs, { ...log1, doneSets: 99 });
  assert.equal(logs.length, 1);
  assert.equal(logs[0].doneSets, 99);
  logs = addLog(logs, { ...log1, day: 'B' });
  assert.equal(logs.length, 2);
  assert.equal(addLog(null, log1).length, 1);
  logs = removeLog(logs, '2026-12-19', 'A');
  assert.equal(logs.length, 1);
  assert.equal(logs[0].day, 'B');
  assert.deepEqual(removeLog([], 'x', 'A'), []);
});

test('weeklySummary covers the 7 days ending today', () => {
  const mk = (date, doneSets, doneReps) => ({ date, day: 'A', condition: 'normal', minutes: 40, completed: true, doneSets, totalSets: doneSets, doneReps, exercises: [] });
  const logs = [
    mk('2026-12-12', 10, 100), // 8 days before today -> outside
    mk('2026-12-13', 12, 120), // first day of window
    mk('2026-12-16', 8, 80),
    mk('2026-12-19', 15, 150), // today
    mk('2026-12-20', 5, 50), // future -> outside
  ];
  const s = weeklySummary(logs, '2026-12-19');
  assert.equal(s.start, '2026-12-13');
  assert.equal(s.end, '2026-12-19');
  assert.equal(s.days.length, 7);
  assert.equal(s.workouts, 3);
  assert.equal(s.activeDays, 3);
  assert.equal(s.doneSets, 35);
  assert.equal(s.doneReps, 350);
  assert.equal(s.allTime, 5);
  assert.equal(s.days[0].date, '2026-12-13');
  assert.equal(s.days[6].date, '2026-12-19');
  assert.equal(s.days.find((d) => d.date === '2026-12-16').workouts, 1);
  assert.equal(s.doneSec, 0);
  const withHold = weeklySummary([{ date: '2026-12-19', doneSets: 2, doneReps: 10, doneSec: 60 }], '2026-12-19');
  assert.equal(withHold.doneReps, 10);
  assert.equal(withHold.doneSec, 60);
  assert.equal(withHold.days[6].doneSec, 60);
  const empty = weeklySummary([], '2026-12-19');
  assert.equal(empty.workouts, 0);
  assert.equal(empty.doneSets, 0);
  assert.equal(weeklySummary(null, 'bad').days.length, 7);
  // A non-finite entry never poisons totals
  const weird = weeklySummary([{ date: '2026-12-19', doneSets: 'x', doneReps: null }], '2026-12-19');
  assert.equal(weird.doneSets, 0);
});

test('exportData -> importData round trip, and import rejects bad payloads', () => {
  const log = { date: '2026-12-19', day: 'B', condition: 'tired', minutes: 20, completed: false, doneSets: 3, totalSets: 9, doneReps: 30, doneSec: 30, completedAt: '', exercises: [{ id: 'push-up', name: 'Push-up', muscle: 'chest', reps: 10, plannedSets: 3, doneSets: 1, totalSets: 3 }, { id: 'plank', name: 'Plank Hold', muscle: 'core', unit: 'sec', reps: 1, plannedSets: 2, doneSets: 1, totalSets: 2 }] };
  const text = exportData({ logs: [log], settings: { gear: ['dumbbell'], minutes: 40, condition: 'tired', splitDay: 'auto' } });
  const parsed = JSON.parse(text);
  assert.equal(parsed.app, LOG_APP);
  assert.equal(parsed.version, LOG_VERSION);
  assert.equal(parsed.logs.length, 1);
  const res = importData(text);
  assert.equal(res.ok, true);
  assert.deepEqual(res.errors, []);
  assert.equal(res.logs.length, 1);
  assert.equal(res.logs[0].day, 'B');
  assert.equal(res.logs[0].doneSec, 30);
  assert.equal(res.logs[0].exercises[0].unit, 'reps');
  assert.equal(res.logs[0].exercises[1].unit, 'sec');
  assert.deepEqual(res.settings.gear, ['dumbbell']);
  // Legacy logs without unit/doneSec default safely.
  const legacy = importData(JSON.stringify({ app: LOG_APP, version: LOG_VERSION, logs: [{ date: '2026-12-18', day: 'A', doneSets: 1, totalSets: 2, doneReps: 5, exercises: [{ id: 'push-up', name: 'Push-up', muscle: 'chest', reps: 5, plannedSets: 2, doneSets: 1, totalSets: 2 }] }] }));
  assert.equal(legacy.ok, true);
  assert.equal(legacy.logs[0].doneSec, 0);
  assert.equal(legacy.logs[0].exercises[0].unit, 'reps');

  assert.equal(importData('not json').ok, false);
  assert.deepEqual(importData('not json').errors, ['invalid-json']);
  assert.equal(importData('[]').ok, false);
  assert.equal(importData('{"app":"other","version":1,"logs":[]}').ok, false);
  const bad = importData(JSON.stringify({ app: LOG_APP, version: 99, logs: [] }));
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.includes('wrong-version'));
  const mixed = importData(JSON.stringify({ app: LOG_APP, version: LOG_VERSION, logs: [log, { date: 'nope', day: 'A' }, { date: '2026-12-18', day: 'Z' }] }));
  assert.equal(mixed.ok, false);
  assert.equal(mixed.logs.length, 1);
  assert.ok(mixed.errors.includes('bad-logs:2'));
});

test('mergeLogs combines imports and replaces duplicates', () => {
  const a = { date: '2026-12-18', day: 'A', doneSets: 1 };
  const b = { date: '2026-12-19', day: 'B', doneSets: 2 };
  const merged = mergeLogs([a], [b, { ...a, doneSets: 5 }]);
  assert.equal(merged.length, 2);
  assert.equal(merged.find((l) => l.date === '2026-12-18').doneSets, 5);
  assert.equal(mergeLogs(null, [a]).length, 1);
});
