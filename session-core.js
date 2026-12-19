// Adaptive session engine (pure, DOM-free). Deterministic: same state + DB -> same session.
// Pipeline: 3-day template -> gear / substitution mapping -> condition scaling -> time-budget greedy.

export const MUSCLES = Object.freeze(['chest', 'back', 'legs', 'shoulders', 'arms', 'core']);
export const EQUIPMENT = Object.freeze(['dumbbell', 'barbell', 'bench', 'machine', 'cable', 'band', 'kettlebell', 'pullup-bar']);
export const CONDITIONS = Object.freeze(['fresh', 'normal', 'tired', 'sore']);
export const SPLIT_ORDER = Object.freeze(['A', 'B', 'C']);

export const MIN_MINUTES = 10;
export const MAX_MINUTES = 90;
export const MAX_SETS_PER_EXERCISE = 6;
/** Safety cap: in Sore mode sets per exercise never go above this, and set growth is blocked. */
export const SORE_MAX_SETS_PER_EXERCISE = 2;
/** Safety cap for a whole Sore session (4 exercises x 2 sets = 8 sets, including manual set changes). */
export const SORE_MAX_TOTAL_SETS = 8;
/** Prescription unit: reps for count-based exercises, sec for timed holds. */
export const UNITS = Object.freeze(['reps', 'sec']);

/** 3-day split. Each day lists its planned muscles and the primary template exercise per muscle. */
export const SPLITS = Object.freeze({
  A: Object.freeze({
    name: 'Push + Core',
    focus: 'Chest, shoulders, arms and core',
    muscles: Object.freeze(['chest', 'shoulders', 'arms', 'core']),
    primaries: Object.freeze({
      chest: 'barbell-bench-press',
      shoulders: 'overhead-press',
      arms: 'cable-triceps-pushdown',
      core: 'plank',
    }),
  }),
  B: Object.freeze({
    name: 'Pull + Core',
    focus: 'Back, arms and core',
    muscles: Object.freeze(['back', 'arms', 'core']),
    primaries: Object.freeze({
      back: 'barbell-row',
      arms: 'dumbbell-curl',
      core: 'cable-crunch',
    }),
  }),
  C: Object.freeze({
    name: 'Legs + Core',
    focus: 'Legs and core',
    muscles: Object.freeze(['legs', 'core']),
    primaries: Object.freeze({
      legs: 'barbell-squat',
      core: 'plank',
    }),
  }),
});

/** Condition scaling: sets, reps, rest and max exercise count per condition. */
export const CONDITION_SCALE = Object.freeze({
  fresh: Object.freeze({ setsMul: 1.25, repsMul: 1.0, restMul: 0.9, maxExercises: 8 }),
  normal: Object.freeze({ setsMul: 1.0, repsMul: 1.0, restMul: 1.0, maxExercises: 6 }),
  tired: Object.freeze({ setsMul: 0.75, repsMul: 0.9, restMul: 1.15, maxExercises: 5 }),
  sore: Object.freeze({ setsMul: 0.5, repsMul: 0.8, restMul: 1.3, maxExercises: 4 }),
});

export const DEFAULT_STATE = Object.freeze({
  gear: Object.freeze([]),
  minutes: 40,
  condition: 'normal',
  splitDay: 'auto',
  pain: Object.freeze([]),
  dayIndex: 0,
});

function clampInt(value, lo, hi, fallback) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, n));
}

/** Clean any state-like object into a valid state. Never throws. */
export function normalizeState(state = {}) {
  const src = state && typeof state === 'object' ? state : {};
  const gear = Array.isArray(src.gear) ? [...new Set(src.gear.filter((g) => EQUIPMENT.includes(g)))] : [];
  const pain = Array.isArray(src.pain) ? [...new Set(src.pain.filter((m) => MUSCLES.includes(m)))] : [];
  const condition = CONDITIONS.includes(src.condition) ? src.condition : 'normal';
  const splitDay = SPLIT_ORDER.includes(src.splitDay) ? src.splitDay : 'auto';
  const minutes = clampInt(src.minutes == null ? DEFAULT_STATE.minutes : src.minutes, MIN_MINUTES, MAX_MINUTES, DEFAULT_STATE.minutes);
  let dayIndex = 0;
  if (Number.isInteger(Number(src.dayIndex))) dayIndex = ((Number(src.dayIndex) % 3) + 3) % 3;
  return { gear, minutes, condition, splitDay, pain, dayIndex };
}

