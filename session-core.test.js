import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  MUSCLES, EQUIPMENT, CONDITIONS, SPLIT_ORDER, SPLITS, CONDITION_SCALE,
  normalizeState, autoSplitDay, resolveDay, scalePrescription, exerciseTime,
  candidatesForMuscle, buildSession, verifySession, MAX_SETS_PER_EXERCISE,
  MIN_MINUTES, MAX_MINUTES,
} from './session-core.js';

const db = JSON.parse(readFileSync(new URL('./data/exercises.json', import.meta.url), 'utf8')).exercises;
const byId = new Map(db.map((e) => [e.id, e]));

const GEAR_SETS = [
  [],
  ['dumbbell'],
  ['dumbbell', 'bench'],
  ['barbell', 'bench'],
  ['band'],
  ['kettlebell'],
  ['machine', 'cable'],
  ['pullup-bar'],
  ['dumbbell', 'barbell', 'bench', 'machine', 'cable', 'band', 'kettlebell', 'pullup-bar'],
];
const MINUTES = [20, 40, 60];
const SPLIT_DAYS = ['A', 'B', 'C', 'auto'];

function assertValid(session, state, label) {
  const res = verifySession(session, state, db);
  assert.deepEqual(res.errors, [], label);
  assert.equal(res.ok, true, label);
  const budget = normalizeState(state).minutes * 60;
  assert.ok(session.totalSec <= budget, `${label}: total ${session.totalSec} > budget ${budget}`);
  const st = normalizeState(state);
  const gear = new Set(st.gear);
  for (const e of session.exercises) {
    const ex = byId.get(e.id);
    assert.ok(ex, `${label}: unknown ${e.id}`);
    for (const g of ex.gear) assert.ok(gear.has(g), `${label}: forbidden gear ${g} on ${e.id}`);
    assert.ok(!st.pain.includes(ex.muscle), `${label}: excluded muscle ${ex.muscle}`);
  }
  if (!session.restDay) {
    assert.ok(session.exercises.length >= 1, `${label}: empty`);
    const covered = new Set(session.exercises.map((e) => e.muscle));
    for (const m of session.musclesPlanned) assert.ok(covered.has(m), `${label}: ${m} not covered`);
  }
}

test('matrix: 20/40/60 minutes x 4 conditions', () => {
  let count = 0;
  for (const minutes of MINUTES) {
    for (const condition of CONDITIONS) {
      for (const gear of GEAR_SETS) {
        for (const splitDay of SPLIT_DAYS) {
          for (const dayIndex of [0, 1, 2]) {
            const state = { gear, minutes, condition, splitDay, pain: [], dayIndex };
            const session = buildSession(state, db);
            const label = `${minutes}m/${condition}/gear=${gear.join('+') || 'none'}/${splitDay}#${dayIndex}`;
            assertValid(session, state, label);
            assert.equal(session.restDay, false, label);
            const day = resolveDay(state);
            for (const m of SPLITS[day].muscles) assert.ok(session.musclesCovered.includes(m), `${label}: ${m}`);
            assert.ok(session.exercises.length <= CONDITION_SCALE[condition].maxExercises, `${label}: too many exercises`);
            count += 1;
          }
        }
      }
    }
  }
  assert.equal(count, 3 * 4 * GEAR_SETS.length * 4 * 3);
});

test('bodyweight only (gear = []) still produces complete sessions for every split', () => {
  for (const minutes of MINUTES) {
    for (const condition of CONDITIONS) {
      for (const splitDay of SPLIT_ORDER) {
        const state = { gear: [], minutes, condition, splitDay, pain: [], dayIndex: 0 };
        const session = buildSession(state, db);
        assertValid(session, state, `bodyweight/${minutes}/${condition}/${splitDay}`);
        assert.ok(session.exercises.length >= SPLITS[splitDay].muscles.length);
        for (const e of session.exercises) assert.deepEqual(byId.get(e.id).gear, []);
      }
    }
  }
});

test('gear is never violated and substitutions map to allowed exercises', () => {
  for (const gear of GEAR_SETS) {
    for (const condition of CONDITIONS) {
      for (const splitDay of SPLIT_ORDER) {
        const state = { gear, minutes: 40, condition, splitDay, pain: [], dayIndex: 0 };
        const session = buildSession(state, db);
        assertValid(session, state, `gear=${gear.join('+') || 'none'}/${condition}/${splitDay}`);
        for (const e of session.exercises) {
          if (e.swapped) {
            assert.ok(e.swappedFrom, `${e.id} swapped flag without source`);
            assert.ok([...byId.keys()].includes(e.swappedFrom));
            assert.equal(byId.get(e.swappedFrom).muscle, e.muscle);
            assert.notEqual(e.swappedFrom, e.id);
          }
        }
      }
    }
  }
});

