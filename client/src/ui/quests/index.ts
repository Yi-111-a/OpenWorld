// Barrel for the Phase 6 quest domain layer.
export type {
  QuestPresentationState,
  QuestServerStatus,
  QuestCompletionHint,
  QuestViewModel,
  QuestViewSnapshot,
} from "./quest-types";
export { toQuestViewModel, toQuestViewModels } from "./quest-adapter";
export {
  completionHintFor,
  presentationStateFor,
} from "./quest-derived-state";
export { objectiveTextFor, sortViewModelsForJournal } from "./quest-utils";
export {
  useQuestsView,
  getOfferedByGiver,
  getAcceptedByGiver,
  getCompletableByGiver,
  categorizeForJournal,
  type QuestSnapshotResult,
} from "./quest-query-hooks";
export { useAcceptQuest, useCompleteQuest } from "./quest-mutations";
export { buildQuestDialogueOptions } from "./quest-dialogue-options";
export { questErrorI18nKey, questErrorIsTerminal } from "./quest-errors";
export {
  MAX_TRACKED,
  STORAGE_KEY as QUEST_TRACKING_STORAGE_KEY,
  getTrackedFor,
  toggleTracked,
  autoTrackOnAccept,
  untrack,
  pruneAgainst,
  loadFromStorage,
  saveToStorage,
  questTrackingActions,
  useQuestTrackingState,
  useTrackedQuestIds,
  __resetQuestTrackingForTests,
  type TrackingState,
  type ToggleResult,
  type StorageLike,
} from "./quest-tracking-store";
