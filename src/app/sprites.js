/**
 * Sprite loading and animation.
 *
 * Cartridge frames come out of build_db at native resolution (64x56 for most
 * stages, 32x24 for babies) named by slot — see FRAME_SLOTS in tools/vbcard.py.
 * Animations are built from those slots and degrade gracefully: babies only ship
 * idle/walk/happy, so anything else falls back to idle rather than blanking.
 */

// slot sequences, with the frame duration in ms
const ANIMATIONS = {
  idle: { frames: ['idle1', 'idle2'], speed: 460, loop: true },
  walk: { frames: ['walk1', 'walk2'], speed: 200, loop: true },
  run: { frames: ['run1', 'run2'], speed: 130, loop: true },
  happy: { frames: ['happy', 'idle1'], speed: 300, loop: true },
  angry: { frames: ['angry', 'idle1'], speed: 260, loop: true },
  attack: { frames: ['attack', 'idle1'], speed: 220, loop: false },
  down: { frames: ['down'], speed: 700, loop: true },
  sleep: { frames: ['sleep'], speed: 900, loop: true },
  guard: { frames: ['guard'], speed: 500, loop: true },
};

function loadImage(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    // A missing frame should not stall the pet; the animator skips nulls.
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/** Preload every frame of one character. Returns slot -> HTMLImageElement. */
export async function loadFrames(api, spriteDir, frames) {
  const slots = Object.keys(frames);
  const urls = await Promise.all(slots.map((s) => api.spriteUrl(spriteDir, frames[s])));
  const images = await Promise.all(urls.map(loadImage));
  const out = {};
  slots.forEach((slot, i) => {
    if (images[i]) out[slot] = images[i];
  });
  return out;
}

export async function loadEgg(api, spriteDir, eggFrames) {
  const urls = await Promise.all(eggFrames.map((f) => api.spriteUrl(spriteDir, f)));
  return (await Promise.all(urls.map(loadImage))).filter(Boolean);
}

export class Animator {
  constructor() {
    this.frames = {};
    this.name = 'idle';
    this.index = 0;
    this.elapsed = 0;
    this.flip = false;
    this.onEnd = null;
    // A one-off sequence takes over until it finishes; see playSequence().
    this.sequence = null;
    this.offsetX = 0;
    this.offsetY = 0;
  }

  setFrames(frames) {
    this.frames = frames || {};
    this.index = 0;
    this.elapsed = 0;
    this.name = 'idle';
    this.sequence = null;
    this.offsetX = 0;
    this.offsetY = 0;
  }

  /**
   * Play an explicit list of steps — `{ slot, ms, dx, dy }` — instead of one of
   * the named animations. Steps whose slot the character lacks are dropped, so a
   * baby with five frames still gets a shortened version of the same beat rather
   * than nothing. `dx`/`dy` shift the sprite for hops and jitter.
   */
  playSequence(steps, onEnd) {
    const usable = steps.filter((s) => this.frames[s.slot]);
    if (!usable.length) {
      this.play('idle');
      onEnd?.();
      return false;
    }
    this.sequence = usable;
    this.index = 0;
    this.elapsed = 0;
    this.onEnd = onEnd ?? null;
    this._applyOffset();
    return true;
  }

  _applyOffset() {
    const step = this.sequence?.[this.index];
    this.offsetX = step?.dx ?? 0;
    this.offsetY = step?.dy ?? 0;
  }

  get busy() {
    return this.sequence !== null;
  }

  /** Slots present for the current character, so callers can feature-detect. */
  has(slot) {
    return Boolean(this.frames[slot]);
  }

  play(name, onEnd) {
    // A running sequence owns the sprite until it ends.
    if (this.sequence) return;
    const anim = ANIMATIONS[name];
    // Fall back when a stage simply has no such frame (babies lack most of them).
    const usable = anim && anim.frames.some((f) => this.frames[f]) ? name : 'idle';
    if (usable === this.name && !onEnd) return;
    this.name = usable;
    this.index = 0;
    this.elapsed = 0;
    this.onEnd = onEnd ?? null;
  }

  update(dt) {
    if (this.sequence) {
      this.elapsed += dt;
      const step = this.sequence[this.index];
      if (this.elapsed < (step?.ms ?? 200)) return;
      this.elapsed = 0;
      this.index += 1;
      if (this.index >= this.sequence.length) {
        this.sequence = null;
        this.index = 0;
        this.offsetX = 0;
        this.offsetY = 0;
        this.name = 'idle';
        const cb = this.onEnd;
        this.onEnd = null;
        cb?.();
      } else {
        this._applyOffset();
      }
      return;
    }

    const anim = ANIMATIONS[this.name] ?? ANIMATIONS.idle;
    this.elapsed += dt;
    if (this.elapsed < anim.speed) return;
    this.elapsed -= anim.speed;
    this.index += 1;
    if (this.index >= anim.frames.length) {
      if (anim.loop) {
        this.index = 0;
      } else {
        this.index = anim.frames.length - 1;
        const cb = this.onEnd;
        this.onEnd = null;
        if (cb) cb();
      }
    }
  }

  current() {
    if (this.sequence) {
      const step = this.sequence[Math.min(this.index, this.sequence.length - 1)];
      return this.frames[step.slot] ?? this.frames.idle1 ?? null;
    }
    const anim = ANIMATIONS[this.name] ?? ANIMATIONS.idle;
    for (let i = 0; i < anim.frames.length; i++) {
      // Walk forward from the current index so a hole in the sequence still draws.
      const slot = anim.frames[(this.index + i) % anim.frames.length];
      if (this.frames[slot]) return this.frames[slot];
    }
    return this.frames.idle1 ?? Object.values(this.frames)[0] ?? null;
  }

  /** Draw bottom-anchored at (x, groundY) so different heights share a floor. */
  render(ctx, x, groundY, scale) {
    const img = this.current();
    if (!img) return null;
    const w = img.width * scale;
    const h = img.height * scale;
    x += this.offsetX * scale;
    const drawY = groundY - h + this.offsetY * scale;
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    if (this.flip) {
      ctx.translate(x + w, drawY);
      ctx.scale(-1, 1);
      ctx.drawImage(img, 0, 0, w, h);
    } else {
      ctx.drawImage(img, x, drawY, w, h);
    }
    ctx.restore();
    return { x, y: drawY, w, h };
  }
}
