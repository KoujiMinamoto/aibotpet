/**
 * Caretaking state: the numbers the evolution gates read, plus the hidden
 * profile the LLM writes to.
 *
 * `vital` and `pp` are the cartridge's own currencies. `care` is ours — three
 * axes the model scores after each exchange, which then steer which branch a
 * multi-way evolution takes.
 */

export const CARE_AXES = ['gentle', 'discipline', 'energy'];

// Per-action effects. Vital is the main progression currency; PP accrues slower.
export const ACTIONS = {
  feed: { vital: 120, pp: 1, energy: 2, label: '喂食' },
  pet: { vital: 40, gentle: 3, label: '抚摸' },
  train: { vital: 80, pp: 3, discipline: 3, energy: 4, label: '训练' },
  clean: { vital: 30, discipline: 1, label: '清洁' },
  scold: { vital: -20, discipline: 5, gentle: -2, label: '斥责' },
  praise: { vital: 60, gentle: 4, energy: 1, label: '夸奖' },
};

// Vital bleeds away so an ignored pet stalls instead of coasting to Mega.
export const VITAL_DECAY_PER_HOUR = 150;
export const CARE_DECAY_PER_HOUR = 0.5;
export const MAX_VITAL = 9999;

export function newSave(cardSlug, now) {
  return {
    cardSlug,
    characterIndex: 0,
    hatchedAt: now,
    evolvedAt: now,
    lastTickAt: now,
    readySince: null,
    vital: 0,
    pp: 0,
    // Gates read these, and they reset on every evolution — a "8 battles, 70%
    // win rate" requirement is about how the pet did *at this stage*. Kept
    // lifetime they are either trivially met (battle counts) or permanently
    // unreachable (win ratio, which early losses pin below the threshold no
    // matter how many later wins pile up).
    battles: 0,
    wins: 0,
    totalBattles: 0,
    totalWins: 0,
    care: { gentle: 0, discipline: 0, energy: 0 },
    history: [],
    dex: [`${cardSlug}#0`],
  };
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

/** Apply one care action, in place. Unknown actions are ignored. */
export function applyAction(save, actionKey) {
  const a = ACTIONS[actionKey];
  if (!a) return null;
  save.vital = clamp(save.vital + (a.vital ?? 0), 0, MAX_VITAL);
  save.pp = Math.max(0, save.pp + (a.pp ?? 0));
  for (const axis of CARE_AXES) {
    if (a[axis]) save.care[axis] = clamp(save.care[axis] + a[axis], -100, 100);
  }
  return a;
}

/**
 * Fold in the hidden rubric the LLM emits after a chat turn.
 * Deltas are clamped so one weird response cannot swing the whole profile.
 */
export function applyRubric(save, rubric) {
  if (!rubric) return;
  for (const axis of CARE_AXES) {
    const d = clamp(Number(rubric[axis]) || 0, -5, 5);
    save.care[axis] = clamp(save.care[axis] + d, -100, 100);
  }
  // Talking to your pet is itself caretaking.
  save.vital = clamp(save.vital + 50, 0, MAX_VITAL);
}

/** Advance decay to `now`. Safe to call on every frame; it is time-based. */
export function tickDecay(save, now) {
  const hours = (now - save.lastTickAt) / 3600000;
  if (hours <= 0) return;
  save.vital = clamp(save.vital - VITAL_DECAY_PER_HOUR * hours, 0, MAX_VITAL);
  for (const axis of CARE_AXES) {
    const v = save.care[axis];
    const pull = Math.sign(v) * Math.min(Math.abs(v), CARE_DECAY_PER_HOUR * hours);
    save.care[axis] = v - pull;
  }
  save.lastTickAt = now;
}

/** Human-readable read on the caretaking profile, for the settings/dex screen. */
export function careProfile(care) {
  const { gentle, discipline, energy } = care;
  if (gentle < 5 && discipline < 5 && energy < 5) return '放养';
  if (Math.abs(gentle - discipline) <= 5) return '均衡';
  return gentle > discipline ? '温柔' : '严厉';
}
