import {
  RpgEvent,
  RpgPlayer,
  getHotbarEntryType,
  isLootEvent,
  registerHotbarEntryType,
  notifySkillUse,
  registerSkillUseHandler,
  type HotbarGuiOptions,
  type RpgServer,
} from "@rpgjs/server";
import { Control, MAXHP, defineModule } from "@rpgjs/common";
import { BattleAi, HitResult, ApplyHitHooks, DEFAULT_KNOCKBACK } from "./ai.server";
import {
  ActionBattleActionBarData,
  ActionBattleActionBarSkill,
  ActionBattleHotbarSkill,
  ActionBattleOptions,
} from "./types";
import { getActionBattleOptions, isActionBattleEnabled, normalizeActionBattleOptions, setActionBattleOptions } from "./config";
import {
  directionToActionBattleTarget,
  getActionBattleEntityTile,
  getActionBattleTileSize,
  manhattanDistance,
  resolveActionBattleAoeCells,
  resolveActionBattleSoftTarget,
} from "./targeting";
import { emitActionBattleClientVisual } from "./visual";
import {
  applyActionBattleAttackDirection,
  resolveActionBattleAttackDirection,
} from "./attack-input";
import {
  withActionBattleAnimationUnlocked,
} from "./locomotion";
import { getActionBattleSystems, setActionBattleSystems } from "./core/context";
import { applyActionBattleHit } from "./core/hit";
import { DEFAULT_ZELDA_PLAYER_HITBOXES, resolveAttackOrigin } from "./core/defaults";
import {
  ActionBattleHitTracker,
  createActionBattleAttackId,
  getNormalizedActionBattleAttackProfile,
  runActionBattleActiveHitbox,
  scheduleActionBattleStartup,
} from "./core/attack-runtime";
import { setActionBattleInvincibility } from "./core/hit-reaction";
import {
  canActionBattleDodge,
  resolveActionBattleCharge,
  resolveActionBattleComboStep,
} from "./core/player-combat";
import {
  canActionBattleUseTarget,
  executeActionBattleUse,
  getActionBattleActionConfig,
  handleActionBattleProjectileDestroy,
  handleActionBattleProjectileImpact,
} from "./core/action-use";
import {
  getActionBattleControlLockDuration,
  mergeAttackProfileOverrides,
  normalizeActionBattleAttackProfile,
} from "./core/attack-profile";
import {
  acquireActionBattleControl,
  releaseActionBattleControls,
} from "./core/control-state";
import {
  beginActionBattleGuard,
  clearActionBattleDefense,
  consumeActionBattleCounter,
  endActionBattleGuard,
} from "./core/defense";
import {
  resolveActionBattleWeapon,
  resolveActionBattleWeaponAttackProfile,
} from "./core/equipment";
import type { ActionBattleHitbox } from "./core/contracts";
import {
  canActionBattleTarget,
  getActionBattleTargets,
} from "./core/targets";
import type {
  ActionBattleAttackProfile,
  NormalizedActionBattleAttackProfile,
} from "./types";

export const ACTION_BATTLE_SKILL_USE = "action-battle:use-skill";
export const ACTION_BATTLE_HOTBAR_USE = "action-battle:use-hotbar";
export const ACTION_BATTLE_SKILL_PROJECTILE_TYPE = "action-battle-skill";
export const ACTION_BATTLE_ACTION_BAR_GUI_ID = "action-battle-action-bar";
export const ACTION_BATTLE_WEAPON_PROFILE = "action-battle:weapon-profile";

/**
 * Default player attack hitboxes offsets for each direction
 * 
 * These hitboxes define the attack areas relative to the player's position
 * for each cardinal direction. They are converted to absolute coordinates
 * when creating the moving hitbox.
 */
export const DEFAULT_PLAYER_ATTACK_HITBOXES = {
  ...DEFAULT_ZELDA_PLAYER_HITBOXES,
};

const beginPlayerAttackLock = (
  player: RpgPlayer,
  map: ReturnType<RpgPlayer["getCurrentMap"]> | undefined,
  profile: NormalizedActionBattleAttackProfile
): boolean => {
  const runtimePlayer = player as any;
  const now = Date.now();
  if (
    typeof runtimePlayer.__actionBattleAttackLockedUntil === "number" &&
    runtimePlayer.__actionBattleAttackLockedUntil > now
  ) {
    return false;
  }

  releaseActionBattleControls(player, "attack");
  const actionId = (runtimePlayer.__actionBattleAttackLockId ?? 0) + 1;
  runtimePlayer.__actionBattleAttackLockId = actionId;
  runtimePlayer.__actionBattleAttackLockedUntil =
    now + profile.totalDurationMs;
  runtimePlayer.__actionBattleAttackActiveUntil =
    now + profile.startupMs + profile.activeMs;
  runtimePlayer.__actionBattleAttackProfile = profile;

  const movementDuration = getActionBattleControlLockDuration(
    profile,
    profile.control.movementLock
  );
  const directionDuration = getActionBattleControlLockDuration(
    profile,
    profile.control.directionLock
  );

  if (movementDuration > 0) {
    player.pendingInputs = [];
    player.lastProcessedInputTs = 0;
    (map as any)?.stopMovement?.(player);
    acquireActionBattleControl(player, {
      owner: "attack",
      movement: true,
      durationMs: movementDuration,
    });
  }
  if (directionDuration > 0) {
    acquireActionBattleControl(player, {
      owner: "attack",
      direction: true,
      durationMs: directionDuration,
    });
  }
  acquireActionBattleControl(player, {
    owner: "attack",
    animation: true,
    durationMs: profile.totalDurationMs,
  });
  setTimeout(() => {
    if (runtimePlayer.__actionBattleAttackLockId !== actionId) return;
    runtimePlayer.__actionBattleAttackLockedUntil = 0;
    runtimePlayer.__actionBattleAttackActiveUntil = 0;
    runtimePlayer.__actionBattleAttackProfile = undefined;
    releaseActionBattleControls(player, "attack");
  }, profile.totalDurationMs);

  return true;
};

const cancelPlayerAttackRecovery = (player: RpgPlayer) => {
  const runtimePlayer = player as any;
  runtimePlayer.__actionBattleAttackLockId =
    (runtimePlayer.__actionBattleAttackLockId ?? 0) + 1;
  runtimePlayer.__actionBattleAttackLockedUntil = 0;
  runtimePlayer.__actionBattleAttackActiveUntil = 0;
  runtimePlayer.__actionBattleAttackProfile = undefined;
  releaseActionBattleControls(player, "attack");
};

const isBattleEvent = (event: RpgEvent) => !!(event as any).battleAi;

const rectsOverlap = (
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number }
) =>
  a.x < b.x + b.width &&
  a.x + a.width > b.x &&
  a.y < b.y + b.height &&
  a.y + a.height > b.y;

const entityRect = (entity: RpgPlayer | RpgEvent | any) => {
  const hitbox =
    typeof entity.hitbox === "function" ? entity.hitbox() : entity.hitbox;
  return {
    x: entity.x(),
    y: entity.y(),
    width: hitbox?.w ?? 32,
    height: hitbox?.h ?? 32,
  };
};

const getVisibleActionEvents = (
  player: RpgPlayer,
  map: ReturnType<RpgPlayer["getCurrentMap"]> | undefined,
  hitboxes: Array<{ x: number; y: number; width: number; height: number }>
) => {
  if (!map) return [];

  const eventsById = new Map<string, RpgEvent>();
  const addEvent = (event: RpgEvent | undefined) => {
    if (!event || isLootEvent(event)) return;
    const isVisible =
      typeof (map as any).isEventVisibleForPlayer === "function"
        ? (map as any).isEventVisibleForPlayer(event, player)
        : true;
    if (!isVisible) return;
    eventsById.set(event.id, event);
  };

  const collisions = (map as any).getCollisions?.(player.id);
  if (Array.isArray(collisions)) {
    collisions.forEach((id: string) => addEvent(map.getEvent(id)));
  }

  const direction =
    typeof player.getDirection === "function" ? player.getDirection() : undefined;
  const interactionCollisions = (map as any).getInteractionCollisions?.(
    player.id,
    direction
  );
  if (Array.isArray(interactionCollisions)) {
    interactionCollisions.forEach((id: string) => addEvent(map.getEvent(id)));
  }

  for (const event of map.getEvents()) {
    const rect = entityRect(event);
    if (hitboxes.some((hitbox) => rectsOverlap(hitbox, rect))) {
      addEvent(event);
    }
  }

  return Array.from(eventsById.values());
};

const isActionReservedForNormalEvent = (
  player: RpgPlayer,
  map: ReturnType<RpgPlayer["getCurrentMap"]> | undefined,
  hitboxes: Array<{ x: number; y: number; width: number; height: number }>
) => {
  const events = getVisibleActionEvents(player, map, hitboxes);
  return events.length > 0 && !events.some(isBattleEvent);
};