/** Auto split rotation: dayIndex 0 -> A, 1 -> B, 2 -> C (wraps). */
export function autoSplitDay(dayIndex) {
  const n = Number.isInteger(Number(dayIndex)) ? Number(dayIndex) : 0;
  return SPLIT_ORDER[((n % 3) + 3) % 3];
}

export function resolveDay(state) {
  const st = normalizeState(state);
  return st.splitDay === 'auto' ? autoSplitDay(st.dayIndex) : st.splitDay;
}

/** Unit of an exercise: timed holds use 'sec', everything else uses 'reps'. */
export function exerciseUnit(ex) {
  return ex && ex.unit === 'sec' ? 'sec' : 'reps';
}

/** Scaled prescription for one exercise under a condition. */
export function scalePrescription(ex, condition = 'normal') {
  const scale = CONDITION_SCALE[condition] || CONDITION_SCALE.normal;
  const cap = condition === 'sore' ? SORE_MAX_SETS_PER_EXERCISE : MAX_SETS_PER_EXERCISE;
  const sets = Math.max(1, Math.min(cap, Math.round(ex.sets * scale.setsMul)));
  const reps = Math.max(1, Math.round(ex.reps * scale.repsMul));
  const restSec = Math.max(15, Math.round((ex.rest * scale.restMul) / 5) * 5);
  const workSec = reps * ex.spr;
  const unit = exerciseUnit(ex);
  return { sets, reps, unit, restSec, workSec };
}

/** Estimated seconds for one exercise: work + rest for every set (conservative, includes the last rest). */
export function exerciseTime(sets, workSec, restSec) {
  return sets * (workSec + restSec);
}

function gearAllowed(ex, gearSet) {
  return Array.isArray(ex.gear) && ex.gear.every((g) => gearSet.has(g));
}

/**
 * Candidate exercises for a muscle, best first.
 * Starts from the template primary and walks its `subs` map (breadth-first), keeping only exercises
 * whose gear the user has. Remaining allowed exercises of the same muscle are appended in DB order.
 */
export function candidatesForMuscle(muscle, gear, db, primaryIds = []) {
  const gearSet = new Set(gear);
  const byId = new Map(db.map((ex) => [ex.id, ex]));
  const out = [];
  const seen = new Set();
  const queue = [...primaryIds];
  while (queue.length) {
    const id = queue.shift();
    if (seen.has(id)) continue;
    seen.add(id);
    const ex = byId.get(id);
    if (!ex || ex.muscle !== muscle) continue;
    if (gearAllowed(ex, gearSet)) out.push(ex);
    if (Array.isArray(ex.subs)) for (const sub of ex.subs) if (!seen.has(sub)) queue.push(sub);
  }
  for (const ex of db) {
    if (ex.muscle !== muscle || seen.has(ex.id)) continue;
    seen.add(ex.id);
    if (gearAllowed(ex, gearSet)) out.push(ex);
  }
  return out;
}

class Builder {
  constructor(db, st) {
    this.db = db;
    this.st = st;
    this.gearSet = new Set(st.gear);
    this.scale = CONDITION_SCALE[st.condition] || CONDITION_SCALE.normal;
    this.plan = [];
    this.used = new Set();
    this.primaryByMuscle = {};
    this.order = [];
  }

  add(ex, muscle, primaryId) {
    const p = scalePrescription(ex, this.st.condition);
    const entry = {
      id: ex.id,
      name: ex.name,
      muscle: ex.muscle,
      gear: ex.gear.slice(),
      compound: Boolean(ex.compound),
      sets: p.sets,
      reps: p.reps,
      unit: p.unit,
      spr: ex.spr,
      restSec: p.restSec,
      workSec: p.workSec,
      timeSec: exerciseTime(p.sets, p.workSec, p.restSec),
      swappedFrom: primaryId && ex.id !== primaryId ? primaryId : null,
      swapped: Boolean(primaryId && ex.id !== primaryId),
    };
    this.plan.push(entry);
    this.used.add(ex.id);
    return entry;
  }

