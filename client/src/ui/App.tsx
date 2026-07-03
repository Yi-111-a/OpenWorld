import { BrowserRouter, useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useState, useEffect, useCallback, useRef, useMemo, Component } from "react";
import type { ReactNode, ErrorInfo } from "react";
import { createPortal } from "react-dom";
import Phaser from "phaser";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TopBar } from "./panels/TopBar";
import { GodPanel } from "./panels/GodPanel";
import { SandboxChatPanel } from "./panels/SandboxChatPanel";
import { GameUiRoot } from "./layout/GameUiRoot";
import type { HudLegacyActions } from "./layout/hud-legacy-actions";
import {
  isRedesignedHudEnabled,
  isRedesignedDialogueBoxEnabled,
  isRedesignedShopWindowEnabled,
  isRedesignedQuestJournalEnabled,
} from "./config/ui-features";
import { SidePanel } from "./panels/SidePanel";
import { MapControls } from "./panels/MapControls";
import { DialoguePanel } from "./panels/DialoguePanel";
import { SceneTransition } from "./panels/SceneTransition";
import { WorldIntroBanner } from "./panels/WorldIntroBanner";
import { ControlHud } from "./panels/ControlHud";
import { RelationshipGraph } from "./panels/RelationshipGraph";
import { ShopPanel } from "./panels/ShopPanel";
import { CombatPanel } from "./panels/CombatPanel";
import { QuestPanel } from "./panels/QuestPanel";
import { NeedsHud } from "./panels/NeedsHud";
import { WorldMap } from "./panels/WorldMap";
import { Timeline } from "./pages/Timeline";
import { CreateWorldPage } from "./pages/CreateWorldPage";
import { CreateWorldBackground } from "./pages/CreateWorldBackground";
import type { SimulationEvent, DialogueEventData, WorldTimeInfo } from "../types/api";
import { apiClient } from "./services/api-client";
import type { GeneratedWorldSummary, WorldInfo } from "./services/api-client";
import { isMultiMap, getActiveMapId, setActiveMapId } from "../systems/map-state";
import { shouldSwitchMapForFollow, shouldEscCancelFollow } from "../systems/follow-state";
import { isModalInteractionActive } from "./input/input-guards";
import { DailyHeadline } from "./panels/DailyHeadline";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 5000,
      refetchOnWindowFocus: false,
    },
  },
});

const DEFAULT_TOP_BAR_HEIGHT = 52;

class OverlayErrorBoundary extends Component<
  { children: ReactNode; onError: () => void },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() { return { hasError: true }; }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.warn("[OverlayErrorBoundary]", error, info);
    this.props.onError();
  }
  render() { return this.state.hasError ? null : this.props.children; }
}

export function App({ eventBus }: { eventBus: Phaser.Events.EventEmitter }) {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AppContent eventBus={eventBus} />
      </BrowserRouter>
    </QueryClientProvider>
  );
}

