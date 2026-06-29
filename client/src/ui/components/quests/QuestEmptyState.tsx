import { UiIcon } from "../primitives";

export function QuestEmptyState({
  message,
  testId = "quest-empty-state",
}: {
  message: string;
  testId?: string;
}) {
  return (
    <div className="wx-qj-empty" data-testid={testId}>
      <UiIcon name="scroll" decorative size="md" />
      <p>{message}</p>
    </div>
  );
}
