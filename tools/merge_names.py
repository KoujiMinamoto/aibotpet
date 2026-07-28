"""Merge transcribed katakana and resolved English/Chinese names into the database.

    python3 merge_names.py <db-dir>

Reads:
  <db-dir>/../names.json          per-card katakana, from the transcription workflow
  <db-dir>/../resolved_names.json katakana -> {name_en, name_zh, confidence}
Writes the names back into <db-dir>/digimon.json and reports anything unresolved.
"""

from __future__ import annotations

import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

DB_DIR = Path(sys.argv[1] if len(sys.argv) > 1 else "build/db")
BUILD = DB_DIR.parent


def main() -> None:
    db = json.loads((DB_DIR / "digimon.json").read_text())
    per_card = json.loads((BUILD / "names.json").read_text())
    resolved = json.loads((BUILD / "resolved_names.json").read_text())

    katakana_by_card = {
        c["slug"]: {r["index"]: r["katakana"] for r in c["rows"]} for c in per_card
    }
    lookup = {e["katakana"]: e for e in resolved}

    missing_katakana = []
    missing_resolution = Counter()
    conf = Counter()

    for card in db["cards"]:
        rows = katakana_by_card.get(card["slug"], {})
        for ch in card["characters"]:
            ja = rows.get(ch["index"])
            if not ja:
                missing_katakana.append(f"{card['slug']}#{ch['index']}")
                continue
            ch["name_ja"] = ja
            hit = lookup.get(ja)
            if not hit:
                missing_resolution[ja] += 1
                continue
            ch["name_en"] = hit.get("name_en")
            ch["name_zh"] = hit.get("name_zh")
            ch["name_confidence"] = hit.get("confidence")
            if hit.get("note"):
                ch["name_note"] = hit["note"]
            conf[hit.get("confidence", "?")] += 1

    # A species can appear twice on one card as different attribute variants; the
    # cartridge prints the same nameplate for both, so flag them for disambiguation.
    ambiguous = []
    for card in db["cards"]:
        seen = defaultdict(list)
        for ch in card["characters"]:
            if ch.get("name_ja"):
                seen[ch["name_ja"]].append(ch["index"])
        for ja, idxs in seen.items():
            if len(idxs) > 1:
                attrs = {card["characters"][i]["attribute"] for i in idxs}
                dps = {card["characters"][i]["dp"] for i in idxs}
                ambiguous.append(
                    {
                        "card": card["slug"],
                        "name_ja": ja,
                        "indexes": idxs,
                        "distinguishable": len(attrs) > 1 or len(dps) > 1,
                    }
                )

    db["name_stats"] = {
        "confidence": dict(conf),
        "missing_katakana": missing_katakana,
        "missing_resolution": sorted(missing_resolution),
        "same_name_on_one_card": ambiguous,
    }
    (DB_DIR / "digimon.json").write_text(json.dumps(db, ensure_ascii=False, indent=2))

    total = sum(len(c["characters"]) for c in db["cards"])
    print(f"角色总数 {total}")
    print(f"  置信度: {dict(conf)}")
    print(f"  缺片假名: {len(missing_katakana)}")
    print(f"  缺中英译名: {len(missing_resolution)}")
    if missing_resolution:
        for ja in sorted(missing_resolution)[:20]:
            print(f"    {ja}")
    hard = [a for a in ambiguous if not a["distinguishable"]]
    print(f"  同卡同名: {len(ambiguous)} 组，其中 {len(hard)} 组数值也相同、需按立绘消歧")
    for a in hard:
        print(f"    {a['card']} idx{a['indexes']} -> {a['name_ja']}")


if __name__ == "__main__":
    main()
