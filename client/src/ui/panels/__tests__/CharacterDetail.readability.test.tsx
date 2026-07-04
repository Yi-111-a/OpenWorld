import { describe, it, expect, vi } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import type {
  CharacterDetail as CharDetailType,
  CharacterInfo,
  LocationInfo,
  MemoryEntry,
  SimulationEvent,
} from "../../../types/api";

// WX-UX-REQ-010（WX-UX-AC-010a~e）/ WX-UX-TEST-010 —— 人物详情面板文字须为深色系
// （相对亮度 < 0.35，disabled 态放宽到 < 0.55），保证在 CharacterProfileAdapter →
// PixelModal → PixelPanel variant="paper" 的羊皮纸浅色底（新版 HUD 默认路径）上
// 可读。loader 全部注入/mock，不走网络、不引入随机或挂钟。

const detail: CharDetailType = {
  profile: {
    id: "npc_1",
    name: "老周",
    role: "酒馆老板",
    nickname: "老周",
    coreMotivation: "把酒馆开下去",
    coreValues: ["诚信"],
    speakingStyle: "直爽",
    fears: ["孤独"],
    socialStyle: "热情",
    tags: [],
  },
  state: {
    location: "loc_tavern",
    currentAction: "serving",
    currentActionLabel: "招呼客人",
    emotionValence: 0,
    emotionArousal: 0,
    curiosity: 0,
  },
  emotionLabel: "平静",
};

const characters: CharacterInfo[] = [
  {
    id: "npc_1",
    name: "老周",
    role: "酒馆老板",
    nickname: "老周",
    location: "loc_tavern",
    emotion: "平静",
    currentAction: "serving",
  },
  {
    id: "npc_2",
    name: "阿May",
    role: "伙计",
    nickname: "阿May",
    location: "loc_tavern",
    emotion: "平静",
    currentAction: "idle",
  },
];

const locations: LocationInfo[] = [
  { id: "loc_tavern", name: "老周酒馆", description: "" },
];

const dialogueEvent: SimulationEvent = {
  id: "evt_1",
  type: "dialogue",
  gameDay: 1,
  gameTick: 10,
  timeString: "09:00",
  actorId: "npc_1",
  targetId: "npc_2",
  data: {
    phase: "complete",
    conversationId: "conv_1",
    participants: ["npc_1", "npc_2"],
    turnIndexStart: 0,
    turns: [
      { speaker: "npc_1", content: "今天生意不错啊。", innerMonologue: "他好像挺高兴" },
    ],
  },
  createdAt: "2026-07-04T00:00:00.000Z",
};

const memories: MemoryEntry[] = [
  { type: "conversation", content: "和阿May聊了聊酒馆的生意。", importance: 3, createdAt: "2026-07-04T00:00:00.000Z" },
];

vi.mock("../../services/api-client", () => ({
  apiClient: {
    getCharacterDetail: () => Promise.resolve(detail),
    getLocations: () => Promise.resolve(locations),
    getEvents: () => Promise.resolve([dialogueEvent]),
    getMemories: () => Promise.resolve(memories),
    getNpcDiary: () =>
      Promise.resolve({
        characterId: "npc_1",
        characterName: "老周",
        day: 1,
        mood: "心情平静",
        counts: { actionsStarted: 0, actionsCompleted: 0, conversations: 0, importantMemories: 0 },
        sections: [],
        text: "第1天 · 老周的日记\n\n今天风平浪静。",
      }),
    getWorldTime: () => Promise.resolve({ day: 1, tick: 0, timeString: "09:00", period: "" }),
  },
}));

import { CharacterDetail } from "../CharacterDetail";

