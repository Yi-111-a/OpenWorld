// server/src/agent-brain/planning/activity-labels.ts
//
// WX-ACT-REQ-001 — display-only Chinese labels for ActivityTag (spec/028). Pure lookup table,
// completely independent of the legacy action-executor label system (utils/action-labels.ts):
// this feeds a SEPARATE display field (CharacterState.planActivityLabel), never
// current_action/current_action_target, and is never read by needs-manager/action-executor.

import type { ActivityTag } from "./types.js";

const ACTIVITY_LABELS: Record<ActivityTag, string> = {
  open_shop: "卖酒中",
  work: "忙着干活",
  trade: "张罗生意",
  socialize: "闲逛",
  rest: "歇着呢",
  eat: "吃饭中",
  goal: "为心事奔忙",
};

/** The Chinese display label for an ActivityTag. Pure, total (every tag has an entry). */
export function activityLabelFor(tag: ActivityTag): string {
  return ACTIVITY_LABELS[tag];
}
