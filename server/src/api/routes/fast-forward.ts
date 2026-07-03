import { appContext } from "../../services/app-context.js";
import {
  beginSimulationTick,
  getSimulationBusyMessage,
  isSimulationBusy,
} from "../../services/simulation-activity.js";
import { buildWorldTimeInfo, getTicksPerScene } from "../../utils/time-helpers.js";
import { createFastForwardRouter } from "./fast-forward-core.js";

/**
 * WX-UX-REQ-002 — POST /api/fastforward/skip-to-morning 的真实接线。
 * 引擎零改动：只循环调用现有 appContext.simulationEngine.simulateTick()，
 * 每 tick 走 simulation-activity 活动守卫，并照常广播 tick_events。
 * 循环/边界逻辑（含 cycleTicks+1 硬上限）见 fast-forward-core.ts。
 */
const router = createFastForwardRouter({
  getCurrentTime: () => appContext.worldManager.getCurrentTime(),
  getCycleTicks: () => getTicksPerScene(),
  simulateTick: () => appContext.simulationEngine.simulateTick(),
  isBusy: isSimulationBusy,
  busyMessage: getSimulationBusyMessage,
  beginTick: beginSimulationTick,
  buildTimeInfo: (time) => buildWorldTimeInfo(time),
  onTickEvents: (gameTime, events) =>
    appContext.eventBus.emit("tick_events", { gameTime, events }),
  emitStatus: (payload) => appContext.eventBus.emit("simulation_status", payload),
});

export default router;
