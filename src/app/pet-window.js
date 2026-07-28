/**
 * The transparent always-on-top pet window.
 *
 * The window itself is click-through; it only accepts the mouse while the cursor
 * is actually over the pet sprite or an open bubble, so it never blocks whatever
 * is underneath.
 */

import { loadData, cardBySlug } from './data.js';
import { Animator, loadFrames } from './sprites.js';
import { Game, ACTIONS } from './game.js';
import { REACTIONS, CHAT_REACTIONS } from './actions.js';
import { Effects } from './effects.js';
import { LLMClient } from '../llm/client.js';

const api = window.api;
const canvas = document.getElementById('pet-canvas');
const ctx = canvas.getContext('2d');
const bubble = document.getElementById('bubble');
const inputWrap = document.getElementById('chat-input-wrap');
const input = document.getElementById('chat-input');
const sendBtn = document.getElementById('chat-send');
const quickMenu = document.getElementById('quick-menu');

const W = 320;
const H = 360;
canvas.width = W;
canvas.height = H;

const game = new Game(api);
const llm = new LLMClient(api);
const anim = new Animator();
const fx = new Effects();

let settings = {};
let scale = 3;
let petBox = null;          // last drawn rect, for hit-testing
let groundY = Math.floor(H * 0.86);
let petX = Math.floor(W / 2 - 32);

// Autonomous behaviour
let state = 'idle';
let stateTimer = 0;
let nextStateAt = 3000;
let walkDir = 1;
let busyUntil = 0;          // suppress autonomy while reacting or chatting

// Window position in screen space, kept in sync so walking can move the window.
let screenX = 0;
let screenY = 0;
let screenW = 1440;
let screenH = 900;

let dragging = false;
let dragFrom = null;
let mouseInteractive = false;

// ─── Bubbles ────────────────────────────────────────────────

let bubbleTimer = null;
let typewriter = null;

function hideBubble() {
  clearTimeout(bubbleTimer);
  clearTimeout(typewriter);
  bubble.style.display = 'none';
  bubble.textContent = '';
}

function toast(text, ms = 2200) {
  clearTimeout(bubbleTimer);
  clearTimeout(typewriter);
  bubble.className = 'bubble toast';
  bubble.style.display = 'block';
  bubble.textContent = text;
  bubbleTimer = setTimeout(hideBubble, ms);
}

function say(text, onDone) {
  clearTimeout(bubbleTimer);
  clearTimeout(typewriter);
  bubble.className = 'bubble';
  bubble.style.display = 'block';
  bubble.textContent = '';
  let i = 0;
  const step = () => {
    if (i < text.length) {
      bubble.textContent += text[i++];
      typewriter = setTimeout(step, 26);
    } else {
      bubbleTimer = setTimeout(() => {
        hideBubble();
        onDone?.();
      }, Math.min(9000, 3200 + text.length * 60));
    }
  };
  step();
}

// ─── Character loading ──────────────────────────────────────

async function equipCharacter() {
  const card = game.card;
  const character = game.character;
  if (!card || !character) return;

  anim.setFrames(await loadFrames(api, card.sprite_dir, character.frames));
  llm.setCharacter(character, card.card_name, game.ownerStyle);
  const first = anim.current();
  if (first) petX = Math.floor(W / 2 - (first.width * scale) / 2);
  anim.play('idle');
}

// ─── Autonomy ───────────────────────────────────────────────

const randIdle = () => 2600 + Math.random() * 5200;
const randWalk = () => 2600 + Math.random() * 4200;

function setState(next) {
  if (state === next) return;
  state = next;
  stateTimer = 0;
  if (next === 'walk') {
    nextStateAt = randWalk();
    walkDir = Math.random() > 0.5 ? 1 : -1;
    // Cartridge art faces left, so it is walking *right* that needs the flip.
    anim.flip = walkDir > 0;
    anim.play('walk');
  } else {
    nextStateAt = randIdle();
    anim.play('idle');
  }
}

