import { ScrollArea } from "../primitives";
import type { QuestViewModel } from "../../quests";
import { QuestListItem } from "./QuestListItem";
import { QuestEmptyState } from "./QuestEmptyState";

export interface QuestJournalListProps {
  quests: ReadonlyArray<QuestViewModel>;
  selectedId: string | null;
  trackedIds: ReadonlySet<string>;
  emptyMessage: string;
  onSelect: (questId: string) => void;
}

export function QuestJournalList({
  quests,
  selectedId,
  trackedIds,
  emptyMessage,
  onSelect,
}: QuestJournalListProps) {
  if (quests.length === 0) {
    return <QuestEmptyState message={emptyMessage} />;
  }
  return (
    <ScrollArea className="wx-qj-list" data-testid="quest-list">
      <ul className="wx-qj-list__ul">
        {quests.map((q) => (
          <QuestListItem
            key={q.id}
            quest={q}
            selected={q.id === selectedId}
            tracked={trackedIds.has(q.id)}
            onClick={() => onSelect(q.id)}
          />
        ))}
      </ul>
    </ScrollArea>
  );
}
