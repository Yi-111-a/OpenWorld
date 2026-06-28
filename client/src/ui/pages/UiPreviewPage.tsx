import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { LanguageToggle } from "../components/LanguageToggle";
import "../styles/index.css";
import {
  ConfirmDialog,
  Divider,
  EmptyState,
  ErrorState,
  ItemSlot,
  KeyboardHint,
  LoadingState,
  NineSliceFrame,
  PixelBadge,
  PixelButton,
  PixelDrawer,
  PixelIconButton,
  PixelModal,
  PixelPanel,
  PixelTabs,
  PixelTooltip,
  PortraitFrame,
  ProgressBar,
  QuantityStepper,
  ScrollArea,
  SectionTitle,
  StatBar,
  ToastViewport,
  UiIcon,
  useToast,
} from "../components/primitives";
import { worldxWoodAssets } from "../theme/worldx-wood-assets";
import {
  worldxWoodMissing,
  worldxWoodQualityCounts,
} from "../theme/worldx-wood-assets";
import {
  semanticIcons,
  type IconCategory,
  type SemanticIconName,
} from "../theme/icon-semantic-map";
import type { UiAssetDescriptor } from "../theme/worldx-wood-types";
import "./UiPreviewPage.css";

type BgKey = "bright-map" | "dark" | "white" | "checkerboard" | "parchment";
const BG_KEYS: BgKey[] = ["bright-map", "dark", "white", "checkerboard", "parchment"];
const WIDTHS = [1920, 1440, 1280, 1024, 768];

function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="wx-prev-section" aria-labelledby={`sec-${id}`}>
      <SectionTitle as="h2">
        <span id={`sec-${id}`}>{title}</span>
      </SectionTitle>
      <div className="wx-prev-section__body">{children}</div>
    </section>
  );
}

function NineSliceDemo({ asset }: { asset: UiAssetDescriptor }) {
  const ns = asset.nineSlice;
  const insets = ns ? `${ns.top}/${ns.right}/${ns.bottom}/${ns.left}` : "—";
  return (
    <div className="wx-prev-ns">
      <div className="wx-prev-ns__meta">
        <code>{asset.key}</code>
        <span>insets {insets}</span>
        <PixelBadge variant={ns ? "friendly" : "warning"}>
          {ns ? "9-slice" : "fixed-size"}
        </PixelBadge>
      </div>
      <div className="wx-prev-ns__row">
        {[
          { w: asset.width / 2, h: asset.height / 2, label: "orig" },
          { w: 420, h: asset.height / 2, label: "wide" },
          { w: asset.width / 2, h: 220, label: "tall" },
          { w: 480, h: 140, label: "extreme" },
        ].map((d) => (
          <div key={d.label} className="wx-prev-ns__cell">
            <NineSliceFrame asset={asset} style={{ width: d.w, height: d.h }}>
              <span className="wx-prev-ns__label">{d.label}</span>
            </NineSliceFrame>
          </div>
        ))}
      </div>
    </div>
  );
}

function ToastButtons() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const variants = ["success", "error", "warning", "info", "quest", "combat"] as const;
  return (
    <div className="wx-prev-wrap">
      {variants.map((v) => (
        <PixelButton
          key={v}
          size="sm"
          variant={v === "error" ? "danger" : "secondary"}
          onClick={() => toast({ variant: v, title: v.toUpperCase(), description: `${v} toast` })}
        >
          {v}
        </PixelButton>
      ))}
      <PixelButton
        size="sm"
        variant="wood"
        onClick={() => {
          for (let i = 0; i < 3; i++)
            toast({ variant: "info", title: "Repeated", description: "same message" });
        }}
      >
        {t("ui.preview.duplicateTest")}
      </PixelButton>
    </div>
  );
}