  recompute(entry) {
    entry.workSec = entry.reps * entry.spr;
    entry.timeSec = exerciseTime(entry.sets, entry.workSec, entry.restSec);
  }

  total() {
    return this.plan.reduce((sum, e) => sum + e.timeSec, 0);
  }

  trimToBudget(budgetSec) {
    let guard = 0;
    while (this.total() > budgetSec && guard < 500) {
      guard += 1;
      let pick = null;
      for (const e of this.plan) {
        if (e.sets <= 1) continue;
        if (!pick || e.timeSec > pick.timeSec) pick = e;
      }
      if (!pick) break;
      pick.sets -= 1;
      this.recompute(pick);
    }
  }

  growSets(budgetSec) {
    // Safety: Sore is a high-pain signal. Never grow sets in Sore mode; keep or reduce them.
    if (this.st.condition === 'sore') return;
    for (let pass = 0; pass < 40; pass += 1) {
      let changed = false;
      for (const e of this.plan) {
        if (e.sets >= MAX_SETS_PER_EXERCISE) continue;
        const nextSets = e.sets + 1;
        const nextTime = exerciseTime(nextSets, e.workSec, e.restSec);
        if (this.total() - e.timeSec + nextTime <= budgetSec) {
          e.sets = nextSets;
          e.timeSec = nextTime;
          changed = true;
        }
      }
      if (!changed) break;
    }
  }
}

/**
 * Build today's session from inputs and the exercise DB.
 * Guarantees: estimated time <= minutes*60; every allowed planned muscle has >= 1 exercise;
 * only exercises whose gear the user has; works with gear = [] (bodyweight only).
 */
