import { appContext } from "../../services/app-context.js";
import * as memoryStore from "../../store/memory-store.js";
import * as eventStore from "../../store/event-store.js";
import { enrichEventTime } from "./events.js";
import { createDiaryRouter } from "./diary-compose.js";

/**
 * WX-UX-REQ-003 — GET /api/diary/:characterId?day=N 的真实接线。
 * 只读：仅 SELECT（memories / events / 角色档案 / 当前游戏日），不写任何状态、不调 LLM。
 * 组装逻辑（确定性模板）见 diary-compose.ts。
 */
const router = createDiaryRouter({
  getCharacterName(characterId) {
    try {
      return appContext.characterManager.getProfile(characterId).name;
    } catch {
      // getProfile 对未知角色抛错 → 按契约翻译为 null（路由层回 404），与 characters.ts 同款流控。
      return null;
    }
  },
  getCurrentDay() {
    return appContext.worldManager.getCurrentTime().day;
  },
  getMemoriesForDay(characterId, day) {
    return memoryStore
      .getMemoriesByCharacter(characterId)
      .filter((m) => m.gameDay === day)
      .map((m) => ({
        id: m.id,
        type: m.type,
        content: m.content,
        gameDay: m.gameDay,
        gameTick: m.gameTick,
        importance: m.importance,
        emotionalValence: m.emotionalValence,
      }));
  },
  getEventsForDay(day) {
    return eventStore
      .queryEvents({ fromDay: day, toDay: day })
      .map(enrichEventTime)
      .map((e) => ({
        id: e.id,
        type: e.type,
        actorId: e.actorId,
        targetId: e.targetId,
        gameDay: e.gameDay,
        gameTick: e.gameTick,
        timeString: e.timeString,
        data: e.data ?? {},
      }));
  },
  nameOf(characterId) {
    try {
      return appContext.characterManager.getProfile(characterId).name;
    } catch {
      // 未知对话对象（如已删角色）：回退显示其 id，见 diary-compose.nameOf 契约。
      return undefined;
    }
  },
});

export default router;
