import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { PixelModal } from "../primitives/PixelModal";
import { CharacterDetail } from "../../panels/CharacterDetail";
import { useEventBus } from "../../hooks/useEventBus";
import { useEventsList } from "../../hooks/useUnreadEvents";
import { useCharactersList } from "../../queries/character-queries";
import { readFollowedCharId } from "../../../systems/follow-state";

// Phase 3 active "Details" entry. Wraps the EXISTING CharacterDetail (history /
// memory / persona editor — unchanged API) in a PixelModal. It is opened ONLY
// by the anchor card's "Details" button, never automatically on selection.
//
// This intentionally reuses CharacterDetail wholesale rather than rewriting the
// profile. CharacterDetail already owns its detail/memory/diary fetching; we
// only supply the characters list + live events it needs for name resolution
// and follow toggling via the existing event bus.

export interface CharacterProfileAdapterProps {
  characterId: string;
  open: boolean;
  onClose: () => void;
}

export function CharacterProfileAdapter({ characterId, open, onClose }: CharacterProfileAdapterProps) {
  const { t } = useTranslation();
  const bus = useEventBus();
  const liveEvents = useEventsList();
  const { data: characters = [] } = useCharactersList();
  // WX-UX-REQ-007：跟拍状态的权威在 WorldScene（含持久化/Esc 取消/重载恢复）——
  // 初值取持久化记录，此后跟随 followed_character_changed 回发同步，避免本地态漂移
  // （例如 Esc 取消跟拍后按钮仍显示「取消跟随」）。
  const [followedCharId, setFollowedCharId] = useState<string | null>(() => readFollowedCharId());
  useEffect(() => {
    const onChanged = (id: string | null) => setFollowedCharId(id);
    bus.on("followed_character_changed", onChanged);
    return () => {
      bus.off("followed_character_changed", onChanged);
    };
  }, [bus]);

  const onToggleFollow = (id: string) => {
    if (followedCharId === id) {
      bus.emit("unfollow_character");
      setFollowedCharId(null);
    } else {
      bus.emit("follow_character", id);
      setFollowedCharId(id);
    }
  };

  return (
    <PixelModal open={open} onClose={onClose} title={t("ui.profile.title")} size="md">
      {open && (
        <CharacterDetail
          charId={characterId}
          followedCharId={followedCharId}
          onToggleFollow={onToggleFollow}
          characters={characters}
          liveEvents={liveEvents}
        />
      )}
    </PixelModal>
  );
}