test('barbell bench tucked away: no barbell gear means bench press is replaced by an allowed chest exercise', () => {
  const state = { gear: ['dumbbell'], minutes: 60, condition: 'fresh', splitDay: 'A', pain: [], dayIndex: 0 };
  const session = buildSession(state, db);
  assertValid(session, state, 'dumbbell/A');
  const chest = session.exercises.find((e) => e.muscle === 'chest');
  assert.ok(chest);
  assert.notEqual(chest.id, 'barbell-bench-press');
  assert.ok(chest.swapped);
  assert.equal(chest.swappedFrom, 'barbell-bench-press');
  assert.equal(chest.id, 'push-up');
});

test('full gear keeps template primaries with no swap flags', () => {
  for (const day of SPLIT_ORDER) {
    const state = { gear: [...EQUIPMENT], minutes: 60, condition: 'normal', splitDay: day, pain: [], dayIndex: 0 };
    const session = buildSession(state, db);
    for (const e of session.exercises) {
      assert.equal(e.swapped, false, `${day}/${e.id}`);
      assert.equal(e.swappedFrom, null);
    }
    for (const m of SPLITS[day].muscles) {
      const ex = session.exercises.find((e) => e.muscle === m);
      assert.equal(ex.id, SPLITS[day].primaries[m], `${day}/${m}`);
    }
  }
});

test('deterministic: same input yields identical session', () => {
  for (const splitDay of SPLIT_DAYS) {
    const state = { gear: ['dumbbell', 'band'], minutes: 40, condition: 'tired', splitDay, pain: ['core'], dayIndex: 1 };
    const a = buildSession(state, db);
    const b = buildSession(JSON.parse(JSON.stringify(state)), db);
    assert.deepEqual(a, b);
  }
});

test('60 minutes plans more work than 20 minutes', () => {
  for (const condition of CONDITIONS) {
    for (const splitDay of SPLIT_ORDER) {
      const base = { gear: ['dumbbell', 'bench', 'band'], condition, splitDay, pain: [], dayIndex: 0 };
      const short = buildSession({ ...base, minutes: 20 }, db);
      const long = buildSession({ ...base, minutes: 60 }, db);
      assert.ok(long.totalSec > short.totalSec, `${condition}/${splitDay}`);
      assert.ok(long.totalSec <= 3600);
      assert.ok(short.totalSec <= 1200);
    }
  }
});

test('condition scaling: fresh > normal > tired > sore in volume', () => {
  const volume = (session) => session.exercises.reduce((s, e) => s + e.sets * e.reps, 0);
  for (const splitDay of SPLIT_ORDER) {
    const mk = (condition) => buildSession({ gear: ['dumbbell', 'barbell', 'bench', 'cable'], minutes: 40, condition, splitDay, pain: [], dayIndex: 0 }, db);
    assert.ok(volume(mk('fresh')) > volume(mk('normal')), `${splitDay} fresh>normal`);
    assert.ok(volume(mk('normal')) > volume(mk('tired')), `${splitDay} normal>tired`);
    assert.ok(volume(mk('tired')) > volume(mk('sore')), `${splitDay} tired>sore`);
  }
});

test('scalePrescription matches CONDITION_SCALE and stays clamped', () => {
  const ex = byId.get('barbell-bench-press');
  for (const condition of CONDITIONS) {
    const p = scalePrescription(ex, condition);
    const sc = CONDITION_SCALE[condition];
    assert.ok(p.sets >= 1 && p.sets <= MAX_SETS_PER_EXERCISE);
    assert.equal(p.sets, Math.max(1, Math.min(MAX_SETS_PER_EXERCISE, Math.round(ex.sets * sc.setsMul))));
    assert.equal(p.reps, Math.max(1, Math.round(ex.reps * sc.repsMul)));
    assert.equal(p.restSec % 5, 0);
    assert.ok(p.restSec >= 15);
    assert.equal(p.workSec, p.reps * ex.spr);
    assert.equal(exerciseTime(p.sets, p.workSec, p.restSec), p.sets * (p.workSec + p.restSec));
  }
  const hold = byId.get('plank');
  const sore = scalePrescription(hold, 'sore');
  assert.ok(sore.reps >= 1 && sore.sets >= 1);
});

test('pain exclusions remove muscles from the plan and never appear in the session', () => {
  for (const splitDay of SPLIT_ORDER) {
    for (const m of SPLITS[splitDay].muscles) {
      const state = { gear: ['dumbbell', 'bench', 'band'], minutes: 40, condition: 'normal', splitDay, pain: [m], dayIndex: 0 };
      const session = buildSession(state, db);
      assertValid(session, state, `pain=${m}/${splitDay}`);
      assert.ok(!session.musclesPlanned.includes(m));
      assert.ok(!session.musclesCovered.includes(m));
      assert.ok(session.exercises.length > 0);
    }
  }
});

