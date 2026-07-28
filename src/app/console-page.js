/** Console window: pick an egg, watch the pet's stats, browse the dex. */

import { loadData, cards, cardBySlug, eggChoices } from './data.js';
import { Game, ACTIONS } from './game.js';
import { BattleScene } from './battle-scene.js';

const api = window.api;
const view = document.getElementById('view');
const game = new Game(api);

let route = 'status';
let selectedEgg = null;
let battleLog = [];
let scene = null;
let fighting = false;

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

async function img(spriteDir, file, cls = '') {
  if (!file) return '';
  const url = await api.spriteUrl(spriteDir, file);
  return `<img src="${esc(url)}" class="${cls}" alt="">`;
}

function attrTag(ch) {
  return `<span class="attr attr-${ch.attribute}">${esc(ch.attribute_zh)}</span>`;
}

// ─── Views ──────────────────────────────────────────────────

async function renderHatch() {
  const choices = eggChoices();
  const cells = await Promise.all(
    choices.map(async (c) => {
      const pic = await img(c.spriteDir, c.eggFrame);
      const selected = selectedEgg === c.slug ? ' selected' : '';
      return `<div class="egg-card${selected}" data-slug="${esc(c.slug)}">
        ${pic}
        <div class="name">${esc(c.cardName)}</div>
        <div class="meta">${esc(c.root.name_zh)} · ${c.size} 只可收集</div>
      </div>`;
    })
  );

  view.innerHTML = `
    <h1>选择一颗蛋</h1>
    <p class="sub">每块卡带是一条独立的进化血统。孵化后你的养育方式会决定它走向哪一条分支 ——
      温柔偏疫苗种、严厉偏病毒种、均衡偏数据种、放养偏自由种。</p>
    ${game.hasPet ? '<div class="hint">你已经有一只数码宝贝了。选新的蛋会替换掉它，图鉴收集记录会保留。</div>' : ''}
    <div class="row" style="margin-bottom:14px">
      <button class="primary" id="hatchBtn" disabled>孵化</button>
      <span class="status" id="hatchStatus"></span>
    </div>
    <div class="card-grid">${cells.join('')}</div>`;

  view.querySelectorAll('.egg-card').forEach((el) => {
    el.addEventListener('click', () => {
      selectedEgg = el.dataset.slug;
      view.querySelectorAll('.egg-card').forEach((n) => n.classList.toggle('selected', n === el));
      const card = cardBySlug(selectedEgg);
      document.getElementById('hatchBtn').disabled = false;
      document.getElementById('hatchStatus').textContent = `已选择「${card.card_name}」`;
    });
  });

  document.getElementById('hatchBtn').addEventListener('click', async () => {
    if (!selectedEgg) return;
    // Carry the dex across a re-hatch; collection progress is the long game.
    const dex = game.save?.dex ?? [];
    await game.hatch(selectedEgg);
    for (const key of dex) if (!game.save.dex.includes(key)) game.save.dex.push(key);
    await game.persist(true);
    route = 'status';
    syncNav();
    render();
  });
}