/**
 * Get knockback force from player's equipped weapon
 * 
 * Retrieves the knockbackForce property from the player's equipped weapon.
 * Falls back to DEFAULT_KNOCKBACK.force if no weapon or property is set.
 * 
 * @param player - The player to get weapon knockback from
 * @returns Knockback force value
 * 
 * @example
 * ```ts
 * // Player with weapon having knockbackForce: 80
 * const force = getPlayerWeaponKnockbackForce(player); // 80
 * 
 * // No weapon equipped
 * const force = getPlayerWeaponKnockbackForce(player); // 50 (default)
 * ```
 */
export function getPlayerWeaponKnockbackForce(player: RpgPlayer): number {
  try {
    const equipments = player.equipments?.() || [];
    for (const item of equipments) {
      const itemData = (player as any).databaseById?.(item.id());
      if (itemData?._type === 'weapon' && itemData.knockbackForce !== undefined) {
        return itemData.knockbackForce;
      }
    }
  } catch {
    // If error, return default
  }
  return DEFAULT_KNOCKBACK.force;
}

/**
 * Apply hit from player to target (event with AI)
 * 
 * Handles damage calculation, knockback based on weapon, and visual effects.
 * Can be customized using hooks.
 * 
 * @param player - The attacking player
 * @param target - The event being hit
 * @param hooks - Optional hooks for customizing hit behavior
 * @returns Hit result if AI exists, undefined otherwise
 * 
 * @example
 * ```ts
 * // Basic hit
 * const result = applyPlayerHitToEvent(player, event);
 * 
 * // With custom hooks
 * const result = applyPlayerHitToEvent(player, event, {
 *   onBeforeHit(result) {
 *     result.knockbackForce *= 2; // Double knockback
 *     return result;
 *   },
 *   onAfterHit(result) {
 *     if (result.defeated) {
 *       player.gold += 10;
 *     }
 *   }
 * });
 * ```
 */
export function applyPlayerHitToEvent(
  player: RpgPlayer, 
  target: RpgEvent, 
  hooks?: ApplyHitHooks,
  metadata?: Record<string, any>
): HitResult | undefined {
  if (!(target as any).battleAi) return undefined;
  return applyActionBattleEntityHit(player, target, hooks, metadata);
}

export function applyActionBattleEntityHit(
  attacker: RpgPlayer | RpgEvent,
  target: RpgPlayer | RpgEvent,
  hooks?: ApplyHitHooks,
  metadata?: Record<string, any>
): HitResult | undefined {
  const ai = (target as any).battleAi as BattleAi;
  if (target instanceof RpgEvent && (!ai || ai.disabled)) return undefined;

  const systems = getActionBattleSystems();
  const result = applyActionBattleHit(
    {
      ...systems.combat,
      hooks: hooks
        ? {
            ...systems.combat.hooks,
            beforeHit(context) {
              const before = systems.combat.hooks?.beforeHit?.(context);
              if (before === false) return false;
              const nextContext = before || context;
              const legacyResult = toLegacyHitResult(nextContext);
              const modified = hooks.onBeforeHit?.(legacyResult);
              if (!modified) return nextContext;
              return {
                ...nextContext,
                damage: {
                  damage: modified.damage,
                  defeated: modified.defeated,
                  raw: nextContext.damage?.raw,
                },
                knockback: {
                  force: modified.knockbackForce,
                  duration: modified.knockbackDuration,
                  direction: nextContext.knockback?.direction,
                },
              };
            },
            afterHit(result) {
              systems.combat.hooks?.afterHit?.(result);
              hooks.onAfterHit?.(result as HitResult);
            },
          }
        : systems.combat.hooks,
    },
    {
      attacker,
      target,
      metadata,
      reaction: metadata?.reaction,
    }
  );

  if (result.defense) {
    emitActionBattleClientVisual({
      moment: result.defense.kind === "parry" ? "parry" : "block",
      entity: target,
      target,
      attacker,
      damage: result.damage,
      result,
    });
    if (result.defense.kind === "parry") {
      (attacker as any).battleAi?.stagger?.(result.defense.staggerMs, target);
    }
  }

  if (!result.cancelled && ai) {
    ai.handleDamage(attacker, {
      damage: result.damage,
      defeated: result.defeated,
      raw: result.rawDamage,
      reaction: result.reaction,
    });
  } else if (!result.cancelled && !result.defense) {
    // A target without AI (a player hit by a player) has no `handleDamage` to emit the hurt feedback: give it the
    // same flash, damage number and hurt animation as an enemy, as `applyDamageEffect()` does for a skill.
    withActionBattleAnimationUnlocked(target, () => {
      emitActionBattleClientVisual({
        moment: "hurt",
        entity: target,
        target,
        attacker,
        damage: result.damage,
        defeated: result.defeated,
        result,
      });
    });
  }

  return result as HitResult;
}

const toLegacyHitResult = (context: any): HitResult => ({
  damage: context.damage?.damage ?? 0,
  knockbackForce: context.knockback?.force ?? getPlayerWeaponKnockbackForce(context.attacker),
  knockbackDuration: context.knockback?.duration ?? DEFAULT_KNOCKBACK.duration,
  defeated: context.damage?.defeated ?? false,
  attacker: context.attacker,
  target: context.target,
});

const resolvePlayerAttackHitboxes = (
  player: RpgPlayer,
  directionKey: string,
  options: ActionBattleOptions,
  profile: NormalizedActionBattleAttackProfile
): ActionBattleHitbox[] => {
  const configuredHitboxes = {
    ...DEFAULT_PLAYER_ATTACK_HITBOXES,
    ...options.attack?.hitboxes,
    ...profile.hitboxes,
  };
  const hitboxConfig =
    configuredHitboxes[
      directionKey as keyof typeof DEFAULT_PLAYER_ATTACK_HITBOXES
    ] || configuredHitboxes.default;
  const origin = resolveAttackOrigin(player, directionKey);
  const defaultHitboxes = [
    {
      x: origin.x + hitboxConfig.offsetX,
      y: origin.y + hitboxConfig.offsetY,
      width: hitboxConfig.width,
      height: hitboxConfig.height,
    },
  ];
  return (
    options.attack?.resolveHitboxes?.({
      player,
      direction: directionKey,
      defaultHitboxes,
    }) ?? defaultHitboxes
  );
};

const getActionBattleHitboxCandidates = (
  map: ReturnType<RpgPlayer["getCurrentMap"]> | undefined,
  hitboxes: ActionBattleHitbox[],
  options: { excludeIds?: string[]; kinds?: Array<"players" | "events"> } = {}
) => {
  if (!map) return [];
  if (typeof (map as any).queryHitbox === "function") {
    const candidates = new Map<string, RpgPlayer | RpgEvent>();
    for (const hitbox of hitboxes) {
      for (const entity of (map as any).queryHitbox(hitbox, options)) {
        if (entity?.id) candidates.set(entity.id, entity);
      }
    }
    return Array.from(candidates.values());
  }

  const candidates = new Map<string, RpgPlayer | RpgEvent>();
  const excluded = new Set(options.excludeIds ?? []);
  const add = (entity: RpgPlayer | RpgEvent | undefined) => {
    if (!entity?.id) return;
    if (excluded.has(entity.id)) return;
    const rect = entityRect(entity);
    if (hitboxes.some((hitbox) => rectsOverlap(hitbox, rect))) {
      candidates.set(entity.id, entity);
    }
  };

  const kinds = new Set(options.kinds ?? ["players", "events"]);
  if (kinds.has("players")) map.getPlayers?.().forEach(add);
  if (kinds.has("events")) map.getEvents?.().forEach(add);
  return Array.from(candidates.values());
};