export function buildSession(state, db) {
  const st = normalizeState(state);
  const day = resolveDay(st);
  const split = SPLITS[day];
  const budgetSec = st.minutes * 60;
  const warnings = [];
  const pool = Array.isArray(db) ? db : [];

  const plannedAll = split.muscles.slice();
  let musclesPlanned = plannedAll.filter((m) => !st.pain.includes(m));
  let fallback = false;
  if (musclesPlanned.length === 0) {
    const anyLeft = MUSCLES.filter((m) => !st.pain.includes(m));
    if (anyLeft.length === 0) {
      return {
        version: 1,
        day,
        dayName: split.name,
        focus: split.focus,
        minutes: st.minutes,
        budgetSec,
        totalSec: 0,
        condition: st.condition,
        gear: st.gear,
        pain: st.pain,
        restDay: true,
        fallback: false,
        musclesPlanned: [],
        musclesCovered: [],
        exercises: [],
        warnings: ['rest-day'],
      };
    }
    musclesPlanned = anyLeft.slice(0, 3);
    fallback = true;
    warnings.push('all-day-muscles-excluded');
  }
  if (st.pain.length) warnings.push('pain-exclusions-applied');

  const builder = new Builder(pool, st);
  const cands = {};
  const cursor = {};
  for (const m of musclesPlanned) {
    const primaryId = split.primaries[m];
    const list = candidatesForMuscle(m, st.gear, pool, primaryId ? [primaryId] : []);
    cands[m] = list;
    cursor[m] = 0;
    if (!list.length) {
      warnings.push(`no-exercise-for-${m}`);
      continue;
    }
    builder.primaryByMuscle[m] = primaryId || null;
    builder.add(list[0], m, primaryId || null);
    cursor[m] = 1;
  }

  const budget = budgetSec;
  builder.trimToBudget(budget);

  // Extras: round-robin one more exercise per planned muscle while the budget still fits.
  let guard = 0;
  let added = true;
  while (added && guard < 200) {
    added = false;
    guard += 1;
    if (builder.plan.length >= builder.scale.maxExercises) break;
    for (const m of musclesPlanned) {
      if (builder.plan.length >= builder.scale.maxExercises) break;
      const list = cands[m];
      let next = null;
      while (cursor[m] < list.length) {
        const ex = list[cursor[m]];
        cursor[m] += 1;
        if (!builder.used.has(ex.id) && gearAllowed(ex, builder.gearSet)) { next = ex; break; }
      }
      if (!next) continue;
      const p = scalePrescription(next, st.condition);
      const cost = exerciseTime(p.sets, p.workSec, p.restSec);
      if (builder.total() + cost > budget) continue;
      builder.add(next, m, null);
      added = true;
    }
  }

  builder.trimToBudget(budget);
  builder.growSets(budget);
  if (st.condition === 'sore') warnings.push('sore-set-growth-capped');

  // Final safety: if the plan still exceeds the budget, drop exercises from the end,
  // but never drop the only exercise of a planned muscle (coverage stays intact).
  let dropped = 0;
  let safety = 0;
  while (builder.total() > budget && builder.plan.length > 1 && safety < 100) {
    safety += 1;
    const counts = {};
    for (const e of builder.plan) counts[e.muscle] = (counts[e.muscle] || 0) + 1;
    let idx = -1;
    for (let i = builder.plan.length - 1; i >= 0; i -= 1) {
      if (counts[builder.plan[i].muscle] > 1) { idx = i; break; }
    }
    if (idx < 0) break;
    builder.plan.splice(idx, 1);
    dropped += 1;
  }
  if (dropped) warnings.push(`dropped-${dropped}-for-budget`);

  const totalSec = builder.total();
  const covered = [...new Set(builder.plan.map((e) => e.muscle))];
  return {
    version: 1,
    day,
    dayName: split.name,
    focus: split.focus,
    minutes: st.minutes,
    budgetSec,
    totalSec,
    condition: st.condition,
    gear: st.gear,
    pain: st.pain,
    restDay: false,
    fallback,
    musclesPlanned,
    musclesCovered: covered,
    exercises: builder.plan,
    warnings,
  };
}

/** Check a generated session against the inputs and DB. Returns {ok, errors}. */
export function verifySession(session, state, db) {
  const errors = [];
  const st = normalizeState(state);
  const budgetSec = st.minutes * 60;
  if (!session || typeof session !== 'object') return { ok: false, errors: ['not-a-session'] };
  const day = resolveDay(st);
  if (session.day !== day) errors.push(`wrong-day:${session.day}`);
  const exercises = Array.isArray(session.exercises) ? session.exercises : null;
  if (!exercises) return { ok: false, errors: errors.concat('missing-exercises') };
  if (session.restDay) {
    if (exercises.length) errors.push('rest-day-has-exercises');
    return { ok: exercises.length === 0 && errors.length === 0, errors };
  }
  const byId = new Map((Array.isArray(db) ? db : []).map((ex) => [ex.id, ex]));
  const gearSet = new Set(st.gear);
  const used = new Set();
  let sum = 0;
  let totalSets = 0;
  exercises.forEach((e, i) => {
    const tag = `e${i + 1}`;
    const ex = byId.get(e.id);
    if (!ex) { errors.push(`${tag}:unknown-exercise:${e.id}`); return; }
    if (used.has(e.id)) errors.push(`${tag}:duplicate:${e.id}`);
    used.add(e.id);
    if (e.muscle !== ex.muscle) errors.push(`${tag}:muscle-mismatch`);
    if (!Array.isArray(e.gear) || !e.gear.every((g) => gearSet.has(g))) errors.push(`${tag}:forbidden-gear:${e.id}`);
    if (!Number.isInteger(e.sets) || e.sets < 1 || e.sets > MAX_SETS_PER_EXERCISE) errors.push(`${tag}:bad-sets`);
    if (st.condition === 'sore' && e.sets > SORE_MAX_SETS_PER_EXERCISE) errors.push(`${tag}:sore-sets-over-cap`);
    if (e.unit !== exerciseUnit(ex)) errors.push(`${tag}:unit-mismatch`);
    if (!Number.isInteger(e.reps) || e.reps < 1) errors.push(`${tag}:bad-reps`);
    if (!Number.isInteger(e.restSec) || e.restSec < 15) errors.push(`${tag}:bad-rest`);
    const expectedTime = exerciseTime(e.sets, e.reps * ex.spr, e.restSec);
    if (e.timeSec !== expectedTime) errors.push(`${tag}:time-mismatch`);
    if (e.spr !== ex.spr) errors.push(`${tag}:spr-mismatch`);
    sum += Number.isFinite(e.timeSec) ? e.timeSec : 0;
    if (Number.isInteger(e.sets)) totalSets += e.sets;
  });
  if (st.condition === 'sore' && totalSets > SORE_MAX_TOTAL_SETS) errors.push(`sore-total-sets-over-cap:${totalSets}`);
  if (sum !== session.totalSec) errors.push(`total-mismatch:${sum}!=${session.totalSec}`);
  if (session.totalSec > budgetSec) errors.push(`over-budget:${session.totalSec}>${budgetSec}`);
  if (exercises.length === 0) errors.push('empty-session');
  const planned = Array.isArray(session.musclesPlanned) ? session.musclesPlanned : [];
  const covered = new Set(exercises.map((e) => e.muscle));
  for (const m of planned) {
    if (!covered.has(m)) errors.push(`muscle-not-covered:${m}`);
    if (st.pain.includes(m)) errors.push(`excluded-muscle-present:${m}`);
  }
  for (const e of exercises) {
    if (st.pain.includes(e.muscle)) errors.push(`excluded-muscle:${e.id}`);
  }
  if (session.minutes !== st.minutes) errors.push('minutes-mismatch');
  return { ok: errors.length === 0, errors };
}