async function renderStatus() {
  if (!game.hasPet) {
    view.innerHTML = `<div class="empty">还没有数码宝贝。<br><br>
      <button class="primary" id="toHatch">去选一颗蛋</button></div>`;
    document.getElementById('toHatch').addEventListener('click', () => {
      route = 'hatch'; syncNav(); render();
    });
    return;
  }

  const card = game.card;
  const ch = game.character;
  const s = game.stats();
  const portrait = await img(card.sprite_dir, ch.portrait || ch.frames.idle1);

  const progress = game.progress();
  const rows = progress.length
    ? progress
        .map((p) => {
          const gates = Object.entries(p.conditions || {})
            .map(([k, v]) => {
              const miss = p.missing.find((m) => m.key === k || (k === 'minutes' && m.key === 'minutes'));
              const label = { minutes: '时间', vital: '活力值', pp: 'PP', battles: '对战', win_ratio: '胜率' }[k] ?? k;
              const need = k === 'minutes' ? `${Math.ceil(v / 10)}分` : v;
              return `<span style="color:${miss ? 'var(--muted)' : 'var(--va)'}">${label} ${need}</span>`;
            })
            .join(' · ');
          return `<tr>
            <td>${esc(p.target.name_zh)} ${attrTag(p.target)}</td>
            <td>${esc(p.target.stage_zh)}</td>
            <td>${gates || '—'}</td>
            <td>${p.ok ? '<b style="color:var(--va)">已达成</b>' : '进行中'}</td>
          </tr>`;
        })
        .join('')
    : '<tr><td colspan="4" style="color:var(--muted)">已经是这条血统的终点了。</td></tr>';

  const careBtns = Object.entries(ACTIONS)
    .map(([k, a]) => `<button class="ghost" data-care="${k}">${esc(a.label)}</button>`)
    .join('');

  view.innerHTML = `
    <h1>${esc(ch.name_zh)} <span class="sub" style="display:inline">${esc(ch.name_ja)} / ${esc(ch.name_en)}</span></h1>
    <p class="sub">${esc(card.card_name)} · ${esc(ch.stage_zh)} · ${esc(ch.attribute_zh)}${
      ch.name_confidence === 'medium' ? ' · <span style="color:var(--fr)">译名待确认</span>' : ''
    }</p>

    <div class="row" style="align-items:flex-start;gap:22px">
      <div style="flex:0 0 auto">${portrait}</div>
      <div style="flex:1;min-width:280px">
        <div class="stat-grid">
          <div class="stat"><div class="k">活力值</div><div class="v">${s.vital}</div>
            <div class="bar"><span style="width:${Math.min(100, s.vital / 99.99)}%"></span></div></div>
          <div class="stat"><div class="k">PP</div><div class="v">${s.pp}</div></div>
          <div class="stat"><div class="k">本阶段战绩</div><div class="v">${s.wins}/${s.battles}
            <span class="sub" style="display:inline">${s.winRatio}%</span></div></div>
          <div class="stat"><div class="k">本阶段时长</div><div class="v">${s.stageMinutes}<span class="sub" style="display:inline"> 分</span></div></div>
          <div class="stat"><div class="k">养育风格</div><div class="v">${esc(s.style)}</div>
            <div class="k" style="margin-top:6px">温柔 ${s.care.gentle.toFixed(0)} · 纪律 ${s.care.discipline.toFixed(0)} · 活跃 ${s.care.energy.toFixed(0)}</div></div>
          <div class="stat"><div class="k">战力 / 图鉴</div><div class="v">${ch.power ?? '—'}
            <span class="sub" style="display:inline"> · ${s.dex} 只</span></div></div>
        </div>
        <div class="row">${careBtns}<button class="primary" data-act="battle">⚔ 对战</button></div>
      </div>
    </div>

    <h2>可能的进化方向</h2>
    <table><thead><tr><th>目标</th><th>阶段</th><th>条件</th><th>状态</th></tr></thead><tbody>${rows}</tbody></table>

    <h2>对战记录</h2>
    <div class="log" id="log">${battleLog.length ? battleLog.map(esc).join('\n') : '还没有打过。'}</div>`;

  view.querySelectorAll('[data-care]').forEach((b) =>
    b.addEventListener('click', () => { game.care(b.dataset.care); render(); })
  );
  view.querySelector('[data-act=battle]')?.addEventListener('click', () => {
    route = 'battle';
    syncNav();
    render();
  });
}

