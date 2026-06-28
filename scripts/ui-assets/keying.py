"""Shared checkerboard-keying helpers for the WorldX wood-UI asset pipeline.

The seven AI-generated master sheets in
`client/public/assets/ui/worldx-wood/source/` ship as **opaque RGB** images
whose "transparent" background is actually a light/grey checkerboard pattern
painted directly into the pixels (verified: mode=RGB, no alpha channel; the
two checker colours measure ~(254,254,254) and ~(237,237,236)).

To recover real transparency we cannot simply key one flat colour. Instead we
detect "checkerboard-like" pixels (de-saturated AND bright enough to exclude
black ink linework) and flood that mask inward from the image border. Only
background reachable from the border is removed, so:

  * warm parchment interiors (e.g. ~(246,223,185)) stay opaque — they are
    saturated, not grey;
  * black ink outlines fully enclosed by a component stay opaque — they are
    never reached by the border flood even though they are de-saturated;
  * soft drop-shadows that darken the checkerboard below the value floor stay
    opaque (preserved, per the spec rule "do not cut wood-frame shadows").

This module performs NO file writes and never mutates the source images.
"""

from __future__ import annotations

import numpy as np
from PIL import Image
from scipy import ndimage

# Saturation = max(R,G,B) - min(R,G,B). Checkerboard greys measure 0-2.
# Allow a little slack for JPEG-like AI compression noise on the greys.
SAT_MAX = 26
# Value floor: checkerboard whites/greys are >=237; a soft shadow may pull them
# down, but black ink linework sits far below this. 140 cleanly separates them.
VALUE_MIN = 140


def load_rgb(path) -> Image.Image:
    """Load an image as RGB (drops any pre-existing alpha deterministically)."""
    return Image.open(path).convert("RGB")


# An enclosed checker "window" (e.g. a portrait socket the AI painted with the
# checkerboard) must also become transparent. We only clear an *enclosed*
# candidate region when it actually carries the two-tone checker texture, so a
# flat near-white label fill or a specular highlight stud stays opaque.
ENCLOSED_MIN_AREA = 600
CHECKER_BRIGHT = 248   # the lighter checker tone measures ~254
CHECKER_MID_LO = 180   # the darker checker tone measures ~237; shadowed lower
CHECKER_MID_HI = 242
CHECKER_FRAC = 0.12    # each tone must occupy this fraction of the region


def _is_checker_region(values: np.ndarray) -> bool:
    """True if a 1-D array of pixel values shows the bimodal checker texture."""
    n = values.size
    if n == 0:
        return False
    bright = float((values >= CHECKER_BRIGHT).mean())
    mid = float(((values >= CHECKER_MID_LO) & (values <= CHECKER_MID_HI)).mean())
    return bright >= CHECKER_FRAC and mid >= CHECKER_FRAC


def background_mask(rgb: Image.Image) -> np.ndarray:
    """Return a boolean H×W mask: True where the pixel is checkerboard background.

    A pixel is background if it is a de-saturated, bright "checker candidate"
    AND its connected region is either (a) reachable from the image border, or
    (b) an enclosed region large enough and carrying the two-tone checker
    texture (an interior portrait/socket window).
    """
    arr = np.asarray(rgb, dtype=np.int16)
    mx = arr.max(axis=2)
    mn = arr.min(axis=2)
    sat = mx - mn
    candidate = (sat <= SAT_MAX) & (mx >= VALUE_MIN)

    labels, n = ndimage.label(candidate)
    if n == 0:
        return np.zeros(candidate.shape, dtype=bool)
    border = np.concatenate(
        [labels[0, :], labels[-1, :], labels[:, 0], labels[:, -1]]
    )
    border_labels = set(int(v) for v in np.unique(border) if v != 0)

    keep = np.zeros(n + 1, dtype=bool)
    for lab in border_labels:
        keep[lab] = True
    # Examine remaining (enclosed) candidate regions for checker texture.
    slices = ndimage.find_objects(labels)
    for lab in range(1, n + 1):
        if keep[lab]:
            continue
        sl = slices[lab - 1]
        if sl is None:
            continue
        region = labels[sl] == lab
        if int(region.sum()) < ENCLOSED_MIN_AREA:
            continue
        vals = mx[sl][region]
        if _is_checker_region(vals):
            keep[lab] = True
    return keep[labels]


def keyed_rgba(rgb: Image.Image) -> Image.Image:
    """Return an RGBA copy of `rgb` with the checkerboard background made alpha=0."""
    bg = background_mask(rgb)
    rgba = np.dstack([np.asarray(rgb, dtype=np.uint8),
                      np.where(bg, 0, 255).astype(np.uint8)])
    return Image.fromarray(rgba, mode="RGBA")


def foreground_components(rgb: Image.Image, min_area: int = 900,
                          min_side: int = 12):
    """Detect connected foreground components (candidate croppable assets).

    Returns a list of dicts with bounding boxes (left, top, right, bottom in
    PIL convention where right/bottom are exclusive) plus area, sorted into
    reading order (top-to-bottom in row bands, then left-to-right).

    These are *candidates only*: final crop rectangles are committed by hand to
    asset-regions.json, per the pipeline rule that auto-detection may suggest
    but must not be the sole source of truth.
    """
    bg = background_mask(rgb)
    fg = ~bg
    # Close 1px gaps so a component's anti-aliased halo/ink stays one blob,
    # without merging neighbours that have a real transparent gutter.
    fg = ndimage.binary_closing(fg, structure=np.ones((3, 3)), iterations=1)
    labels, n = ndimage.label(fg)
    slices = ndimage.find_objects(labels)
    comps = []
    for idx, sl in enumerate(slices, start=1):
        if sl is None:
            continue
        ys, xs = sl
        top, bottom = ys.start, ys.stop
        left, right = xs.start, xs.stop
        w, h = right - left, bottom - top
        area = int((labels[sl] == idx).sum())
        if w < min_side or h < min_side:
            continue
        if w * h < min_area:
            continue
        comps.append({
            "left": int(left), "top": int(top),
            "right": int(right), "bottom": int(bottom),
            "width": int(w), "height": int(h), "area": area,
        })
    # Reading order: group into row bands by vertical overlap.
    comps.sort(key=lambda c: (c["top"], c["left"]))
    band_tol = 40
    bands: list[list[dict]] = []
    for c in comps:
        placed = False
        for band in bands:
            ref = band[0]
            if abs(c["top"] - ref["top"]) <= band_tol or (
                c["top"] < ref["bottom"] and c["bottom"] > ref["top"]
            ):
                band.append(c)
                placed = True
                break
        if not placed:
            bands.append([c])
    ordered = []
    for band in bands:
        band.sort(key=lambda c: c["left"])
        ordered.extend(band)
    return ordered