function stepAutonomy(dt, now) {
  if (dragging || now < busyUntil || inputWrap.style.display === 'flex') return;
  stateTimer += dt;
  if (state === 'walk') {
    screenX += walkDir * (dt / 16) * 1.6;
    if (screenX <= 0) { screenX = 0; walkDir = 1; anim.flip = true; }
    const maxX = screenW - W;
    if (screenX >= maxX) { screenX = maxX; walkDir = -1; anim.flip = false; }
    api.moveWindow(screenX, screenY);
  }
  if (stateTimer >= nextStateAt) setState(state === 'walk' ? 'idle' : 'walk');
}

/**
 * Play a scripted reaction — a frame sequence plus its glyph burst — and hold
 * autonomy off until it finishes.
 */
function react(reaction) {
  if (!reaction) return;
  const total = reaction.steps.reduce((n, s) => n + s.ms, 0);
  busyUntil = Date.now() + total + 200;
  anim.playSequence(reaction.steps, () => { busyUntil = 0; });
  if (reaction.effect && petBox) {
    fx.burst(reaction.effect, petBox.x + petBox.w / 2, petBox.y + petBox.h * 0.25);
  }
}

// ─── Interaction ────────────────────────────────────────────

function hit(x, y) {
  if (!petBox) return false;
  return x >= petBox.x && x <= petBox.x + petBox.w && y >= petBox.y && y <= petBox.y + petBox.h;
}

function setInteractive(on) {
  if (on === mouseInteractive) return;
  mouseInteractive = on;
  api.setIgnoreMouse(!on);
  canvas.style.cursor = on ? 'pointer' : 'default';
}

const menuOpen = () => quickMenu.style.display === 'block';

function openMenu(x, y) {
  quickMenu.style.display = 'block';
  quickMenu.style.left = Math.min(x, W - quickMenu.offsetWidth - 6) + 'px';
  quickMenu.style.top = Math.min(y, H - quickMenu.offsetHeight - 6) + 'px';
}

const closeMenu = () => { quickMenu.style.display = 'none'; };

function toggleChat() {
  const open = inputWrap.style.display === 'flex';
  inputWrap.style.display = open ? 'none' : 'flex';
  if (!open) {
    input.focus();
    if (!llm.isConfigured) toast('还没配置 AI，右键 → 设置', 3600);
  }
}

async function send() {
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  busyUntil = Date.now() + 60000;
  toast('…', 60000);

  const reply = await llm.chat(text);
  if (reply.rubric) game.chatRubric(reply.rubric);
  react(CHAT_REACTIONS[reply.emotion] ?? CHAT_REACTIONS.idle);
  say(reply.text, () => { busyUntil = 0; });
}

function doCare(key) {
  const action = game.care(key);
  if (!action) return;
  react(REACTIONS[key]);
  toast(`${action.label}  活力 ${Math.round(game.save.vital)}`);
}

function doBattle() {
  if (!game.hasPet) return;
  const me = game.character;
  if (!me || me.power == null) { toast('幼年期还不能对战，先长大一点吧。', 3000); return; }
  // The full animated fight lives in the console, where there is room for two
  // sprites and a background; the pet window just hands off to it.
  api.openConsole('battle');
}

// ─── Events ─────────────────────────────────────────────────

game.addEventListener('evolved', async ({ detail }) => {
  await equipCharacter();
  react(REACTIONS.praise);
  say(`${detail.from.name_zh} 进化成了 ${detail.to.name_zh}！`);
});

api.onSettingsUpdated((s) => {
  settings = s;
  scale = Math.max(1, Math.min(6, s.petScale || 3));
  llm.updateSettings(s);
});

api.onSaveUpdated(async (save) => {
  if (!save) {
    game.save = null;
    anim.setFrames({});
    return;
  }
  const wasIndex = game.save?.characterIndex;
  const wasSlug = game.save?.cardSlug;
  game.adopt(save);
  if (save.characterIndex !== wasIndex || save.cardSlug !== wasSlug) await equipCharacter();
});