const performPlayerAttack = (
  player: RpgPlayer,
  input: any,
  options: ActionBattleOptions,
  attackProfile: NormalizedActionBattleAttackProfile,
  metadata: Record<string, any> = {}
): boolean => {
  const map = player.getCurrentMap();
  const inputDirection = resolveActionBattleAttackDirection(player, input);
  const softTargeting = options.combat?.player?.softTargeting;
  const softTargetOptions =
    softTargeting && typeof softTargeting === "object"
      ? softTargeting
      : undefined;
  const weapon = resolveActionBattleWeapon(player);
  const weaponAction = weapon ? getActionBattleActionConfig(weapon) : undefined;
  const ranged = weaponAction?.mode === "projectile";
  const softTarget =
    softTargetOptions?.enabled !== false && map
      ? resolveActionBattleSoftTarget(
          player,
          map
            .getEvents()
            .filter(
              (event: RpgEvent) =>
                (isBattleEvent(event) &&
                  canActionBattleTarget(
                    player,
                    event,
                    getActionBattleTargets(player, "events"),
                    options.combat?.targets
                  )) ||
                // A ranged weapon also aims at scenery reacting to projectiles, such as a switch.
                (ranged &&
                  !isBattleEvent(event) &&
                  typeof (event as any).onProjectileHit === "function")
            ),
          inputDirection,
          // A ranged weapon looks for its target as far as it shoots.
          ranged && weaponAction?.range
            ? { ...softTargetOptions, range: weaponAction.range }
            : softTargetOptions
        )
      : null;
  const direction = softTarget?.direction ?? inputDirection;
  applyActionBattleAttackDirection(player, direction);
  const directionKey = direction as string;
  const resolveActiveHitboxes = () =>
    resolvePlayerAttackHitboxes(player, directionKey, options, attackProfile);
  const initialHitboxes = resolveActiveHitboxes();

  if (isActionReservedForNormalEvent(player, map, initialHitboxes)) {
    return false;
  }

  const actionLocked = attackProfile.totalDurationMs > 0;

  if (actionLocked && !beginPlayerAttackLock(player, map, attackProfile)) {
    return false;
  }

  const counter = consumeActionBattleCounter(player);

  withActionBattleAnimationUnlocked(player, () => {
    emitActionBattleClientVisual({
      moment: counter
        ? "counter"
        : metadata.charged
          ? "chargeRelease"
          : "attack",
      entity: player,
      pattern: metadata.comboStep !== undefined
        ? `combo-${metadata.comboStep + 1}`
        : metadata.charged
          ? "charged"
          : undefined,
      result: { metadata },
      target: softTarget?.target,
      // Resolve Studio/player animation functions on the authoritative entity
      // before the client visual payload is structured-cloned.
      animations: options.animations,
    });
  });

  if (ranged) {
    // A ranged weapon releases its projectile at the end of the startup instead of swinging a hitbox.
    const lockId = (player as any).__actionBattleAttackLockId;
    scheduleActionBattleStartup(attackProfile, () => {
      // Nothing is shot when the player can no longer shoot: defeated, moved to another map (or gone), or the attack was
      // cancelled (a dodge, another attack) during the startup.
      if (player.getCurrentMap?.() !== map) return;
      // Defeated: no HP left out of a maximum (a player without stats has neither).
      if (Number(player.hp) <= 0 && Number((player as any).param?.[MAXHP]) > 0) return;
      if ((player as any).__actionBattleAttackLockId !== lockId) return;
      executeActionBattleUse({
        attacker: player,
        target: softTarget?.target ?? null,
        usable: weapon,
        weapon,
        profile: attackProfile,
        playVisual: false,
      });
    });
    return true;
  }

  const attackId = createActionBattleAttackId(player.id, attackProfile.id);
  const hitTracker = new ActionBattleHitTracker(attackProfile.hitPolicy);
  const targetSelector = getActionBattleTargets(player, "events");
  const hitMetadata = {
    ...metadata,
    counter: Boolean(counter),
    attackId,
    attackProfileId: attackProfile.id,
    reaction: attackProfile.reaction,
    damageMultiplier:
      attackProfile.damageMultiplier * (counter?.damageMultiplier ?? 1),
    knockbackMultiplier:
      attackProfile.knockbackMultiplier * (counter?.staggerMultiplier ?? 1),
  };

  const processHits = (hits: any[]) => {
    hits.forEach((hit: any) => {
      if (
        !canActionBattleTarget(
          player,
          hit,
          targetSelector,
          options.combat?.targets
        )
      ) {
        return;
      }
      if (!hitTracker.tryHit(hit)) return;
      const handledByWeapon =
        weapon &&
        executeActionBattleUse({
          attacker: player,
          target: hit,
          usable: weapon,
          weapon,
          profile: attackProfile,
          playVisual: false,
        });
      if (handledByWeapon) return;
      applyActionBattleEntityHit(player, hit, undefined, hitMetadata);
    });
  };

  runActionBattleActiveHitbox(
    attackProfile,
    resolveActiveHitboxes,
    (activeHitboxes) => {
      const candidates = getActionBattleHitboxCandidates(map, activeHitboxes, {
        excludeIds: [player.id],
        kinds: ["players", "events"],
      });
      processHits(candidates);
    }
  );
  return true;
};

const resolvePlayerAttackProfile = (
  player: RpgPlayer,
  options: ActionBattleOptions
): NormalizedActionBattleAttackProfile => {
  const baseProfile = getNormalizedActionBattleAttackProfile(options);
  const weaponProfile = resolveActionBattleWeaponAttackProfile(player);
  if (!weaponProfile) return baseProfile;
  return normalizeActionBattleAttackProfile(
    mergeAttackProfileOverrides(baseProfile, weaponProfile),
    {
      lockMovement: options.attack?.lockMovement,
      lockDurationMs: options.attack?.lockDurationMs,
      hitboxes: options.attack?.hitboxes,
    }
  );
};

const ACTION_BATTLE_CHARGE_START = "action-battle:charge-start";
const ACTION_BATTLE_CHARGE_RELEASE = "action-battle:charge-release";
export const ACTION_BATTLE_DODGE = "action-battle:dodge";
export const ACTION_BATTLE_GUARD_START = Control.Defense;
export const ACTION_BATTLE_GUARD_END = "action-battle:guard-end";

const playerWeaponIds = new WeakMap<RpgPlayer, string | null>();

/**
 * Tell a client how its equipped weapon attacks, so its predicted movement lock
 * lasts as long as the authoritative one. Sent only when the weapon changes.
 */
const syncPlayerWeaponProfile = (player: RpgPlayer) => {
  const weapon = resolveActionBattleWeapon(player);
  const weaponId = weapon?.id ?? null;
  if (playerWeaponIds.get(player) === weaponId) return;
  playerWeaponIds.set(player, weaponId);
  (player as any).emit?.(ACTION_BATTLE_WEAPON_PROFILE, {
    profile: weapon?.attackProfile ?? null,
    ranged: getActionBattleActionConfig(weapon)?.mode === "projectile",
  });
};

const playerWeaponWatchers = new WeakMap<RpgPlayer, { unsubscribe(): void }>();

/** Keep the client told as soon as the player equips another weapon. */
const watchPlayerWeapon = (player: RpgPlayer) => {
  playerWeaponWatchers.get(player)?.unsubscribe();
  playerWeaponIds.delete(player);
  const equipments = (player as any).equipments?.observable;
  if (typeof equipments?.subscribe === "function") {
    playerWeaponWatchers.set(
      player,
      equipments.subscribe(() => syncPlayerWeaponProfile(player))
    );
  }
  syncPlayerWeaponProfile(player);
};

interface PlayerCombatRuntimeState {
  comboIndex: number;
  lastAttackAt: number;
  queuedCombo: boolean;
  chargeStartedAt: number | null;
  chargeToken: number;
}

const playerCombatStates = new WeakMap<RpgPlayer, PlayerCombatRuntimeState>();
const playerSkillCooldowns = new WeakMap<RpgPlayer, Map<string, number>>();

const getPlayerCombatState = (player: RpgPlayer): PlayerCombatRuntimeState => {
  let state = playerCombatStates.get(player);
  if (!state) {
    state = {
      comboIndex: 0,
      lastAttackAt: 0,
      queuedCombo: false,
      chargeStartedAt: null,
      chargeToken: 0,
    };
    playerCombatStates.set(player, state);
  }
  return state;
};

const objectOption = <T extends object>(value: boolean | T | undefined): T | undefined =>
  value && typeof value === "object" ? value : undefined;

const resolvePlayerComboProfile = (
  player: RpgPlayer,
  options: ActionBattleOptions,
  now = Date.now()
) => {
  const base = resolvePlayerAttackProfile(player, options);
  const combo = objectOption(options.combat?.player?.combo);
  if (!combo?.enabled || !combo.steps?.length) {
    return { profile: base, step: 0 };
  }
  // Combo steps are melee swings: a ranged weapon keeps the timing of its own shot.
  const weapon = resolveActionBattleWeapon(player);
  if (weapon && getActionBattleActionConfig(weapon)?.mode === "projectile") {
    return { profile: base, step: 0 };
  }
  const state = getPlayerCombatState(player);
  const step = resolveActionBattleComboStep({
    comboIndex: state.comboIndex,
    lastAttackAt: state.lastAttackAt,
    now,
    stepCount: combo.steps.length,
    resetMs: combo.resetMs ?? 700,
  });
  return {
    profile: normalizeActionBattleAttackProfile(
      mergeAttackProfileOverrides(base, combo.steps[step]),
      {
        lockMovement: options.attack?.lockMovement,
        lockDurationMs: options.attack?.lockDurationMs,
        hitboxes: options.attack?.hitboxes,
      }
    ),
    step,
  };
};

const resolveSignal = (value: any) =>
  typeof value === "function" ? value() : value;