async function renderBattle() {
  if (!game.hasPet) {
    view.innerHTML = '<div class="empty">还没有数码宝贝。</div>';
    return;
  }
  const me = game.character;
  const blocked = !me || me.power == null;

  view.innerHTML = `
    <h1>对战</h1>
    <p class="sub">胜负由战力和属性克制（疫苗 &gt; 病毒 &gt; 数据 &gt; 疫苗）决定，结果会写进本阶段战绩 ——
      「对战次数」和「胜率」正是很多进化分支的硬条件。对手从同类型卡带里挑，卡关太久时会自动放宽难度。</p>
    ${blocked ? '<div class="hint">幼年期还不能对战，先长大一点。</div>' : ''}
    <canvas id="arena" style="width:560px;max-width:100%;border-radius:10px;border:1px solid var(--line);background:#0d0d15;image-rendering:pixelated"></canvas>
    <div class="row" style="margin-top:12px">
      <button class="primary" id="fightBtn" ${blocked ? 'disabled' : ''}>开始对战</button>
      <span class="status" id="fightStatus"></span>
    </div>
    <h2>战斗记录</h2>
    <div class="log">${battleLog.length ? battleLog.map(esc).join('\n') : '还没有打过。'}</div>`;

  const canvas = document.getElementById('arena');
  scene?.stop();
  scene = new BattleScene(api, canvas);

  document.getElementById('fightBtn').addEventListener('click', async () => {
    if (fighting) return;
    fighting = true;
    const btn = document.getElementById('fightBtn');
    btn.disabled = true;
    const status = document.getElementById('fightStatus');
    status.textContent = '对战中…';

    const outcome = game.battle();
    if (!outcome || outcome.error) {
      status.textContent = outcome?.error ?? '无法对战';
      status.className = 'status err';
      btn.disabled = false;
      fighting = false;
      return;
    }

    const myCard = game.card;
    const foeCard = cardBySlug(outcome.foe.cardSlug);
    const bgs = myCard.backgrounds || [];
    await scene.play({
      me: outcome.me,
      foe: outcome.foe,
      result: outcome.result,
      myCard,
      foeCard,
      background: bgs.length ? bgs[Math.floor(Math.random() * bgs.length)] : null,
    });

    const r = outcome.result;
    battleLog.unshift(
      `${r.won ? '胜' : '负'}  vs ${outcome.foe.name_zh}(${outcome.foe.attribute_zh})  ` +
      `${r.myPower} : ${r.theirPower}` +
      (r.restraint === 'advantage' ? '  [属性克制]' : r.restraint === 'disadvantage' ? '  [被克制]' : '')
    );
    battleLog = battleLog.slice(0, 40);
    fighting = false;
    render();
  });
}

async function renderDex() {
  const owned = new Set(game.save?.dex ?? []);
  const blocks = [];
  for (const card of cards()) {
    const cells = await Promise.all(
      card.characters.map(async (ch) => {
        const key = `${card.slug}#${ch.index}`;
        const seen = owned.has(key);
        const pic = await img(card.sprite_dir, ch.frames.idle1);
        return `<div class="dex-cell${seen ? '' : ' locked'}">
          ${pic}
          <div>${seen ? esc(ch.name_zh) : '???'}</div>
        </div>`;
      })
    );
    const got = card.characters.filter((ch) => owned.has(`${card.slug}#${ch.index}`)).length;
    blocks.push(`<h2>${esc(card.card_name)} <span class="sub" style="display:inline">${got}/${card.characters.length}</span></h2>
      <div class="dex-grid">${cells.join('')}</div>`);
  }
  const total = cards().reduce((n, c) => n + c.characters.length, 0);
  view.innerHTML = `<h1>图鉴 <span class="sub" style="display:inline">${owned.size} / ${total}</span></h1>
    <p class="sub">养出来过的形态会亮起。换卡带重新孵化不会清空收集记录。</p>${blocks.join('')}`;
}

// ─── Shell ──────────────────────────────────────────────────

function syncNav() {
  document.querySelectorAll('nav button[data-route]').forEach((b) =>
    b.classList.toggle('active', b.dataset.route === route)
  );
}

async function render() {
  if (route !== 'battle') { scene?.stop(); scene = null; }
  if (route === 'hatch') return renderHatch();
  if (route === 'dex') return renderDex();
  if (route === 'battle') return renderBattle();
  return renderStatus();
}

document.querySelectorAll('nav button[data-route]').forEach((b) =>
  b.addEventListener('click', () => { route = b.dataset.route; syncNav(); render(); })
);
document.getElementById('openSettings').addEventListener('click', () => api.openSettings());

api.onNavigate((r) => { route = r; syncNav(); render(); });
api.onSaveUpdated((save) => {
  if (save) game.adopt(save); else game.save = null;
  // A re-render mid-fight would blow away the arena canvas the scene is drawing on.
  if (!fighting) render();
});

(async () => {
  try {
    await loadData(api);
  } catch (err) {
    view.innerHTML = `<div class="empty" style="color:var(--danger)">${esc(err.message)}</div>`;
    return;
  }
  await game.load();
  if (!game.hasPet) route = 'hatch';
  syncNav();
  render();

  // Re-render only. The pet window owns the clock: decay is computed from
  // save.lastTickAt, so a second ticker here would advance that stamp behind the
  // pet window's back and charge the same elapsed time twice.
  setInterval(() => {
    if (game.hasPet && route === 'status') render();
  }, 2000);
})();
