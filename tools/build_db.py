"""Build the pet database: parse every Digimon cartridge, export native-resolution
sprites, and emit one JSON describing characters, stats and the evolution graph.

Names are not filled in here — they come from nameplate transcription and are
merged in by merge_names.py.

    python3 build_db.py <output-dir>
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

from PIL import Image

import firmware as fw
import vbcard
from export_nameplates import ROOT, collect_cards

OUT = Path(sys.argv[1] if len(sys.argv) > 1 else "/tmp/petdb")


# DIM and BEM cartridges store battle power on incompatible scales: DIM dp runs
# 10..70 (stage 2 is uniformly 10), BEM dp is the printed BP and runs 3200..8000.
# Cross-card battles are only meaningful once both are on one axis, so DIM is
# stretched onto BEM's observed range. BEM values pass through unchanged.
DIM_DP_RANGE = (10, 70)
POWER_RANGE = (3000, 8000)


def normalized_power(dp: int, is_bem: bool) -> int | None:
    if dp == vbcard.NONE:
        return None
    if is_bem:
        return dp
    lo, hi = DIM_DP_RANGE
    plo, phi = POWER_RANGE
    t = (min(max(dp, lo), hi) - lo) / (hi - lo)
    return round(plo + t * (phi - plo))


# Battle chrome lives in the sprite package ahead of the first nameplate. It is
# device UI rather than card content — byte-identical across every BEM cartridge
# checked — so it is exported once from a canonical card and shared by all
# battles. DIM cartridges carry only a background at index 1 and no chrome.
BEM_UI_SPRITES = {
    "ready": 11,
    "go": 12,
    "win": 13,
    "lose": 14,
    "hit0": 15,
    "hit1": 16,
    "hit2": 17,
    "attr_vi": 18,
    "attr_da": 19,
    "attr_va": 20,
    "attr_fr": 21,
}
BEM_BACKGROUNDS = [1, 10, 30, 31, 32, 33]
DIM_BACKGROUNDS = [1]


def slugify(card: vbcard.Card, path: Path) -> str:
    kind = "BEM" if card.header.is_bem else "DIM"
    return f"{kind}-{card.header.dim_id:03d}-{path.stem}".replace("/", "_")


def save_rgba(sprite: dict, dest: Path) -> None:
    img = Image.frombytes("RGBA", (sprite["width"], sprite["height"]), sprite["rgba"])
    img.save(dest)


def export_firmware_fx(out_root: Path) -> dict:
    """Export the shared attack-effect bank from the device firmware, if present."""
    found = fw.find_firmware([ROOT])
    if not found:
        print("提示：没找到 .vb2 固件，对战将只用卡带自带的命中特效。")
        return {}
    image = fw.Firmware(found)
    fx_dir = out_root / "fx"
    fx_dir.mkdir(parents=True, exist_ok=True)

    written = {"small": [], "big": [], "impact": []}
    for i in range(fw.SMALL_ATTACK_COUNT):
        name = f"small_{i:02d}.png"
        save_rgba(image.sprite(fw.SMALL_ATTACK_BASE + i), fx_dir / name)
        written["small"].append(name)
    for i in range(fw.BIG_ATTACK_COUNT):
        name = f"big_{i:02d}.png"
        save_rgba(image.sprite(fw.BIG_ATTACK_BASE + i), fx_dir / name)
        written["big"].append(name)
    for n, idx in enumerate(fw.IMPACT_SPRITES):
        name = f"impact_{n}.png"
        save_rgba(image.sprite(idx), fx_dir / name)
        written["impact"].append(name)

    print(
        f"固件特效取自 {found.name}: 小招 {len(written['small'])} / "
        f"大招 {len(written['big'])} / 命中 {len(written['impact'])}"
    )
    return written


def build_card(path: Path, card: vbcard.Card, out_root: Path) -> dict | None:
    buf = bytes(~b & 0xFF for b in path.read_bytes())
    sprites = vbcard.read_sprites(buf, card.sprite_dimensions)
    if not sprites:
        return None
    groups = vbcard.group_sprites(card.sprite_dimensions)
    slug = slugify(card, path)

    sprite_dir = out_root / "sprites" / slug
    sprite_dir.mkdir(parents=True, exist_ok=True)

    if groups["icon"] is not None:
        save_rgba(sprites[groups["icon"]], sprite_dir / "icon.png")

    egg_frames = []
    for n, idx in enumerate(groups["egg_frames"]):
        name = f"egg_{n:02d}.png"
        save_rgba(sprites[idx], sprite_dir / name)
        egg_frames.append(name)

    # Attack ids past the firmware bank point at sprites the cartridge itself
    # carries; only BEM cartridges have them.
    card_fx: dict[int, str] = {}
    if card.header.is_bem:
        for idx in range(fw.CARD_SMALL_ATTACK_BASE, fw.CARD_BIG_ATTACK_BASE + 10):
            if idx >= len(sprites):
                break
            name = f"fx_{idx:03d}.png"
            save_rgba(sprites[idx], sprite_dir / name)
            card_fx[idx] = name

    def attack_file(attack_id: int, big: bool) -> str | None:
        hit = fw.resolve_attack(attack_id, big)
        if hit is None:
            return None
        source, index = hit
        if source == "firmware":
            base = "big" if big else "small"
            offset = index - (fw.BIG_ATTACK_BASE if big else fw.SMALL_ATTACK_BASE)
            return f"fx/{base}_{offset:02d}.png"
        return card_fx.get(index)

    backgrounds = []
    wanted = BEM_BACKGROUNDS if card.header.is_bem else DIM_BACKGROUNDS
    for n, idx in enumerate(wanted):
        if idx >= len(sprites):
            continue
        name = f"bg_{n:02d}.png"
        save_rgba(sprites[idx], sprite_dir / name)
        backgrounds.append(name)

    characters = []
    for i, grp in enumerate(groups["characters"]):
        if i >= len(card.characters):
            break
        ch = card.characters[i]
        # Babies ship exactly 5 frames; everything else follows the 12-slot order,
        # truncated or overflowed into extraN on the two irregular cards.
        slots = vbcard.FRAME_SLOTS_BABY if len(grp["frames"]) == 5 else vbcard.FRAME_SLOTS
        frames = {}
        for n, sidx in enumerate(grp["frames"]):
            slot = slots[n] if n < len(slots) else f"extra{n}"
            name = f"c{i:02d}_{slot}.png"
            save_rgba(sprites[sidx], sprite_dir / name)
            frames[slot] = name
        portrait = None
        if grp["portrait"] is not None:
            portrait = f"c{i:02d}_portrait.png"
            save_rgba(sprites[grp["portrait"]], sprite_dir / portrait)

        characters.append(
            {
                "index": i,
                "stage": ch.stage,
                "stage_zh": ch.stage_zh,
                "attribute": ch.attribute,
                "attribute_zh": ch.attribute_zh,
                "type": ch.type,
                "dp": ch.dp,
                "power": normalized_power(ch.dp, card.header.is_bem),
                "hp": ch.hp,
                "ap": ch.ap,
                "unlock_required": bool(ch.unlock_required),
                "small_attack_id": ch.small_attack_id,
                "big_attack_id": ch.big_attack_id,
                # Paths are relative to the db root when they start with "fx/",
                # otherwise relative to this card's sprite_dir.
                "attack_small": attack_file(ch.small_attack_id, big=False),
                "attack_big": attack_file(ch.big_attack_id, big=True),
                "frames": frames,
                "portrait": portrait,
                # Filled in by merge_names.py
                "name_ja": None,
                "name_en": None,
                "name_zh": None,
            }
        )

    evolutions = []
    for e in card.evolutions:
        if e.to_index == vbcard.NONE or e.from_index == vbcard.NONE:
            continue
        evolutions.append({"from": e.from_index, "to": e.to_index, "conditions": e.conditions()})

    return {
        "slug": slug,
        "kind": "BEM" if card.header.is_bem else "DIM",
        "dim_id": card.header.dim_id,
        "card_name": path.stem,
        "production_date": card.header.production_date,
        "source_bin": str(path),
        "sprite_dir": f"sprites/{slug}",
        "egg_frames": egg_frames,
        "backgrounds": backgrounds,
        "characters": characters,
        "evolutions": evolutions,
    }


def export_battle_ui(out_root: Path) -> list[str]:
    """Pull the shared battle chrome out of the first BEM cartridge we can read."""
    for path, card in collect_cards():
        if not card.header.is_bem:
            continue
        buf = bytes(~b & 0xFF for b in path.read_bytes())
        sprites = read_sprites_or_empty(buf, card.sprite_dimensions)
        if len(sprites) <= max(BEM_UI_SPRITES.values()):
            continue
        ui_dir = out_root / "ui"
        ui_dir.mkdir(parents=True, exist_ok=True)
        written = []
        for name, idx in BEM_UI_SPRITES.items():
            save_rgba(sprites[idx], ui_dir / f"{name}.png")
            written.append(name)
        print(f"战斗 UI 素材取自 {path.stem}: {len(written)} 张")
        return written
    print("警告：没有可用的 BEM 卡带，战斗界面将缺少 READY/GO/WIN/LOSE 与命中特效")
    return []


def read_sprites_or_empty(buf: bytes, dims: list[tuple[int, int]]) -> list[dict]:
    try:
        return vbcard.read_sprites(buf, dims)
    except Exception:
        return []


def merge_names_if_available(cards: list[dict]) -> int:
    """Fold names.json + resolved_names.json into the freshly built cards.

    Both are optional — a first run before transcription still produces a usable
    database, just with null names.
    """
    names_file = OUT.parent / "names.json"
    resolved_file = OUT.parent / "resolved_names.json"
    if not names_file.exists():
        print("提示：没有 names.json，本次构建不含名称。跑完转写后重新构建即可。")
        return 0

    per_card = json.loads(names_file.read_text())
    katakana = {c["slug"]: {r["index"]: r["katakana"] for r in c["rows"]} for c in per_card}
    resolved = {}
    if resolved_file.exists():
        resolved = {e["katakana"]: e for e in json.loads(resolved_file.read_text())}
    else:
        print("提示：没有 resolved_names.json，本次构建只有日文名。")

    filled = 0
    for card in cards:
        rows = katakana.get(card["slug"], {})
        for ch in card["characters"]:
            ja = rows.get(ch["index"])
            if not ja:
                continue
            ch["name_ja"] = ja
            hit = resolved.get(ja)
            if hit:
                ch["name_en"] = hit.get("name_en")
                ch["name_zh"] = hit.get("name_zh")
                ch["name_confidence"] = hit.get("confidence")
                if hit.get("note"):
                    ch["name_note"] = hit["note"]
            filled += 1
    return filled


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    ui = export_battle_ui(OUT)
    fx = export_firmware_fx(OUT)
    cards = []
    for path, card in collect_cards():
        built = build_card(path, card, OUT)
        if built is None:
            print(f"skip (no sprites): {path.name}")
            continue
        cards.append(built)
        print(
            f"{built['slug']:<44} {len(built['characters']):>2} 角色  "
            f"{len(built['evolutions']):>2} 进化边  {len(built['egg_frames'])} 蛋帧"
        )

    # Names live in separate files because resolving them costs a lot of lookups.
    # Merging here rather than in a second command means a rebuild can never
    # silently ship a database whose name_zh is all null.
    names_merged = merge_names_if_available(cards)

    db = {
        "generated_from": "Vital Bracelet DIM/BEM cartridges",
        "frame_slots": vbcard.FRAME_SLOTS,
        "frame_slots_baby": vbcard.FRAME_SLOTS_BABY,
        "stage_names_zh": vbcard.STAGE_NAMES_ZH,
        "attribute_names_zh": vbcard.ATTRIBUTE_NAMES_ZH,
        "attribute_beats": vbcard.ATTRIBUTE_BEATS,
        "battle_ui": ui,
        "battle_fx": fx,
        "cards": cards,
    }
    (OUT / "digimon.json").write_text(json.dumps(db, ensure_ascii=False, indent=2))

    total_chars = sum(len(c["characters"]) for c in cards)
    total_edges = sum(len(c["evolutions"]) for c in cards)
    unnamed = sum(1 for c in cards for ch in c["characters"] if not ch.get("name_zh"))
    print(f"\n{len(cards)} 张卡, {total_chars} 个角色, {total_edges} 条进化边 -> {OUT/'digimon.json'}")
    print(f"已填名称 {names_merged}/{total_chars}" + (f"，仍缺中文名 {unnamed}" if unnamed else "，中文名齐全"))


if __name__ == "__main__":
    main()