function PreviewBody() {
  const { t } = useTranslation();
  const [hp, setHp] = useState(72);
  const [qty, setQty] = useState(1);
  const [tab, setTab] = useState("overview");
  const [slot, setSlot] = useState(1);
  const [modalSm, setModalSm] = useState(false);
  const [modalLg, setModalLg] = useState(false);
  const [drawerR, setDrawerR] = useState(false);
  const [drawerB, setDrawerB] = useState(false);
  const [confirm, setConfirm] = useState(false);

  const panels = worldxWoodAssets.panels;
  const nineSliceSamples = [
    panels.panelSmallHorizontal,
    panels.panelMediumHorizontal,
    panels.panelLargeVertical,
    worldxWoodAssets.dialogue.dialogueFrame,
    worldxWoodAssets.shop.shopWindowFrame,
    worldxWoodAssets.quests.questJournalFrame,
  ];

  const iconsByCategory = useMemo(() => {
    const groups: Record<IconCategory, SemanticIconName[]> = {
      system: [], gameplay: [], status: [], reputation: [], developer: [],
    };
    (Object.keys(semanticIcons) as SemanticIconName[]).forEach((name) => {
      groups[semanticIcons[name].category].push(name);
    });
    return groups;
  }, []);

  return (
    <>
      {/* 1. Asset health */}
      <Section id="assets" title={t("ui.preview.assets")}>
        <div className="wx-prev-wrap">
          {Object.entries(worldxWoodQualityCounts).map(([q, n]) => (
            <PixelBadge
              key={q}
              variant={
                q === "approved" ? "friendly" : q === "needs-edit" ? "warning" : "neutral"
              }
            >
              {q}: {n}
            </PixelBadge>
          ))}
          <PixelBadge variant="wary">
            {t("ui.preview.missingAlias")}: {worldxWoodMissing.length}
          </PixelBadge>
        </div>
      </Section>

      {/* 2. Nine-slice */}
      <Section id="nineslice" title={t("ui.preview.nineSlice")}>
        {nineSliceSamples.map((a) => (
          <NineSliceDemo key={a.key} asset={a} />
        ))}
      </Section>

      {/* 3. Buttons */}
      <Section id="buttons" title={t("ui.preview.buttons")}>
        {(["primary", "secondary", "danger", "wood", "ghost", "text"] as const).map(
          (v) => (
            <div key={v} className="wx-prev-wrap wx-prev-btnrow">
              <span className="wx-prev-tag">{v}</span>
              <PixelButton variant={v}>Normal</PixelButton>
              <PixelButton variant={v} disabled>
                {t("ui.common.disabled")}
              </PixelButton>
              <PixelButton variant={v} loading>
                {t("ui.common.loading")}
              </PixelButton>
              <PixelButton variant={v} icon={<UiIcon name="coin" decorative size="sm" />}>
                {t("ui.preview.withIcon")}
              </PixelButton>
            </div>
          ),
        )}
        <div className="wx-prev-wrap">
          <PixelButton variant="primary">{t("ui.preview.longZh")}</PixelButton>
          <PixelButton variant="secondary">{t("ui.preview.longEn")}</PixelButton>
          <PixelButton variant="primary" fullWidth>
            full width
          </PixelButton>
        </div>
        <div className="wx-prev-wrap">
          <PixelIconButton aria-label="settings" tooltip="Settings" icon={<UiIcon name="settings" decorative />} />
          <PixelIconButton aria-label="play" variant="ghost" icon={<UiIcon name="play" decorative />} />
          <PixelIconButton aria-label="attack" variant="danger" icon={<UiIcon name="attack" decorative />} />
        </div>
      </Section>

      {/* 4. Icons */}
      <Section id="icons" title={t("ui.preview.icons")}>
        {(Object.keys(iconsByCategory) as IconCategory[]).map((cat) => (
          <div key={cat} className="wx-prev-iconcat">
            <h4 className="wx-prev-subhead">{t(`ui.preview.group${cat[0].toUpperCase()}${cat.slice(1)}`)}</h4>
            <div className="wx-prev-wrap">
              {iconsByCategory[cat].map((name) => {
                const entry = semanticIcons[name];
                return (
                  <div key={name} className="wx-prev-iconcell">
                    <UiIcon name={name} label={name} size="lg" />
                    <span className="wx-prev-iconname">{name}</span>
                    {entry.confidence === "alias" && (
                      <PixelBadge variant="warning">{t("ui.preview.aliasFlag")}</PixelBadge>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </Section>

      {/* 5. Stat bars */}
      <Section id="statbars" title={t("ui.preview.statBars")}>
        <div className="wx-prev-grid2">
          <StatBar variant="hp" label="HP" current={100} max={100} icon={<UiIcon name="heart" decorative size="sm" />} />
          <StatBar variant="hp" label="HP" current={20} max={100} icon={<UiIcon name="heart" decorative size="sm" />} />
          <StatBar variant="stamina" label="Stamina" current={75} max={100} icon={<UiIcon name="stamina" decorative size="sm" />} />
          <StatBar variant="neutral" label="max=0" current={5} max={0} />
          <StatBar variant="hp" label="current>max" current={150} max={100} />
          <StatBar variant="stamina" label="loading" current={undefined} max={undefined} loading />
          <StatBar variant="hp" current={hp} max={100} compact />
        </div>
        <label className="wx-prev-range">
          HP {hp}
          <input type="range" min={0} max={100} value={hp} onChange={(e) => setHp(Number(e.target.value))} />
        </label>
        <Divider label="ProgressBar" />
        <div className="wx-prev-grid2">
          <ProgressBar variant="quest" label="Quest" value={3} max={5} showValue />
          <ProgressBar variant="world" label="World gen" value={40} showValue />
          <ProgressBar variant="neutral" label="Indeterminate" value={null} indeterminate />
        </div>
      </Section>

      {/* 6. Item slots */}
      <Section id="itemslots" title={t("ui.preview.itemSlots")}>
        <div className="wx-prev-wrap">
          <ItemSlot aria-label="empty" empty />
          <ItemSlot aria-label="coin" icon={<UiIcon name="coin" decorative />} />
          <ItemSlot aria-label="selected" selected={slot === 1} onClick={() => setSlot(1)} icon={<UiIcon name="scroll" decorative />} />
          <ItemSlot aria-label="disabled" disabled icon={<UiIcon name="spellbook" decorative />} />
          <ItemSlot aria-label="stack of potions" quantity={12} icon={<UiIcon name="heart" decorative />} tooltip="Healing draught — restores 20 HP. A long tooltip to test wrapping behaviour." />
        </div>
      </Section>

      {/* 7. Tabs */}
      <Section id="tabs" title={t("ui.preview.tabs")}>
        <PixelTabs
          aria-label="demo"
          value={tab}
          onChange={setTab}
          items={[
            { id: "overview", label: t("ui.preview.hud"), content: <p>HUD tab content</p> },
            { id: "zh", label: "很长的中文标签页名称示例", content: <p>中文长标题</p> },
            { id: "en", label: "A Long English Tab Name", content: <p>English long</p> },
            { id: "off", label: t("ui.common.disabled"), disabled: true },
          ]}
        />
      </Section>

      {/* 8. Modals & drawers */}
      <Section id="modals" title={`${t("ui.preview.modals")} / ${t("ui.preview.drawers")}`}>
        <div className="wx-prev-wrap">
          <PixelButton onClick={() => setModalSm(true)}>{t("ui.preview.openModalSm")}</PixelButton>
          <PixelButton onClick={() => setModalLg(true)}>{t("ui.preview.openModalLg")}</PixelButton>
          <PixelButton variant="secondary" onClick={() => setDrawerR(true)}>{t("ui.preview.openDrawerRight")}</PixelButton>
          <PixelButton variant="secondary" onClick={() => setDrawerB(true)}>{t("ui.preview.openDrawerBottom")}</PixelButton>
          <PixelButton variant="danger" onClick={() => setConfirm(true)}>ConfirmDialog</PixelButton>
        </div>
        <PixelModal open={modalSm} onClose={() => setModalSm(false)} size="sm" title={t("ui.preview.openModalSm")} description="A small modal.">
          <p>Press Esc, click the scrim, or the × to close. Focus is trapped.</p>
        </PixelModal>
        <PixelModal open={modalLg} onClose={() => setModalLg(false)} size="lg" title={t("ui.preview.openModalLg")}
          footer={<><PixelButton variant="secondary" onClick={() => setModalLg(false)}>{t("ui.common.cancel")}</PixelButton><PixelButton onClick={() => setModalLg(false)}>{t("ui.common.confirm")}</PixelButton></>}>
          <p>Large modal body with a footer.</p>
        </PixelModal>
        <PixelDrawer open={drawerR} onClose={() => setDrawerR(false)} direction="right" title={t("ui.preview.openDrawerRight")}>
          <p>Right drawer content.</p>
        </PixelDrawer>
        <PixelDrawer open={drawerB} onClose={() => setDrawerB(false)} direction="bottom" title={t("ui.preview.openDrawerBottom")}>
          <p>Bottom drawer content.</p>
        </PixelDrawer>
        <ConfirmDialog open={confirm} danger title="Delete timeline?" description="This cannot be undone."
          confirmLabel={t("ui.common.confirm")} cancelLabel={t("ui.common.cancel")}
          onConfirm={() => setConfirm(false)} onCancel={() => setConfirm(false)} />
      </Section>

      {/* 9. Toasts */}
      <Section id="toasts" title={t("ui.preview.toasts")}>
        <ToastButtons />
      </Section>

      {/* 10. Keyboard hints */}
      <Section id="kbd" title={t("ui.preview.keyboardHints")}>
        <div className="wx-prev-wrap">
          <KeyboardHint keyLabel="F" label="Interact" />
          <KeyboardHint keyLabel="Q" label="Quests" />
          <KeyboardHint keyLabel="Esc" label={t("ui.common.close")} />
          <KeyboardHint keyLabel="Enter" label={t("ui.common.next")} />
          <KeyboardHint keyLabel={["Shift", "F"]} label="Run" />
        </div>
      </Section>

      {/* 11. Static HUD composition */}
      <Section id="hud" title={t("ui.preview.compHud")}>
        <div className="wx-prev-hud">
          <PixelPanel variant="paper" size="md" className="wx-prev-hud__status">
            <div className="wx-row">
              <PortraitFrame size="medium" fallback={<UiIcon name="character" decorative />} />
              <div className="wx-col" style={{ flex: 1 }}>
                <strong>汴京 · 初春</strong>
                <span className="wx-prev-dim">Day 3 · 08:00</span>
              </div>
              <PixelBadge variant="quest" icon={<UiIcon name="coin" decorative size="sm" />}>128</PixelBadge>
            </div>
          </PixelPanel>
          <PixelPanel variant="paper" size="md" className="wx-prev-hud__char">
            <div className="wx-row">
              <PortraitFrame size="large" fallback={<UiIcon name="character" decorative />} />
              <div className="wx-col" style={{ flex: 1 }}>
                <strong>李清照</strong>
                <StatBar variant="hp" current={68} max={100} compact icon={<UiIcon name="heart" decorative size="sm" />} />
                <StatBar variant="stamina" current={40} max={100} compact icon={<UiIcon name="stamina" decorative size="sm" />} />
                <div className="wx-row">
                  <KeyboardHint keyLabel="F" label="Talk" />
                  <KeyboardHint keyLabel="Q" label="Quest" />
                </div>
              </div>
            </div>
          </PixelPanel>
          <PixelPanel variant="paper" size="md" className="wx-prev-hud__quest">
            <SectionTitle as="h3" icon={<UiIcon name="quest" decorative size="sm" />}>Quest Tracker</SectionTitle>
            <ul className="wx-prev-list">
              <li><UiIcon name="questTalk" decorative size="sm" /> Speak with the merchant</li>
              <li><UiIcon name="questCollect" decorative size="sm" /> Gather 3 herbs (1/3)</li>
            </ul>
            <ProgressBar variant="quest" value={1} max={3} showValue />
          </PixelPanel>
        </div>
      </Section>

      {/* 12. Static dialogue composition */}
      <Section id="dialogue" title={t("ui.preview.compDialogue")}>
        <PixelPanel variant="paper" size="lg" asset={worldxWoodAssets.dialogue.dialogueFrame}>
          <div className="wx-row" style={{ alignItems: "flex-start", gap: 16 }}>
            <PortraitFrame size="large" fallback={<UiIcon name="character" decorative />} />
            <div className="wx-col" style={{ flex: 1 }}>
              <PixelBadge variant="reputation">掌柜</PixelBadge>
              <p>“客官，要些什么？本店的徽墨可是汴京一绝。”</p>
              <div className="wx-col">
                <PixelButton variant="secondary" fullWidth>看看货物</PixelButton>
                <PixelButton variant="secondary" fullWidth>打听消息</PixelButton>
                <PixelButton variant="secondary" fullWidth>关于这座城</PixelButton>
                <PixelButton variant="ghost" fullWidth>告辞</PixelButton>
              </div>
            </div>
          </div>
        </PixelPanel>
      </Section>

      {/* 13. Static shop composition */}
      <Section id="shop" title={t("ui.preview.compShop")}>
        <div className="wx-prev-shop">
          <PixelPanel variant="paper" size="md">
            <SectionTitle as="h3">货物</SectionTitle>
            <ScrollArea maxHeight={180}>
              <ul className="wx-prev-goods">
                {["徽墨", "宣纸", "湖笔", "端砚"].map((g, i) => (
                  <li key={g} className="wx-row">
                    <ItemSlot aria-label={g} size={44} icon={<UiIcon name="inventory" decorative size="sm" />} />
                    <span className="wx-grow">{g}</span>
                    <PixelBadge variant="quest" icon={<UiIcon name="coin" decorative size="sm" />}>{(i + 1) * 12}</PixelBadge>
                  </li>
                ))}
              </ul>
            </ScrollArea>
          </PixelPanel>
          <PixelPanel variant="paper" size="md">
            <SectionTitle as="h3">详情</SectionTitle>
            <p>徽墨 —— 文房四宝之一。</p>
            <div className="wx-row">
              <span className="wx-grow">数量</span>
              <QuantityStepper value={qty} min={1} max={9} onChange={setQty}
                decreaseLabel={t("ui.common.decrease")} increaseLabel={t("ui.common.increase")} />
            </div>
            <div className="wx-row">
              <PixelBadge variant="friendly" icon={<UiIcon name="reputationFriendly" decorative size="sm" />}>友好</PixelBadge>
              <PixelButton variant="primary" className="wx-grow">购买</PixelButton>
            </div>
          </PixelPanel>
        </div>
      </Section>

      {/* 14. Static quest journal composition */}
      <Section id="quests" title={t("ui.preview.compQuest")}>
        <div className="wx-prev-shop">
          <PixelPanel variant="paper" size="md">
            <SectionTitle as="h3">任务</SectionTitle>
            <ul className="wx-prev-list">
              <li className="wx-row"><UiIcon name="quest" decorative size="sm" /><span className="wx-grow">寻访名医</span></li>
              <li className="wx-row"><UiIcon name="questComplete" decorative size="sm" /><span className="wx-grow">采购药材</span></li>
            </ul>
          </PixelPanel>
          <PixelPanel variant="paper" size="md">
            <SectionTitle as="h3" action={<PixelButton size="sm" variant="secondary" icon={<UiIcon name="trackPin" decorative size="sm" />}>追踪</PixelButton>}>寻访名医</SectionTitle>
            <p>城西的孙先生医术高明，去拜访他。</p>
            <ProgressBar variant="quest" label="目标" value={1} max={2} showValue />
            <Divider label="奖励" />
            <div className="wx-row"><PixelBadge variant="quest" icon={<UiIcon name="coin" decorative size="sm" />}>50</PixelBadge></div>
          </PixelPanel>
        </div>
        <Divider />
        <div className="wx-prev-grid2">
          <EmptyState icon={<UiIcon name="scroll" decorative size="lg" />} title={t("ui.common.empty")} />
          <LoadingState title={t("ui.preview.loadingState")} />
          <ErrorState icon={<UiIcon name="error" decorative size="lg" />} title="Failed to load" description="Network error" retryLabel={t("ui.common.retry")} onRetry={() => {}} />
        </div>
      </Section>
    </>
  );
}

export function UiPreviewPage() {
  const { t } = useTranslation();
  const [bg, setBg] = useState<BgKey>("bright-map");
  const [width, setWidth] = useState(1280);

  return (
    <ToastViewport>
      <div className={`wx-root wx-prev wx-prev-bg--${bg}`}>
        <header className="wx-prev-toolbar">
          <strong className="wx-title-font">{t("ui.preview.title")}</strong>
          <span className="wx-prev-dim">{t("ui.preview.devOnly")}</span>
          <div className="wx-grow" />
          <label className="wx-prev-ctl">
            {t("ui.preview.background")}
            <select value={bg} onChange={(e) => setBg(e.target.value as BgKey)}>
              {BG_KEYS.map((k) => (
                <option key={k} value={k}>{k}</option>
              ))}
            </select>
          </label>
          <label className="wx-prev-ctl">
            {t("ui.preview.width")}
            <select value={width} onChange={(e) => setWidth(Number(e.target.value))}>
              {WIDTHS.map((w) => (
                <option key={w} value={w}>{w}</option>
              ))}
            </select>
          </label>
          <PixelTooltip content="Toggle language">
            <LanguageToggle />
          </PixelTooltip>
        </header>
        <div className="wx-prev-stage">
          <div className="wx-prev-frame" style={{ width }}>
            <PreviewBody />
          </div>
        </div>
      </div>
    </ToastViewport>
  );
}

export default UiPreviewPage;
