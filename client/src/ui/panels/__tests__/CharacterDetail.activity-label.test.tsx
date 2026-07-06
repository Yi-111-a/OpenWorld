import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type {
  CharacterDetail as CharDetailType,
  CharacterInfo,
  LocationInfo,
} from "../../../types/api";

// WX-ACT-REQ-003（WX-ACT-AC-003d, spec/028）—— CharacterDetail 状态行展示独立的
// planActivityLabel（"忙着: X"），与既有 currentAction/currentActionLabel 展示互不影响。

function makeDetail(planActivityLabel: string | null): CharDetailType {
  return {
    profile: {
      id: "npc_1",
      name: "苏姐",
      role: "夜市摊主",
      nickname: "苏姐",
      coreMotivation: "",
      coreValues: [],
      speakingStyle: "",
      fears: [],
      socialStyle: "",
      tags: [],
    },
    state: {
      location: "loc_market",
      currentAction: null,
      currentActionLabel: null,
      planActivityLabel,
      emotionValence: 0,
      emotionArousal: 0,
      curiosity: 0,
    },
    emotionLabel: "平静",
  };
}

const characters: CharacterInfo[] = [
  {
    id: "npc_1",
    name: "苏姐",
    role: "夜市摊主",
    nickname: "苏姐",
    location: "loc_market",
    emotion: "平静",
    currentAction: null,
  },
];

const locations: LocationInfo[] = [{ id: "loc_market", name: "夜市", description: "" }];

// Mutable — read at call time by the mocked getCharacterDetail, so each test can set its
// own detail without re-mocking the module (vi.mock factories are fixed per file).
let currentDetail: CharDetailType = makeDetail(null);

vi.mock("../../services/api-client", () => ({
  apiClient: {
    getCharacterDetail: () => Promise.resolve(currentDetail),
    getLocations: () => Promise.resolve(locations),
    getEvents: () => Promise.resolve([]),
    getMemories: () => Promise.resolve([]),
    getNpcDiary: () =>
      Promise.resolve({
        characterId: "npc_1",
        characterName: "苏姐",
        day: 1,
        mood: "心情平静",
        counts: { actionsStarted: 0, actionsCompleted: 0, conversations: 0, importantMemories: 0 },
        sections: [],
        text: "",
      }),
    getWorldTime: () => Promise.resolve({ day: 1, tick: 0, timeString: "09:00", period: "" }),
  },
}));

import { CharacterDetail } from "../CharacterDetail";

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

describe("CharacterDetail planActivityLabel (WX-ACT-REQ-003)", () => {
  it("非空 planActivityLabel 渲染为「忙着: X」", async () => {
    currentDetail = makeDetail("张罗生意");
    renderDetail();
    expect(await screen.findByText(/忙着: 张罗生意/)).toBeInTheDocument();
  });

  it("null planActivityLabel 不渲染「忙着」短语", async () => {
    currentDetail = makeDetail(null);
    renderDetail();
    // 等到 role 摘要行先出现（与 i18n 语言无关），再断言"忙着"短语不存在。
    await screen.findByText("夜市摊主");
    expect(screen.queryByText(/忙着:/)).not.toBeInTheDocument();
  });
});
