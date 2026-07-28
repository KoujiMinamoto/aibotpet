/**
 * Per-action reactions.
 *
 * Cartridges give each character 12 frames (idle1/2, walk1/2, run1/2, down,
 * attack, happy, sleep, angry, guard) and no dedicated eat/wash/scold art — so
 * each care action gets its own *rhythm* built from those frames plus a hop and
 * a glyph burst. Chewing reads differently from being scolded even though both
 * only have `happy` and `down` to work with.
 *
 * Baby stages ship only 5 of the 12 frames; Animator.playSequence drops steps it
 * cannot draw, so those actions degrade to a shorter version of the same beat.
 */

export const REACTIONS = {
  // Chewing: bite, swallow, bite, swallow, satisfied.
  feed: {
    steps: [
      { slot: 'happy', ms: 240 },
      { slot: 'idle1', ms: 150 },
      { slot: 'happy', ms: 240 },
      { slot: 'idle1', ms: 150 },
      { slot: 'happy', ms: 520 },
    ],
    effect: { glyphs: ['🍖', '✦'], count: 5, spread: 26, rise: 34, ms: 1100 },
  },

  // Contentment: a slow bob, nothing energetic.
  pet: {
    steps: [
      { slot: 'happy', ms: 420, dy: -1 },
      { slot: 'idle1', ms: 260 },
      { slot: 'happy', ms: 420, dy: -1 },
      { slot: 'idle2', ms: 320 },
    ],
    effect: { glyphs: ['♥'], count: 4, spread: 20, rise: 40, ms: 1400 },
  },

  // Excitement: fast flicker with two little hops.
  praise: {
    steps: [
      { slot: 'happy', ms: 170, dy: -4 },
      { slot: 'idle1', ms: 110 },
      { slot: 'happy', ms: 170, dy: -6 },
      { slot: 'idle1', ms: 110 },
      { slot: 'happy', ms: 480, dy: -2 },
    ],
    effect: { glyphs: ['✦', '♪', '★'], count: 7, spread: 34, rise: 46, ms: 1200 },
  },

  // Workout: sprint, strike, brace, catch breath.
  train: {
    steps: [
      { slot: 'run1', ms: 110, dx: 1 },
      { slot: 'run2', ms: 110, dx: -1 },
      { slot: 'run1', ms: 110, dx: 1 },
      { slot: 'run2', ms: 110, dx: -1 },
      { slot: 'attack', ms: 300, dx: 2 },
      { slot: 'guard', ms: 260 },
      { slot: 'idle1', ms: 340 },
    ],
    effect: { glyphs: ['💦'], count: 4, spread: 30, rise: 24, ms: 900 },
  },

  // Being scrubbed: braces, shakes off, braces again, then pleased.
  clean: {
    steps: [
      { slot: 'guard', ms: 260, dx: -2 },
      { slot: 'idle1', ms: 170, dx: 2 },
      { slot: 'guard', ms: 260, dx: -2 },
      { slot: 'idle1', ms: 170, dx: 2 },
      { slot: 'happy', ms: 440 },
    ],
    effect: { glyphs: ['○', '◌', '°'], count: 8, spread: 32, rise: 40, ms: 1300 },
  },

  // Told off: flinches, then sulks low for a while.
  scold: {
    steps: [
      { slot: 'angry', ms: 220 },
      { slot: 'down', ms: 900, dy: 2 },
      { slot: 'down', ms: 600, dy: 2 },
      { slot: 'idle1', ms: 400 },
    ],
    effect: { glyphs: ['💢', '…'], count: 3, spread: 18, rise: 20, ms: 1000 },
  },
};

/** Reaction for a chat reply, keyed by the emotion slot the model returned. */
export const CHAT_REACTIONS = {
  happy: { steps: [{ slot: 'happy', ms: 420, dy: -2 }, { slot: 'idle1', ms: 200 }, { slot: 'happy', ms: 520 }],
           effect: { glyphs: ['✦'], count: 4, spread: 26, rise: 36, ms: 1000 } },
  angry: { steps: [{ slot: 'angry', ms: 340, dx: 2 }, { slot: 'idle1', ms: 160 }, { slot: 'angry', ms: 420, dx: -2 }],
           effect: { glyphs: ['💢'], count: 3, spread: 20, rise: 22, ms: 900 } },
  sad:   { steps: [{ slot: 'down', ms: 900, dy: 2 }, { slot: 'idle1', ms: 400 }],
           effect: { glyphs: ['…'], count: 2, spread: 14, rise: 18, ms: 1000 } },
  sleep: { steps: [{ slot: 'sleep', ms: 1400 }, { slot: 'sleep', ms: 1400 }],
           effect: { glyphs: ['z', 'Z'], count: 3, spread: 16, rise: 40, ms: 2000 } },
  attack:{ steps: [{ slot: 'run1', ms: 110 }, { slot: 'attack', ms: 420, dx: 3 }, { slot: 'idle1', ms: 300 }],
           effect: { glyphs: ['✧'], count: 4, spread: 30, rise: 20, ms: 800 } },
  guard: { steps: [{ slot: 'guard', ms: 700 }, { slot: 'idle1', ms: 300 }], effect: null },
  idle:  { steps: [{ slot: 'idle1', ms: 400 }], effect: null },
};
