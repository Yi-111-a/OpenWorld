"""Build asset-manifest.json: per-asset path/size, 9-slice insets, quality class.

9-slice insets are measured, not guessed: for a rectangular wood frame we walk
inward from each edge along several central scanlines until the dark wood border
gives way to the lighter parchment / transparent interior. The border thickness
on each side becomes top/right/bottom/left. Assets whose silhouette is round,
tailed, or carries a centred ornament (icons, pins, speech bubbles, dividers,
continue arrows, selection corners, round portrait rings) cannot 9-slice
cleanly and are recorded with nineSlice=null plus a reason.

Quality classes (per spec):
  approved          ready to use as-is (icons) or as a clean 9-slice frame
  usable-with-css   needs a CSS overlay (e.g. a fill bar inside an HP track)
  fixed-size-only   no valid 9-slice; use at a fixed size or tile manually
  needs-edit        light editing required (e.g. an empty keycap needs a glyph)
  regenerate        quality too low; re-generate the source component
  missing           a desired component the source sheet does not contain
"""

from __future__ import annotations

import json
import os

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
GEN_DIR = os.path.join(ROOT, "client", "public", "assets", "ui",
                       "worldx-wood", "generated")
MAN_PATH = os.path.join(ROOT, "client", "public", "assets", "ui",
                        "worldx-wood", "manifests", "asset-manifest.json")
CROP = os.path.join(HERE, "_candidates", "_crop-result.json")

# --- which components are rectangular fillable frames (9-slice candidates) ---
NON_STRETCH = {
    # round / tailed / centred-ornament / pictogram silhouettes
    "panels": {"divider-horizontal", "divider-vertical"},
    "buttons": {"notification-badge", "button-close-normal"},
    "hud": {"portrait-frame-round"},
    "dialogue": {"dialogue-speech-bubble", "character-selection-ring",
                 "dialogue-continue-01", "dialogue-continue-02",
                 "dialogue-continue-03", "character-selection-corner-tl",
                 "character-selection-corner-bl", "character-selection-corner-tr",
                 "character-selection-corner-br"},
    "shop": {"goods-divider", "scrollbar-thumb-normal", "scrollbar-thumb-hover",
             "price-tag-frame"},
    "quests": {"icon-quest-active", "icon-quest-complete", "icon-quest-talk",
               "icon-quest-collect", "icon-quest-deliver", "icon-map-location",
               "icon-track-pin", "quest-complete-toast"},
    "icons": "ALL",
}

# components that need a CSS fill/overlay rather than being drawn as-is
USABLE_WITH_CSS = {
    "hud": {"hp-track", "stamina-track", "progress-track"},
}

# empty keycap frames that carry no glyph in the source -> need a glyph drawn
NEEDS_EDIT = {
    "buttons": {"button-plus-normal", "button-plus-pressed", "button-minus-normal",
                "button-minus-pressed", "button-arrow-left-normal",
                "button-arrow-left-pressed", "button-arrow-right-normal",
                "button-arrow-right-pressed", "keycap-empty", "keycap-hover",
                "keycap-pressed"},
    # wide plain bar tagged as a reputation state but lacks a reputation emblem
    "shop": {"reputation-neutral-frame"},
}


def camel(name: str) -> str:
    parts = name.split("-")
    return parts[0] + "".join(p.capitalize() for p in parts[1:])


def measure_nineslice(img: Image.Image):
    """Measure border insets by walking inward from each edge.

    Returns (top, right, bottom, left) or None if the frame has no clear
    light interior (so 9-slice would distort it).
    """
    arr = np.asarray(img, dtype=np.int16)
    h, w = arr.shape[:2]
    alpha = arr[:, :, 3]
    val = arr[:, :, :3].max(axis=2)
    # "interior" = opaque-and-light (parchment) OR transparent window.
    light = ((alpha > 40) & (val >= 165)) | (alpha <= 40)
    # border = opaque-and-dark (wood)
    dark = (alpha > 40) & (val < 165)

    def inset(line_dark, line_light):
        # distance from start until we leave the dark border and enter interior
        i = 0
        n = len(line_dark)
        while i < n and not line_dark[i]:
            i += 1            # skip leading transparent pad
        start = i
        while i < n and line_dark[i]:
            i += 1            # cross the wood border
        # require an interior light run right after the border
        if i >= n or not line_light[i]:
            return None
        return i              # inset measured from absolute edge

    # sample three scanlines near the centre and take the median, robust to studs
    def sample(axis):
        insets_a, insets_b = [], []
        coords = [int(h * f) if axis == "h" else int(w * f)
                  for f in (0.4, 0.5, 0.6)]
        for cc in coords:
            if axis == "h":
                ld, ll = dark[cc, :], light[cc, :]
                ia = inset(ld, ll)
                ib = inset(ld[::-1], ll[::-1])
            else:
                ld, ll = dark[:, cc], light[:, cc]
                ia = inset(ld, ll)
                ib = inset(ld[::-1], ll[::-1])
            if ia is not None:
                insets_a.append(ia)
            if ib is not None:
                insets_b.append(ib)
        if not insets_a or not insets_b:
            return None, None
        return int(np.median(insets_a)), int(np.median(insets_b))

    left, right = sample("h")
    top, bottom = sample("v")
    if None in (left, right, top, bottom):
        return None
    # sanity: a positive tileable centre must remain
    if left + right >= w - 4 or top + bottom >= h - 4:
        return None
    if min(left, right, top, bottom) < 4:
        return None
    return {"top": top, "right": right, "bottom": bottom, "left": left,
            "repeat": "stretch"}