function AppContent({ eventBus }: { eventBus: Phaser.Events.EventEmitter }) {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const backgroundRoot =
    typeof document === "undefined" ? null : document.getElementById("background-root");
  const isDevMode = new URLSearchParams(location.search).get("dev") === "1";
  const isCreateRoute = location.pathname === "/create";
  const [worldsList, setWorldsList] = useState<GeneratedWorldSummary[] | null>(null);
  const [hasUserWorlds, setHasUserWorlds] = useState(false);
  const [gameTime, setGameTime] = useState<WorldTimeInfo>({
    day: 1,
    tick: 0,
    timeString: "08:00",
    period: "上午",
  });
  const [worldInfo, setWorldInfo] = useState<WorldInfo | null>(null);
  const [selectedCharId, setSelectedCharId] = useState<string | null>(null);
  const [followedCharId, setFollowedCharId] = useState<string | null>(null);
  const [events, setEvents] = useState<SimulationEvent[]>([]);
  const [simStatus, setSimStatus] = useState<"idle" | "running" | "pausing" | "paused" | "error">("idle");
  const [autoPlayEnabled, setAutoPlayEnabled] = useState(false);
  const [speedMultiplier, setSpeedMultiplier] = useState(1); // 时间流速倍率（×0.5/×1/×2）。
  const [isResetting, setIsResetting] = useState(false);
  const [isReplaying, setIsReplaying] = useState(false);
  const [replayProgress, setReplayProgress] = useState<{ current: number; total: number } | null>(null);
  const [dialogueEvents, setDialogueEvents] = useState<SimulationEvent[]>([]);
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(new Set());
  const lastTimelineKeyRef = useRef<string | null>(null);
  const [transitionPhase, setTransitionPhase] = useState<"hidden" | "ending" | "starting" | "fade-out">("hidden");
  const [lastKnownDay, setLastKnownDay] = useState(0);
  const [topBarHeight, setTopBarHeight] = useState(DEFAULT_TOP_BAR_HEIGHT);
  const [showWalkableOverlay, setShowWalkableOverlay] = useState(false);
  const [showRegionBoundsOverlay, setShowRegionBoundsOverlay] = useState(false);
  const [showMainAreaPointsOverlay, setShowMainAreaPointsOverlay] = useState(false);
  const [showInteractiveObjectsOverlay, setShowInteractiveObjectsOverlay] = useState(false);
  // --- Redesigned persistent HUD migration bridge (Phase 2) ---
  // useNewHud picks the new persistent HUD vs the legacy chrome (feature flag).
  // The *Open* / *OpenSignal* states lift the few legacy windows that used to be
  // owned by TopBar so the new HUD's SystemMenu can launch them. These are
  // migration-bridge state only — no server data is held here.
  const [useNewHud] = useState(() => isRedesignedHudEnabled());
  // Phase 4: when the redesigned DialogueBox is active it is the single dialogue
  // surface; the legacy DialoguePanel is not mounted and its (otherwise
  // unbounded) event buffer is capped since nothing renders it.
  const [useDialogueBox] = useState(() => isRedesignedDialogueBoxEnabled());
  // Phase 5/6: when the redesigned ShopWindow / QuestJournal are active they are
  // the single surfaces; the legacy ShopPanel / QuestPanel are not mounted at all.
  const [useShopWindow] = useState(() => isRedesignedShopWindowEnabled());
  const [useQuestJournal] = useState(() => isRedesignedQuestJournalEnabled());
  // Phase 4: explicit shop target opened via a dialogue option (NOT single-click).
  const [shopNpcId, setShopNpcId] = useState<string | null>(null);
  const [godOpen, setGodOpen] = useState(false);
  const [sandboxOpen, setSandboxOpen] = useState(false);
  const [relGraphOpen, setRelGraphOpen] = useState(false); // WX-REL-REQ-006 关系图（新 HUD 入口）
  const [questOpenSignal, setQuestOpenSignal] = useState<number | undefined>(undefined);
  const [worldMapOpenSignal, setWorldMapOpenSignal] = useState<number | undefined>(undefined);
  const isOverlayRoute =
    location.pathname === "/timeline";
  const hideMainChrome = isOverlayRoute || isCreateRoute;
  const ticksPerScene = worldInfo?.sceneRuntime.cycleTicks ?? 48;
  const showDayTransition = worldInfo?.sceneRuntime.transitionEnabled ?? false;
  const endTransitionTitle =
    worldInfo?.sceneConfig.multiDay.endOfDayText || t("app.defaultEndTransition");
  const startTransitionTitle =
    worldInfo?.sceneConfig.multiDay.newDayText ||
    (worldInfo?.sceneConfig.sceneType === "open" ? t("app.defaultStartTransitionOpen") : t("app.defaultStartTransitionClosed"));

  useEffect(() => {
    eventBus.emit("set_cycle_ticks", ticksPerScene);
  }, [ticksPerScene, eventBus]);

  useEffect(() => {
    const timelineId = worldInfo?.currentTimelineId;
    if (!timelineId) return;

    const timelineKey = `${worldInfo?.currentWorldId ?? ""}:${timelineId}`;
    if (lastTimelineKeyRef.current === null) {
      lastTimelineKeyRef.current = timelineKey;
      return;
    }
    if (lastTimelineKeyRef.current === timelineKey) return;

    lastTimelineKeyRef.current = timelineKey;
    setEvents([]);
    setDialogueEvents([]);
    setDismissedIds(new Set());
    setReplayProgress(null);
  }, [worldInfo?.currentWorldId, worldInfo?.currentTimelineId]);

  useEffect(() => {
    // The redesigned HUD has no full-width top bar, so the game canvas fills
    // from the top (offset 0). Legacy chrome keeps the TopBar height offset.
    const topOffset =
      hideMainChrome || useNewHud ? 0 : Math.max(topBarHeight, DEFAULT_TOP_BAR_HEIGHT);
    document.documentElement.style.setProperty("--top-ui-offset", `${topOffset}px`);

    const rafId = window.requestAnimationFrame(() => {
      window.dispatchEvent(new Event("resize"));
    });

    return () => window.cancelAnimationFrame(rafId);
  }, [hideMainChrome, topBarHeight, useNewHud]);

  // Hide Phaser canvas / labels on routes that fully take over the screen
  // (e.g. the create-world page). Phaser keeps running but is visually muted.
  useEffect(() => {
    const gameRoot = document.getElementById("game-root");
    const labelRoot = document.getElementById("label-root");
    const hidden = isCreateRoute;
    // Keep layout dimensions intact while hiding the roots. Phaser's RESIZE mode
    // can emit framebuffer errors if we force a resize while the parent is display:none.
    if (gameRoot) {
      gameRoot.style.visibility = hidden ? "hidden" : "";
      gameRoot.style.opacity = hidden ? "0" : "";
    }
    if (labelRoot) {
      labelRoot.style.visibility = hidden ? "hidden" : "";
      labelRoot.style.opacity = hidden ? "0" : "";
    }
    return () => {
      if (gameRoot) {
        gameRoot.style.visibility = "";
        gameRoot.style.opacity = "";
      }
      if (labelRoot) {
        labelRoot.style.visibility = "";
        labelRoot.style.opacity = "";
      }
    };
  }, [isCreateRoute]);

  // Load the list of generated worlds once so we can auto-redirect to /create
  // when the install is empty.
  useEffect(() => {
    let cancelled = false;
    apiClient.getGeneratedWorlds()
      .then((response) => {
        if (cancelled) return;
        const all = [...response.worlds, ...(response.libraryWorlds ?? [])];
        setWorldsList(all);
        setHasUserWorlds(response.worlds.length > 0);
      })
      .catch((error) => {
        if (cancelled) return;
        console.warn("[App] Failed to load generated worlds list:", error);
        setWorldsList([]);
        setHasUserWorlds(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (worldsList === null) return;
    if (worldsList.length === 0 && !isCreateRoute) {
      navigate("/create", { replace: true });
    }
  }, [worldsList, isCreateRoute, navigate]);

  useEffect(() => {
    if (isDevMode) return;
    setShowWalkableOverlay(false);
    setShowRegionBoundsOverlay(false);
    setShowMainAreaPointsOverlay(false);
    setShowInteractiveObjectsOverlay(false);
  }, [isDevMode]);

  useEffect(() => {
    eventBus.emit("toggle_debug_walkable_overlay", isDevMode && showWalkableOverlay);
  }, [eventBus, isDevMode, showWalkableOverlay]);

  useEffect(() => {
    eventBus.emit("toggle_debug_region_bounds_overlay", isDevMode && showRegionBoundsOverlay);
  }, [eventBus, isDevMode, showRegionBoundsOverlay]);

  useEffect(() => {
    eventBus.emit("toggle_debug_main_area_points_overlay", isDevMode && showMainAreaPointsOverlay);
  }, [eventBus, isDevMode, showMainAreaPointsOverlay]);

  useEffect(() => {
    eventBus.emit("toggle_debug_interactive_objects_overlay", isDevMode && showInteractiveObjectsOverlay);
  }, [eventBus, isDevMode, showInteractiveObjectsOverlay]);

  useEffect(() => {
    if (lastKnownDay === 0) {
      if (gameTime.day > 0) setLastKnownDay(gameTime.day);
      return;
    }

    if (!showDayTransition) {
      if (transitionPhase !== "hidden") setTransitionPhase("hidden");
      if (lastKnownDay !== gameTime.day) {
        setLastKnownDay(gameTime.day);
        eventBus.emit("scene_sync_characters");
      }
      return;
    }

    if (gameTime.day > lastKnownDay) {
      setLastKnownDay(gameTime.day);
      setTransitionPhase("starting");
      eventBus.emit("scene_sync_characters");
      
      setTimeout(() => {
        setTransitionPhase("fade-out");
        setTimeout(() => setTransitionPhase("hidden"), 1500);
      }, 3000);
    } else if (gameTime.day < lastKnownDay) {
      setLastKnownDay(gameTime.day);
    }
  }, [gameTime.day, lastKnownDay, showDayTransition, transitionPhase, eventBus]);

  useEffect(() => {
    const onSceneEnding = () => {
      setTransitionPhase("ending");
    };
    eventBus.on("scene_ending", onSceneEnding);
    return () => {
      eventBus.off("scene_ending", onSceneEnding);
    };
  }, [eventBus]);

  useEffect(() => {
    let cancelled = false;
    apiClient.getWorldInfo()
      .then((info) => {
        if (!cancelled) {
          setWorldInfo(info);
        }
      })
      .catch((error) => {
        console.warn("[App] Failed to load world info:", error);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // WX-UX-REQ-008：头条角色名解析（id → 显示名）。名字不随 tick 变化，加载一次即可。
  const [charNames, setCharNames] = useState<Record<string, string>>({});
  useEffect(() => {
    let cancelled = false;
    apiClient
      .getCharacters()
      .then((chars) => {
        if (cancelled) return;
        const names: Record<string, string> = {};
        for (const c of chars) names[c.id] = c.name;
        setCharNames(names);
      })
      .catch((error) => {
        console.warn("[App] Failed to load character names for headline:", error);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  const headlineNameOf = useCallback((id: string) => charNames[id], [charNames]);

  // Auto-enter replay mode when ?mode=replay is in the URL
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get("mode") !== "replay") return;
    const timelineId = worldInfo?.currentTimelineId;
    if (!timelineId) return;
    const timer = setTimeout(() => {
      eventBus.emit("start_replay", timelineId);
    }, 600);
    return () => clearTimeout(timer);
  }, [worldInfo?.currentTimelineId, location.search, eventBus]);

  useEffect(() => {
    const onTimeUpdate = (time: WorldTimeInfo) => setGameTime(time);
    const onCharClick = (id: string) => setSelectedCharId(id);
    const onSimEvent = (event: SimulationEvent) => {
      setEvents((prev) => [event, ...prev].slice(0, 50));
    };
    const onSimStatus = (payload: { status?: "idle" | "running" | "pausing" | "paused" | "error" }) => {
      if (payload.status) setSimStatus(payload.status);
    };
    const onDialogue = (event: SimulationEvent) => {
      const dialogue = event.data as DialogueEventData | undefined;
      if (dialogue?.conversationId) {
        setDismissedIds((prev) => {
          if (!prev.has(dialogue.conversationId)) return prev;
          const next = new Set(prev);
          next.delete(dialogue.conversationId);
          return next;
        });
      }
      setDialogueEvents((prev) => {
        const next = [...prev, event];
        return useDialogueBox ? next.slice(-20) : next;
      });
    };
    const onPlaybackState = (payload: { autoPlay?: boolean }) => {
      if (payload.autoPlay != null) setAutoPlayEnabled(payload.autoPlay);
    };
    const onReplayMode = (payload: { active: boolean }) => {
      setIsReplaying(payload.active);
      if (payload.active) {
        setEvents([]);
        setDialogueEvents([]);
        setDismissedIds(new Set());
      }
      if (!payload.active) setReplayProgress(null);
    };
    const onReplayProgress = (payload: { current: number; total: number }) => {
      setReplayProgress(payload);
    };
    const onReplayFinished = () => {
      setIsReplaying(false);
    };
    // WX-UX-REQ-007：WorldScene 是跟拍状态唯一权威（持久化 + 相机），本回路只同步高亮态
    //（含整页重载后 maybeReacquireFollow 的恢复通知）。
    const onFollowedChanged = (id: string | null) => setFollowedCharId(id);

    eventBus.on("followed_character_changed", onFollowedChanged);
    eventBus.on("time_update", onTimeUpdate);
    eventBus.on("character_clicked", onCharClick);
    eventBus.on("sim_event", onSimEvent);
    eventBus.on("simulation_status", onSimStatus);
    eventBus.on("dialogue", onDialogue);
    eventBus.on("playback_state", onPlaybackState);
    eventBus.on("set_replay_mode", onReplayMode);
    eventBus.on("replay_progress", onReplayProgress);
    eventBus.on("replay_finished", onReplayFinished);

    return () => {
      eventBus.off("followed_character_changed", onFollowedChanged);
      eventBus.off("time_update", onTimeUpdate);
      eventBus.off("character_clicked", onCharClick);
      eventBus.off("sim_event", onSimEvent);
      eventBus.off("simulation_status", onSimStatus);
      eventBus.off("dialogue", onDialogue);
      eventBus.off("playback_state", onPlaybackState);
      eventBus.off("set_replay_mode", onReplayMode);
      eventBus.off("replay_progress", onReplayProgress);
      eventBus.off("replay_finished", onReplayFinished);
    };
  }, [eventBus]);

  // WX-UX-REQ-007：跨图跟拍——被跟拍 NPC 换图（服务端自主移动）时自动切激活图视图。
  // 每 tick（gameTime 变化沿）查一次权威 /api/characters（仅跟拍中且多图世界才发起请求）；
  // 命中则走旁观模式换图的既有通道（wx_travel_overlay + 整页重载，见 WorldScene.travelToMap
  // 未接管分支），跟拍意图经 sessionStorage（wx_followed_char）跨重载保留、重载后由
  // WorldScene.maybeReacquireFollow 恢复。
  const mapSwitchInFlightRef = useRef(false);
  useEffect(() => {
    if (!followedCharId || !isMultiMap() || mapSwitchInFlightRef.current) return;
    let cancelled = false;
    apiClient
      .getCharacters()
      .then((chars) => {
        if (cancelled || mapSwitchInFlightRef.current) return;
        const followed = chars.find((c) => c.id === followedCharId);
        if (!followed) return;
        if (!shouldSwitchMapForFollow(followed.mapId ?? null, getActiveMapId(), true)) return;
        mapSwitchInFlightRef.current = true;
        setActiveMapId(followed.mapId as string);
        try {
          sessionStorage.setItem("wx_travel_overlay", "1");
          sessionStorage.removeItem("wx_recontrol"); // 旁观换图，不残留旧重控标记。
        } catch (err) {
          console.warn("[App] follow map switch: sessionStorage unavailable:", err);
        }
        (window as unknown as { __wxShowTravelOverlay?: () => void }).__wxShowTravelOverlay?.();
        window.location.reload();
      })
      .catch((err) => {
        if (!cancelled) console.warn("[App] follow map check failed:", err);
      });
    return () => {
      cancelled = true;
    };
  }, [followedCharId, gameTime.day, gameTime.tick]);

  // WX-UX-REQ-007（WX-UX-AC-007d）：跟拍中按 Esc 取消跟拍。window 捕获相（先于 document
  // 捕获相的模态 useOnEscape 与快捷键仲裁器收到事件），但显式让位给打开中的模态/抽屉
  //（isModalInteractionActive，与仲裁器同一 DOM 判据）——它们的 Esc 语义优先。
  useEffect(() => {
    if (!followedCharId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (!shouldEscCancelFollow(true, isModalInteractionActive())) return;
      e.preventDefault();
      e.stopImmediatePropagation(); // 本次 Esc 只消费为「取消跟拍」，不再落到选中清除/Phaser。
      eventBus.emit("unfollow_character");
      setFollowedCharId(null);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [followedCharId, eventBus]);

  const handleToggleDevMode = useCallback(() => {
    const params = new URLSearchParams(location.search);
    if (isDevMode) {
      params.delete("dev");
    } else {
      params.set("dev", "1");
    }
    const newSearch = params.toString();
    navigate(`${location.pathname}${newSearch ? `?${newSearch}` : ""}`, { replace: true });
  }, [isDevMode, location.pathname, location.search, navigate]);

  const handleToggleAutoPlay = useCallback(() => {
    eventBus.emit("set_auto_play", !autoPlayEnabled);
  }, [autoPlayEnabled, eventBus]);

  // 时间流速：基准 3000ms/tick（×1）；倍率越大间隔越短、时间越快。
  const handleSpeedChange = useCallback((multiplier: number) => {
    setSpeedMultiplier(multiplier);
    eventBus.emit("set_tick_interval", Math.round(3000 / multiplier));
  }, [eventBus]);

  const handleNewTimeline = useCallback(async () => {
    const confirmed = window.confirm(t("app.confirmNewTimeline"));
    if (!confirmed) return;

    setIsResetting(true);
    try {
      await apiClient.createNewTimeline();
      window.location.reload();
    } catch (error) {
      console.warn("[App] Failed to create new timeline:", error);
      window.alert(t("app.failedPrefix", { error: error instanceof Error ? error.message : String(error) }));
      setIsResetting(false);
    }
  }, [t]);

  const handleToggleFollowChar = useCallback(
    (id: string) => {
      if (followedCharId === id) {
        eventBus.emit("unfollow_character");
        setFollowedCharId(null);
        return;
      }

      eventBus.emit("follow_character", id);
      setFollowedCharId(id);
    },
    [eventBus, followedCharId]
  );

  const handleOverlayError = useCallback(() => {
    navigate("/");
  }, [navigate]);

  // Migration bridge for the redesigned HUD: open EXISTING legacy windows.
  const legacyActions = useMemo<HudLegacyActions>(
    () => ({
      openWorldMap: () => setWorldMapOpenSignal((n) => (n ?? 0) + 1),
      openWorldLibrary: () => navigate("/create"),
      openQuestPanel: () => setQuestOpenSignal((n) => (n ?? 0) + 1),
      openTimeline: () => navigate("/timeline"),
      openGodMode: () => setGodOpen(true),
      openSandboxChat: () => setSandboxOpen(true),
      openDebugTools: () => handleToggleDevMode(),
      openCharacterDetail: (id: string) => setSelectedCharId(id),
      // Phase 4 transitional: a dialogue "open_shop" option opens the legacy
      // ShopPanel for an explicit NPC (never single-click). Phase 5 replaces it.
      openShop: (npcId: string) => setShopNpcId(npcId),
      openRelationshipGraph: () => setRelGraphOpen(true),
    }),
    [navigate, handleToggleDevMode],
  );

  const overlayContent =
    location.pathname === "/timeline" ? (
      <Timeline />
    ) : null;

  const overlay = overlayContent ? (
    <OverlayErrorBoundary key={location.pathname} onError={handleOverlayError}>
      {overlayContent}
    </OverlayErrorBoundary>
  ) : null;

  if (isCreateRoute) {
    return (
      <div style={{ width: "100%", height: "100%", pointerEvents: "auto" }}>
        {backgroundRoot &&
          createPortal(<CreateWorldBackground intensity="calm" />, backgroundRoot)}
        <CreateWorldPage hasExistingWorlds={hasUserWorlds} />
      </div>
    );
  }

  return (
    <>
      {backgroundRoot &&
        createPortal(<CreateWorldBackground intensity="calm" />, backgroundRoot)}
      <div style={{ width: "100%", height: "100%", pointerEvents: "none" }}>
        {!hideMainChrome && (useNewHud ? (
        <>
          {/* Redesigned persistent HUD (Phase 2): replaces TopBar / SidePanel /
              MapControls / ControlHud / NeedsHud. Contextual + legacy windows
              below are kept unchanged; the new persistent HUD is GameUiRoot. */}
          {worldInfo && (worldInfo.originalPrompt?.trim() || worldInfo.worldDescription?.trim()) && (
            <WorldIntroBanner
              worldKey={worldInfo.currentWorldId || worldInfo.worldName}
              worldName={worldInfo.worldName}
              worldDescription={worldInfo.originalPrompt?.trim() || worldInfo.worldDescription}
              hasRun={(worldInfo.timelineTickCount ?? 0) > 0}
              topOffset={0}
            />
          )}
          {/* Phase 4: the redesigned DialogueBox (rendered inside GameUiRoot)
              replaces this legacy panel as the main dialogue surface. Mount the
              old panel only in the fallback. */}
          {!useDialogueBox && (
            <DialoguePanel
              events={dialogueEvents.filter((e) => {
                const d = e.data as DialogueEventData | undefined;
                return d?.conversationId && !dismissedIds.has(d.conversationId);
              })}
              ticksPerScene={ticksPerScene}
              onDismiss={(id) => setDismissedIds((prev) => new Set(prev).add(id))}
            />
          )}
          <WorldMap eventBus={eventBus} openSignal={worldMapOpenSignal} />
          {/* Phase 3 (redesigned HUD): a single click no longer auto-opens the
              shop/combat panels. They stay mounted but dormant (selectedCharId
              forced null); a dedicated entry returns in a later phase. The
              lightweight CharacterAnchorCard (GameUiRoot ContextLayer) replaces
              click-to-open-panel. The legacy HUD branch below is unchanged. */}
          {/* Phase 5/6: legacy ShopPanel / QuestPanel are retired when the
              redesigned wood ShopWindow / QuestJournal are enabled (default).
              They mount ONLY as the feature-flag fallback. */}
          {!useShopWindow && (
            <ShopPanel eventBus={eventBus} selectedCharId={shopNpcId} onClose={() => setShopNpcId(null)} />
          )}
          <CombatPanel eventBus={eventBus} selectedCharId={null} />
          {!useQuestJournal && (
            <QuestPanel eventBus={eventBus} openSignal={questOpenSignal} />
          )}
          <SceneTransition
            day={gameTime.day + (transitionPhase === "ending" ? 1 : 0)}
            phase={transitionPhase}
            title={transitionPhase === "ending" ? endTransitionTitle : startTransitionTitle}
            timeString={transitionPhase === "ending" ? "" : (gameTime.timeString || worldInfo?.sceneConfig.multiDay.nextDayStartTime)}
            periodLabel={transitionPhase === "ending" ? "" : gameTime.period}
            variant={worldInfo?.sceneConfig.sceneType === "open" ? "open" : "closed"}
            onCovered={() => eventBus.emit("scene_covered")}
          />
          {/* WX-UX-REQ-008：今日头条弹报（叠加在日切幕布上，无 highlights 不渲染）。 */}
          <DailyHeadline phase={transitionPhase} day={gameTime.day} nameOf={headlineNameOf} />
          <GameUiRoot eventBus={eventBus} legacyActions={legacyActions} events={events} />
          {godOpen && typeof document !== "undefined"
            ? createPortal(<GodPanel onClose={() => setGodOpen(false)} />, document.body)
            : null}
          {sandboxOpen && typeof document !== "undefined"
            ? createPortal(<SandboxChatPanel onClose={() => setSandboxOpen(false)} />, document.body)
            : null}
          {relGraphOpen && typeof document !== "undefined"
            ? createPortal(<RelationshipGraph onClose={() => setRelGraphOpen(false)} />, document.body)
            : null}
        </>
        ) : (
        <>
          <TopBar
            worldInfo={worldInfo}
            gameTime={gameTime}
            isDevMode={isDevMode}
            onToggleDevMode={handleToggleDevMode}
            showWalkableOverlay={showWalkableOverlay}
            showRegionBoundsOverlay={showRegionBoundsOverlay}
            showMainAreaPointsOverlay={showMainAreaPointsOverlay}
            showInteractiveObjectsOverlay={showInteractiveObjectsOverlay}
            onToggleWalkableOverlay={() => setShowWalkableOverlay((prev) => !prev)}
            onToggleRegionBoundsOverlay={() => setShowRegionBoundsOverlay((prev) => !prev)}
            onToggleMainAreaPointsOverlay={() => setShowMainAreaPointsOverlay((prev) => !prev)}
            onToggleInteractiveObjectsOverlay={() => setShowInteractiveObjectsOverlay((prev) => !prev)}
            onToggleAutoPlay={handleToggleAutoPlay}
            onNewTimeline={handleNewTimeline}
            simStatus={simStatus}
            autoPlayEnabled={autoPlayEnabled}
            isResetting={isResetting}
            isReplaying={isReplaying}
            replayProgress={replayProgress}
            onHeightChange={setTopBarHeight}
            speedMultiplier={speedMultiplier}
            onSpeedChange={handleSpeedChange}
          />
          {worldInfo && (worldInfo.originalPrompt?.trim() || worldInfo.worldDescription?.trim()) && (
            <WorldIntroBanner
              worldKey={worldInfo.currentWorldId || worldInfo.worldName}
              worldName={worldInfo.worldName}
              worldDescription={worldInfo.originalPrompt?.trim() || worldInfo.worldDescription}
              hasRun={(worldInfo.timelineTickCount ?? 0) > 0}
              topOffset={Math.max(topBarHeight, DEFAULT_TOP_BAR_HEIGHT)}
            />
          )}
          <SidePanel
            selectedCharId={selectedCharId}
            followedCharId={followedCharId}
            onSelect={setSelectedCharId}
            onToggleFollow={handleToggleFollowChar}
            events={events}
          />
          <DialoguePanel
            events={dialogueEvents.filter(
              (e) => {
                const d = e.data as DialogueEventData | undefined;
                return d?.conversationId && !dismissedIds.has(d.conversationId);
              }
            )}
            ticksPerScene={ticksPerScene}
            onDismiss={(id) => setDismissedIds((prev) => new Set(prev).add(id))}
          />
          <MapControls eventBus={eventBus} />
          <WorldMap eventBus={eventBus} />
          <ControlHud eventBus={eventBus} selectedCharId={selectedCharId} />
          <ShopPanel eventBus={eventBus} selectedCharId={selectedCharId} onClose={() => setSelectedCharId(null)} />
          <CombatPanel eventBus={eventBus} selectedCharId={selectedCharId} />
          <QuestPanel eventBus={eventBus} />
          <NeedsHud eventBus={eventBus} />
          <SceneTransition
            day={gameTime.day + (transitionPhase === "ending" ? 1 : 0)}
            phase={transitionPhase}
            title={transitionPhase === "ending" ? endTransitionTitle : startTransitionTitle}
            timeString={transitionPhase === "ending" ? "" : (gameTime.timeString || worldInfo?.sceneConfig.multiDay.nextDayStartTime)}
            periodLabel={transitionPhase === "ending" ? "" : gameTime.period}
            variant={worldInfo?.sceneConfig.sceneType === "open" ? "open" : "closed"}
            onCovered={() => eventBus.emit("scene_covered")}
          />
          {/* WX-UX-REQ-008：今日头条弹报（legacy HUD 同样挂载）。 */}
          <DailyHeadline phase={transitionPhase} day={gameTime.day} nameOf={headlineNameOf} />
        </>
        ))}
        {overlay}
      </div>
    </>
  );
}
