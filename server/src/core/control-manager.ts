// server/src/core/control-manager.ts
// WX-MOVE-REQ-001 — 玩家控制层：接管/释放任意角色（controlledBy 为权威标记）。
//
// 红线（WX-SEC-REQ-001）：接管/释放只改 controlled_by 这一权威标记，经此校验路径
// 落库；不被 LLM 旁路。MVP：同一时刻最多一个被控角色。

import type { CharacterManager } from "./character-manager.js";
import * as charStore from "../store/character-state-store.js";

const PLAYER_CONTROLLER = "player";

export class CharacterNotFoundError extends Error {
  constructor(characterId: string) {
    super(`Character not found: ${characterId}`);
    this.name = "CharacterNotFoundError";
  }
}

export interface ControlState {
  controlledCharacterId: string | null;
  characters: { id: string; controlledBy: string | null }[];
}

/** 接管某角色：校验存在 → 复位其它被控（MVP 单控）→ 设为被控。返回最新控制状态。 */
export function controlCharacter(
  characterManager: CharacterManager,
  characterId: string,
): ControlState {
  assertCharacterExists(characterManager, characterId);
  charStore.clearAllControlled();
  charStore.setControlledBy(characterId, PLAYER_CONTROLLER);
  return getControlState(characterManager);
}

/** 释放某角色（校验存在）。幂等：未被控时也安全。返回最新控制状态。 */
export function releaseCharacter(
  characterManager: CharacterManager,
  characterId: string,
): ControlState {
  assertCharacterExists(characterManager, characterId);
  charStore.setControlledBy(characterId, null);
  return getControlState(characterManager);
}

/** 当前控制状态：被控角色 id + 每个角色的 controlledBy。 */
export function getControlState(characterManager: CharacterManager): ControlState {
  const controlledIds = new Set(charStore.listControlledCharacterIds());
  const characters = characterManager.getAllProfiles().map((p) => ({
    id: p.id,
    controlledBy: controlledIds.has(p.id) ? charStore.getControlledBy(p.id) : null,
  }));
  const controlledCharacterId = controlledIds.size > 0 ? [...controlledIds][0] : null;
  return { controlledCharacterId, characters };
}

function assertCharacterExists(
  characterManager: CharacterManager,
  characterId: string,
): void {
  try {
    characterManager.getProfile(characterId);
  } catch {
    throw new CharacterNotFoundError(characterId);
  }
}