/** 十六进制颜色的相对亮度（WCAG 定义）。 */
function relativeLuminance(hex: string): number {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const f = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

/** style.color 的 rgb(...)/#hex 统一转十六进制再判亮度。 */
function isDark(color: string, threshold = 0.35): boolean {
  let hex = color;
  const rgbMatch = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (rgbMatch) {
    const [, r, g, b] = rgbMatch;
    hex = `#${[r, g, b].map((v) => Number(v).toString(16).padStart(2, "0")).join("")}`;
  }
  return relativeLuminance(hex) < threshold;
}

function renderDetail() {
  return render(
    <CharacterDetail
      charId="npc_1"
      followedCharId={null}
      onToggleFollow={() => {}}
      characters={characters}
      liveEvents={[]}
    />,
  );
}

describe("CharacterDetail readability (WX-UX-REQ-010)", () => {
  it("角色名、role/摘要行、状态行文字均为深色系", async () => {
    renderDetail();
    // "老周" 在角色名标题与历史 tab 说话人名中都会出现；标题是 18px/700 的那一个。
    const nameCandidates = await screen.findAllByText("老周");
    const name = nameCandidates.find((el) => getComputedStyle(el).fontSize === "18px");
    expect(name).toBeTruthy();
    expect(isDark(getComputedStyle(name!).color)).toBe(true);

    const role = await screen.findByText("酒馆老板");
    expect(isDark(getComputedStyle(role).color)).toBe(true);

    const motivation = await screen.findByText("把酒馆开下去");
    expect(isDark(getComputedStyle(motivation).color)).toBe(true);
  });

  it("tab 标签（历史/记忆/日记）选中态与非选中态均为深色系", async () => {
    renderDetail();
    const historyTab = await screen.findByTestId("char-detail-tab-history");
    const memoryTab = screen.getByTestId("char-detail-tab-memory");
    const diaryTab = screen.getByTestId("char-detail-tab-diary");

    // history 默认选中
    expect(isDark(getComputedStyle(historyTab).color)).toBe(true);
    expect(isDark(getComputedStyle(memoryTab).color)).toBe(true);
    expect(isDark(getComputedStyle(diaryTab).color)).toBe(true);

    fireEvent.click(memoryTab);
    expect(isDark(getComputedStyle(memoryTab).color)).toBe(true);
    expect(isDark(getComputedStyle(historyTab).color)).toBe(true);
  });

  it("历史 tab：时间戳/说话人名/对话正文/内心独白均为深色系", async () => {
    renderDetail();
    await waitFor(() => expect(screen.getByText("今天生意不错啊。")).toBeInTheDocument());

    // 说话人名（历史 tab 的强调蓝，非标题）：18px 的是标题，取另一个。
    const speakerCandidates = screen.getAllByText("老周");
    const speaker = speakerCandidates.find((el) => getComputedStyle(el).fontSize !== "18px");
    expect(speaker).toBeTruthy();
    expect(isDark(getComputedStyle(speaker!).color)).toBe(true);

    const content = screen.getByText("今天生意不错啊。");
    expect(isDark(getComputedStyle(content).color)).toBe(true);

    const monologue = screen.getByText(/他好像挺高兴/);
    expect(isDark(getComputedStyle(monologue).color)).toBe(true);

    const timestamp = screen.getByText(/09:00/);
    expect(isDark(getComputedStyle(timestamp).color)).toBe(true);
  });

  it("记忆 tab：类型标签与内容文字为深色系", async () => {
    renderDetail();
    fireEvent.click(await screen.findByTestId("char-detail-tab-memory"));
    const content = await screen.findByText(/和阿May聊了聊酒馆的生意/);
    expect(isDark(getComputedStyle(content).color)).toBe(true);

    const typeTag = screen.getByText(/^\[/);
    expect(isDark(getComputedStyle(typeTag).color)).toBe(true);
  });

  it("日记 tab：正文与当前日期文字为深色系", async () => {
    renderDetail();
    fireEvent.click(await screen.findByTestId("char-detail-tab-diary"));
    const diaryText = await screen.findByTestId("diary-text");
    expect(isDark(getComputedStyle(diaryText).color)).toBe(true);

    const dayLabel = screen.getByTestId("diary-day");
    expect(isDark(getComputedStyle(dayLabel).color)).toBe(true);

    // 翻页按钮（禁用态放宽到 < 0.55，仍需可辨识）
    const prevBtn = screen.getByTestId("diary-prev");
    expect(isDark(getComputedStyle(prevBtn).color, 0.55)).toBe(true);
  });
});
