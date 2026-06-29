import { useTranslation } from "react-i18next";

export type QuestJournalTab = "in_progress" | "ready_to_complete" | "completed";

export interface QuestJournalTabsProps {
  active: QuestJournalTab;
  onChange: (next: QuestJournalTab) => void;
  counts: Record<QuestJournalTab, number>;
}

// A small, single-purpose tab strip styled like wood plaque tabs. Built atop
// raw buttons + the `quest-section-active/inactive` data attributes so the
// pixel CSS can light up the active item without a 3rd-party tab component.
export function QuestJournalTabs({ active, onChange, counts }: QuestJournalTabsProps) {
  const { t } = useTranslation();
  const tabs: Array<{ id: QuestJournalTab; labelKey: string }> = [
    { id: "in_progress", labelKey: "ui.quest.tabs.inProgress" },
    { id: "ready_to_complete", labelKey: "ui.quest.tabs.readyToComplete" },
    { id: "completed", labelKey: "ui.quest.tabs.completed" },
  ];
  return (
    <div className="wx-qj-tabs" role="tablist" aria-label={t("ui.quest.journal")}>
      {tabs.map((tab) => {
        const isActive = tab.id === active;
        const count = counts[tab.id];
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            data-active={isActive || undefined}
            data-testid={`quest-tab-${tab.id}`}
            className="wx-qj-tab"
            onClick={() => onChange(tab.id)}
          >
            <span className="wx-qj-tab__label">{t(tab.labelKey)}</span>
            {count > 0 ? <span className="wx-qj-tab__count">{count}</span> : null}
          </button>
        );
      })}
    </div>
  );
}
