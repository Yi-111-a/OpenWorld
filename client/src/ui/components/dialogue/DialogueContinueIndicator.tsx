import { worldxWoodAssets } from "../../theme/worldx-wood-assets";

const ARROW = worldxWoodAssets.dialogue.dialogueContinue01;

/** Bobbing "continue" arrow. Shown only when the line is fully revealed and no
 * options are pending. Static under reduced-motion (CSS handles the toggle). */
export function DialogueContinueIndicator({ visible }: { visible: boolean }) {
  if (!visible) return null;
  return (
    <span
      className="wx-dlg-continue"
      data-testid="dialogue-continue"
      aria-hidden="true"
      style={{ backgroundImage: `url("${ARROW.path}")` }}
    />
  );
}
