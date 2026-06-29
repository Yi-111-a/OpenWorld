// React hooks that compose the (existing) useQuests query with the (existing)
// useInventory query into Phase 6's QuestViewSnapshot. NO second cache — the
// snapshot is recomputed from query data via useMemo. Selectors exposed for
// the dialogue enrichment / HUD tracker / journal so they all read from the
// same source.

import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useQuests } from "../queries/quest-queries";
import { useInventory } from "../queries/inventory-queries";
import { useCharactersList } from "../queries/character-queries";
import { toQuestViewModels } from "./quest-adapter";
import type {
  QuestViewModel,
  QuestViewSnapshot,
} from "./quest-types";
import type { CharacterInfo } from "../../types/api";

const EMPTY_QUESTS: QuestViewModel[] = [];
const EMPTY_BY_GIVER: Map<string, QuestViewModel[]> = new Map();
const EMPTY_BY_ID: Map<string, QuestViewModel> = new Map();

function emptySnapshot(): QuestViewSnapshot {
  return {
    controlledCharacterId: "",
    quests: EMPTY_QUESTS,
    byId: EMPTY_BY_ID,
    byGiver: EMPTY_BY_GIVER,
  };
}

export interface QuestSnapshotResult {
  snapshot: QuestViewSnapshot;
  /** From the underlying useQuests query — for loading/error UI states. */
  isLoading: boolean;
  isError: boolean;
}

/**
 * The one place that turns wire QuestInfo[] into QuestViewModel[]. Components
 * that need a snapshot call this; components that need a single selector use
 * the dedicated wrappers below (which call this once).
 */
export function useQuestsView(controlledCharacterId: string | null): QuestSnapshotResult {
  const { t } = useTranslation();
  const quests = useQuests(controlledCharacterId);
  const inventory = useInventory(controlledCharacterId);
  const chars = useCharactersList();

  const resolveCharName = useMemo(() => {
    const list = chars.data ?? [];
    const byId = new Map<string, CharacterInfo>(list.map((c) => [c.id, c]));
    return (id: string): string | null => byId.get(id)?.name ?? null;
  }, [chars.data]);

  const snapshot = useMemo<QuestViewSnapshot>(() => {
    if (!controlledCharacterId || !quests.data) return emptySnapshot();
    const list = toQuestViewModels(quests.data.quests ?? [], {
      t,
      inventory: inventory.data,
      resolveCharName,
    });
    const byId = new Map<string, QuestViewModel>();
    const byGiver = new Map<string, QuestViewModel[]>();
    for (const q of list) {
      byId.set(q.id, q);
      const bucket = byGiver.get(q.giverId);
      if (bucket) bucket.push(q);
      else byGiver.set(q.giverId, [q]);
    }
    return {
      controlledCharacterId,
      quests: list,
      byId,
      byGiver,
    };
  }, [controlledCharacterId, quests.data, inventory.data, resolveCharName, t]);

  return {
    snapshot,
    isLoading: quests.isLoading,
    isError: quests.isError,
  };
}

// ── Selectors (pure; called by components) ─────────────────────────────────

export function getOfferedByGiver(
  snapshot: QuestViewSnapshot,
  npcId: string | null,
): QuestViewModel[] {
  if (!npcId) return EMPTY_QUESTS;
  const bucket = snapshot.byGiver.get(npcId);
  if (!bucket) return EMPTY_QUESTS;
  return bucket.filter((q) => q.serverStatus === "offered");
}

export function getAcceptedByGiver(
  snapshot: QuestViewSnapshot,
  npcId: string | null,
): QuestViewModel[] {
  if (!npcId) return EMPTY_QUESTS;
  const bucket = snapshot.byGiver.get(npcId);
  if (!bucket) return EMPTY_QUESTS;
  return bucket.filter((q) => q.serverStatus === "accepted");
}

export function getCompletableByGiver(
  snapshot: QuestViewSnapshot,
  npcId: string | null,
): QuestViewModel[] {
  return getAcceptedByGiver(snapshot, npcId);
}

export function categorizeForJournal(snapshot: QuestViewSnapshot): {
  inProgress: QuestViewModel[];
  readyToComplete: QuestViewModel[];
  completed: QuestViewModel[];
} {
  const inProgress: QuestViewModel[] = [];
  const readyToComplete: QuestViewModel[] = [];
  const completed: QuestViewModel[] = [];
  for (const q of snapshot.quests) {
    if (q.presentationState === "completed") completed.push(q);
    else if (q.presentationState === "ready_to_complete") readyToComplete.push(q);
    else if (q.presentationState === "in_progress") inProgress.push(q);
    // Offered is intentionally NOT surfaced in the journal — players accept
    // through dialogue (spec §13).
  }
  return { inProgress, readyToComplete, completed };
}
