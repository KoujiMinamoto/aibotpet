/**
 * Evolution engine.
 *
 * Cartridge evolution edges carry the original Vital Bracelet gates (elapsed
 * minutes, vital value, PP, battle count, win ratio). We keep that structure but
 * compress the time axis — see TIME_DIVISOR — so a full chain is walkable in a
 * day rather than a week.
 *
 * When several edges qualify at once the branch is picked by how well the
 * player's caretaking profile matches the candidate's attribute, which is the
 * one place the LLM feeds back into progression.
 */

// Cartridge timers are authored for real-time play. Dividing by this lands the
// chain at roughly 5min / 15min / 1h / 2h / 4h per stage.
export const TIME_DIVISOR = 10;

// Attribute ids as stored on the cartridge.
export const ATTR = { NONE: 0, VIRUS: 1, DATA: 2, VACCINE: 3, FREE: 4 };

// Which caretaking axis pulls toward which attribute.
const ATTRIBUTE_AFFINITY = {
  [ATTR.VACCINE]: (care) => care.gentle,
  [ATTR.VIRUS]: (care) => care.discipline,
  [ATTR.DATA]: (care) => balance(care),
  [ATTR.FREE]: (care) => neglect(care),
  [ATTR.NONE]: () => 0,
};

function balance(care) {
  // Data rewards an even hand: high when gentle and discipline are close.
  const spread = Math.abs(care.gentle - care.discipline);
  return Math.max(care.gentle, care.discipline) - spread;
}

function neglect(care) {
  // Free rewards a hands-off owner — little of either, and low activity.
  return -(care.gentle + care.discipline + care.energy) / 3;
}

/** Milliseconds the pet has spent as its current character. */
export function ageMinutes(save, now) {
  return (now - save.evolvedAt) / 60000;
}

export function winRatio(save) {
  if (!save.battles) return 0;
  return Math.round((save.wins / save.battles) * 100);
}

/**
 * Does `save` satisfy every gate on this edge?
 * Returns { ok, missing: [{ key, need, have }] } so the UI can show progress.
 */
export function checkConditions(edge, save, now) {
  const c = edge.conditions || {};
  const missing = [];

  const checks = [
    ['minutes', (c.minutes ?? 0) / TIME_DIVISOR, ageMinutes(save, now)],
    ['vital', c.vital ?? 0, save.vital],
    ['pp', c.pp ?? 0, save.pp],
    ['battles', c.battles ?? 0, save.battles],
    ['win_ratio', c.win_ratio ?? 0, winRatio(save)],
  ];

  for (const [key, need, have] of checks) {
    if (need > 0 && have < need) missing.push({ key, need, have });
  }

  // Time-of-hour windows only exist on BEM cards.
  if (c.min_minute_of_hour != null || c.max_minute_of_hour != null) {
    const minute = new Date(now).getMinutes();
    const lo = c.min_minute_of_hour ?? 0;
    const hi = c.max_minute_of_hour ?? 59;
    if (minute < lo || minute > hi) {
      missing.push({ key: 'minute_of_hour', need: `${lo}-${hi}`, have: minute });
    }
  }

  return { ok: missing.length === 0, missing };
}

/** Every outgoing edge of the pet's current character, annotated with progress. */
export function candidates(card, save, now) {
  return card.evolutions
    .filter((e) => e.from === save.characterIndex)
    .map((edge) => ({
      edge,
      target: card.characters[edge.to],
      ...checkConditions(edge, save, now),
    }))
    .filter((c) => c.target);
}

// Once *some* edge qualifies, wait this share of the time already spent at the
// stage before committing. Without it the loosest edge always fires the instant
// it opens and the stricter, better-matching branches never get to compete — so
// caretaking style had almost no effect on the outcome.
export const DELIBERATION_RATIO = 0.2;

/**
 * Pick the branch to take, or null if none qualify yet.
 *
 * Mutates `save.readySince` to track the deliberation window. Ties break on
 * caretaking affinity, then on the stricter edge — an edge that demanded more
 * should win over a fallback the pet also happens to satisfy.
 */
// How close a not-yet-eligible branch must be before the pet is willing to hold
// out for it, and the longest it will hold out (as a multiple of stage age).
export const REACHABLE_THRESHOLD = 0.75;
export const MAX_HOLDOUT_RATIO = 1.0;

function affinityOf(target, care) {
  return (ATTRIBUTE_AFFINITY[target.attribute] ?? (() => 0))(care);
}

/** Fraction of every gate that is already satisfied, 0..1. */
function progress(candidate) {
  if (candidate.ok) return 1;
  const ratios = candidate.missing.map((m) =>
    typeof m.need === 'number' && m.need > 0 ? Math.min(1, m.have / m.need) : 0
  );
  return ratios.length ? Math.min(...ratios) : 1;
}

/**
 * Pick the branch to take, or null if none qualify yet.
 *
 * Mutates `save.readySince` to track the deliberation window. Ties break on
 * caretaking affinity, then on the stricter edge — an edge that demanded more
 * should win over a fallback the pet also happens to satisfy.
 */
export function chooseEvolution(card, save, now) {
  const all = candidates(card, save, now);
  const ready = all.filter((c) => c.ok);
  if (ready.length === 0) {
    save.readySince = null;
    return null;
  }

  if (save.readySince == null) {
    save.readySince = now;
    return null;
  }
  const waited = (now - save.readySince) / 60000;
  const stageAge = ageMinutes(save, now);
  if (waited < stageAge * DELIBERATION_RATIO) return null;

  const scored = ready
    .map((c) => ({ ...c, score: affinityOf(c.target, save.care) * 10 + strictness(c.edge) }))
    .sort((a, b) => b.score - a.score);
  const best = scored[0];

  // Hold out if a branch that suits the owner better is nearly within reach.
  // Without this the loosest edge wins by simply maturing first, and a devoted
  // owner still gets handed whichever form the cartridge gated most cheaply.
  if (waited < stageAge * MAX_HOLDOUT_RATIO) {
    const bestAffinity = affinityOf(best.target, save.care);
    const worthWaiting = all.some(
      (c) =>
        !c.ok &&
        affinityOf(c.target, save.care) > bestAffinity &&
        progress(c) >= REACHABLE_THRESHOLD
    );
    if (worthWaiting) return null;
  }

  return best;
}

function strictness(edge) {
  const c = edge.conditions || {};
  return (
    (c.vital ?? 0) / 1000 +
    (c.pp ?? 0) / 5 +
    (c.battles ?? 0) / 10 +
    (c.win_ratio ?? 0) / 20
  );
}

/** Apply an evolution to the save, in place, returning the new character. */
export function applyEvolution(save, choice, now) {
  save.history.push({
    characterIndex: save.characterIndex,
    leftAt: now,
    battles: save.battles,
    wins: save.wins,
  });
  save.characterIndex = choice.edge.to;
  save.evolvedAt = now;
  save.readySince = null;
  // Battle record is per-stage; see the note in care.js newSave().
  save.battles = 0;
  save.wins = 0;
  const key = `${save.cardSlug}#${choice.edge.to}`;
  if (!save.dex.includes(key)) save.dex.push(key);
  return choice.target;
}
