"""Generate asset-regions.json from reviewed component candidates.

This encodes the human review of the numbered overlay images in
`_candidates/*.overlay.png`: each detected component box is bound to a stable
semantic filename. Over-split icon glyphs (disconnected feet, speech-bubble
tails, halos) are merged back into their 8x4 grid cell.

The OUTPUT (asset-regions.json) is the committed source of truth for cropping;
crop-assets.py never re-derives rectangles. Re-running this generator with the
same candidates reproduces byte-identical regions (no clock/random input).
"""

from __future__ import annotations

import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
CAND = os.path.join(HERE, "_candidates")


def load(sheet):
    return json.load(open(os.path.join(CAND, f"{sheet}.json")))["components"]


def rect(c):
    return [c["left"], c["top"], c["right"], c["bottom"]]


def union(boxes):
    return [min(b[0] for b in boxes), min(b[1] for b in boxes),
            max(b[2] for b in boxes), max(b[3] for b in boxes)]


# index -> (filename without ext, group-or-None). group => shared canvas size.
PANELS = {
    0: ("panel-small-horizontal", None),
    1: ("panel-small-vertical", None),
    2: ("panel-medium-horizontal", None),
    3: ("panel-medium-vertical", None),
    4: ("panel-large-horizontal", None),
    5: ("panel-large-vertical", None),
    6: ("panel-dialogue-wide", None),
    7: ("panel-event-drawer", None),
    8: ("title-plaque-long", None),
    9: ("title-plaque-short", None),
    10: ("divider-horizontal", None),
    11: ("divider-vertical", None),
    12: ("toast-frame", None),
    13: ("badge-frame", None),
}

BUTTONS = {
    0: ("button-primary-normal", "btn-primary"),
    1: ("button-primary-hover", "btn-primary"),
    2: ("button-primary-pressed", "btn-primary"),
    3: ("button-primary-disabled", "btn-primary"),
    4: ("button-secondary-normal", "btn-secondary"),
    5: ("button-secondary-hover", "btn-secondary"),
    6: ("button-secondary-pressed", "btn-secondary"),
    7: ("button-secondary-disabled", "btn-secondary"),
    8: ("button-danger-normal", "btn-danger"),
    9: ("button-danger-hover", "btn-danger"),
    10: ("button-danger-pressed", "btn-danger"),
    11: ("button-danger-disabled", "btn-danger"),
    12: ("button-icon-normal", "btn-icon"),
    13: ("button-icon-hover", "btn-icon"),
    14: ("button-icon-pressed", "btn-icon"),
    15: ("button-icon-disabled", "btn-icon"),
    16: ("tab-inactive", "tab"),
    17: ("tab-hover", "tab"),
    18: ("tab-active", "tab"),
    19: ("tab-disabled", "tab"),
    20: ("plaque-tabbed-normal", "plaque-tabbed"),
    21: ("plaque-tabbed-hover", "plaque-tabbed"),
    22: ("plaque-tabbed-pressed", "plaque-tabbed"),
    23: ("plaque-tabbed-disabled", "plaque-tabbed"),
    24: ("keycap-empty", "keycap-lg"),
    25: ("keycap-hover", "keycap-lg"),
    26: ("keycap-pressed", "keycap-lg"),
    27: ("button-plus-normal", "keycap-md"),
    28: ("button-plus-pressed", "keycap-md"),
    29: ("button-minus-normal", "keycap-md"),
    30: ("button-minus-pressed", "keycap-md"),
    31: ("button-arrow-left-normal", "keycap-md2"),
    32: ("button-arrow-left-pressed", "keycap-md2"),
    33: ("button-arrow-right-normal", "keycap-md2"),
    34: ("button-arrow-right-pressed", "keycap-md2"),
    35: ("notification-badge", None),
    36: ("button-close-normal", None),
}

HUD = {
    0: ("world-status-frame", None),
    1: ("controlled-character-frame", None),
    2: ("quest-tracker-frame", None),
    3: ("portrait-frame-round", None),
    4: ("world-thumbnail-frame", None),
    5: ("hp-track", "hud-track"),
    6: ("stamina-track", "hud-track"),
    7: ("progress-track", "hud-track"),
    8: ("coin-value-frame", None),
    9: ("tutorial-hint-frame", None),
    10: ("quest-entry-button", None),
    11: ("event-tab-frame", None),
}

DIALOGUE = {
    0: ("character-anchor-frame", None),
    1: ("character-name-tag", None),
    2: ("dialogue-speech-bubble", None),
    3: ("dialogue-frame", None),
    5: ("dialogue-portrait-frame", None),
    7: ("dialogue-name-plaque", None),
    10: ("quest-offer-frame", None),
    4: ("dialogue-option-normal", "dlg-option"),
    6: ("dialogue-option-hover", "dlg-option"),
    8: ("dialogue-option-selected", "dlg-option"),
    9: ("dialogue-option-disabled", "dlg-option"),
    11: ("dialogue-continue-01", "dlg-continue"),
    12: ("dialogue-continue-02", "dlg-continue"),
    13: ("dialogue-continue-03", "dlg-continue"),
    14: ("character-selection-ring", None),
    15: ("character-selection-corner-tl", "sel-corner"),
    16: ("character-selection-corner-bl", "sel-corner"),
    17: ("character-selection-corner-tr", "sel-corner"),
    18: ("character-selection-corner-br", "sel-corner"),
}

