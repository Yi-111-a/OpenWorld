# UI asset slicing pipeline (`worldx-wood`)

Deterministic, read-only-on-source pipeline that turns the seven AI-generated UI
master sheets into individual transparent PNGs, a manifest, and audit previews.

> This phase only **prepares assets**. It does not create or modify any business
> UI component, scene, system, server, or API. It never references the master
> sheets at runtime and never overwrites `source/`.

## Why a custom keyer was needed

The seven sheets in `client/public/assets/ui/worldx-wood/source/` are **opaque
RGB** (no alpha). Their "transparent" look is a light/grey **checkerboard
painted into the pixels** (the two tones measure ~`(254,254,254)` and
~`(237,237,236)`). A naive single-colour key fails, so `keying.py`:

1. flags **checker candidates** = de-saturated (`max-min ≤ 26`) **and** bright
   (`max ≥ 140`) — this excludes warm parchment and dark ink linework;
2. removes candidate regions that are **border-connected** (the outer
   background) **or** enclosed regions large enough and carrying the genuine
   **two-tone checker texture** (interior portrait/socket windows);
3. keeps everything else opaque, so wood-frame drop-shadows and anti-aliased
   edges survive.

## Scripts (run from the repo root)

| Script | What it does | Writes |
| --- | --- | --- |
| `inspect-assets.py` | Read-only audit: size/mode/alpha, checker confirmation, auto-detected component boxes | `_candidates/*.json`, `_candidates/*.overlay.png` |
| `build-regions.py` | Binds reviewed boxes → stable filenames; merges over-split icon glyphs into the 8×4 grid | `asset-regions.json` |
| `crop-assets.py` | Keys + crops each committed rectangle, trims, re-pads, normalises state-group canvases | `generated/<group>/*.png` |
| `build-contact-sheet.py` | Checkerboard-backed previews with filename labels | `previews/preview-*.png`, `previews/asset-contact-sheet.png` |
| `build-manifest.py` | Measures 9-slice insets, classifies quality, lists missing | `manifests/asset-manifest.json` |

```bash
python scripts/ui-assets/inspect-assets.py
python scripts/ui-assets/build-regions.py
python scripts/ui-assets/crop-assets.py
python scripts/ui-assets/build-contact-sheet.py
python scripts/ui-assets/build-manifest.py
```

`asset-regions.json` is the committed source of truth for crop rectangles
(`rect = [left, top, right, bottom]`, right/bottom exclusive). Auto-detection
only *suggests* boxes; final rectangles live in that file. Members of a `group`
share one output canvas size (content centred) so UI states never jitter.

## Determinism

No clock or RNG anywhere. Same source bytes → byte-identical `generated/` PNGs,
manifest, and previews on every run.

## Requirements

Python 3.11 with **Pillow**, **numpy**, **scipy** (already present in this
environment — no new heavy dependency added).