def classify(group, name, nineslice):
    if group in NEEDS_EDIT and name in NEEDS_EDIT[group]:
        return "needs-edit"
    if group in USABLE_WITH_CSS and name in USABLE_WITH_CSS[group]:
        return "usable-with-css"
    if group == "icons":
        return "approved"
    if nineslice is not None:
        return "approved"
    return "fixed-size-only"


def is_non_stretch(group, name):
    ns = NON_STRETCH.get(group)
    if ns == "ALL":
        return True
    return bool(ns and name in ns)


def reason_for_null(group, name):
    if group == "icons":
        return "square pictogram; scale uniformly, not 9-slice"
    table = {
        "divider-horizontal": "thin rule with a centred ornament; stretch X only or use fixed",
        "divider-vertical": "thin rule with a centred ornament; stretch Y only or use fixed",
        "notification-badge": "round badge; no rectangular border to slice",
        "button-close-normal": "round button; no rectangular border to slice",
        "portrait-frame-round": "circular frame; 9-slice would deform the ring",
        "dialogue-speech-bubble": "has a pointer tail; slicing would distort the tail",
        "character-selection-ring": "circular ring; not sliceable",
        "goods-divider": "thin rule; use fixed width or tile",
        "price-tag-frame": "shaped tag with a centred motif",
    }
    if name in table:
        return table[name]
    if name.startswith("dialogue-continue"):
        return "directional arrow glyph; fixed size"
    if name.startswith("character-selection-corner"):
        return "L-shaped corner bracket; fixed size, anchor to corners"
    if name.startswith("icon-") or name.startswith("scrollbar-thumb"):
        return "small shaped sprite; fixed size"
    if name.startswith("quest-complete-toast"):
        return "banner with a centred medallion; stretch ends only"
    return "no clear light interior; use at fixed size"


# Desired components from the design brief that the source sheets do NOT depict.
MISSING = [
    {"name": "scrollbar-thumb-dragging", "group": "shop",
     "note": "only normal/hover thumb tones present in 05-shop"},
    {"name": "button-plus-glyph", "group": "buttons",
     "note": "source small squares are empty keycaps; '+' glyph not drawn"},
    {"name": "button-minus-glyph", "group": "buttons",
     "note": "source small squares are empty keycaps; '-' glyph not drawn"},
    {"name": "button-arrow-glyph", "group": "buttons",
     "note": "source small squares are empty keycaps; arrow glyph not drawn"},
    {"name": "icon-follow", "group": "icons",
     "note": "aliased: icon-footprints / icon-swap-character cover this intent"},
    {"name": "icon-memory", "group": "icons",
     "note": "aliased: icon-pendant / icon-book may serve memory UI"},
    {"name": "icon-shop", "group": "icons",
     "note": "no dedicated shop pictogram; reuse icon-coin or quest pouch art"},
    {"name": "icon-events", "group": "icons",
     "note": "no dedicated events pictogram in 07-icons"},
    {"name": "icon-debug", "group": "icons",
     "note": "icon-tools is the closest; no separate debug glyph"},
    {"name": "icon-close", "group": "icons",
     "note": "use buttons/button-close-normal (round) instead"},
    {"name": "icon-reputation-friendly", "group": "icons",
     "note": "reputation is conveyed by shop/*-frame plates, not an icon"},
    {"name": "icon-reputation-neutral", "group": "icons",
     "note": "reputation is conveyed by shop/*-frame plates, not an icon"},
    {"name": "icon-reputation-wary", "group": "icons",
     "note": "reputation is conveyed by shop/*-frame plates, not an icon"},
]


def main():
    crop = json.load(open(CROP, encoding="utf-8"))
    manifest = {
        "_doc": "WorldX wood-UI cropped-asset manifest. Keys are "
                "'<group>.<camelCaseName>'. nineSlice insets are in pixels from "
                "each edge (top/right/bottom/left); null means the asset is not "
                "9-sliceable (see reason). 'quality' classifies readiness. This "
                "manifest is metadata only; the game loads the PNGs by path.",
        "generatedFrom": "client/public/assets/ui/worldx-wood/source/*.png",
        "assets": {},
        "missing": MISSING,
    }
    counts = {}
    for r in crop:
        group, name = r["group"], r["name"]
        path_fs = os.path.join(GEN_DIR, group, f"{name}.png")
        img = Image.open(path_fs).convert("RGBA")
        nine = None
        if not is_non_stretch(group, name):
            nine = measure_nineslice(img)
        quality = classify(group, name, nine)
        entry = {
            "path": r["path"],
            "width": img.width,
            "height": img.height,
            "stateGroup": r["stateGroup"],
            "nineSlice": nine,
            "quality": quality,
        }
        if nine is None and group != "icons" and is_non_stretch(group, name):
            entry["nineSliceReason"] = reason_for_null(group, name)
        elif nine is None and group != "icons":
            entry["nineSliceReason"] = reason_for_null(group, name)
        elif group == "icons":
            entry["nineSliceReason"] = reason_for_null(group, name)
        manifest["assets"][f"{group}.{camel(name)}"] = entry
        counts[quality] = counts.get(quality, 0) + 1

    os.makedirs(os.path.dirname(MAN_PATH), exist_ok=True)
    with open(MAN_PATH, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)
    print(f"Wrote {MAN_PATH}")
    print("assets:", len(manifest["assets"]), " missing:", len(MISSING))
    print("quality breakdown:", json.dumps(counts, indent=0))
    nine_n = sum(1 for a in manifest["assets"].values() if a["nineSlice"])
    print("9-sliceable:", nine_n)


if __name__ == "__main__":
    main()
