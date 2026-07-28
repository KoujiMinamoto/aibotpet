"""
Vital Bracelet DIM / BE Memory cartridge parser.

Ported from cfogrady/VB-DIM-Reader (MIT) — see REDESIGN.md. Do not "improve" the
struct layouts from first principles; they were reverse-engineered against real
hardware and the previous hand-rolled extraction got them wrong.

The whole cartridge image is stored bitwise-NOT inverted. Section offsets are
absolute within the (inverted) 4 MiB image.
"""

from __future__ import annotations

import struct
from dataclasses import dataclass, field, asdict
from pathlib import Path

NONE = 0xFFFF

# Absolute section offsets, identical for DIM and BEM.
HEADER_LEN = 0x1030
CHARACTER_SECTION = 0x30000
TRANSFORMATION_SECTION = 0x40000
ADVENTURE_SECTION = 0x50000
SPRITE_DIMENSIONS = 0x60000
ATTRIBUTE_FUSION = 0x70000
SPECIFIC_FUSION = 0x80000
SPRITE_PACKAGE = 0x100000
CHECKSUM_LOCATION = 0x3FFFFE

# Row widths in 16-bit words.
DIM_STAT_ROW = 12
DIM_EVOLUTION_ROW = 12
BEM_CHARACTER_ROW = 12
BEM_TRANSFORMATION_ROW = 11

# The 12 per-character frames, in cartridge order. Established by rendering the
# same slot across Agumon/Gabumon/Veemon/Gammamon and comparing poses — slots
# 8/9/10 are unmistakable (eyes-shut wave, eyes-shut crouch, wide-open roar);
# 6 and 11 are the least certain and are the ones to revisit if an animation
# ever looks wrong in the app.
FRAME_SLOTS = [
    "idle1",
    "idle2",
    "walk1",
    "walk2",
    "run1",
    "run2",
    "down",     # hunched, head low — sad / weakened
    "attack",   # lunging, mouth open
    "happy",    # eyes shut, arm raised, grinning
    "sleep",    # eyes shut, sitting low
    "angry",    # mouth wide, roaring
    "guard",    # fists forward, braced
]

# Baby stages ship 5 frames instead of 12.
FRAME_SLOTS_BABY = ["idle1", "idle2", "walk1", "walk2", "happy"]

STAGE_NAMES_ZH = {
    0: "幼年期I",
    1: "幼年期II",
    2: "成长期",
    3: "成熟期",
    4: "完全体",
    5: "究极体",
    # BEM cartridges add a seventh tier for the hidden final form (e.g. Proximamon
    # on the Gammamon BE chart, which the official chart prints as a second 究極體 row).
    6: "究极体Ⅱ",
}

# Verified against the official Chinese chart (数码宝贝进化图鉴/02 25週年.png) by
# cross-checking all 15 named characters of the Agumon DIM: Greymon/MetalGreymon/
# WarGreymon/Omegamon/Andromon all parse as 3 and are Vaccine on the chart, while
# BlitzGreymon/Ogremon/NeoDevimon/MetalTyranomon parse as 1 and are Virus.
ATTRIBUTE_NAMES_ZH = {
    0: "无",
    1: "病毒种",
    2: "数据种",
    3: "疫苗种",
    4: "自由种",
}

# Restraint triangle, per the wheel printed on the charts: 疫苗 > 病毒 > 数据 > 疫苗.
# Free (4) and None (0) sit outside it.
ATTRIBUTE_BEATS = {3: 1, 1: 2, 2: 3}


