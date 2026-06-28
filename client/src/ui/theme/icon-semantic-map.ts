// Semantic icon map: business code references *meaning* (e.g. "follow"), never
// a raw filename (e.g. icon-footprints.png). Where the source sheet has no
// exact glyph we record an explicit alias with lowered confidence, so the UI
// Preview can flag it for human confirmation. Nothing is faked.

import { worldxWoodAssets } from "./worldx-wood-assets";
import type { UiAssetDescriptor } from "./worldx-wood-types";

const I = worldxWoodAssets.icons;
const Q = worldxWoodAssets.quests;

export type IconConfidence = "exact" | "alias";
export type IconCategory =
  | "system"
  | "gameplay"
  | "status"
  | "reputation"
  | "developer";

export interface SemanticIconEntry {
  readonly asset: UiAssetDescriptor;
  readonly confidence: IconConfidence;
  readonly category: IconCategory;
  /** Shown in dev/preview for alias entries to invite human confirmation. */
  readonly note?: string;
}

export const semanticIcons = {
  // --- system ---
  menu: { asset: I.iconMenu, confidence: "exact", category: "system" },
  pause: { asset: I.iconPause, confidence: "exact", category: "system" },
  play: { asset: I.iconPlay, confidence: "exact", category: "system" },
  speed: { asset: I.iconSpeed, confidence: "exact", category: "system" },
  settings: { asset: I.iconSettings, confidence: "exact", category: "system" },
  language: { asset: I.iconLanguage, confidence: "exact", category: "system" },
  worldMap: { asset: I.iconWorldMap, confidence: "exact", category: "system" },
  info: { asset: I.iconInfo, confidence: "exact", category: "system" },
  scroll: { asset: I.iconScroll, confidence: "exact", category: "system" },

  // --- gameplay ---
  character: { asset: I.iconCharacter, confidence: "exact", category: "gameplay" },
  inventory: { asset: I.iconInventory, confidence: "exact", category: "gameplay" },
  dialogue: { asset: I.iconDialogue, confidence: "exact", category: "gameplay" },
  attack: { asset: I.iconAttack, confidence: "exact", category: "gameplay" },
  coin: { asset: I.iconCoin, confidence: "exact", category: "gameplay" },
  location: { asset: I.iconLocation, confidence: "exact", category: "gameplay" },
  book: { asset: I.iconBook, confidence: "exact", category: "gameplay" },
  spellbook: { asset: I.iconSpellbook, confidence: "exact", category: "gameplay" },
  swap: { asset: I.iconSwapCharacter, confidence: "exact", category: "gameplay" },
  quest: { asset: Q.iconQuestActive, confidence: "exact", category: "gameplay" },
  questTalk: { asset: Q.iconQuestTalk, confidence: "exact", category: "gameplay" },
  questCollect: { asset: Q.iconQuestCollect, confidence: "exact", category: "gameplay" },
  questDeliver: { asset: Q.iconQuestDeliver, confidence: "exact", category: "gameplay" },
  questComplete: { asset: Q.iconQuestComplete, confidence: "exact", category: "gameplay" },
  mapLocation: { asset: Q.iconMapLocation, confidence: "exact", category: "gameplay" },
  trackPin: { asset: Q.iconTrackPin, confidence: "exact", category: "gameplay" },
  follow: {
    asset: I.iconFootprints,
    confidence: "alias",
    category: "gameplay",
    note: "footprints used for the follow/track action",
  },
  memory: {
    asset: I.iconPendant,
    confidence: "alias",
    category: "gameplay",
    note: "jade pendant used for the memory concept",
  },

  // --- status ---
  heart: { asset: I.iconHeart, confidence: "exact", category: "status" },
  stamina: { asset: I.iconStamina, confidence: "exact", category: "status" },
  success: { asset: I.iconSuccess, confidence: "exact", category: "status" },
  warning: { asset: I.iconWarning, confidence: "exact", category: "status" },
  error: { asset: I.iconError, confidence: "exact", category: "status" },
  warningSign: { asset: I.iconWarningSign, confidence: "exact", category: "status" },

  // --- reputation (no dedicated source glyphs; emotes aliased, low confidence) ---
  reputationFriendly: {
    asset: I.iconEmoteHappy,
    confidence: "alias",
    category: "reputation",
    note: "happy emote stands in for friendly reputation",
  },
  reputationNeutral: {
    asset: I.iconEmoteNeutral,
    confidence: "alias",
    category: "reputation",
    note: "neutral emote stands in for neutral reputation",
  },
  reputationWary: {
    asset: I.iconEmoteAngry,
    confidence: "alias",
    category: "reputation",
    note: "angry emote stands in for wary reputation",
  },

  // --- developer ---
  godMode: { asset: I.iconGodMode, confidence: "exact", category: "developer" },
  timeline: { asset: I.iconTimeline, confidence: "exact", category: "developer" },
  debug: {
    asset: I.iconTools,
    confidence: "alias",
    category: "developer",
    note: "tools glyph used for debug",
  },
} as const satisfies Record<string, SemanticIconEntry>;

export type SemanticIconName = keyof typeof semanticIcons;

export function getSemanticIcon(name: SemanticIconName): SemanticIconEntry {
  return semanticIcons[name];
}