const getPlayerSkillCooldowns = (player: RpgPlayer) => {
  let cooldowns = playerSkillCooldowns.get(player);
  if (!cooldowns) {
    cooldowns = new Map<string, number>();
    playerSkillCooldowns.set(player, cooldowns);
  }
  return cooldowns;
};

const resolveSkillId = (skill: any): string | undefined => {
  const value = resolveSignal(skill?.id);
  return typeof value === "string" && value ? value : undefined;
};

const isPlayerSkillLearned = (player: RpgPlayer, skillId: string) =>
  (player.skills?.() ?? []).some(
    (skill: any) => resolveSkillId(skill) === skillId
  );

const resolveItemData = (player: RpgPlayer, itemId: string) => {
  try {
    return (player as any).databaseById?.(itemId);
  } catch {
    return null;
  }
};

const resolveSkillData = (player: RpgPlayer, skillId: string) => {
  try {
    return (player as any).databaseById?.(skillId);
  } catch {
    return null;
  }
};

const resolvePlayerSkillUsable = (player: RpgPlayer, skillId: string) => {
  try {
    return (
      (player as any).getSkill?.(skillId) ?? resolveSkillData(player, skillId)
    );
  } catch {
    return resolveSkillData(player, skillId);
  }
};

const resolveSkillTargeting = (
  player: RpgPlayer,
  skillId: string,
  options: ActionBattleOptions
) => {
  const skillsOptions = options.skills;
  const skillData = resolveSkillData(player, skillId);
  if (skillsOptions?.getTargeting) {
    return skillsOptions.getTargeting(skillData);
  }
  const range =
    resolveSignal(skillData?.targeting?.range) ??
    resolveSignal(skillData?.range) ??
    (skillData?.targeting?.distance as number | undefined);
  const aoeMask =
    skillData?.aoeMask ??
    skillData?.targeting?.aoeMask ??
    (skillData?.targeting?.mask as string[] | string | undefined);
  if (range === undefined && aoeMask === undefined) {
    return null;
  }
  return {
    range: range ?? 0,
    aoeMask,
  };
};

const serializeSkillAction = (skillData: any) => {
  const action = getActionBattleActionConfig(skillData);
  if (!action || typeof action !== "object") return undefined;
  return {
    ...(typeof action.mode === "string" ? { mode: action.mode } : {}),
    ...(typeof action.target === "string" ? { target: action.target } : {}),
    ...(typeof action.cooldownMs === "number"
      ? { cooldownMs: Math.max(0, action.cooldownMs) }
      : {}),
    ...(action.visual && typeof action.visual === "object"
      ? { visual: action.visual }
      : {}),
  };
};

const serializeActionBattleSkill = (
  player: RpgPlayer,
  skill: any,
  options: ActionBattleOptions
): ActionBattleHotbarSkill | null => {
  const id = resolveSkillId(skill);
  if (!id) return null;
  const data = resolveSkillData(player, id) || skill;
  const name = resolveSignal(data?.name) ?? resolveSignal(skill.name) ?? id;
  const description =
    resolveSignal(data?.description) ??
    resolveSignal(skill.description) ??
    "";
  const icon = resolveSignal(data?.icon) ?? resolveSignal(skill.icon);
  const spCost =
    resolveSignal(data?.spCost) ?? resolveSignal(skill.spCost) ?? 0;
  const targeting = resolveSkillTargeting(player, id, options);
  const action = serializeSkillAction(data);
  const cooldownMs = Math.max(0, action?.cooldownMs ?? 0);
  const readyAt = getPlayerSkillCooldowns(player).get(id) ?? 0;
  const entry: ActionBattleHotbarSkill = {
    id,
    name,
    description,
    icon,
    spCost,
    usable: spCost <= player.sp && readyAt <= Date.now(),
    range: targeting?.range ?? 0,
    key: resolveSignal(data?.key),
    casterAnimation: resolveSignal(data?.casterAnimation),
    animation: resolveSignal(data?.animation),
    sound: resolveSignal(data?.sound),
    impactSound: resolveSignal(data?.impactSound),
    action,
    cooldownMs,
    readyAt,
  };
  if (targeting) {
    const mask = targeting.aoeMask ?? options.skills?.defaultAoeMask;
    if (mask) entry.aoeMask = normalizeMaskRows(mask);
  }
  return entry;
};

