/**
 * Animated battle, played in the console where there is room for two sprites.
 *
 * The outcome is decided by the engine *before* the animation starts; the
 * choreography is then built to land on that result, so what you watch always
 * matches what gets written to the save.
 *
 * Chrome (READY? / GO! / WIN / LOSE / the three-frame impact) is the cartridges'
 * own artwork, exported once by build_db.py — see BEM_UI_SPRITES there.
 */

import { loadFrames } from './sprites.js';

const W = 560;
const H = 300;

// The backgrounds are 80x160 portrait screens. Take a horizontal band from the
// lower part so the fighters stand on ground rather than floating in sky.
const BG_BAND_H = Math.round((80 * H) / W);
const BG_BAND_Y = 96;

const SPRITE_SCALE = 3;
const GROUND_Y = H - 46;
const HOME_L = 70;
const HOME_R = W - 70;

function imageFrom(api, dir, file) {
  return new Promise(async (resolve) => {
    if (!file) return resolve(null);
    const url = await api.spriteUrl(dir, file);
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

async function loadUI(api, names) {
  const entries = await Promise.all(
    names.map(async (n) => [n, await imageFrom(api, 'ui', `${n}.png`)])
  );
  return Object.fromEntries(entries);
}

/**
 * Attack effects come from two places: the firmware bank (paths already prefixed
 * "fx/") and, for the highest ids, the cartridge's own sprites. See
 * tools/firmware.py for the id split.
 */
function loadAttack(api, cardSpriteDir, path) {
  if (!path) return Promise.resolve(null);
  return path.startsWith('fx/')
    ? imageFrom(api, 'fx', path.slice(3))
    : imageFrom(api, cardSpriteDir, path);
}

const easeOut = (t) => 1 - (1 - t) * (1 - t);
const lerp = (a, b, t) => a + (b - a) * t;

/**
 * Which side takes each of the three exchanges.
 *
 * A decisive result sweeps; a close one lets the eventual loser land the first
 * blow so the fight reads as close, which is what `result.decisive` is telling us.
 */
function choreograph(won, decisive) {
  const wins = decisive ? [won, won, won] : [!won, won, won];
  return wins.map((meWins) => ({ meWins }));
}

/** Per-side HP step so whoever loses the most exchanges ends up near empty. */
function drainRates(rounds) {
  const myLosses = rounds.filter((r) => !r.meWins).length;
  const foeLosses = rounds.length - myLosses;
  return {
    me: myLosses ? 0.96 / myLosses : 0,
    foe: foeLosses ? 0.96 / foeLosses : 0,
  };
}

export class BattleScene {
  constructor(api, canvas) {
    this.api = api;
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    canvas.width = W;
    canvas.height = H;
    this.raf = null;
  }

  stop() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = null;
  }

  /**
   * @param {object} o  { me, foe, result, myCard, foeCard, background }
   * @returns {Promise<void>} resolves when the animation finishes
   */
  async play(o) {
    const [myFrames, foeFrames, ui, bg, myShotS, myShotB, foeShotS, foeShotB] = await Promise.all([
      loadFrames(this.api, o.myCard.sprite_dir, o.me.frames),
      loadFrames(this.api, o.foeCard.sprite_dir, o.foe.frames),
      loadUI(this.api, ['ready', 'go', 'win', 'lose', 'hit0', 'hit1', 'hit2']),
      imageFrom(this.api, o.myCard.sprite_dir, o.background),
      loadAttack(this.api, o.myCard.sprite_dir, o.me.attack_small),
      loadAttack(this.api, o.myCard.sprite_dir, o.me.attack_big),
      loadAttack(this.api, o.foeCard.sprite_dir, o.foe.attack_small),
      loadAttack(this.api, o.foeCard.sprite_dir, o.foe.attack_big),
    ]);
    const shots = {
      me: { small: myShotS, big: myShotB },
      foe: { small: foeShotS, big: foeShotB },
    };

    const rounds = choreograph(o.result.won, o.result.decisive);
    const timeline = [
      { kind: 'enter', ms: 620 },
      { kind: 'ready', ms: 820 },
      { kind: 'go', ms: 520 },
      ...rounds.flatMap((r, i) => [
        { kind: 'charge', ms: 340, meWins: r.meWins },
        // The finishing blow uses the big attack; the earlier exchanges the small one.
        { kind: 'shot', ms: 460, meWins: r.meWins, big: i === rounds.length - 1 },
        { kind: 'impact', ms: 360, meWins: r.meWins },
        { kind: 'recoil', ms: 360, meWins: r.meWins },
      ]),
      { kind: 'result', ms: 1900 },
    ];

    const drain = drainRates(rounds);
    let myHp = 1;
    let foeHp = 1;

    return new Promise((resolve) => {
      let step = 0;
      let elapsed = 0;
      let last = performance.now();

      const frame = (now) => {
        const dt = Math.min(80, now - last);
        last = now;
        elapsed += dt;

        const beat = timeline[step];
        if (!beat) { this.stop(); resolve(); return; }
        const t = Math.min(1, elapsed / beat.ms);

        this._draw({ ...o, ui, bg, shots, myFrames, foeFrames, beat, t, myHp, foeHp });

        if (elapsed >= beat.ms) {
          if (beat.kind === 'impact') {
            if (beat.meWins) foeHp = Math.max(0, foeHp - drain.foe);
            else myHp = Math.max(0, myHp - drain.me);
          }
          step += 1;
          elapsed = 0;
        }
        this.raf = requestAnimationFrame(frame);
      };
      this.raf = requestAnimationFrame(frame);
    });
  }

  _draw(s) {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, W, H);
    ctx.imageSmoothingEnabled = false;

    if (s.bg) {
      ctx.drawImage(s.bg, 0, BG_BAND_Y, 80, BG_BAND_H, 0, 0, W, H);
      ctx.fillStyle = 'rgba(8,8,20,0.28)';
      ctx.fillRect(0, 0, W, H);
    } else {
      ctx.fillStyle = '#0d0d15';
      ctx.fillRect(0, 0, W, H);
    }

    const { beat, t } = s;
    let lx = HOME_L;
    let rx = HOME_R;
    let mySlot = 'idle1';
    let foeSlot = 'idle1';

    switch (beat.kind) {
      case 'enter':
        lx = lerp(-70, HOME_L, easeOut(t));
        rx = lerp(W + 70, HOME_R, easeOut(t));
        mySlot = foeSlot = 'walk1';
        break;
      case 'ready':
      case 'go':
        mySlot = foeSlot = t % 0.4 < 0.2 ? 'idle1' : 'idle2';
        break;
      case 'charge': {
        const d = easeOut(t) * 60;
        lx = HOME_L + d;
        rx = HOME_R - d;
        mySlot = t % 0.24 < 0.12 ? 'run1' : 'run2';
        foeSlot = mySlot;
        break;
      }
      case 'shot':
        lx = HOME_L + 60;
        rx = HOME_R - 60;
        mySlot = beat.meWins ? 'attack' : 'guard';
        foeSlot = beat.meWins ? 'guard' : 'attack';
        break;
      case 'impact':
        lx = HOME_L + 60;
        rx = HOME_R - 60;
        mySlot = beat.meWins ? 'attack' : 'down';
        foeSlot = beat.meWins ? 'down' : 'attack';
        break;
      case 'recoil': {
        const back = easeOut(t);
        lx = lerp(HOME_L + 60, HOME_L, back) - (beat.meWins ? 0 : 14 * (1 - back));
        rx = lerp(HOME_R - 60, HOME_R, back) + (beat.meWins ? 14 * (1 - back) : 0);
        mySlot = beat.meWins ? 'idle1' : 'down';
        foeSlot = beat.meWins ? 'down' : 'idle1';
        break;
      }
      case 'result':
        mySlot = s.result.won ? 'happy' : 'down';
        foeSlot = s.result.won ? 'down' : 'happy';
        break;
    }

    // Cartridge art faces LEFT by default, so the left-hand fighter is the one
    // that needs flipping for the two of them to face each other.
    this._sprite(s.myFrames, mySlot, lx, true);
    this._sprite(s.foeFrames, foeSlot, rx, false);

    if (beat.kind === 'shot') {
      // Projectile crosses from attacker to defender.
      const side = beat.meWins ? 'me' : 'foe';
      const shot = s.shots[side][beat.big ? 'big' : 'small'] ?? s.shots[side].small;
      if (shot) {
        const from = beat.meWins ? lx + 26 : rx - 26;
        const to = beat.meWins ? rx - 26 : lx + 26;
        const x = lerp(from, to, easeOut(t));
        const k = 2.4;
        const w = shot.width * k;
        const h = shot.height * k;
        const y = GROUND_Y - 72 - h / 2;
        ctx.save();
        if (beat.meWins) {
          // Effect art also points left, so flip it when the shot travels right.
          ctx.translate(x + w / 2, 0);
          ctx.scale(-1, 1);
          ctx.drawImage(shot, 0, y, w, h);
        } else {
          ctx.drawImage(shot, x - w / 2, y, w, h);
        }
        ctx.restore();
      }
    }

    if (beat.kind === 'impact') {
      const stage = t < 0.34 ? 'hit0' : t < 0.67 ? 'hit1' : 'hit2';
      const img = s.ui[stage];
      if (img) {
        const k = 3.0;
        // Burst lands on whoever is taking the hit.
        const hx = beat.meWins ? rx : lx;
        ctx.drawImage(img, hx - (img.width * k) / 2, GROUND_Y - 72 - (img.height * k) / 2,
          img.width * k, img.height * k);
      }
    }

    this._hpBar(18, 16, s.myHp, s.me.name_zh, s.me.attribute_zh, false);
    this._hpBar(W - 18, 16, s.foeHp, s.foe.name_zh, s.foe.attribute_zh, true);

    const banner = beat.kind === 'ready' ? s.ui.ready
      : beat.kind === 'go' ? s.ui.go
      : beat.kind === 'result' ? (s.result.won ? s.ui.win : s.ui.lose)
      : null;
    if (banner) {
      // Pop in, then hold.
      const k = 3.4 * (beat.kind === 'result' ? 1 : lerp(0.6, 1, Math.min(1, t * 4)));
      ctx.globalAlpha = beat.kind === 'result' ? 1 : Math.min(1, t * 5);
      ctx.drawImage(banner, W / 2 - (banner.width * k) / 2, H / 2 - (banner.height * k) / 2 - 18,
        banner.width * k, banner.height * k);
      ctx.globalAlpha = 1;
    }
  }

  _sprite(frames, slot, centerX, flip) {
    const img = frames[slot] ?? frames.idle1 ?? Object.values(frames)[0];
    if (!img) return;
    const ctx = this.ctx;
    const w = img.width * SPRITE_SCALE;
    const h = img.height * SPRITE_SCALE;
    const x = centerX - w / 2;
    const y = GROUND_Y - h;
    ctx.save();
    if (flip) {
      ctx.translate(x + w, y);
      ctx.scale(-1, 1);
      ctx.drawImage(img, 0, 0, w, h);
    } else {
      ctx.drawImage(img, x, y, w, h);
    }
    ctx.restore();
  }

  _hpBar(x, y, ratio, name, attr, rightAligned) {
    const ctx = this.ctx;
    const bw = 168;
    const bx = rightAligned ? x - bw : x;
    ctx.save();
    ctx.font = '12px -apple-system, "PingFang SC", sans-serif';
    ctx.textAlign = rightAligned ? 'right' : 'left';
    ctx.fillStyle = '#fff';
    ctx.shadowColor = 'rgba(0,0,0,0.7)';
    ctx.shadowBlur = 3;
    ctx.fillText(`${name}  ${attr}`, x, y);
    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(bx, y + 7, bw, 7);
    ctx.fillStyle = ratio > 0.5 ? '#6fd08c' : ratio > 0.22 ? '#e8c46a' : '#e0685f';
    ctx.fillRect(bx + 1, y + 8, (bw - 2) * Math.max(0, ratio), 5);
    ctx.restore();
  }
}
