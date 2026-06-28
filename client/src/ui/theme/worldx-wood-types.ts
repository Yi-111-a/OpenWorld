// Type-safe descriptors for the cropped "worldx-wood" UI asset set.
//
// These types describe the assets produced by the asset-slicing phase
// (see scripts/ui-assets/ and docs/ui-redesign/generated-assets-*.md). The
// concrete data lives in the GENERATED file `worldx-wood-assets.ts`, derived
// from `client/public/assets/ui/worldx-wood/manifests/asset-manifest.json`.
//
// Nothing here touches gameplay, the event bus, or window.__WX*__ contracts.

export type AssetQuality =
  | "approved"
  | "usable-with-css"
  | "fixed-size-only"
  | "needs-edit"
  | "regenerate"
  | "missing";

export interface NineSliceInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface UiAssetDescriptor {
  /** Stable identity, "<group>.<camelName>" (mirrors the manifest key). */
  readonly key: string;
  /** Vite public path, e.g. "/assets/ui/worldx-wood/generated/panels/...png". */
  readonly path: string;
  readonly width: number;
  readonly height: number;
  readonly quality: AssetQuality;
  /** Border insets when 9-sliceable; null when the asset must stay fixed-size. */
  readonly nineSlice: NineSliceInsets | null;
  /** Shared canvas tag for normalised state groups (button states, slots, ...). */
  readonly stateGroup?: string | null;
  /** Why nineSlice is null / extra notes carried from the manifest. */
  readonly reason?: string;
}

export type UiAssetGroup =
  | "panels"
  | "buttons"
  | "hud"
  | "dialogue"
  | "shop"
  | "quests"
  | "icons";

/** A desired-but-absent component the source sheets never depicted. */
export interface MissingAssetDescriptor {
  readonly name: string;
  readonly group: string;
  readonly note: string;
}