canvas.addEventListener('mousemove', (e) => {
  const r = canvas.getBoundingClientRect();
  const x = e.clientX - r.left;
  const y = e.clientY - r.top;
  setInteractive(hit(x, y) || inputWrap.style.display === 'flex' || menuOpen());

  if (dragging) {
    screenX += e.screenX - dragFrom.x;
    screenY += e.screenY - dragFrom.y;
    dragFrom = { x: e.screenX, y: e.screenY };
    screenX = Math.max(0, Math.min(screenX, screenW - W));
    screenY = Math.max(0, Math.min(screenY, screenH - H));
    api.moveWindow(screenX, screenY);
  }
});

canvas.addEventListener('mousedown', (e) => {
  const r = canvas.getBoundingClientRect();
  const x = e.clientX - r.left;
  const y = e.clientY - r.top;
  closeMenu();
  if (!hit(x, y)) return;

  if (e.button === 2) return;             // handled by contextmenu
  if (e.detail === 2) { toggleChat(); return; }

  dragging = true;
  dragFrom = { x: e.screenX, y: e.screenY };
});

canvas.addEventListener('mouseup', (e) => {
  if (!dragging) return;
  const moved = dragFrom && (Math.abs(e.screenX - dragFrom.x) + Math.abs(e.screenY - dragFrom.y)) > 4;
  dragging = false;
  dragFrom = null;
  // A click that did not drag is a poke.
  if (!moved && game.hasPet && e.detail === 1) {
    game.care('pet');
    react(REACTIONS.pet);
  }
});

canvas.addEventListener('mouseleave', () => {
  dragging = false;
  if (inputWrap.style.display !== 'flex' && !menuOpen()) setInteractive(false);
});

canvas.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const r = canvas.getBoundingClientRect();
  const x = e.clientX - r.left;
  const y = e.clientY - r.top;
  if (!hit(x, y)) return;
  setInteractive(true);
  openMenu(x, y);
});

quickMenu.addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  closeMenu();
  if (btn.dataset.care) { doCare(btn.dataset.care); return; }
  switch (btn.dataset.act) {
    case 'battle': doBattle(); break;
    case 'status': api.openConsole('status'); break;
    case 'dex': api.openConsole('dex'); break;
    case 'settings': api.openSettings(); break;
  }
});

sendBtn.addEventListener('click', send);
input.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Enter') send();
  if (e.key === 'Escape') { inputWrap.style.display = 'none'; hideBubble(); }
});
inputWrap.addEventListener('mouseenter', () => setInteractive(true));

// ─── Boot ───────────────────────────────────────────────────

(async () => {
  await loadData(api);
  settings = await api.getSettings();
  scale = Math.max(1, Math.min(6, settings.petScale || 3));
  llm.updateSettings(settings);

  const info = await api.getScreenInfo();
  screenW = info.workArea.width;
  screenH = info.workArea.height;
  const pos = await api.getWindowPosition();
  screenX = pos[0];
  screenY = pos[1];

  await game.load();
  if (game.hasPet) {
    await equipCharacter();
    setTimeout(() => toast(`${game.character.name_zh}  双击我聊天，右键有菜单`, 4200), 600);
  } else {
    setTimeout(() => toast('还没有数码宝贝，去控制台选一颗蛋', 5000), 600);
    api.openConsole('hatch');
  }

  let last = performance.now();
  let tickAccum = 0;

  function frame(now) {
    const dt = Math.min(100, now - last);
    last = now;

    anim.update(dt);
    fx.update(dt);
    stepAutonomy(dt, Date.now());

    tickAccum += dt;
    if (tickAccum >= 1000) {
      tickAccum = 0;
      game.tick();
    }

    ctx.clearRect(0, 0, W, H);
    petBox = anim.render(ctx, petX, groundY, scale);
    fx.render(ctx);

    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
