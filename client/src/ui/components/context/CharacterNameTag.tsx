import { worldxWoodAssets } from "../../theme/worldx-wood-assets";
import { NineSliceFrame } from "../primitives/NineSliceFrame";

// Small highlighted name tag shown above a selected NPC (Phase 3/4 visual
// correction). Replaces the large CharacterAnchorCard for ordinary selection:
// just the name on a compact wood tag. Long names truncate with a tooltip.

const TAG = worldxWoodAssets.dialogue.characterNameTag;

export function CharacterNameTag({ name }: { name: string }) {
  return (
    <NineSliceFrame
      asset={TAG}
      fallbackVariant="wood"
      contentPadding={0}
      className="wx-sel-nametag"
      data-testid="character-name-tag"
    >
      <span
        title={name}
        style={{
          display: "inline-block",
          padding: "2px 12px",
          fontWeight: 700,
          fontSize: 13,
          lineHeight: 1.3,
          color: "#3a2a16",
          maxWidth: 168,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {name}
      </span>
    </NineSliceFrame>
  );
}
