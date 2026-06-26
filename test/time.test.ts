import { describe, it, expect } from "vitest";
import {
  tickToSceneTime,
  tickToSceneTimeWithPeriod,
  getTimePeriodLabel,
  getNaturalDayTicks,
  getSceneTickLimit,
  absoluteTick,
  compareGameTime,
  relativeTimeLabel,
  type SceneTimeConfig,
} from "../server/src/utils/time-helpers.js";

// WX-HARNESS-REQ-002 / WX-HARNESS-TEST-002 — 时间推进纯函数现状行为测试。

const closed15: SceneTimeConfig = {
  sceneType: "closed",
  startTime: "08:00",
  tickDurationMinutes: 15,
  maxTicks: null,
  sceneDay: 1,
  displayFormat: "modern",
  multiDay: { enabled: false, endOfDayText: "", newDayText: "", nextDayStartTime: "08:00" },
};

describe("time-helpers: tickToSceneTime", () => {
  it("按 tickDurationMinutes 线性推进，从 startTime 起算", () => {
    expect(tickToSceneTime(0, closed15)).toBe("08:00");
    expect(tickToSceneTime(1, closed15)).toBe("08:15");
    expect(tickToSceneTime(4, closed15)).toBe("09:00");
  });

  it("跨午夜按 24 小时取模", () => {
    expect(tickToSceneTime(64, closed15)).toBe("00:00"); // 08:00 + 64*15min = 24:00
  });

  it("ancient_chinese 显示格式带时辰", () => {
    const ancient: SceneTimeConfig = { ...closed15, displayFormat: "ancient_chinese" };
    const s = tickToSceneTime(0, ancient);
    expect(s).toContain("时");
    expect(s).toContain("(08:00)");
  });
});

describe("time-helpers: 时段与刻度", () => {
  it("getTimePeriodLabel 按小时归类时段", () => {
    expect(getTimePeriodLabel(0, closed15)).toBe("清晨"); // 08:00
    expect(getTimePeriodLabel(16, closed15)).toBe("中午"); // 12:00
    expect(getTimePeriodLabel(40, closed15)).toBe("傍晚"); // 18:00
    expect(getTimePeriodLabel(44, closed15)).toBe("晚上"); // 19:00
  });

  it("tickToSceneTimeWithPeriod 组合时间与时段", () => {
    expect(tickToSceneTimeWithPeriod(0, closed15)).toBe("08:00（清晨）");
  });

  it("getNaturalDayTicks = 一天分钟数 / tick 时长", () => {
    expect(getNaturalDayTicks(closed15)).toBe(96); // 1440/15
  });

  it("closed 场景的刻度上限退化为自然日刻度", () => {
    expect(getSceneTickLimit(closed15)).toBe(96);
  });
});

describe("time-helpers: GameTime 运算", () => {
  it("absoluteTick 把 day/tick 折算为单调递增的绝对刻度", () => {
    const perScene = getSceneTickLimit(closed15);
    expect(absoluteTick({ day: 1, tick: 0 })).toBe(0);
    expect(absoluteTick({ day: 2, tick: 3 })).toBe(perScene + 3);
  });

  it("compareGameTime 先比 day 再比 tick", () => {
    expect(compareGameTime({ day: 1, tick: 5 }, { day: 1, tick: 5 })).toBe(0);
    expect(compareGameTime({ day: 1, tick: 5 }, { day: 1, tick: 6 })).toBeLessThan(0);
    expect(compareGameTime({ day: 2, tick: 0 }, { day: 1, tick: 90 })).toBeGreaterThan(0);
  });

  it("relativeTimeLabel 给出口语化的相对时间", () => {
    const now = { day: 3, tick: 10 };
    expect(relativeTimeLabel(3, 9, now)).toBe("刚才");
    expect(relativeTimeLabel(2, 0, now)).toBe("昨天");
    expect(relativeTimeLabel(1, 0, now)).toBe("2天前");
  });
});
