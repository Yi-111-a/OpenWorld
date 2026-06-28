// Helpers for working with worldx-wood asset descriptors.
// Pure, dependency-free, no runtime JSON reads, no gameplay coupling.

import { worldxWoodAssets, worldxWoodMissing } from "./worldx-wood-assets";
import type {
  MissingAssetDescriptor,
  NineSliceInsets,
  UiAssetDescriptor,
  UiAssetGroup,
} from "./worldx-wood-types";

type Assets = typeof worldxWoodAssets;

const isDev: boolean =
  typeof import.meta !== "undefined" && Boolean(import.meta.env?.DEV);

const warnedKeys = new Set<string>();

/**
 * Warn exactly once (dev only) when code reaches for an asset that is missing
 * or otherwise unusable. Silent in production so logs stay clean.
 */
export function warnMissingAssetOnce(key: string, detail?: string): void {
  if (!isDev) return;
  if (warnedKeys.has(key)) return;
  warnedKeys.add(key);
  // eslint-disable-next-line no-console -- dev-only diagnostic
  console.warn(
    `[worldx-wood] UI asset unavailable: ${key}` +
      (detail ? ` — ${detail}` : ""),
  );
}

/** Resolve the Vite public path for an asset (single source of truth). */
export function resolveAssetPath(asset: UiAssetDescriptor): string {
  return asset.path;
}

/** True when the asset can be safely stretched via 9-slice border-image. */
export function isNineSliceAsset(
  asset: UiAssetDescriptor | undefined | null,
): asset is UiAssetDescriptor & { nineSlice: NineSliceInsets } {
  return Boolean(asset && asset.nineSlice !== null);
}

/** True when the asset must keep its native size (no stretching). */
export function isFixedSizeAsset(
  asset: UiAssetDescriptor | undefined | null,
): boolean {
  if (!asset) return true;
  return asset.quality === "fixed-size-only" || asset.nineSlice === null;
}

/** True when the asset is flagged for hand-editing before production use. */
export function isNeedsEditAsset(
  asset: UiAssetDescriptor | undefined | null,
): boolean {
  return Boolean(asset && asset.quality === "needs-edit");
}

/**
 * Type-safe lookup by group + property name. Returns the descriptor, or
 * `undefined` (with a one-time dev warning) when the name does not exist.
 */
export function getUiAsset<G extends UiAssetGroup>(
  group: G,
  name: keyof Assets[G] & string,
): Assets[G][typeof name] | undefined {
  const bucket = worldxWoodAssets[group] as Record<string, UiAssetDescriptor>;
  const asset = bucket?.[name] as Assets[G][typeof name] | undefined;
  if (!asset) warnMissingAssetOnce(`${group}.${String(name)}`, "no such asset");
  return asset;
}

/** Look up a "missing" entry (a desired component the source never had). */
export function getMissingAsset(
  name: string,
): MissingAssetDescriptor | undefined {
  return worldxWoodMissing.find((m) => m.name === name);
}

export { worldxWoodAssets, worldxWoodMissing };