SHOP = {
    0: ("shop-window-frame", None),
    1: ("item-details-frame", None),
    2: ("goods-row-normal", "goods-row"),
    3: ("goods-row-hover", "goods-row"),
    4: ("goods-row-selected", "goods-row"),
    5: ("goods-row-disabled", "goods-row"),
    6: ("item-slot-empty", "item-slot"),
    7: ("item-slot-normal", "item-slot"),
    8: ("item-slot-hover", "item-slot"),
    9: ("item-slot-selected", "item-slot"),
    10: ("item-slot-disabled", "item-slot"),
    11: ("inventory-capacity-frame", None),
    12: ("shop-section-title", None),
    13: ("goods-divider", None),
    14: ("price-tag-frame", None),
    15: ("reputation-neutral-frame", None),
    16: ("reputation-friendly-frame", None),
    17: ("quantity-stepper-frame", None),
    18: ("reputation-wary-frame", None),
    19: ("reputation-coin-frame", None),
    20: ("scrollbar-track", None),
    21: ("scrollbar-thumb-normal", "scroll-thumb"),
    22: ("scrollbar-thumb-hover", "scroll-thumb"),
}

QUESTS = {
    0: ("quest-journal-frame", None),
    1: ("quest-row-normal", "quest-row"),
    2: ("quest-row-hover", "quest-row"),
    3: ("quest-row-selected", "quest-row"),
    4: ("quest-row-completed", "quest-row"),
    5: ("quest-section-inactive", "quest-section"),
    6: ("quest-section-active", "quest-section"),
    7: ("quest-objective-row", None),
    8: ("quest-reward-frame", None),
    9: ("quest-track-button", None),
    10: ("icon-quest-active", None),
    11: ("icon-quest-complete", None),
    12: ("icon-quest-talk", None),
    13: ("icon-quest-collect", None),
    14: ("icon-quest-deliver", None),
    15: ("icon-map-location", None),
    16: ("icon-track-pin", None),
    17: ("quest-complete-toast", None),
}

ICON_NAMES = [
    # row 0
    "icon-menu", "icon-pause", "icon-play", "icon-speed",
    "icon-world-map", "icon-character", "icon-inventory", "icon-scroll",
    # row 1
    "icon-book", "icon-dialogue", "icon-swap-character", "icon-attack",
    "icon-heart", "icon-stamina", "icon-coin", "icon-location",
    # row 2
    "icon-footprints", "icon-pendant", "icon-spellbook", "icon-settings",
    "icon-language", "icon-timeline", "icon-god-mode", "icon-tools",
    # row 3
    "icon-warning-sign", "icon-warning", "icon-success", "icon-error",
    "icon-info", "icon-emote-happy", "icon-emote-neutral", "icon-emote-angry",
]


def simple_group(sheet, mapping):
    comps = load(sheet)
    out = []
    for i, c in enumerate(comps):
        if i not in mapping:
            continue
        name, group = mapping[i]
        entry = {"name": name, "rect": rect(c)}
        if group:
            entry["group"] = group
        out.append(entry)
    return out


def icon_group():
    comps = load("07-icons")
    cells = {}  # (row,col) -> list of rects
    for c in comps:
        cx = (c["left"] + c["right"]) / 2
        cy = (c["top"] + c["bottom"]) / 2
        col = min(7, int(cx // 157))
        if cy < 420:
            row = 0
        elif cy < 660:
            row = 1
        elif cy < 870:
            row = 2
        else:
            row = 3
        cells.setdefault((row, col), []).append(rect(c))
    out = []
    for row in range(4):
        for col in range(8):
            boxes = cells.get((row, col))
            name = ICON_NAMES[row * 8 + col]
            if not boxes:
                continue  # recorded as missing in the audit, never faked
            out.append({"name": name, "rect": union(boxes), "group": "icon"})
    return out


def main():
    regions = {
        "_doc": "Committed crop rectangles for the WorldX wood-UI master sheets. "
                "rect = [left, top, right, bottom] in source-image pixels "
                "(right/bottom exclusive). 'group' members share one output "
                "canvas size (content centered) so UI states never jitter.",
        "panels": {"sheet": "01-panels.png", "out": "panels",
                   "regions": simple_group("01-panels", PANELS)},
        "buttons": {"sheet": "02-buttons.png", "out": "buttons",
                    "regions": simple_group("02-buttons", BUTTONS)},
        "hud": {"sheet": "03-hud.png", "out": "hud",
                "regions": simple_group("03-hud", HUD)},
        "dialogue": {"sheet": "04-dialogue.png", "out": "dialogue",
                     "regions": simple_group("04-dialogue", DIALOGUE)},
        "shop": {"sheet": "05-shop.png", "out": "shop",
                 "regions": simple_group("05-shop", SHOP)},
        "quests": {"sheet": "06-quests.png", "out": "quests",
                   "regions": simple_group("06-quests", QUESTS)},
        "icons": {"sheet": "07-icons.png", "out": "icons",
                  "regions": icon_group()},
    }
    path = os.path.join(HERE, "asset-regions.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(regions, f, indent=2)
    total = sum(len(g["regions"]) for k, g in regions.items() if k != "_doc")
    print(f"Wrote {path}: {total} regions across 7 groups")
    for k, g in regions.items():
        if k != "_doc":
            print(f"  {k}: {len(g['regions'])}")


if __name__ == "__main__":
    main()