def _u16(buf: bytes) -> list[int]:
    """Little-endian unsigned 16-bit words."""
    if len(buf) % 2:
        buf = buf[:-1]
    return list(struct.unpack("<%dH" % (len(buf) // 2), buf))


def _all_zero(vals: list[int]) -> bool:
    return all(v == 0 for v in vals)


def _all_zero_or_max(vals: list[int]) -> bool:
    return all(v == 0 or v == NONE for v in vals)


@dataclass
class Header:
    text: str
    dim_id: int
    production_year: int
    production_month: int
    production_day: int
    revision: int
    is_bem: bool

    @property
    def production_date(self) -> str:
        # The cartridge stores a two-digit year.
        year = self.production_year + 2000 if self.production_year < 100 else self.production_year
        return f"{year:04d}-{self.production_month:02d}-{self.production_day:02d}"


@dataclass
class Character:
    index: int
    stage: int
    attribute: int
    type: int
    small_attack_id: int
    big_attack_id: int
    dp: int
    hp: int
    ap: int
    first_pool_battle_chance: int
    second_pool_battle_chance: int
    # DIM only
    unlock_required: bool | None = None
    dp_stars: int | None = None
    # BEM only
    sprite_resize_flag: int | None = None
    third_pool_battle_chance: int | None = None

    @property
    def stage_zh(self) -> str:
        return STAGE_NAMES_ZH.get(self.stage, f"未知({self.stage})")

    @property
    def attribute_zh(self) -> str:
        return ATTRIBUTE_NAMES_ZH.get(self.attribute, f"未知({self.attribute})")


@dataclass
class Evolution:
    """One evolution edge. `to_index` of NONE means the row only gates a stage
    advance handled elsewhere (secret/adventure routes)."""

    from_index: int
    to_index: int
    required_vital_values: int
    required_trophies: int
    required_battles: int
    required_win_ratio: int
    # DIM expresses the timer in hours, BEM in minutes. Both are normalised here.
    minutes_until: int
    # BEM only
    minimum_minute_of_hour: int | None = None
    maximum_minute_of_hour: int | None = None
    required_completed_adventure_level: int | None = None
    is_not_secret: int | None = None

    def conditions(self) -> dict:
        """Only the gates that are actually set (NONE/0 sentinels dropped)."""
        out = {}
        if self.minutes_until not in (0, NONE):
            out["minutes"] = self.minutes_until
        for key, val in (
            ("vital", self.required_vital_values),
            # Upstream calls this "trophies"; the official charts label it PP.
            ("pp", self.required_trophies),
            ("battles", self.required_battles),
            ("win_ratio", self.required_win_ratio),
            ("adventure_level", self.required_completed_adventure_level),
        ):
            if val is not None and val not in (0, NONE):
                out[key] = val
        if self.minimum_minute_of_hour not in (None, 0, NONE):
            out["min_minute_of_hour"] = self.minimum_minute_of_hour
        if self.maximum_minute_of_hour not in (None, 0, NONE):
            out["max_minute_of_hour"] = self.maximum_minute_of_hour
        return out


@dataclass
class Card:
    path: str
    header: Header
    characters: list[Character] = field(default_factory=list)
    evolutions: list[Evolution] = field(default_factory=list)
    sprite_dimensions: list[tuple[int, int]] = field(default_factory=list)
    checksum: int = 0
    dummy_stat_rows: int = 0
    warnings: list[str] = field(default_factory=list)

    def to_dict(self) -> dict:
        d = asdict(self)
        d["header"]["production_date"] = self.header.production_date
        for c, cd in zip(self.characters, d["characters"]):
            cd["stage_zh"] = c.stage_zh
            cd["attribute_zh"] = c.attribute_zh
        for e, ed in zip(self.evolutions, d["evolutions"]):
            ed["conditions"] = e.conditions()
        return d


def _read_header(buf: bytes) -> Header:
    vals = _u16(buf[:HEADER_LEN])
    text = buf[0x10:0x30].decode("ascii", errors="replace")
    is_bem = any(b != 0 for b in buf[0x1000:0x1010])
    return Header(
        text=text,
        dim_id=vals[0x32 // 2],
        production_year=vals[0x36 // 2],
        production_month=vals[0x38 // 2],
        production_day=vals[0x3A // 2],
        revision=vals[0x3C // 2],
        is_bem=is_bem,
    )


def _read_dim_characters(buf: bytes, warnings: list[str]) -> tuple[list[Character], int]:
    """DIM stat row: stage, unlockRequired, attribute, type, smallAtk, bigAtk,
    dpStars, dp, hp, ap, pool1, pool2. Terminates on an all-zero row; rows that
    are entirely zero-or-0xFFFF are dummies and skipped without terminating."""
    vals = _u16(buf)
    out: list[Character] = []
    dummies = 0
    i = 0
    while i + DIM_STAT_ROW <= len(vals) and not _all_zero(vals[i : i + DIM_STAT_ROW]):
        row = vals[i : i + DIM_STAT_ROW]
        if _all_zero_or_max(row):
            dummies += 1
        elif row[0] > 5:
            # Two official GP DIMs ship with a corrupt stage here; upstream
            # treats the row as a dummy rather than trusting it.
            warnings.append(f"stat row {i // DIM_STAT_ROW} has invalid stage {row[0]}, treated as dummy")
            dummies += 1
        else:
            out.append(
                Character(
                    index=len(out),
                    stage=row[0],
                    unlock_required=(row[1] == 1),
                    attribute=row[2],
                    type=row[3],
                    small_attack_id=row[4],
                    big_attack_id=row[5],
                    dp_stars=row[6],
                    dp=row[7],
                    hp=row[8],
                    ap=row[9],
                    first_pool_battle_chance=row[10],
                    second_pool_battle_chance=row[11],
                )
            )
        i += DIM_STAT_ROW
    return out, dummies


def _read_dim_evolutions(buf: bytes, warnings: list[str]) -> list[Evolution]:
    """DIM evolution row is 12 words but only 0,1,2,4,6,8,10 carry data; the odd
    slots 3,5,7,9,11 are 0xFFFF padding. Reading them as 11 packed fields (the
    BEM layout) is exactly the bug in the old extraction."""
    vals = _u16(buf)
    out: list[Evolution] = []
    i = 0
    while i + DIM_EVOLUTION_ROW <= len(vals) and not _all_zero(vals[i : i + DIM_EVOLUTION_ROW]):
        row = vals[i : i + DIM_EVOLUTION_ROW]
        if not _all_zero_or_max(row):
            for pad in (3, 5, 7, 9, 11):
                if row[pad] != NONE:
                    warnings.append(
                        f"evolution row {i // DIM_EVOLUTION_ROW} slot {pad} expected padding, got {row[pad]}"
                    )
            hours = row[1]
            out.append(
                Evolution(
                    from_index=row[0],
                    minutes_until=hours * 60 if hours != NONE else NONE,
                    required_vital_values=row[2],
                    required_trophies=row[4],
                    required_battles=row[6],
                    required_win_ratio=row[8],
                    to_index=row[10],
                )
            )
        i += DIM_EVOLUTION_ROW
    return out


def _read_bem_characters(buf: bytes) -> list[Character]:
    """BEM character row: spriteResizeFlag, stage, attribute, type, smallAtk,
    bigAtk, dp, hp, ap, pool1, pool2, pool3. All 12 slots packed."""
    vals = _u16(buf)
    out: list[Character] = []
    i = 0
    while i + BEM_CHARACTER_ROW <= len(vals) and not _all_zero_or_max(vals[i : i + BEM_CHARACTER_ROW]):
        row = vals[i : i + BEM_CHARACTER_ROW]
        out.append(
            Character(
                index=len(out),
                sprite_resize_flag=row[0],
                stage=row[1],
                attribute=row[2],
                type=row[3],
                small_attack_id=row[4],
                big_attack_id=row[5],
                dp=row[6],
                hp=row[7],
                ap=row[8],
                first_pool_battle_chance=row[9],
                second_pool_battle_chance=row[10],
                third_pool_battle_chance=row[11],
            )
        )
        i += BEM_CHARACTER_ROW
    return out


def _read_bem_transformations(buf: bytes) -> list[Evolution]:
    """BEM transformation row is 11 packed words."""
    vals = _u16(buf)
    out: list[Evolution] = []
    i = 0
    while i + BEM_TRANSFORMATION_ROW <= len(vals) and not _all_zero_or_max(
        vals[i : i + BEM_TRANSFORMATION_ROW]
    ):
        row = vals[i : i + BEM_TRANSFORMATION_ROW]
        out.append(
            Evolution(
                from_index=row[0],
                minutes_until=row[1],
                required_vital_values=row[2],
                required_trophies=row[3],
                required_battles=row[4],
                required_win_ratio=row[5],
                minimum_minute_of_hour=row[6],
                maximum_minute_of_hour=row[7],
                required_completed_adventure_level=row[8],
                to_index=row[9],
                is_not_secret=row[10],
            )
        )
        i += BEM_TRANSFORMATION_ROW
    return out


def _read_sprite_dimensions(buf: bytes) -> list[tuple[int, int]]:
    """Consecutive (width, height) 16-bit pairs; a zero in either slot ends the table."""
    vals = _u16(buf)
    out: list[tuple[int, int]] = []
    for i in range(0, len(vals) - 1, 2):
        w, h = vals[i], vals[i + 1]
        if w == 0 or h == 0:
            break
        out.append((w, h))
    return out


# Sprite package layout, relative to SPRITE_PACKAGE.
SPRITE_TEXT_LEN = 0x18
SPRITE_FINAL_OFFSET = 0x18
SPRITE_COUNT_LOCATION = 0x48
SPRITE_POINTER_TABLE = 0x4C

# R5G6B5 pure green is the chroma key.
TRANSPARENT_RGB565 = 0x07E0


def _scale_channel(value: int, bits: int) -> int:
    return (value * 255) // ((1 << bits) - 1)


def decode_sprite(pixel_data: bytes, width: int, height: int) -> bytes:
    """R5G6B5 little-endian -> RGBA bytes, chroma-keying pure green to alpha 0."""
    out = bytearray(width * height * 4)
    for p in range(width * height):
        lo = pixel_data[p * 2]
        hi = pixel_data[p * 2 + 1]
        r = (hi & 0b11111000) >> 3
        g = ((hi & 0b00000111) << 3) | ((lo & 0b11100000) >> 5)
        b = lo & 0b00011111
        if r == 0 and g == 63 and b == 0:
            out[p * 4 + 3] = 0
        else:
            out[p * 4 + 0] = _scale_channel(r, 5)
            out[p * 4 + 1] = _scale_channel(g, 6)
            out[p * 4 + 2] = _scale_channel(b, 5)
            out[p * 4 + 3] = 255
    return bytes(out)


def read_sprites(buf: bytes, dimensions: list[tuple[int, int]]) -> list[dict]:
    """Extract every sprite as native-resolution RGBA.

    Pointers in the table are stored in sprite-index order but point at pixel
    data laid out in a different order, so they are walked sorted by offset to
    detect sprites whose declared size would run into the next one.
    """
    pkg = buf[SPRITE_PACKAGE:]
    if len(pkg) < SPRITE_POINTER_TABLE + 4:
        return []
    (count,) = struct.unpack_from("<I", pkg, SPRITE_COUNT_LOCATION)
    if count == 0 or count > 4096 or count > len(dimensions):
        return []
    pointers = list(struct.unpack_from("<%dI" % count, pkg, SPRITE_POINTER_TABLE))

    ordered = sorted(range(count), key=lambda i: pointers[i])
    sprites: list[dict | None] = [None] * count
    for n, idx in enumerate(ordered):
        offset = pointers[idx]
        w, h = dimensions[idx]
        size = w * h * 2
        overlaps = n + 1 < len(ordered) and offset + size > pointers[ordered[n + 1]]
        if overlaps or offset + size > len(pkg):
            sprites[idx] = {"index": idx, "width": 1, "height": 1, "rgba": bytes(4)}
            continue
        sprites[idx] = {
            "index": idx,
            "width": w,
            "height": h,
            "rgba": decode_sprite(pkg[offset : offset + size], w, h),
        }
    return [s for s in sprites if s is not None]


def read_card(path: str | Path) -> Card:
    raw = Path(path).read_bytes()
    buf = bytes(~b & 0xFF for b in raw)

    header = _read_header(buf)
    warnings: list[str] = []
    card = Card(path=str(path), header=header, warnings=warnings)

    char_buf = buf[CHARACTER_SECTION:TRANSFORMATION_SECTION]
    evo_buf = buf[TRANSFORMATION_SECTION:ADVENTURE_SECTION]

    if header.is_bem:
        card.characters = _read_bem_characters(char_buf)
        card.evolutions = _read_bem_transformations(evo_buf)
    else:
        card.characters, card.dummy_stat_rows = _read_dim_characters(char_buf, warnings)
        card.evolutions = _read_dim_evolutions(evo_buf, warnings)

    card.sprite_dimensions = _read_sprite_dimensions(buf[SPRITE_DIMENSIONS:ATTRIBUTE_FUSION])
    if len(buf) >= CHECKSUM_LOCATION + 2:
        card.checksum = _u16(buf[CHECKSUM_LOCATION : CHECKSUM_LOCATION + 2])[0]
    return card


# Native sprite sizes (the extracted PNGs are these upscaled 6x).
ICON_SIZE = (42, 42)
PORTRAIT_H = 160  # 80x160, the full VB screen
NAMEPLATE_H = 15  # 80x15 or 160x15, white pixel text on transparent


def group_sprites(dimensions: list[tuple[int, int]]) -> dict:
    """Split the sprite list into per-character runs.

    Layout on every card: a 42x42 card icon, an egg run, then one run per
    character. A nameplate opens each character; a full-screen portrait belongs
    to the character whose nameplate follows it. Baby stages carry no portrait,
    so `portrait` is None for them.

    Two BEM-only wrinkles: the region before the first nameplate also holds UI
    chrome and background art (so the egg is taken as just the same-size run that
    starts at index 2), and baby characters pad their frame run with filler
    sprites — 1x1 on most cards, 20x20 on the 25th Anniversary one. Filler is
    always smaller than the real art, so each run keeps only its largest size,
    which lands babies on exactly 5 frames and everyone else on 12.
    """
    nameplate_idx = [i for i, (w, h) in enumerate(dimensions) if h == NAMEPLATE_H]
    portrait_idx = {i for i, (w, h) in enumerate(dimensions) if h == PORTRAIT_H}

    groups = []
    for n, start in enumerate(nameplate_idx):
        end = nameplate_idx[n + 1] if n + 1 < len(nameplate_idx) else len(dimensions)
        candidates = [i for i in range(start + 1, end) if i not in portrait_idx]
        frames = candidates
        if candidates:
            best = max(dimensions[i][0] * dimensions[i][1] for i in candidates)
            frames = [i for i in candidates if dimensions[i][0] * dimensions[i][1] == best]
        portrait = start - 1 if (start - 1) in portrait_idx else None
        groups.append({"nameplate": start, "portrait": portrait, "frames": frames})

    egg_frames: list[int] = []
    if len(dimensions) > 2:
        egg_size = dimensions[2]
        limit = nameplate_idx[0] if nameplate_idx else len(dimensions)
        for i in range(2, limit):
            if dimensions[i] != egg_size:
                break
            egg_frames.append(i)

    return {"icon": 0 if dimensions else None, "egg_frames": egg_frames, "characters": groups}