/** Validate the exercise DB shape (used by tests and the loader). */
export function validateExercises(db) {
  const errors = [];
  if (!Array.isArray(db)) return ['db-not-array'];
  if (db.length < 60 || db.length > 100) errors.push(`count-out-of-range:${db.length}`);
  const ids = new Set();
  for (const ex of db) {
    if (!ex || typeof ex.id !== 'string' || !ex.id) { errors.push('bad-id'); continue; }
    if (ids.has(ex.id)) errors.push(`duplicate-id:${ex.id}`);
    ids.add(ex.id);
    if (!ex.name) errors.push(`${ex.id}:missing-name`);
    if (!MUSCLES.includes(ex.muscle)) errors.push(`${ex.id}:bad-muscle`);
    if (!Array.isArray(ex.gear) || !ex.gear.every((g) => EQUIPMENT.includes(g)) || new Set(ex.gear).size !== ex.gear.length) {
      errors.push(`${ex.id}:bad-gear`);
    }
    for (const key of ['sets', 'reps', 'rest', 'spr']) {
      if (!Number.isInteger(ex[key]) || ex[key] < 1) errors.push(`${ex.id}:bad-${key}`);
    }
    if (ex.unit !== undefined && !UNITS.includes(ex.unit)) errors.push(`${ex.id}:bad-unit`);
    if (!Array.isArray(ex.subs)) errors.push(`${ex.id}:bad-subs`);
  }
  const byId = new Map(db.filter((e) => e && e.id).map((e) => [e.id, e]));
  for (const ex of db) {
    if (!ex || !Array.isArray(ex.subs)) continue;
    for (const sub of ex.subs) {
      const target = byId.get(sub);
      if (!target) errors.push(`${ex.id}:sub-missing:${sub}`);
      else if (target.muscle !== ex.muscle) errors.push(`${ex.id}:sub-other-muscle:${sub}`);
      else if (sub === ex.id) errors.push(`${ex.id}:sub-self`);
    }
  }
  for (const m of MUSCLES) {
    if (!db.some((ex) => ex.muscle === m)) errors.push(`muscle-empty:${m}`);
    if (!db.some((ex) => ex.muscle === m && ex.gear.length === 0)) errors.push(`muscle-no-bodyweight:${m}`);
  }
  return errors;
}
