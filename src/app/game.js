/**
 * Game state: owns the save, drives the tick, and is the only place that mutates
 * progression. Both the pet window and the console talk to their own instance and
 * stay in sync through the main process (`put-save` broadcasts `save-updated`).
 */

import { chooseEvolution, applyEvolution, candidates, ageMinutes, winRatio } from '../engine/evolution.js';
import { newSave, applyAction, applyRubric, tickDecay, careProfile, ACTIONS } from '../engine/care.js';
import { resolveBattle, recordBattle, pickOpponent, stallHandicap } from '../engine/battle.js';
import { cardBySlug, opponentPool } from './data.js';

// Nominal minutes a stage is expected to last on the accelerated timeline. Used
// only to decide when a pet counts as stalled and deserves easier opponents.
const EXPECTED_STAGE_MINUTES = { 0: 5, 1: 15, 2: 60, 3: 120, 4: 240, 5: Infinity, 6: Infinity };

const SAVE_DEBOUNCE_MS = 1500;

export class Game extends EventTarget {
  constructor(api) {
    super();
    this.api = api;
    this.save = null;
    this._pending = null;
    this._applying = false;
  }

  async load() {
    this.save = await this.api.getSave();
    return this.save;
  }

  get hasPet() {
    return Boolean(this.save);
  }

  get card() {
    return this.save ? cardBySlug(this.save.cardSlug) : null;
  }

  get character() {
    const card = this.card;
    return card ? card.characters[this.save.characterIndex] : null;
  }

  get ownerStyle() {
    return this.save ? careProfile(this.save.care) : null;
  }

  emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }

  async hatch(cardSlug) {
    this.save = newSave(cardSlug, Date.now());
    await this.persist(true);
    this.emit('hatched', { save: this.save });
    return this.save;
  }

  /** Adopt a save that came from another window, without echoing it back. */
  adopt(save) {
    this.save = save;
    this.emit('changed', { save });
  }

  async persist(immediate = false) {
    if (!this.save) return;
    if (immediate) {
      clearTimeout(this._pending);
      this._pending = null;
      await this.api.putSave(this.save);
      return;
    }
    if (this._pending) return;
    this._pending = setTimeout(() => {
      this._pending = null;
      this.api.putSave(this.save);
    }, SAVE_DEBOUNCE_MS);
  }

  // ─── Tick ───────────────────────────────────────────────

  /**
   * Advance time. Safe to call every frame — decay is wall-clock based and
   * evolution has its own deliberation window.
   */
  tick(now = Date.now()) {
    if (!this.save || this._applying) return null;
    const card = this.card;
    if (!card) return null;

    const before = Math.floor(this.save.vital);
    tickDecay(this.save, now);
    if (Math.floor(this.save.vital) !== before) this.emit('stats', { save: this.save });

    const choice = chooseEvolution(card, this.save, now);
    if (!choice) return null;

    this._applying = true;
    const from = this.character;
    const to = applyEvolution(this.save, choice, now);
    this._applying = false;
    this.persist(true);
    this.emit('evolved', { from, to, edge: choice.edge });
    return to;
  }

  /** Progress toward each possible next form, for the console's status view. */
  progress(now = Date.now()) {
    if (!this.save) return [];
    const card = this.card;
    if (!card) return [];
    return candidates(card, this.save, now).map((c) => ({
      target: c.target,
      ok: c.ok,
      missing: c.missing,
      conditions: c.edge.conditions,
    }));
  }

  stats(now = Date.now()) {
    if (!this.save) return null;
    return {
      vital: Math.round(this.save.vital),
      pp: this.save.pp,
      battles: this.save.battles,
      wins: this.save.wins,
      winRatio: winRatio(this.save),
      totalBattles: this.save.totalBattles ?? 0,
      totalWins: this.save.totalWins ?? 0,
      stageMinutes: Math.floor(ageMinutes(this.save, now)),
      care: { ...this.save.care },
      style: careProfile(this.save.care),
      dex: this.save.dex.length,
    };
  }

  // ─── Actions ────────────────────────────────────────────

  care(actionKey) {
    if (!this.save) return null;
    const action = applyAction(this.save, actionKey);
    if (!action) return null;
    this.persist();
    this.emit('stats', { save: this.save });
    this.emit('care', { action: actionKey, label: action.label });
    return action;
  }

  /** Fold in the hidden rubric the model returned with a chat reply. */
  chatRubric(rubric) {
    if (!this.save) return;
    applyRubric(this.save, rubric);
    this.persist();
    this.emit('stats', { save: this.save });
  }

  battle(now = Date.now()) {
    if (!this.save) return null;
    const me = this.character;
    if (!me || me.power == null) {
      return { error: '幼年期还不能对战，先长大一点吧。' };
    }
    const pool = opponentPool(this.save.cardSlug).filter(
      (c) => !(c.cardSlug === this.save.cardSlug && c.index === this.save.characterIndex)
    );
    if (!pool.length) return { error: '找不到合适的对手。' };

    const handicap = stallHandicap(ageMinutes(this.save, now), EXPECTED_STAGE_MINUTES[me.stage]);
    const foe = pickOpponent(pool, me, Math.random, handicap);
    const result = resolveBattle(me, foe, Math.random);
    recordBattle(this.save, result);
    this.persist();

    const payload = { me, foe, result, stats: this.stats(now) };
    this.emit('battle', payload);
    this.emit('stats', { save: this.save });
    return payload;
  }
}

export { ACTIONS };
