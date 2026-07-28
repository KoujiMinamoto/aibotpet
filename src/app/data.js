/** Loads the cartridge database once and provides lookups over it. */

let db = null;

export async function loadData(api) {
  if (!db) db = await api.getData();
  return db;
}

export const getDB = () => db;

export const cards = () => db.cards;

export const cardBySlug = (slug) => db.cards.find((c) => c.slug === slug) ?? null;

export function character(cardSlug, index) {
  const card = cardBySlug(cardSlug);
  return card?.characters[index] ?? null;
}

export const STAGE_ZH = () => db.stage_names_zh;
export const ATTR_ZH = () => db.attribute_names_zh;

/** The stage-0 form each cartridge starts from — one pickable egg per card. */
export function eggChoices() {
  return db.cards
    .map((card) => {
      const root = card.characters.find((c) => c.stage === 0) ?? card.characters[0];
      return root
        ? {
            slug: card.slug,
            cardName: card.card_name,
            kind: card.kind,
            spriteDir: card.sprite_dir,
            eggFrame: card.egg_frames[0] ?? null,
            root,
            size: card.characters.length,
          }
        : null;
    })
    .filter(Boolean);
}

/**
 * Battle pool for a pet: same cartridge kind only.
 *
 * DIM and BEM store power on different scales — build_db normalises them, but
 * the normalised DIM floor still sits below every BEM entry, so a DIM rookie
 * pitted against BEM opponents loses essentially every fight.
 */
export function opponentPool(cardSlug) {
  const card = cardBySlug(cardSlug);
  if (!card) return [];
  return db.cards
    .filter((c) => c.kind === card.kind)
    .flatMap((c) =>
      c.characters
        .filter((ch) => ch.stage >= 2 && ch.power != null)
        .map((ch) => ({ ...ch, cardSlug: c.slug, spriteDir: c.sprite_dir }))
    );
}

export function evolutionTargets(cardSlug, index) {
  const card = cardBySlug(cardSlug);
  if (!card) return [];
  return card.evolutions
    .filter((e) => e.from === index)
    .map((e) => ({ edge: e, target: card.characters[e.to] }))
    .filter((x) => x.target);
}
