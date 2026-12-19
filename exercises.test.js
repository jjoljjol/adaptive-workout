import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MUSCLES, EQUIPMENT, validateExercises } from './session-core.js';

const raw = readFileSync(new URL('./data/exercises.json', import.meta.url), 'utf8');
const doc = JSON.parse(raw);
const db = doc.exercises;

test('exercise DB is static JSON with 60-100 exercises', () => {
  assert.ok(Array.isArray(db));
  assert.ok(db.length >= 60 && db.length <= 100, `count=${db.length}`);
  assert.deepEqual(doc.muscles, [...MUSCLES]);
  assert.deepEqual(doc.equipment, [...EQUIPMENT]);
});

test('exercise DB passes schema, gear, prescription and substitution validation', () => {
  assert.deepEqual(validateExercises(db), []);
});

test('exercise ids and names are unique', () => {
  const ids = db.map((e) => e.id);
  const names = db.map((e) => e.name);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(new Set(names).size, names.length);
  for (const id of ids) assert.match(id, /^[a-z0-9]+(-[a-z0-9]+)*$/);
});

test('every muscle has gear-free bodyweight options and gear-based options', () => {
  for (const m of MUSCLES) {
    const list = db.filter((e) => e.muscle === m);
    assert.ok(list.filter((e) => e.gear.length === 0).length >= 2, `${m} needs bodyweight options`);
    assert.ok(list.filter((e) => e.gear.length > 0).length >= 4, `${m} needs gear options`);
  }
});

test('every muscle has at least two independent bodyweight candidates from its split primitive', async () => {
  const { SPLITS, candidatesForMuscle } = await import('./session-core.js');
  for (const day of Object.values(SPLITS)) {
    for (const m of day.muscles) {
      const list = candidatesForMuscle(m, [], db, [day.primaries[m]]);
      assert.ok(list.length >= 2, `${m} bodyweight candidates=${list.length}`);
      for (const ex of list) assert.deepEqual(ex.gear, []);
    }
  }
});

test('substitutions never reference unknown, self or other-muscle exercises', () => {
  const byId = new Map(db.map((e) => [e.id, e]));
  for (const ex of db) {
    for (const sub of ex.subs) {
      assert.ok(byId.has(sub), `${ex.id} -> ${sub}`);
      assert.notEqual(sub, ex.id);
      assert.equal(byId.get(sub).muscle, ex.muscle, `${ex.id} -> ${sub}`);
    }
  }
});

test('no duplicate exercises across muscles and all fields are finite', () => {
  const seen = new Set();
  for (const ex of db) {
    assert.ok(!seen.has(ex.id));
    seen.add(ex.id);
    for (const k of ['sets', 'reps', 'rest', 'spr']) {
      assert.ok(Number.isInteger(ex[k]) && ex[k] > 0, `${ex.id}.${k}`);
    }
  }
});
