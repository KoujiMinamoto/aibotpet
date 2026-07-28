/**
 * Simplified auto-battle.
 *
 * Battles exist so the cartridges' 对战次数 / 胜率 evolution gates stay
 * meaningful. Resolution is BP-driven with the attribute restraint triangle
 * applied as a multiplier, plus a small random swing so a slight underdog can
 * still win.
 */

import { ATTR } from './evolution.js';

// 疫苗 > 病毒 > 数据 > 疫苗. Free and None sit outside the triangle.
const BEATS = { [ATTR.VACCINE]: ATTR.VIRUS, [ATTR.VIRUS]: ATTR.DATA, [ATTR.DATA]: ATTR.VACCINE };

export const RESTRAINT_BONUS = 0.25;
export const LUCK_SWING = 0.2;

export function attributeMultiplier(mine, theirs) {
  if (BEATS[mine] === theirs) return 1 + RESTRAINT_BONUS;
  if (BEATS[theirs] === mine) return 1 - RESTRAINT_BONUS;
  return 1;
}

/**
 * Resolve one battle. `rng` is injectable so tests and replays are deterministic.
 * Returns a log the UI can play back line by line.
 */
export function resolveBattle(mine, theirs, rng = Math.random) {
  const myMult = attributeMultiplier(mine.attribute, theirs.attribute);
  const theirMult = attributeMultiplier(theirs.attribute, mine.attribute);

  // `power` is the cross-card-normalised stat; see build_db.normalized_power.
  const myBase = mine.power ?? mine.dp;
  const theirBase = theirs.power ?? theirs.dp;
  const myPower = myBase * myMult * (1 - LUCK_SWING / 2 + rng() * LUCK_SWING);
  const theirPower = theirBase * theirMult * (1 - LUCK_SWING / 2 + rng() * LUCK_SWING);

  const won = myPower >= theirPower;
  const margin = Math.abs(myPower - theirPower) / Math.max(myPower, theirPower);

  return {
    won,
    myPower: Math.round(myPower),
    theirPower: Math.round(theirPower),
    restraint: myMult > 1 ? 'advantage' : myMult < 1 ? 'disadvantage' : 'none',
    // A near-run thing reads better in the UI than a bare win/lose.
    decisive: margin > 0.3,
  };
}

/** Record the outcome on the save, in place. */
export function recordBattle(save, result) {
  save.battles += 1;
  save.totalBattles = (save.totalBattles ?? 0) + 1;
  if (result.won) {
    save.wins += 1;
    save.totalWins = (save.totalWins ?? 0) + 1;
    save.pp += 2;
    save.vital = Math.min(9999, save.vital + 100);
  } else {
    save.vital = Math.max(0, save.vital - 50);
  }
}

/**
 * Pick an opponent of comparable footing.
 *
 * Several evolution edges gate on win ratio, and a pet that evolved into a weak
 * form for its stage (Algomon is dp 15 among dp 20-25 peers on the Agumon card)
 * can never clear a 50-70% gate against random same-stage foes — it soft-locks.
 * So the pool is filtered to opponents the pet can plausibly beat, and when the
 * pet has stalled the ceiling drops until it is facing the weakest foes around.
 *
 * Callers should pass a pool of the same cartridge kind: DIM power runs 3000-8000
 * after normalisation while BEM starts at 3900, so a DIM rookie thrown at BEM
 * opponents loses essentially every fight.
 */
export function pickOpponent(pool, mine, rng = Math.random, handicap = 0) {
  if (!pool.length) return null;
  const myStage = typeof mine === 'object' ? mine.stage : mine;
  const myAttr = typeof mine === 'object' ? mine.attribute : ATTR.NONE;
  const myPower = typeof mine === 'object' ? (mine.power ?? mine.dp) : Infinity;

  // Rank by how hard a foe actually hits *this* pet, not by raw power. Ranking on
  // raw power alone kept handing back one fixed weakest foe that happened to
  // counter the pet's attribute — a permanent 0% matchup it could never escape.
  const threat = (c) =>
    (c.power ?? c.dp) * attributeMultiplier(c.attribute, myAttr);

  const sameStage = pool.filter((c) => c.stage === myStage);
  const from = sameStage.length ? sameStage : pool;

  // Handicap lowers the ceiling: the longer the pet is stuck behind a win-ratio
  // gate, the weaker the opponents it is offered.
  const ceiling = myPower * Math.max(0.5, 1.1 - handicap);
  const fair = from.filter((c) => threat(c) <= ceiling);
  if (fair.length) return fair[Math.floor(rng() * fair.length)];

  // Nothing that easy exists. Draw from the least threatening few rather than a
  // single fixed foe, so one bad matchup cannot lock the pet out forever.
  const ranked = [...from].sort((a, b) => threat(a) - threat(b));
  const easiest = ranked.slice(0, Math.max(1, Math.ceil(ranked.length * 0.1)));
  return easiest[Math.floor(rng() * easiest.length)];
}

/**
 * How much easier the next opponent should be, given how long the pet has been
 * stuck. Grows once it has clearly overstayed the stage, so a bad branch costs
 * time rather than ending the run.
 */
export function stallHandicap(minutesAtStage, expectedMinutes) {
  if (!expectedMinutes || minutesAtStage <= expectedMinutes * 2) return 0;
  return Math.min(1.5, (minutesAtStage / expectedMinutes - 2) * 0.25);
}
