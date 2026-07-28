/**
 * Glyph particles drawn on the pet canvas.
 *
 * The cartridges have no hearts/sweat/bubble art — only the 12 character frames
 * and the shared battle chrome — so the little emotive flourishes are drawn as
 * text. That also keeps them identical across DIM and BEM cards, which do not
 * carry the same spare sprites.
 */

export class Effects {
  constructor() {
    this.particles = [];
  }

  /** Spawn a burst above (x, y). `spec` comes from actions.js. */
  burst(spec, x, y) {
    if (!spec) return;
    const { glyphs, count = 4, spread = 24, rise = 36, ms = 1100 } = spec;
    for (let i = 0; i < count; i++) {
      this.particles.push({
        glyph: glyphs[i % glyphs.length],
        x: x + (Math.random() - 0.5) * spread,
        y,
        // Stagger so they trickle rather than appearing as one clump.
        delay: i * (ms / (count * 2.5)),
        life: 0,
        ms,
        rise: rise * (0.75 + Math.random() * 0.5),
        drift: (Math.random() - 0.5) * 14,
        size: 13 + Math.random() * 5,
      });
    }
  }

  update(dt) {
    for (const p of this.particles) p.life += dt;
    this.particles = this.particles.filter((p) => p.life < p.delay + p.ms);
  }

  render(ctx) {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const p of this.particles) {
      const t = (p.life - p.delay) / p.ms;
      if (t < 0) continue;
      // Ease out as it rises, then fade over the last third.
      const eased = 1 - (1 - t) * (1 - t);
      ctx.globalAlpha = t > 0.66 ? Math.max(0, 1 - (t - 0.66) / 0.34) : 1;
      ctx.font = `${p.size}px -apple-system, "PingFang SC", sans-serif`;
      ctx.fillStyle = '#fff';
      ctx.shadowColor = 'rgba(0,0,0,0.55)';
      ctx.shadowBlur = 4;
      ctx.fillText(p.glyph, p.x + p.drift * eased, p.y - p.rise * eased);
    }
    ctx.restore();
  }

  clear() {
    this.particles = [];
  }
}
