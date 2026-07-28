"""Reconcile wiki-resolved Chinese names against the official Bandai charts.

    python3 reconcile_charts.py <db-dir>

The 15 Chinese evolution charts are Bandai's own naming and outrank a fan wiki,
so where they disagree the chart wins. They only cover part of the roster, hence
this runs as a correction pass over resolved_names.json rather than replacing it.

The charts print traditional characters, so both sides are folded to simplified
before comparing — 參宿四伽馬獸 and 参宿四伽马兽 are the same name.
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

import zhconv

DB_DIR = Path(sys.argv[1] if len(sys.argv) > 1 else "build/db")
BUILD = DB_DIR.parent


def simplify(s: str) -> str:
    return zhconv.convert(s, "zh-cn")


PAREN = re.compile(r"[（(].*?[)）]")


def norm_en(s: str) -> str:
    return "".join(ch for ch in s.lower() if ch.isalnum())


def base_en(s: str) -> str:
    """Key without a variant annotation, so chart "MetalGreymon (Virus)" still
    matches the plain "MetalGreymon" a nameplate carries."""
    return norm_en(PAREN.sub("", s))


def base_zh(s: str) -> str:
    return simplify(PAREN.sub("", s)).strip()


def main() -> None:
    resolved = json.loads((BUILD / "resolved_names.json").read_text())
    charts = json.loads((BUILD / "chart_pairs.json").read_text())

    by_en: dict[str, dict] = {}
    for p in charts:
        by_en.setdefault(norm_en(p["name_en"]), p)
    for p in charts:
        by_en.setdefault(base_en(p["name_en"]), p)

    agree = differ = uncovered = 0
    corrections = []
    for e in resolved:
        en = e.get("name_en", "")
        hit = by_en.get(norm_en(en)) or by_en.get(base_en(en))
        if not hit:
            uncovered += 1
            continue

        official = base_zh(hit["name_zh"])
        e["name_zh_chart"] = simplify(hit["name_zh"])
        if base_zh(e.get("name_zh", "")) == official:
            agree += 1
            e["name_zh_source"] = "chart-confirmed"
            e["confidence"] = "high"
        else:
            differ += 1
            corrections.append(
                {
                    "katakana": e["katakana"],
                    "name_en": en,
                    "was": e["name_zh"],
                    "now": official,
                    "chart": hit.get("chart"),
                    "chart_raw": hit["name_zh"],
                }
            )
            e["name_zh_wiki"] = e["name_zh"]
            e["name_zh"] = official
            e["name_zh_source"] = "chart-corrected"
            e["confidence"] = "high"

    (BUILD / "resolved_names.json").write_text(json.dumps(resolved, ensure_ascii=False, indent=2))
    (BUILD / "chart_corrections.json").write_text(json.dumps(corrections, ensure_ascii=False, indent=2))

    print(f"图鉴收录 {len(by_en)} 个名字，比对 {len(resolved)} 条解析结果")
    print(f"  一致(升为 high): {agree}")
    print(f"  按图鉴修正:      {differ}")
    print(f"  图鉴未覆盖:      {uncovered}")
    if corrections:
        print("\n修正明细:")
        for c in corrections:
            print(f"  {c['name_en']:<26} {c['was']:<16} -> {c['now']}   [{c['chart']}]")


if __name__ == "__main__":
    main()
