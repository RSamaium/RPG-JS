import type {
  ActionBattleChargedAttackOptions,
  ActionBattleOptions,
  NormalizedActionBattleAttackProfile,
} from "../types";
import { mergeAttackProfileOverrides, normalizeActionBattleAttackProfile } from "./attack-profile";

export function resolveActionBattleComboStep(input: {
  comboIndex: number;
  lastAttackAt: number;
  now: number;
  stepCount: number;
  resetMs: number;
}) {
  if (input.stepCount <= 0) return 0;
  const index =
    input.now - input.lastAttackAt > input.resetMs ? 0 : input.comboIndex;
  return Math.max(0, index) % input.stepCount;
}

export function resolveActionBattleCharge(
  elapsedMs: number,
  options: ActionBattleChargedAttackOptions = {}
) {
  const minChargeMs = Math.max(0, options.minChargeMs ?? 300);
  const maxChargeMs = Math.max(minChargeMs, options.maxChargeMs ?? 900);
  const ratio = Math.max(
    0,
    Math.min(
      1,
      (Math.max(0, elapsedMs) - minChargeMs) /
        Math.max(1, maxChargeMs - minChargeMs)
    )
  );
  const interpolate = (min: number, max: number) =>
    min + (max - min) * ratio;
  return {
    ratio,
    damageMultiplier: interpolate(
      options.minDamageMultiplier ?? 1.5,
      options.maxDamageMultiplier ?? 2.4
    ),
    knockbackMultiplier: interpolate(
      options.minKnockbackMultiplier ?? 1.6,
      options.maxKnockbackMultiplier ?? 2.3
    ),
  };
}

export function canActionBattleDodge(input: {
  now: number;
  dodgeLockedUntil: number;
  attackActiveUntil: number;
}) {
  return (
    input.now >= input.dodgeLockedUntil &&
    input.now >= input.attackActiveUntil
  );
}

/** Where a player is in its combo. */
export interface ActionBattleComboState {
  comboIndex: number;
  lastAttackAt: number;
  queuedCombo: boolean;
}

/**
 * Next blow of the combo. The server decides with it and the client predicts with it: with two rules, the two sides
 * lock the player for different times and its position drifts at each blow.
 */
export function resolveActionBattleComboProfile(
  base: NormalizedActionBattleAttackProfile,
  options: ActionBattleOptions,
  state: ActionBattleComboState,
  now = Date.now()
): { profile: NormalizedActionBattleAttackProfile; step: number } {
  const combo = options.combat?.player?.combo;
  if (!combo || typeof combo !== "object" || !combo.enabled || !combo.steps?.length) {
    return { profile: base, step: 0 };
  }
  const step = resolveActionBattleComboStep({
    comboIndex: state.comboIndex,
    lastAttackAt: state.lastAttackAt,
    now,
    stepCount: combo.steps.length,
    resetMs: combo.resetMs ?? 700,
  });
  return {
    profile: normalizeActionBattleAttackProfile(mergeAttackProfileOverrides(base, combo.steps[step]), {
      lockMovement: options.attack?.lockMovement,
      lockDurationMs: options.attack?.lockDurationMs,
      hitboxes: options.attack?.hitboxes,
    }),
    step,
  };
}

/**
 * Delay after which an attack pressed during another one starts, or `null` when it is pressed too early.
 */
export function resolveActionBattleComboDelay(
  options: ActionBattleOptions,
  profile: NormalizedActionBattleAttackProfile | undefined,
  state: ActionBattleComboState,
  remainingMs: number
): number | null {
  const combo = options.combat?.player?.combo;
  if (!combo || typeof combo !== "object" || !combo.enabled || state.queuedCombo) return null;
  return remainingMs <= (combo.bufferMs ?? profile?.control.inputBufferMs ?? 160) ? remainingMs + 1 : null;
}
