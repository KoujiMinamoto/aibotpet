"""Vital Bracelet BE firmware (.vb2) sprite extraction.

Cartridges reference attack effects by id but do not carry most of the artwork —
that lives in the device firmware. Decoding it turns the battle animation from a
generic impact flash into each Digimon's actual attack.

Layout, derived from the 2.0.A image and verified against every cartridge:

    0x009D62  dimension table — (width, height) uint16 pairs, one per sprite
    0x080000  sprite package, byte-identical in shape to the one on a cartridge:
                +0x00  "GP_SPIFI" text block
                +0x44  0x48 (the constant that points at the count)
                +0x48  sprite count (433 on 2.0.A)
                +0x4C  pointer table, offsets relative to the package base
              pixels are R5G6B5 with pure green as the chroma key

Attack ids resolve as:

    small 0..38   firmware sprite 305 + id      (20x20)
    small 39..48  the BEM cartridge's own sprite 34 + (id - 39)
    big   0..21   firmware sprite 283 + id      (34x44)
    big   22..31  the BEM cartridge's own sprite 44 + (id - 22)

DIM cartridges never reference the high ids — they have no spare sprites to hold
them — which is what confirms the split.
"""

from __future__ import annotations

import struct
from pathlib import Path

import vbcard

PACKAGE_BASE = 0x080000
DIMENSION_TABLE = 0x009D62
COUNT_OFFSET = 0x48
POINTER_TABLE = 0x4C

SMALL_ATTACK_BASE = 305
SMALL_ATTACK_COUNT = 39
BIG_ATTACK_BASE = 283
BIG_ATTACK_COUNT = 22

# Three-frame impact burst, also present on every BEM cartridge.
IMPACT_SPRITES = [346, 347, 348]

# Where a cartridge keeps the attack effects the firmware does not have.
CARD_SMALL_ATTACK_BASE = 34
CARD_BIG_ATTACK_BASE = 44

NONE_ATTACK = {255, vbcard.NONE}


class Firmware:
    def __init__(self, path: str | Path):
        self.raw = Path(path).read_bytes()
        self.count = struct.unpack_from("<I", self.raw, PACKAGE_BASE + COUNT_OFFSET)[0]
        if not (0 < self.count <= 4096):
            raise ValueError(f"固件精灵数量异常: {self.count}")
        self.pointers = list(
            struct.unpack_from(f"<{self.count}I", self.raw, PACKAGE_BASE + POINTER_TABLE)
        )
        self.dimensions = [
            struct.unpack_from("<HH", self.raw, DIMENSION_TABLE + i * 4) for i in range(self.count)
        ]
        self._validate()

    def _validate(self) -> None:
        """The pointer deltas must equal width*height*2 for every sprite; that is
        what pins the dimension table to this package."""
        bad = 0
        for i in range(self.count - 1):
            w, h = self.dimensions[i]
            if (self.pointers[i + 1] - self.pointers[i]) != w * h * 2:
                bad += 1
        if bad:
            raise ValueError(f"尺寸表与指针表不吻合（{bad}/{self.count} 处），固件版本可能不同")

    def sprite(self, index: int) -> dict | None:
        if not (0 <= index < self.count):
            return None
        w, h = self.dimensions[index]
        off = PACKAGE_BASE + self.pointers[index]
        return {
            "width": w,
            "height": h,
            "rgba": vbcard.decode_sprite(self.raw[off : off + w * h * 2], w, h),
        }


def resolve_attack(attack_id: int, big: bool) -> tuple[str, int] | None:
    """Return ("firmware"|"card", sprite_index) for an attack id, or None."""
    if attack_id in NONE_ATTACK:
        return None
    base, count, card_base = (
        (BIG_ATTACK_BASE, BIG_ATTACK_COUNT, CARD_BIG_ATTACK_BASE)
        if big
        else (SMALL_ATTACK_BASE, SMALL_ATTACK_COUNT, CARD_SMALL_ATTACK_BASE)
    )
    if attack_id < count:
        return ("firmware", base + attack_id)
    return ("card", card_base + (attack_id - count))


def find_firmware(search_roots: list[Path]) -> Path | None:
    for root in search_roots:
        if not root.exists():
            continue
        for candidate in sorted(root.rglob("*.vb2")):
            try:
                Firmware(candidate)
                return candidate
            except Exception:
                continue
    return None