/** Cells an area mask hits: `["...", ".#.", "..."]` is a single cell, not an area. */
const countActionBattleMaskCells = (mask: string[]) =>
  mask.reduce((total, row) => total + (row.match(/#/g)?.length ?? 0), 0);

const requiresActionBattleTargeting = (
  skill: ActionBattleHotbarSkill,
) => {
  const mask = Array.isArray(skill.aoeMask) ? skill.aoeMask : [];
  return (
    skill.action?.target === "ally"
    || countActionBattleMaskCells(mask) > 1
    || (
      (skill.range ?? 0) > 0
      && skill.action?.mode !== "projectile"
      && skill.action?.target !== "self"
    )
  );
};

const actionBattleHotbarOptions = (
  options: ActionBattleOptions,
): HotbarGuiOptions => {
  const hotbar = (
    options.ui?.hotbar && typeof options.ui.hotbar === "object"
      ? options.ui.hotbar
      : {}
  );
  return {
    capacity: hotbar.capacity,
    allowedEntryTypes: hotbar.allowedEntryTypes,
    lockedSlotHint: hotbar.lockedSlotHint,
    transformEntry(player, entry, presentation) {
      if (entry.type !== "skill") return presentation;
      const skill = serializeActionBattleSkill(player, entry, options);
      if (!skill) return presentation;
      return {
        ...presentation,
        ...skill,
        type: "skill",
        cost: skill.spCost
          ? { value: skill.spCost, label: "SP" }
          : undefined,
        activation: {
          mode: requiresActionBattleTargeting(skill) ? "target" : "instant",
          handler: "action-battle.skill",
          payload: { skill },
        },
      };
    },
    onUse(player, request) {
      return handleActionBattleHotbarUse(
        player,
        request.slot,
        request.target as { x: number; y: number } | undefined,
        options,
      );
    },
  };
};

const normalizeMaskRows = (mask: string[] | string | undefined) => {
  if (!mask) return [];
  if (Array.isArray(mask)) return mask;
  return mask
    .trim()
    .split("\n")
    .map((row: string) => row.replace(/\r/g, ""));
};

const buildActionBarData = (
  player: RpgPlayer,
  options: ActionBattleOptions
): ActionBattleActionBarData => {
  const actionBar = typeof options.ui?.actionBar === "object"
    ? options.ui.actionBar
    : undefined;
  const requestedSlotCount = Number(actionBar?.slotCount);
  const slotCount = Number.isFinite(requestedSlotCount)
    ? Math.min(10, Math.max(1, Math.round(requestedSlotCount)))
    : 10;
  const items = (player.items?.() || []).map((item: any) => {
    const id = item.id?.() ?? item.id;
    const data = resolveItemData(player, id);
    const name = resolveSignal(data?.name) ?? resolveSignal(item.name) ?? id;
    const description =
      resolveSignal(data?.description) ??
      resolveSignal(item.description) ??
      "";
    const icon = resolveSignal(data?.icon) ?? resolveSignal(item.icon);
    const quantity = resolveSignal(item.quantity) ?? 1;
    const consumable = resolveSignal(data?.consumable);
    const itemType = resolveSignal(data?._type);
    const usable =
      quantity > 0 &&
      consumable !== false &&
      (itemType ? itemType === "item" : true);
    return {
      id,
      name,
      description,
      icon,
      quantity,
      usable,
    };
  });

  const skills = (player.skills?.() || []).map((skill: any) => {
    const id = skill.id?.() ?? skill.id;
    const serialized = serializeActionBattleSkill(
      player,
      skill,
      options,
    );
    if (serialized) return serialized as ActionBattleActionBarSkill;

    const data = resolveSkillData(player, id) || skill;
    return {
      id,
      name: resolveSignal(data?.name) ?? resolveSignal(skill.name) ?? id,
      description:
        resolveSignal(data?.description) ??
        resolveSignal(skill.description) ??
        "",
      icon: resolveSignal(data?.icon) ?? resolveSignal(skill.icon),
      spCost: resolveSignal(data?.spCost) ?? resolveSignal(skill.spCost) ?? 0,
      usable: false,
      range: 0,
    } satisfies ActionBattleActionBarSkill;
  });

  const configuredSlots = Array.isArray(actionBar?.slots)
    ? Array.from({ length: slotCount }, (_, index) => {
        const assignment = actionBar.slots?.[index];
        if (assignment?.type === "skill") {
          const skill = skills.find((entry) => entry.id === assignment.id) ?? null;
          return skill
            ? { type: "skill" as const, skill, item: null }
            : { type: "empty" as const, skill: null, item: null };
        }
        if (assignment?.type === "item") {
          const item = items.find((entry) => entry.id === assignment.id) ?? null;
          return item
            ? { type: "item" as const, skill: null, item }
            : { type: "empty" as const, skill: null, item: null };
        }
        return { type: "empty" as const, skill: null, item: null };
      })
    : undefined;

  return {
    items,
    skills,
    mode: actionBar?.mode ?? "both",
    slotCount,
    slots: configuredSlots,
  };
};

const ensureActionBarGui = (
  player: RpgPlayer,
  options: ActionBattleOptions
) => {
  const existing = player.getGui?.(ACTION_BATTLE_ACTION_BAR_GUI_ID);
  const gui = existing || player.gui(ACTION_BATTLE_ACTION_BAR_GUI_ID);
  (gui as any).__actionBattleOptions = options;
  if (!(gui as any).__actionBattleReady) {
    (gui as any).__actionBattleReady = true;
    const currentOptions = () =>
      ((gui as any).__actionBattleOptions ?? options) as ActionBattleOptions;
    gui.on("useItem", ({ id }: { id: string }) => {
      try {
        player.useItem(id);
      } catch {
        // Ignore failures (not usable, not enough, etc.)
      }
      gui.update(buildActionBarData(player, currentOptions()));
    });
    gui.on(
      "useSkill",
      ({ id, target }: { id: string; target?: { x: number; y: number } }) => {
        handleActionBattleSkillUse(player, id, target, currentOptions());
        gui.update(buildActionBarData(player, currentOptions()));
      }
    );
    gui.on("refresh", () => {
      gui.update(buildActionBarData(player, currentOptions()));
    });
    gui.on("openMenu", () => {
      const actionBar = currentOptions().ui?.actionBar;
      if (typeof actionBar === "object") {
        actionBar.onOpenMenu?.();
      }
    });
  }
  return gui;
};

/** Open the retained legacy Action Battle-specific bar. */
export const openActionBattleActionBar = (
  player: RpgPlayer,
  rawOptions: ActionBattleOptions = {}
) => {
  const options = normalizeActionBattleOptions(rawOptions);
  const gui = ensureActionBarGui(player, options);
  gui.open(buildActionBarData(player, options));
};

/** Refresh the retained legacy Action Battle-specific bar. */
export const updateActionBattleActionBar = (
  player: RpgPlayer,
  rawOptions: ActionBattleOptions = {}
) => {
  const options = normalizeActionBattleOptions(rawOptions);
  const gui = player.getGui?.(ACTION_BATTLE_ACTION_BAR_GUI_ID);
  if (gui) {
    gui.update(buildActionBarData(player, options));
  }
};

/**
 * Open the generic hotbar with Action Battle skill presentation and targeting.
 */
export const openActionBattleHotbar = (
  player: RpgPlayer,
  rawOptions: ActionBattleOptions = {}
) => {
  const options = normalizeActionBattleOptions(rawOptions);
  return player.showHotbar(actionBattleHotbarOptions(options));
};

/**
 * Refresh cooldowns and usability in an open generic hotbar.
 */
export const updateActionBattleHotbar = (
  player: RpgPlayer,
  rawOptions: ActionBattleOptions = {}
) => {
  normalizeActionBattleOptions(rawOptions);
  player.refreshHotbar?.();
};

const syncActionBattleHotbar = (
  player: RpgPlayer,
  options: ActionBattleOptions,
) => {
  const hotbar = options.ui?.hotbar;
  if (!hotbar || typeof hotbar !== "object" || !hotbar.autoOpen) return;
  const enabled = typeof hotbar.enabled === "function"
    ? hotbar.enabled(player)
    : hotbar.enabled;
  if (enabled) {
    return openActionBattleHotbar(player, options);
  }
  player.hideHotbar?.();
};

const syncActionBattleActionBar = (
  player: RpgPlayer,
  options: ActionBattleOptions,
) => {
  const actionBar = options.ui?.actionBar;
  if (!actionBar || typeof actionBar !== "object" || !actionBar.autoOpen) return;
  if (actionBar.enabled) {
    return openActionBattleActionBar(player, options);
  }
};

/** The events and players of the map a skill action can be used on, by its `target` and the `targeting.affects` option. */
const collectActionBattleSkillTargets = (
  player: RpgPlayer,
  map: NonNullable<ReturnType<RpgPlayer["getCurrentMap"]>>,
  actionConfig: { target?: string },
  options: ActionBattleOptions
): Array<RpgPlayer | RpgEvent> => {
  const affects = options.targeting?.affects || "events";
  const targetKind = (actionConfig.target ?? "enemy") as any;
  const candidates: Array<RpgPlayer | RpgEvent> = [];
  if (affects === "events" || affects === "both") {
    candidates.push(
      ...map
        .getEvents()
        .filter((event: RpgEvent) =>
          canActionBattleUseTarget(player, event, targetKind, options.combat?.targets)
        )
    );
  }
  if (affects === "players" || affects === "both") {
    candidates.push(
      ...map
        .getPlayers()
        .filter(
          (other: RpgPlayer) =>
            other.id !== player.id &&
            canActionBattleUseTarget(player, other, targetKind, options.combat?.targets)
        )
    );
  }
  return candidates;
};

/**
 * The nearest target of a skill used without one (by `player.useSkill(id)`),
 * whatever the player faces, within the reach of the action: `action.range`
 * (pixels), otherwise the skill targeting range (tiles). `null` when none.
 */
/** The reach of a skill action in pixels: `action.range`, otherwise the skill targeting range (tiles). Unlimited without both. */
const resolveActionBattleSkillReach = (
  player: RpgPlayer,
  map: NonNullable<ReturnType<RpgPlayer["getCurrentMap"]>>,
  skillId: string,
  actionConfig: { range?: number },
  options: ActionBattleOptions
): number => {
  if (Number(actionConfig.range) > 0) return Number(actionConfig.range);
  const targeting = resolveSkillTargeting(player, skillId, options);
  if (targeting && targeting.range > 0) return targeting.range * getActionBattleTileSize(map).width;
  return Number.POSITIVE_INFINITY;
};

const entityCenter = (entity: any) => {
  const hitbox = entity?.hitbox?.() ?? { w: 0, h: 0 };
  return { x: Number(entity.x()) + (hitbox.w ?? 0) / 2, y: Number(entity.y()) + (hitbox.h ?? 0) / 2 };
};

const resolveNearestActionBattleSkillTarget = (
  player: RpgPlayer,
  map: NonNullable<ReturnType<RpgPlayer["getCurrentMap"]>>,
  skillId: string,
  actionConfig: { target?: string; range?: number },
  options: ActionBattleOptions
) => {
  const reach = resolveActionBattleSkillReach(player, map, skillId, actionConfig, options);
  // No reach given: anywhere on the map (finite, so the distance still ranks them).
  const range = Number.isFinite(reach) ? reach : 1_000_000;
  return resolveActionBattleSoftTarget(
    player,
    collectActionBattleSkillTargets(player, map, actionConfig, options),
    "down",
    // Every direction counts the same: the nearest one wins.
    { range, coneDegrees: 360, directionWeight: 0, distanceWeight: 1, threatWeight: 0 }
  );
};

const isEntityTarget = (
  value: unknown
): value is RpgPlayer | RpgEvent | Array<RpgPlayer | RpgEvent> =>
  Array.isArray(value) ||
  (!!value && typeof (value as { x?: unknown }).x === "function");

const handleActionBattleSkillUse = (
  player: RpgPlayer,
  skillId: string,
  // A tile picked by the player, or the entity (or entities) the skill is used on.
  target:
    | { x: number; y: number }
    | RpgPlayer
    | RpgEvent
    | Array<RpgPlayer | RpgEvent>
    | undefined,
  options: ActionBattleOptions
) => {
  if (!isPlayerSkillLearned(player, skillId)) return false;
  const skillData = resolvePlayerSkillUsable(player, skillId);
  if (!skillData) return false;
  const actionConfig = getActionBattleActionConfig(skillData);
  const cooldowns = getPlayerSkillCooldowns(player);
  const now = Date.now();
  if ((cooldowns.get(skillId) ?? 0) > now) return false;
  const spCost = Number(resolveSignal(skillData?.spCost) ?? 0);
  if (Number.isFinite(spCost) && spCost > player.sp) return false;

  const finishUse = (
    selectedTarget?: RpgPlayer | RpgEvent | Array<RpgPlayer | RpgEvent> | null
  ) => {
    try {
      const used = executeActionBattleUse({
        attacker: player,
        target: selectedTarget,
        usable: skillData,
        skill: skillData,
      });
      if (!used) return false;
      // A skill key, a hotbar slot or the action bar use the skill outside `player.useSkill`: tell `onSkillUse` here.
      // Inside `player.useSkill` this does nothing, since `useSkill` tells the use itself.
      notifySkillUse(player, skillId, skillData as any, selectedTarget as any);
      const cooldownMs = Math.max(0, Number(actionConfig?.cooldownMs ?? 0));
      if (cooldownMs > 0) {
        const readyAt = Date.now() + cooldownMs;
        cooldowns.set(skillId, readyAt);
        setTimeout(() => {
          if (cooldowns.get(skillId) !== readyAt) return;
          cooldowns.delete(skillId);
          updateActionBattleHotbar(player, options);
          updateActionBattleActionBar(player, options);
        }, cooldownMs);
      }
      updateActionBattleHotbar(player, options);
      updateActionBattleActionBar(player, options);
      return true;
    } catch {
      return false;
    }
  };

  if (actionConfig?.target === "self") {
    return finishUse(player);
  }

  // Used on a given entity (by `player.useSkill(id, target)`): no tile targeting to resolve.
  if (isEntityTarget(target)) {
    return finishUse(target);
  }

  const map = player.getCurrentMap();
  if (!map) {
    try {
      player.useSkill(skillId);
      return true;
    } catch {
      return false;
    }
  }
  const targeting = resolveSkillTargeting(player, skillId, options);
  let automaticTargetValidated = false;
  if (!targeting || !target) {
    if (actionConfig) {
      const candidates = collectActionBattleSkillTargets(player, map, actionConfig, options);
      const direction =
        typeof player.getDirection === "function"
          ? player.getDirection()
          : "down";
      const softTargeting = objectOption(
        options.combat?.player?.softTargeting
      );
      const tileSize = getActionBattleTileSize(map);
      const softTarget = resolveActionBattleSoftTarget(
        player,
        candidates,
        direction,
        {
          ...softTargeting,
          ...(targeting && (targeting.range > 0 || actionConfig.mode !== "instant")
            ? { range: Math.max(1, targeting.range * tileSize.width) }
            : {}),
        }
      );
      if (
        targeting
        && actionConfig.mode === "instant"
        && softTarget?.target
      ) {
        target = getActionBattleEntityTile(softTarget.target, tileSize);
        // Zero-range instant skills use the configured close-combat soft range.
        // Only a server-selected target may bypass the manual tile-range check.
        automaticTargetValidated = targeting.range === 0;
      } else {
        if (!softTarget && options.targeting?.allowEmptyTarget === false) {
          return false;
        }
        return finishUse(softTarget?.target ?? null);
      }
    }
    if (!target || !targeting) {
      try {
        player.useSkill(skillId);
        return true;
      } catch {
        return false;
      }
    }
  }

  const tileSize = getActionBattleTileSize(map);
  const origin = getActionBattleEntityTile(player, tileSize);
  const targetTile = { x: target.x, y: target.y };

  if (!automaticTargetValidated && manhattanDistance(origin, targetTile) > targeting.range) {
    return false;
  }

  const affected = new Set(
    resolveActionBattleAoeCells(
      targetTile,
      targeting.aoeMask || options.skills?.defaultAoeMask
    ).map((cell) => `${cell.x},${cell.y}`)
  );

  const targets: any[] = [];
  const actionTarget = actionConfig?.target ?? "enemy";
  const affects = options.targeting?.affects || "events";
  if (affects === "events" || affects === "both") {
    map.getEvents().forEach((event: RpgEvent) => {
      const tile = getActionBattleEntityTile(event, tileSize);
      if (
        affected.has(`${tile.x},${tile.y}`) &&
        canActionBattleUseTarget(
          player,
          event,
          actionTarget,
          options.combat?.targets
        )
      ) {
        targets.push(event);
      }
    });
  }
  if (affects === "players" || affects === "both") {
    map.getPlayers().forEach((other: RpgPlayer) => {
      if (other.id === player.id) return;
      const tile = getActionBattleEntityTile(other, tileSize);
      if (
        affected.has(`${tile.x},${tile.y}`) &&
        canActionBattleUseTarget(
          player,
          other,
          actionTarget,
          options.combat?.targets
        )
      ) {
        targets.push(other);
      }
    });
  }

  if (!options.targeting?.allowEmptyTarget && targets.length === 0) {
    return false;
  }

  return finishUse(targets);
};

/**
 * Use an item that declares an `action` (a bomb, a boomerang, a bow) through
 * the combat flow instead of `useItem()`. The item is aimed at `target` when
 * the client sends a point, otherwise in the facing direction, and it is
 * removed from the inventory unless it is `consumable: false`.
 */
const handleActionBattleItemUse = (
  player: RpgPlayer,
  itemId: string,
  target: { x: number; y: number } | undefined,
  options: ActionBattleOptions,
) => {
  if (!player.hasItem(itemId)) return false;
  const itemData = resolveItemData(player, itemId);
  const actionConfig = getActionBattleActionConfig(itemData);
  if (!itemData || !actionConfig) return false;
  const cooldownKey = `item:${itemId}`;
  const cooldowns = getPlayerSkillCooldowns(player);
  if ((cooldowns.get(cooldownKey) ?? 0) > Date.now()) return false;

  const usable = aimActionBattleItem(player, itemData, actionConfig, target);
  let used = false;
  try {
    used = executeActionBattleUse({ attacker: player, target: null, usable });
  } catch {
    return false;
  }
  if (!used) return false;

  if (resolveSignal(itemData.consumable) !== false) {
    player.removeItem(itemId, 1);
  }
  const cooldownMs = Math.max(0, Number(actionConfig.cooldownMs ?? 0));
  if (cooldownMs > 0) {
    const readyAt = Date.now() + cooldownMs;
    cooldowns.set(cooldownKey, readyAt);
    setTimeout(() => {
      if (cooldowns.get(cooldownKey) !== readyAt) return;
      cooldowns.delete(cooldownKey);
      updateActionBattleHotbar(player, options);
    }, cooldownMs);
  }
  updateActionBattleHotbar(player, options);
  updateActionBattleActionBar(player, options);
  return true;
};

/**
 * Point a projectile item at the aimed point: the direction goes toward it,
 * and an `arc` lands on it when it is in range.
 */
const aimActionBattleItem = (
  player: RpgPlayer,
  itemData: any,
  actionConfig: any,
  target: { x: number; y: number } | undefined,
) => {
  if (actionConfig.mode !== "projectile" || !target) return itemData;
  const hitbox = player.hitbox();
  const from = { x: player.x() + hitbox.w / 2, y: player.y() + hitbox.h / 2 };
  const dx = target.x - from.x;
  const dy = target.y - from.y;
  const distance = Math.hypot(dx, dy);
  if (!Number.isFinite(distance) || distance < 1) return itemData;
  const projectile = { ...actionConfig.projectile, direction: { x: dx / distance, y: dy / distance } };
  const trajectory = projectile.trajectory;
  if (trajectory?.type === "arc" && typeof trajectory.range === "number") {
    projectile.trajectory = { ...trajectory, range: Math.min(distance, trajectory.range) };
  }
  return { ...itemData, action: { ...actionConfig, projectile } };
};

const handleActionBattleHotbarUse = (
  player: RpgPlayer,
  slot: number,
  target: { x: number; y: number } | undefined,
  options: ActionBattleOptions,
) => {
  if (!Number.isInteger(slot) || slot < 0 || slot >= 10) return false;
  const entry = player.getHotbar?.().slots[slot];
  if (!entry) return false;
  if (entry.type === "skill") {
    return handleActionBattleSkillUse(player, entry.id, target, options);
  }
  if (entry.type === "item" && getActionBattleActionConfig(resolveItemData(player, entry.id))) {
    const used = handleActionBattleItemUse(player, entry.id, target, options);
    if (!player.getItem(entry.id)) player.clearHotbarSlot(slot);
    return used;
  }
  try {
    return player.useHotbarSlot(slot, target);
  } catch {
    return false;
  }
};

let actionItemsRegistered = false;

/**
 * Extend the core `item` hotbar entry: an item with an `action` (a bomb, a
 * boomerang) can be assigned even when it is not consumable, and its use goes
 * through the combat flow. Other items keep the core behavior.
 */
let skillUseRegistered = false;

/**
 * Make `player.useSkill(id, target?)` follow the rules of Action Battle for a
 * skill with an `action` (projectile, melee, area...), on a map where Action
 * Battle is enabled: SP cost, cooldown, soft targeting without a target, damage
 * formula, factions and hit reactions. Other skills keep the native rule.
 */
const registerActionBattleSkillUse = () => {
  if (skillUseRegistered) return;
  skillUseRegistered = true;
  registerSkillUseHandler((player, skillId, target) => {
    // Events fight through their AI; scripts and hotbars use skills for players.
    if (typeof (player as any).isEvent === "function" && (player as any).isEvent()) return undefined;
    const options = getActionBattleOptions();
    const map = player.getCurrentMap?.() ?? undefined;
    if (!isActionBattleEnabled({ player, map }, options)) return undefined;
    const skillData = resolvePlayerSkillUsable(player, skillId);
    if (!skillData || !getActionBattleActionConfig(skillData)) return undefined;
    // Without a map there is nothing to aim at: the native rule applies.
    if (!map) return undefined;
    const actionConfig = getActionBattleActionConfig(skillData)!;
    let resolvedTarget = target;
    let faceDirection: string | undefined;
    if (resolvedTarget === undefined && actionConfig.target !== "self") {
      // Without a target, the nearest one in reach, whatever the player faces.
      const nearest = resolveNearestActionBattleSkillTarget(player, map, skillId, actionConfig, options);
      if (nearest) {
        resolvedTarget = nearest.target as RpgPlayer;
        faceDirection = nearest.direction;
      }
    } else if (isEntityTarget(resolvedTarget) && actionConfig.target !== "self") {
      // A given target follows the same rules as a picked one: allowed by the action, and within its reach.
      const reach = resolveActionBattleSkillReach(player, map, skillId, actionConfig, options);
      const from = entityCenter(player);
      for (const entity of [resolvedTarget].flat()) {
        if (!canActionBattleUseTarget(player, entity as any, (actionConfig.target ?? "enemy") as any, options.combat?.targets)) {
          throw new Error(`The skill "${skillId}" cannot be used on "${(entity as any).id}": the action does not target it`);
        }
        const to = entityCenter(entity);
        if (Math.hypot(to.x - from.x, to.y - from.y) > reach) {
          throw new Error(`The skill "${skillId}" cannot reach "${(entity as any).id}"`);
        }
      }
      faceDirection = directionToActionBattleTarget(player as any, [resolvedTarget].flat()[0] as any);
    }
    if (!handleActionBattleSkillUse(player, skillId, resolvedTarget, options)) {
      throw new Error(`The skill "${skillId}" cannot be used now (not learned, not enough SP, cooldown or no target)`);
    }
    // The player turns toward its target once the skill is used, not when it is refused.
    if (faceDirection) player.changeDirection?.(faceDirection as any);
    return skillData;
  });
};

const registerActionBattleHotbarItems = () => {
  if (actionItemsRegistered) return;
  const native = getHotbarEntryType("item");
  if (!native) return;
  actionItemsRegistered = true;
  const hasAction = (player: RpgPlayer, id: string) =>
    !!getActionBattleActionConfig(resolveItemData(player, id));
  registerHotbarEntryType({
    ...native,
    validate(player, id) {
      if (!hasAction(player, id)) return native.validate(player, id);
      if (!player.getItem(id)) throw new Error(`Item "${id}" is not in the inventory`);
    },
    use(player, id, context) {
      if (!hasAction(player, id)) return native.use(player, id, context);
      const target = context.target as { x?: number; y?: number } | undefined;
      const point = typeof target?.x === "number" && typeof target?.y === "number"
        ? { x: target.x, y: target.y }
        : undefined;
      const used = handleActionBattleItemUse(player, id, point, getActionBattleOptions());
      if (!player.getItem(id)) player.clearHotbarSlot(context.slot);
      return used;
    },
  });
};

export const createActionBattleServer = (
  rawOptions: ActionBattleOptions = {}
) => {
  const options = normalizeActionBattleOptions(rawOptions);
  setActionBattleOptions(options);
  setActionBattleSystems(options);
  registerActionBattleHotbarItems();
  registerActionBattleSkillUse();
  return defineModule<RpgServer>({
    player: {
      /**
       * Handle player input for combat actions
       *
       * When a player presses the action key, create an attack hitbox
       * that can damage AI enemies within range and knockback the event.
       * Knockback force is based on the player's equipped weapon.
       * Triggers attack animation and visual effects.
       *
       * @param player - The player performing the action
       * @param input - Input data containing pressed keys
       */
      onInput(player: RpgPlayer, input: any) {
        if (!isActionBattleEnabled({ player, map: player.getCurrentMap?.() ?? undefined }, options)) return;
        syncPlayerWeaponProfile(player);
        const state = getPlayerCombatState(player);
        const charged = objectOption(options.combat?.player?.chargedAttack);
        const dodge = objectOption(options.combat?.player?.dodge);
        const guard = objectOption(options.combat?.player?.guard);
        const runtimePlayer = player as any;
        const now = Date.now();
        const activeProfile = runtimePlayer
          .__actionBattleAttackProfile as
          | NormalizedActionBattleAttackProfile
          | undefined;
        const activeUntil = Number(
          runtimePlayer.__actionBattleAttackActiveUntil ?? 0
        );
        const lockedUntil = Number(
          runtimePlayer.__actionBattleAttackLockedUntil ?? 0
        );
        const directionalActions = new Set<any>([
          Control.Up,
          Control.Down,
          Control.Left,
          Control.Right,
          "up",
          "down",
          "left",
          "right",
        ]);
        if (input.action === ACTION_BATTLE_SKILL_USE) {
          const skillId =
            typeof input.data?.id === "string" ? input.data.id : "";
          if (!skillId) return;
          const target =
            typeof input.data?.target?.x === "number" &&
            typeof input.data?.target?.y === "number"
              ? {
                  x: input.data.target.x,
                  y: input.data.target.y,
                }
              : undefined;
          handleActionBattleSkillUse(player, skillId, target, options);
          return;
        }
        if (input.action === ACTION_BATTLE_HOTBAR_USE) {
          const slot = Number(input.data?.slot);
          const target =
            typeof input.data?.target?.x === "number" &&
            typeof input.data?.target?.y === "number"
              ? {
                  x: input.data.target.x,
                  y: input.data.target.y,
                }
              : undefined;
          handleActionBattleHotbarUse(player, slot, target, options);
          return;
        }
        if (
          activeProfile?.control.moveCancelsRecovery &&
          lockedUntil > now &&
          activeUntil <= now &&
          directionalActions.has(input.action)
        ) {
          cancelPlayerAttackRecovery(player);
          state.queuedCombo = false;
        }

        if (input.action === ACTION_BATTLE_GUARD_END) {
          endActionBattleGuard(player);
          return;
        }

        if (input.action === ACTION_BATTLE_GUARD_START && guard?.enabled) {
          if (activeUntil > now) return;
          if (lockedUntil > now) {
            cancelPlayerAttackRecovery(player);
            state.queuedCombo = false;
          }
          beginActionBattleGuard(player, guard, now);
          emitActionBattleClientVisual({
            moment: "guard",
            entity: player,
          });
          return;
        }

        if (input.action === ACTION_BATTLE_DODGE && dodge?.enabled) {
          const lockedUntil = Number((player as any).__actionBattleDodgeLockedUntil ?? 0);
          const attackLockedUntil = Number((player as any).__actionBattleAttackLockedUntil ?? 0);
          const activeUntil = Number(
            (player as any).__actionBattleAttackActiveUntil ?? 0
          );
          if (
            !canActionBattleDodge({
              now,
              dodgeLockedUntil: lockedUntil,
              attackActiveUntil: activeUntil,
            })
          ) {
            return;
          }
          if (
            attackLockedUntil > now &&
            (activeProfile?.control.dodgeCancelsRecovery ?? true)
          ) {
            cancelPlayerAttackRecovery(player);
            state.queuedCombo = false;
          }
          (player as any).__actionBattleDodgeLockedUntil =
            now + Math.max(0, dodge.cooldownMs ?? 650);
          setActionBattleInvincibility(
            player,
            Math.max(0, dodge.invincibilityMs ?? 220),
            now
          );
          emitActionBattleClientVisual({
            moment: "dodge",
            entity: player,
          });
          return;
        }

        if (input.action === ACTION_BATTLE_CHARGE_START && charged?.enabled) {
          if (state.chargeStartedAt !== null) return;
          const lockedUntil = Number((player as any).__actionBattleAttackLockedUntil ?? 0);
          if (lockedUntil > Date.now()) return;
          state.chargeStartedAt = Date.now();
          const chargeToken = ++state.chargeToken;
          setTimeout(() => {
            if (state.chargeToken !== chargeToken) return;
            state.chargeStartedAt = null;
          }, (charged.maxChargeMs ?? 900) + 1000);
          emitActionBattleClientVisual({
            moment: "chargeStart",
            entity: player,
          });
          return;
        }

        if (input.action === ACTION_BATTLE_CHARGE_RELEASE && charged?.enabled) {
          if (state.chargeStartedAt === null) return;
          const elapsed = Math.max(0, Date.now() - state.chargeStartedAt);
          state.chargeStartedAt = null;
          state.chargeToken++;
          const charge = resolveActionBattleCharge(elapsed, charged);
          const base = resolvePlayerAttackProfile(player, options);
          const profile = normalizeActionBattleAttackProfile(
            mergeAttackProfileOverrides(base, {
              ...charged.profile,
              damageMultiplier: charge.damageMultiplier,
              knockbackMultiplier: charge.knockbackMultiplier,
            }),
            {
              lockMovement: options.attack?.lockMovement,
              lockDurationMs: options.attack?.lockDurationMs,
              hitboxes: options.attack?.hitboxes,
            }
          );
          performPlayerAttack(player, input, options, profile, {
            charged: true,
            chargeRatio: charge.ratio,
          });
          return;
        }

        if (input.action == Control.Action) {
          // The action key talks to an NPC (or opens a chest) instead of attacking
          if (input.interactedWithEvent) return;
          const combo = objectOption(options.combat?.player?.combo);
          const lockedUntil = Number((player as any).__actionBattleAttackLockedUntil ?? 0);
          if (lockedUntil > now) {
            const remaining = lockedUntil - now;
            if (
              combo?.enabled &&
              remaining <=
                (combo.bufferMs ??
                  activeProfile?.control.inputBufferMs ??
                  160) &&
              !state.queuedCombo
            ) {
              state.queuedCombo = true;
              setTimeout(() => {
                state.queuedCombo = false;
                const next = resolvePlayerComboProfile(player, options);
                if (
                  performPlayerAttack(player, input, options, next.profile, {
                    comboStep: next.step,
                  })
                ) {
                  state.lastAttackAt = Date.now();
                  state.comboIndex = next.step + 1;
                }
              }, remaining + 1);
            }
            return;
          }

          const next = resolvePlayerComboProfile(player, options, now);
          if (
            performPlayerAttack(player, input, options, next.profile, {
              comboStep: next.step,
            })
          ) {
            state.lastAttackAt = now;
            state.comboIndex = next.step + 1;
          }
        }
      },
      onConnected(player: RpgPlayer) {
        if (!isActionBattleEnabled({ player, map: player.getCurrentMap?.() ?? undefined }, options)) return;
        player.initializeHotbar?.();
        syncActionBattleHotbar(player, options);
        syncActionBattleActionBar(player, options);
      },
      onJoinMap(player: RpgPlayer) {
        if (!isActionBattleEnabled({ player, map: player.getCurrentMap?.() ?? undefined }, options)) return;
        watchPlayerWeapon(player);
        player.initializeHotbar?.();
        syncActionBattleHotbar(player, options);
        syncActionBattleActionBar(player, options);
      },
      onDisconnected(player: RpgPlayer) {
        releaseActionBattleControls(player);
        clearActionBattleDefense(player);
        playerCombatStates.delete(player);
        playerSkillCooldowns.delete(player);
        playerWeaponWatchers.get(player)?.unsubscribe();
        playerWeaponWatchers.delete(player);
        playerWeaponIds.delete(player);
      },
    },
    event: {
      /**
       * Handle player detection when entering AI vision
       *
       * Called when a player enters an AI event's vision range.
       * The AI will start pursuing and attacking the player.
       *
       * @param event - The AI event
       * @param player - The player entering vision
       * @param shape - The vision shape
       */
      onDetectInShape(event: RpgEvent, player: RpgPlayer, shape: any) {
        const ai = (event as any).battleAi as BattleAi;
        ai?.onDetectInShape(player, shape);
      },

      /**
       * Handle player leaving AI vision
       *
       * Called when a player leaves an AI event's vision range.
       * The AI will stop pursuing the player.
       *
       * @param event - The AI event
       * @param player - The player leaving vision
       * @param shape - The vision shape
       */
      onDetectOutShape(event: RpgEvent, player: RpgPlayer, shape: any) {
        const ai = (event as any).battleAi as BattleAi;
        ai?.onDetectOutShape(player, shape);
      },
    },
    projectiles: {
      onImpact(context: any) {
        handleActionBattleProjectileImpact({
          attacker:
            context.projectile?.payload?.attackerId
              ? context.map?.getObjectById?.(context.projectile.payload.attackerId)
              : undefined,
          target: context.target,
          projectile: context.projectile,
          hit: context.hit,
          map: context.map,
        } as any);
      },
      onDestroy(context: any) {
        handleActionBattleProjectileDestroy(context.projectile?.id);
      },
    },
  });
};

export default createActionBattleServer();

export {
  ACTION_BATTLE_HITBOX_FRAME_MS,
  ActionBattleHitTracker,
  createActionBattleAttackId,
  getNormalizedActionBattleAttackProfile,
  resolveActionBattleHitboxSpeed,
  runActionBattleActiveHitbox,
  scheduleActionBattleStartup,
} from "./core/attack-runtime";
export {
  DEFAULT_ACTION_BATTLE_ATTACK_PROFILE,
  getActionBattleControlLockDuration,
  normalizeActionBattleAttackProfile,
  type ActionBattleAttackProfileFallbacks,
} from "./core/attack-profile";
export type {
  ActionBattleAttackDirection,
  ActionBattleAttackHitboxConfig,
  ActionBattleAttackHitboxMap,
  ActionBattleAttackHitPolicy,
  ActionBattleAttackProfile,
  ActionBattleAttackControlOptions,
  ActionBattleControlLock,
  NormalizedActionBattleAttackControlOptions,
  ActionBattleGuardOptions,
  ActionBattleSoftTargetingOptions,
  ActionBattleCombatDirectorOptions,
  ActionBattleFeedbackOptions,
  ActionBattleHitReactionProfile,
  NormalizedActionBattleHitReactionProfile,
  NormalizedActionBattleAttackProfile,
} from "./types";
export {
  beginActionBattleGuard,
  clearActionBattleDefense,
  consumeActionBattleCounter,
  endActionBattleGuard,
  isActionBattleGuarding,
  normalizeActionBattleGuardOptions,
  resolveActionBattleDefense,
  type ActionBattleDefenseKind,
  type ActionBattleDefenseResolution,
} from "./core/defense";
export {
  acquireActionBattleAttackSlot,
  releaseActionBattleAttackSlot,
} from "./core/combat-director";
export {
  directionToActionBattleTarget,
  resolveActionBattleSoftTarget,
  type ActionBattleSoftTargetResult,
} from "./targeting";
export type {
  ActionBattleActionConfig,
  ActionBattleActionMode,
  ActionBattleActionTarget,
  ActionBattleProjectileImpactContext,
  ActionBattleProjectileOptions,
  ActionBattleAreaOptions,
  ActionBattleSkillEffectContext,
  ActionBattleSkillEffectResult,
  ActionBattleTargetContext,
  ActionBattleTargetOptions,
  ActionBattleTargetSelector,
  ActionBattleUsable,
  ActionBattleUseContext,
} from "./core/contracts";
export {
  canActionBattleUseTarget,
  executeActionBattleUse,
  getActionBattleActionConfig,
  getActionBattleActionRange,
  handleActionBattleProjectileDestroy,
  handleActionBattleProjectileImpact,
  shouldUseActionBattleUsable,
} from "./core/action-use";
export {
  DEFAULT_ACTION_BATTLE_HIT_REACTION,
  isActionBattleEntityInvincible,
  normalizeActionBattleHitReaction,
  setActionBattleInvincibility,
} from "./core/hit-reaction";
export {
  canActionBattleDodge,
  resolveActionBattleCharge,
  resolveActionBattleComboStep,
} from "./core/player-combat";
export {
  DEFAULT_ACTION_BATTLE_ENEMY_ATTACK_PROFILES,
  normalizeActionBattleEnemyAttackProfiles,
  type ActionBattleEnemyAttackProfileKey,
  type ActionBattleEnemyAttackProfileMap,
  type NormalizedActionBattleEnemyAttackProfileMap,
} from "./core/enemy-attack-profiles";
export {
  resolveActionBattleWeapon,
  resolveActionBattleWeaponAttackProfile,
} from "./core/equipment";
export {
  ACTION_BATTLE_ENEMY_FACTION,
  ACTION_BATTLE_PLAYER_FACTION,
  canActionBattleTarget,
  getActionBattleFaction,
  getActionBattleTargets,
  isActionBattleCombatEntity,
  isActionBattleEvent,
  isActionBattlePlayer,
  matchesActionBattleTargetSelector,
} from "./core/targets";
export {
  AiDebug,
  AiState,
  AttackPattern,
  BattleAi,
  DEFAULT_KNOCKBACK,
  EnemyType,
} from "./ai.server";
export type {
  ApplyHitHooks,
  BattleAiDefeatedCallback,
  BattleAiDefeatedContext,
  BattleAiDefeatReward,
  BattleAiLegacyDefeatedCallback,
  BattleAiLegacyOptions,
  BattleAiOptions,
  BattleAiDeathPresentationOptions,
  BattleAiRewardItem,
  BattleAiRewards,
  HitResult,
} from "./ai.server";