test('all muscles excluded yields a rest day; all split muscles excluded falls back up to 3 other muscles', () => {
  const rest = buildSession({ gear: ['dumbbell'], minutes: 40, condition: 'normal', splitDay: 'A', pain: [...MUSCLES], dayIndex: 0 }, db);
  assert.equal(rest.restDay, true);
  assert.deepEqual(rest.exercises, []);
  assert.equal(rest.totalSec, 0);
  assert.ok(rest.warnings.includes('rest-day'));
  assertValid(rest, { gear: ['dumbbell'], minutes: 40, condition: 'normal', splitDay: 'A', pain: [...MUSCLES], dayIndex: 0 }, 'rest');
  for (const splitDay of SPLIT_ORDER) {
    for (const gear of [[], ['dumbbell', 'bench']]) {
      const state = { gear, minutes: 40, condition: 'normal', splitDay, pain: [...SPLITS[splitDay].muscles], dayIndex: 0 };
      const session = buildSession(state, db);
      assert.equal(session.restDay, false);
      assert.equal(session.fallback, true);
      assert.ok(session.musclesPlanned.length >= 1 && session.musclesPlanned.length <= 3);
      assertValid(session, state, `fallback/${splitDay}/${gear.join('+') || 'none'}`);
    }
  }
});

test('minutes are clamped to 10..90 and odd inputs are normalised', () => {
  assert.equal(normalizeState({ minutes: 5 }).minutes, MIN_MINUTES);
  assert.equal(normalizeState({ minutes: 500 }).minutes, MAX_MINUTES);
  assert.equal(normalizeState({ minutes: 'abc' }).minutes, 40);
  assert.equal(normalizeState({ gear: ['dumbbell', 'dumbbell', 'spaceship'] }).gear.join(','), 'dumbbell');
  assert.equal(normalizeState({ condition: 'dead' }).condition, 'normal');
  assert.equal(normalizeState({ splitDay: 'Z' }).splitDay, 'auto');
  assert.deepEqual(normalizeState({ pain: ['core', 'core', 'x'] }).pain, ['core']);
  for (const minutes of [1, 9, 10, 90, 91, 999]) {
    const state = { gear: [], minutes, condition: 'fresh', splitDay: 'auto', pain: [], dayIndex: 0 };
    const session = buildSession(state, db);
    assertValid(session, state, `minutes=${minutes}`);
  }
  assert.equal(normalizeState({}).minutes, 40);
  assert.equal(normalizeState(null).condition, 'normal');
});

test('auto split rotates A -> B -> C by dayIndex and wraps', () => {
  assert.equal(autoSplitDay(0), 'A');
  assert.equal(autoSplitDay(1), 'B');
  assert.equal(autoSplitDay(2), 'C');
  assert.equal(autoSplitDay(3), 'A');
  assert.equal(autoSplitDay(5), 'C');
  assert.equal(resolveDay({ splitDay: 'auto', dayIndex: 1 }), 'B');
  assert.equal(resolveDay({ splitDay: 'C', dayIndex: 0 }), 'C');
});

test('candidatesForMuscle prefers primaries and follows substitutions', () => {
  const withBar = candidatesForMuscle('chest', ['barbell', 'bench', 'dumbbell', 'band'], db, ['barbell-bench-press']);
  assert.equal(withBar[0].id, 'barbell-bench-press');
  assert.ok(withBar.some((e) => e.id === 'dumbbell-bench-press'));
  const noGear = candidatesForMuscle('chest', [], db, ['barbell-bench-press']);
  assert.ok(noGear.length >= 2);
  for (const ex of noGear) assert.deepEqual(ex.gear, []);
  const back = candidatesForMuscle('back', [], db, ['barbell-row']);
  assert.ok(back.some((e) => e.id === 'superman'));
});

test('adds sets to fit the budget: a 60 minute session uses at least 70% of the budget', () => {
  let checked = 0;
  for (const condition of CONDITIONS) {
    for (const splitDay of SPLIT_ORDER) {
      for (const gear of [[], ['dumbbell', 'bench', 'band'], [...EQUIPMENT]]) {
        const state = { gear, minutes: 60, condition: 'sore', splitDay, pain: [], dayIndex: 0 };
        const session = buildSession(state, db);
        assertValid(session, state, `util/${splitDay}/${gear.length}`);
        if (condition === 'sore' && gear.length === 8) {
          assert.ok(session.totalSec >= 0.7 * 3600, `sore/all-gear/${splitDay}: ${session.totalSec}`);
        }
        checked += 1;
      }
    }
  }
  assert.equal(checked, 4 * 3 * 3);
});
