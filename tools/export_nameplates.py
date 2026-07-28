"""Export one nameplate contact sheet per cartridge for name transcription.

Nameplates are white pixel text on a transparent background, so they are
composited onto a dark plate and upscaled. Each row is labelled with the
character index so transcription can be reported as index -> name.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw

import vbcard

ROOT = Path.home() / "Downloads/生命手环"
OUT = Path(sys.argv[1] if len(sys.argv) > 1 else "/tmp/nameplates")

# Digimon cartridges only, keyed by the canonical .bin to use when a dimId
# appears more than once on disk. Ultraman (64-73), Kamen Rider (84-93) and the
# BEM 232+ crossover cards are deliberately excluded.
DIGIMON_DIM_IDS = set(range(0, 38))
DIGIMON_BEM_IDS = set(range(124, 139))

# dimId 31 sits inside the Digimon range but is the Medabots crossover card —
# its roster reads メタビー / ロクショウ / ティンペット, none of them Digimon.
NON_DIGIMON_DIM_IDS = {31}

SCALE = 4
PAD = 6
LABEL_W = 120

# The bundled PIL bitmap font has no CJK glyphs, so labels stay ASCII.
STAGE_CODE = {0: "BabyI", 1: "BabyII", 2: "Child", 3: "Adult", 4: "Perfect", 5: "Ultimate"}


def is_digimon(card: vbcard.Card) -> bool:
    if not card.characters:
        return False
    if not card.header.is_bem and card.header.dim_id in NON_DIGIMON_DIM_IDS:
        return False
    ids = DIGIMON_BEM_IDS if card.header.is_bem else DIGIMON_DIM_IDS
    return card.header.dim_id in ids


def collect_cards() -> list[tuple[Path, vbcard.Card]]:
    """One card per dimId. Prefers the shortest path so the curated DIM卡/BEMs
    copies win over the OTP flasher images and duplicated mirrors."""
    best: dict[tuple[bool, int], tuple[Path, vbcard.Card]] = {}
    for path in sorted(ROOT.rglob("*.bin")):
        try:
            card = vbcard.read_card(path)
        except Exception:
            continue
        if not is_digimon(card):
            continue
        key = (card.header.is_bem, card.header.dim_id)
        prev = best.get(key)
        if prev is None or len(str(path)) < len(str(prev[0])):
            best[key] = (path, card)
    return [best[k] for k in sorted(best, key=lambda k: (k[0], k[1]))]


def build_sheet(path: Path, card: vbcard.Card) -> tuple[Image.Image, list[dict]] | None:
    raw = path.read_bytes()
    buf = bytes(~b & 0xFF for b in raw)
    sprites = vbcard.read_sprites(buf, card.sprite_dimensions)
    if not sprites:
        return None
    groups = vbcard.group_sprites(card.sprite_dimensions)
    chars = groups["characters"]
    if not chars:
        return None

    plates = []
    for i, grp in enumerate(chars):
        s = sprites[grp["nameplate"]]
        img = Image.frombytes("RGBA", (s["width"], s["height"]), s["rgba"])
        img = img.resize((s["width"] * SCALE, s["height"] * SCALE), Image.NEAREST)
        stage = STAGE_CODE.get(card.characters[i].stage, "?") if i < len(card.characters) else "?"
        plates.append((i, stage, img))

    width = LABEL_W + max(p[2].width for p in plates) + PAD * 2
    height = sum(p[2].height + PAD for p in plates) + PAD
    sheet = Image.new("RGBA", (width, height), (12, 12, 32, 255))
    draw = ImageDraw.Draw(sheet)

    y = PAD
    meta = []
    for idx, stage, img in plates:
        draw.rectangle([0, y - 2, width, y + img.height + 2], fill=(20, 20, 46, 255))
        draw.text((6, y + img.height // 2 - 6), f"[{idx:02d}] {stage}", fill=(150, 190, 255))
        sheet.alpha_composite(img, (LABEL_W, y))
        meta.append({"index": idx, "stage": stage})
        y += img.height + PAD

    return sheet.convert("RGB"), meta


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    index = []
    for path, card in collect_cards():
        result = build_sheet(path, card)
        if result is None:
            print(f"skip (no sprites): {path.name}")
            continue
        sheet, meta = result
        kind = "BEM" if card.header.is_bem else "DIM"
        slug = f"{kind}-{card.header.dim_id:03d}-{path.stem}".replace("/", "_")
        out_png = OUT / f"{slug}.png"
        sheet.save(out_png)
        index.append(
            {
                "slug": slug,
                "sheet": str(out_png),
                "bin": str(path),
                "kind": kind,
                "dim_id": card.header.dim_id,
                "card_name": path.stem,
                "characters": meta,
            }
        )
        print(f"{slug:<44} {len(meta):>2} 个角色  -> {out_png.name}")

    (OUT / "_index.json").write_text(json.dumps(index, ensure_ascii=False, indent=2))
    print(f"\n共 {len(index)} 张卡, 角色合计 {sum(len(c['characters']) for c in index)}")


if __name__ == "__main__":
    main()
