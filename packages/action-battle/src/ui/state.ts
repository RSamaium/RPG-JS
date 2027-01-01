import { signal } from "canvasengine";
import {
  ActionBattleHotbarSkill,
  ActionBattleOptions,
} from "../types";
import { DEFAULT_ACTION_BATTLE_OPTIONS, normalizeActionBattleOptions } from "../config";

export interface ActionBattleAttackPreviewState {
  active: boolean;
  id: number;
  direction: string;
  /** How far the blow hits, from the middle of the body. Only known for a blow to the left or to the right. */
  reach?: number;
  startedAt: number;
  durationMs: number;
  color: number;
  accentColor: number;
}

export interface ActionBattleTargetingState {
  active: boolean;
  skill: ActionBattleHotbarSkill | null;
  range: number;
  offset: { x: number; y: number };
  aoeMask: string[] | string;
}

const defaultTargetingState: ActionBattleTargetingState = {
  active: false,
  skill: null,
  range: 0,
  offset: { x: 0, y: 0 },
  aoeMask: DEFAULT_ACTION_BATTLE_OPTIONS.skills?.defaultAoeMask || ["#"],
};

const defaultAttackPreviewState: ActionBattleAttackPreviewState = {
  active: false,
  id: 0,
  direction: "down",
  startedAt: 0,
  durationMs: 240,
  color: 0xfff3b0,
  accentColor: 0xffffff,
};

export const actionBattleUiOptions = signal(
  normalizeActionBattleOptions({}).ui || {}
);
export const actionBattleSkillOptions = signal(
  normalizeActionBattleOptions({}).skills || {}
);
export const actionBattleCombatOptions = signal(
  normalizeActionBattleOptions({}).combat || {}
);
export const actionBattleTargetingState = signal<ActionBattleTargetingState>({
  ...defaultTargetingState,
});
export const actionBattleAttackPreviewState =
  signal<ActionBattleAttackPreviewState>({
    ...defaultAttackPreviewState,
  });
let targetingConfirmation:
  | ((target: { x: number; y: number }) => void)
  | undefined;
export const setActionBattleOptions = (options: ActionBattleOptions = {}) => {
  const normalized = normalizeActionBattleOptions(options);
  actionBattleUiOptions.set(normalized.ui || {});
  actionBattleSkillOptions.set(normalized.skills || {});
  actionBattleCombatOptions.set(normalized.combat || {});
};

export const startTargeting = (
  skill: ActionBattleHotbarSkill,
  initialOffset: { x: number; y: number } = { x: 0, y: 0 },
  onConfirm?: (target: { x: number; y: number }) => void,
) => {
  const skillsOptions = actionBattleSkillOptions();
  const mask = skill.aoeMask || (skillsOptions.defaultAoeMask as string[]) || ["#"];
  actionBattleTargetingState.set({
    active: true,
    skill,
    range: skill.range ?? 0,
    offset: initialOffset,
    aoeMask: mask,
  });
  targetingConfirmation = onConfirm;
};

export const stopTargeting = () => {
  targetingConfirmation = undefined;
  actionBattleTargetingState.set({ ...defaultTargetingState });
};

export const confirmActionBattleTarget = (
  target: { x: number; y: number },
) => {
  const confirm = targetingConfirmation;
  stopTargeting();
  confirm?.(target);
};

export const moveTargetingOffset = (dx: number, dy: number) => {
  const state = actionBattleTargetingState();
  if (!state.active) return;
  const next = {
    x: state.offset.x + dx,
    y: state.offset.y + dy,
  };
  if (Math.abs(next.x) + Math.abs(next.y) > state.range) {
    return;
  }
  actionBattleTargetingState.set({
    ...state,
    offset: next,
  });
};

export const startAttackPreview = (options: {
  direction: string;
  reach?: number;
  durationMs?: number;
  color?: number;
  accentColor?: number;
}) => {
  const current = actionBattleAttackPreviewState();
  const id = current.id + 1;
  const durationMs = Math.max(
    1,
    options.durationMs ?? defaultAttackPreviewState.durationMs
  );
  actionBattleAttackPreviewState.set({
    active: true,
    id,
    direction: options.direction,
    reach: options.reach,
    startedAt: Date.now(),
    durationMs,
    color: options.color ?? defaultAttackPreviewState.color,
    accentColor: options.accentColor ?? defaultAttackPreviewState.accentColor,
  });
  return id;
};

export const stopAttackPreview = (id?: number) => {
  const current = actionBattleAttackPreviewState();
  if (id !== undefined && current.id !== id) return;
  actionBattleAttackPreviewState.set({
    ...current,
    active: false,
  });
};

/**
 * Tile size used to place a targeting cursor: the configured one, else the map's, as the server does.
 * It must never come from the hitbox of the player: that one is the size of its body, not of a tile.
 */
export const resolveActionBattleClientTileSize = (engine: any) => {
  const targeting = actionBattleUiOptions().targeting;
  const configured = typeof targeting === "object" ? targeting.tileSize : undefined;
  if (configured?.width && configured?.height) return configured;
  const map = engine?.sceneMap;
  return {
    width: Number(map?.tileWidth) || 32,
    height: Number(map?.tileHeight) || 32,
  };
};
