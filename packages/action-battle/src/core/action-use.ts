import { AreaShape, MAXHP } from "@rpgjs/server";
import { getActionBattleOptions } from "../config";
import { emitActionBattleClientVisual } from "../visual";
import { applyActionBattleHit } from "./hit";
import { getActionBattleSystems } from "./context";
import {
  canActionBattleTarget,
  getActionBattleFaction,
  getActionBattleTargets,
  isActionBattleCombatEntity,
  isActionBattleTargetDefeated,
} from "./targets";
import type {
  ActionBattleActionConfig,
  ActionBattleActionTarget,
  ActionBattleAreaOptions,
  ActionBattleEntity,
  ActionBattleTargetOptions,
  ActionBattleProjectileImpactContext,
  ActionBattleProjectileOptions,
  ActionBattleSkillEffectResult,
  ActionBattleUseContext,
} from "./contracts";
import type { NormalizedActionBattleAttackProfile } from "../types";

const projectileHandlers = new Map<
  string,
  {
    action: ActionBattleUseContext;
    onImpact?: ActionBattleProjectileOptions["onImpact"];
  }
>();

const normalizeDirection = (direction: { x: number; y: number }) => {
  const distance = Math.sqrt(direction.x * direction.x + direction.y * direction.y);
  if (distance <= 0) return { x: 0, y: 1 };
  return {
    x: direction.x / distance,
    y: direction.y / distance,
  };
};

const directionToTarget = (
  attacker: ActionBattleEntity,
  target?: ActionBattleEntity | ActionBattleEntity[] | null
) => {
  const first = firstTarget(target);
  if (!first) return undefined;
  return normalizeDirection({
    x: (first as any).x() - (attacker as any).x(),
    y: (first as any).y() - (attacker as any).y(),
  });
};

const asArray = <T>(value: T | T[] | null | undefined): T[] => {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
};

const firstTarget = (
  target: ActionBattleEntity | ActionBattleEntity[] | null | undefined
) => asArray(target)[0];

const resolveActionConfig = (usable: any): ActionBattleActionConfig | undefined =>
  usable?.action ??
  usable?.actionBattle ??
  usable?._skillInstance?.action ??
  usable?._skillInstance?.actionBattle ??
  usable?._skillData?.action ??
  usable?._skillData?.actionBattle;

const getUseHookTarget = (usable: any) =>
  usable?._skillInstance ?? usable?._skillData ?? usable;

const getUseHook = (usable: any) => {
  const target = getUseHookTarget(usable);
  return typeof target?.onUse === "function"
    ? { hook: target.onUse, target }
    : undefined;
};

const resolveUsableField = (usable: any, key: string) => {
  for (const source of [
    usable,
    usable?._skillInstance,
    usable?._skillData,
  ]) {
    if (!source) continue;
    const candidate = source[key];
    if (candidate === undefined) continue;
    if (typeof candidate !== "function") return candidate;
    try {
      return candidate.call(source);
    } catch {
      // Continue with the compatible snapshots when one reactive source fails.
    }
  }
  return undefined;
};

const isSkill = (usable: any, explicitSkill?: any) =>
  !!explicitSkill ||
  resolveUsableField(usable, "_type") === "skill" ||
  resolveUsableField(usable, "spCost") !== undefined;

const consumeSkillUse = (attacker: ActionBattleEntity, skill: any) => {
  const resolvedSpCost = resolveUsableField(skill, "spCost");
  const spCost = typeof resolvedSpCost === "number" ? resolvedSpCost : 0;
  if (spCost > 0) {
    if (spCost > ((attacker as any).sp ?? 0)) {
      throw new Error(
        `Not enough SP to use ${
          resolveUsableField(skill, "id") ??
          resolveUsableField(skill, "name") ??
          "skill"
        }`
      );
    }
    const halfCost =
      (attacker as any).hasEffect?.("HALF_SP_COST") ||
      (attacker as any).hasEffect?.("half_sp_cost");
    (attacker as any).sp -= spCost / (halfCost ? 2 : 1);
  }

  const resolvedHitRate = resolveUsableField(skill, "hitRate");
  const hitRate = typeof resolvedHitRate === "number" ? resolvedHitRate : 1;
  return Math.random() <= Math.max(0, Math.min(1, hitRate));
};

const applyDamageEffect = (
  attacker: ActionBattleEntity,
  target: ActionBattleEntity,
  skill: any,
  reaction?: NormalizedActionBattleAttackProfile["reaction"],
  metadata?: Record<string, any>
) => {
  const systems = getActionBattleSystems();
  const result = applyActionBattleHit(systems.combat, {
    attacker,
    target,
    skill,
    reaction,
    metadata,
  });

  if (result.defense?.kind === "parry") {
    emitActionBattleClientVisual({
      moment: "parry",
      entity: attacker,
      target,
      attacker,
      result,
      skill,
    });
    (attacker as any).battleAi?.stagger?.(
      result.defense.staggerMs,
      target
    );
    return result;
  }

  if (!result.cancelled) {
    // A weapon hit has no skill, hence no states to apply.
    if (skill) (attacker as any).applyStates?.(target, skill);
    const targetAi = (target as any).battleAi;
    if (result.defense?.kind === "guard") {
      emitActionBattleClientVisual({
        moment: "block",
        entity: attacker,
        target,
        attacker,
        damage: result.damage,
        result,
        skill,
      });
    } else if (!targetAi?.handleDamage) {
      emitActionBattleClientVisual({
        moment: "hurt",
        entity: attacker,
        target,
        attacker,
        damage: result.damage,
        result,
        skill,
      });
    }
    targetAi?.handleDamage?.(attacker, {
      damage: result.damage,
      defeated: result.defeated,
      raw: result.rawDamage,
      reaction: result.reaction,
      skill,
      metadata: result.metadata,
    });
  }

  return result;
};

const buildActionContext = (input: {
  attacker: ActionBattleEntity;
  target?: ActionBattleEntity | ActionBattleEntity[] | null;
  usable: any;
  skill?: any;
  weapon?: any;
  action?: ActionBattleActionConfig;
  pattern?: string;
  profile?: NormalizedActionBattleAttackProfile;
}): ActionBattleUseContext => {
  const action = {} as ActionBattleUseContext;
  Object.assign(action, {
    attacker: input.attacker,
    user: input.attacker,
    target: input.target,
    usable: input.usable,
    skill: input.skill,
    weapon: input.weapon,
    action: input.action,
    pattern: input.pattern,
    defaultEffect(target = input.target) {
      return asArray(target).map((entry) =>
        applyDamageEffect(
          input.attacker,
          entry,
          input.skill,
          input.profile?.reaction,
          {
            actionId: resolveUsableField(input.usable, "id"),
            actionType: resolveUsableField(input.usable, "_type"),
            pattern: input.pattern,
            damageMultiplier: input.profile?.damageMultiplier,
            knockbackMultiplier: input.profile?.knockbackMultiplier,
            visual: input.action?.visual,
          }
        )
      );
    },
    damage(target = input.target) {
      const entry = firstTarget(target);
      if (!entry) return undefined;
      return applyDamageEffect(
        input.attacker,
        entry,
        input.skill,
        input.profile?.reaction,
        {
          actionId: resolveUsableField(input.usable, "id"),
          actionType: resolveUsableField(input.usable, "_type"),
          pattern: input.pattern,
          damageMultiplier: input.profile?.damageMultiplier,
          knockbackMultiplier: input.profile?.knockbackMultiplier,
          visual: input.action?.visual,
        }
      );
    },
    heal(
      target: ActionBattleEntity | ActionBattleEntity[] | null | undefined,
      amount: number
    ) {
      if (!target || !Number.isFinite(amount) || amount <= 0) return 0;
      return asArray(target).reduce((total, entry) => {
        const currentHp = Number((entry as any).hp ?? 0);
        const rawParams =
          typeof (entry as any).param === "function"
            ? (entry as any).param()
            : (entry as any).param;
        const maxHp = rawParams?.[MAXHP] ?? Number.POSITIVE_INFINITY;
        const nextHp = Math.min(maxHp, currentHp + amount);
        (entry as any).hp = nextHp;
        emitActionBattleClientVisual({
          moment: "heal",
          entity: entry,
          target: entry,
          damage: Math.max(0, nextHp - currentHp),
          skill: input.skill,
          result: {
            damage: Math.max(0, nextHp - currentHp),
            metadata: {
              healing: true,
              visual: input.action?.visual,
            },
          },
        });
        return total + nextHp - currentHp;
      }, 0);
    },
    area(center: { x: number; y: number }, areaOptions: ActionBattleAreaOptions) {
      const map = (input.attacker as any).getCurrentMap?.();
      if (!map?.queryArea) return [];
      if (areaOptions.animation) {
        map.showAnimation?.(center, areaOptions.graphic ?? areaOptions.animation, areaOptions.graphic ? areaOptions.animation : undefined);
      }
      const attackerId = (input.attacker as any).id;
      const hits = map.queryArea({
        center,
        shape: AreaShape.circle({ radius: areaOptions.radius }),
        targets: ["players", "events"],
        excludeIds: areaOptions.hitsUser ? [] : [attackerId],
        filter: ({ target }: { target: ActionBattleEntity }) =>
          (areaOptions.hitsUser && (target as any).id === attackerId) ||
          canActionBattleUseTarget(
            input.attacker,
            target,
            input.action?.target ?? "enemy",
            getActionBattleOptions().combat?.targets
          ),
      });
      const results = hits.map((hit: any) => {
        const scale = areaOptions.falloff === false ? 1 : hit.falloff.linear();
        return applyDamageEffect(input.attacker, hit.target, input.skill, input.profile?.reaction, {
          actionId: resolveUsableField(input.usable, "id"),
          actionType: resolveUsableField(input.usable, "_type"),
          area: true,
          damageMultiplier: (input.profile?.damageMultiplier ?? 1) * scale,
          knockbackMultiplier: (input.profile?.knockbackMultiplier ?? 1) * scale,
          visual: input.action?.visual,
        });
      });
      areaOptions.onEffect?.({
        x: center.x,
        y: center.y,
        radius: areaOptions.radius,
        attacker: input.attacker,
        map,
        targets: hits.map((hit: any) => hit.target),
      });
      return results;
    },
    projectile(options: ActionBattleProjectileOptions = {}) {
      const map = (input.attacker as any).getCurrentMap?.();
      if (!map?.projectiles?.emit) return [];

      const configured = input.action?.projectile ?? {};
      const projectile = {
        ...configured,
        ...options,
      };
      const tileWidth = Number(map?.tileWidth ?? 32);
      const targetingRange = Number(
        getActionBattleSkillTargetingConfig(input.skill)?.range ??
        input.skill?.range
      );
      const derivedRange =
        Number.isFinite(targetingRange) && targetingRange > 0
          ? targetingRange * tileWidth
          : undefined;
      const range =
        projectile.range ?? input.action?.range ?? derivedRange ?? 160;
      const speed = projectile.speed ?? 180;
      const emitted = map.projectiles.emit(
        {
          type: projectile.type ?? "action-battle-skill",
          origin: projectile.origin,
          direction:
            projectile.direction ?? directionToTarget(input.attacker, input.target),
          // An arc lands on the target of the action instead of flying its whole range.
          target:
            projectile.trajectory?.type === "arc" && !projectile.direction
              ? (firstTarget(input.target) as any) ?? undefined
              : undefined,
          delay: projectile.delay,
          landing: projectile.landing,
          spreadDegrees: projectile.spreadDegrees,
          accuracy: projectile.accuracy,
          trajectory: projectile.trajectory ?? {
            type: "linear",
            speed,
            range,
          },
          collision: projectile.collision,
          repeat: projectile.repeat,
          pattern: projectile.pattern,
          collide: projectile.collide,
          pierce: projectile.pierce,
          wall: projectile.wall,
          linger: projectile.linger,
          // An area action explodes where the projectile ends.
          ...(input.action?.area
            ? {
                onEnd: ({ x, y }: { x: number; y: number }) =>
                  action.area({ x, y }, input.action!.area!),
              }
            : {}),
          payload: {
            ...projectile.payload,
            actionBattle: true,
            attackerId: input.attacker.id,
            actionId: resolveUsableField(input.usable, "id"),
          },
          params: {
            ...projectile.params,
            // `auto` and `none` (Studio defaults) are not preset names: the look of the type decides.
            ...(typeof input.action?.visual?.trailFx === "string" &&
            !["", "auto", "none"].includes(input.action.visual.trailFx)
              ? { trailFx: input.action.visual.trailFx }
              : {}),
            ...(typeof projectile.graphic === "string"
              ? { graphic: projectile.graphic }
              : {}),
            ...(typeof projectile.scale === "number"
              ? { scale: projectile.scale }
              : {}),
            ...(typeof projectile.rotateToDirection === "boolean"
              ? { rotate: projectile.rotateToDirection }
              : {}),
          },
          canHit: ({ target, entity }: { target?: ActionBattleEntity; entity?: any }) => {
            // Walls stop projectiles.
            if (!target) return entity?.isStatic?.() === true;
            // Events reacting to projectiles (a switch, a bush) are hit too,
            // without damage: they decide what happens with `onProjectileHit`.
            if (typeof (target as any).onProjectileHit === "function") return true;
            return canActionBattleUseTarget(
              input.attacker,
              target,
              input.action?.target ?? "enemy",
              getActionBattleOptions().combat?.targets
            );
          },
        },
        input.attacker as any
      );

      for (const state of emitted) {
        projectileHandlers.set(state.id, {
          action,
          onImpact: projectile.onImpact,
        });
      }

      return emitted;
    },
  });
  return action;
};

export const getActionBattleActionConfig = (usable: any) =>
  resolveActionConfig(usable);

export const getActionBattleSkillTargetingConfig = (usable: any) =>
  usable?.targeting ??
  usable?._skillInstance?.targeting ??
  usable?._skillData?.targeting;

export const getActionBattleActionRange = (usable: any): number | undefined =>
  resolveActionConfig(usable)?.range;

export const canActionBattleUseTarget = (
  attacker: ActionBattleEntity,
  target: ActionBattleEntity,
  actionTarget: ActionBattleActionTarget = "enemy",
  options: ActionBattleTargetOptions = {}
): boolean => {
  if (isActionBattleTargetDefeated(target)) return false;

  if (actionTarget === "self") {
    return attacker === target;
  }

  if (actionTarget === "any") {
    return attacker === target || isActionBattleCombatEntity(target);
  }

  if (attacker === target || !isActionBattleCombatEntity(target)) {
    return false;
  }

  if (actionTarget === "ally") {
    const attackerFaction = getActionBattleFaction(attacker, options);
    const targetFaction = getActionBattleFaction(target, options);
    return !!attackerFaction && attackerFaction === targetFaction;
  }

  return canActionBattleTarget(
    attacker,
    target,
    getActionBattleTargets(attacker, "hostile"),
    options
  );
};

export const shouldUseActionBattleUsable = (
  usable: any,
  explicitSkill?: any
): boolean => {
  if (!usable) return false;
  return (
    isSkill(usable, explicitSkill) ||
    !!getUseHook(usable) ||
    !!resolveActionConfig(usable)
  );
};

/**
 * Lets `skills.playEffect` play the effect of a skill or a combat item, at
 * cast. `undefined` when nothing was played.
 */
const playSkillEffect = (
  input: { attacker: ActionBattleEntity; target?: ActionBattleEntity | ActionBattleEntity[] | null; usable: any; skill?: any },
  actionConfig: ActionBattleActionConfig | undefined
): ActionBattleSkillEffectResult | undefined => {
  const playEffect = getActionBattleOptions().skills?.playEffect;
  // A projectile asks even without a visual: the effect may give the projectile itself.
  if (!playEffect || !actionConfig || (!actionConfig.visual && actionConfig.mode !== "projectile")) return undefined;
  let played: ActionBattleSkillEffectResult | boolean | void;
  try {
    played = playEffect({
      mode: actionConfig.mode,
      attacker: input.attacker,
      target: firstTarget(input.target),
      skill: input.skill,
      usable: input.usable,
      action: actionConfig,
      visual: actionConfig.visual ?? {},
    });
  } catch (error) {
    console.error("[ActionBattle] skills.playEffect failed:", error);
    return undefined;
  }
  if (!played) return undefined;
  return played === true ? {} : played;
};

/** The action as the effect played it: its particles off, its projectile and area from the effect. */
const withPlayedEffect = (
  actionConfig: ActionBattleActionConfig | undefined,
  effect: ActionBattleSkillEffectResult | undefined
): ActionBattleActionConfig | undefined => {
  if (!effect || !actionConfig) return actionConfig;
  return {
    ...actionConfig,
    ...(effect.area ? { area: effect.area } : {}),
    ...(effect.projectile
      ? {
          projectile: {
            ...actionConfig.projectile,
            ...effect.projectile,
            payload: { ...actionConfig.projectile?.payload, ...effect.projectile.payload },
            params: { ...actionConfig.projectile?.params, ...effect.projectile.params },
          },
        }
      : {}),
    visual: { ...actionConfig.visual, castFx: "none", impactFx: "none" },
  };
};

/**
 * Runs the hit now, or after `delayMs` while the attacker is on the same map
 * and the target is still there and not defeated.
 */
const afterHitDelay = (
  attacker: ActionBattleEntity,
  target: ActionBattleEntity | ActionBattleEntity[] | null | undefined,
  delayMs: number | undefined,
  hit: () => void
) => {
  if (!delayMs || !Number.isFinite(delayMs) || delayMs <= 0) {
    hit();
    return;
  }
  const map = (attacker as any).getCurrentMap?.();
  setTimeout(() => {
    if ((attacker as any).getCurrentMap?.() !== map) return;
    const first = firstTarget(target);
    if (first && ((first as any).getCurrentMap?.() !== map || isActionBattleTargetDefeated(first))) return;
    hit();
  }, delayMs);
};

export const executeActionBattleUse = (input: {
  attacker: ActionBattleEntity;
  target?: ActionBattleEntity | ActionBattleEntity[] | null;
  usable: any;
  skill?: any;
  weapon?: any;
  pattern?: string;
  profile?: NormalizedActionBattleAttackProfile;
  playVisual?: boolean;
}): boolean => {
  if (!shouldUseActionBattleUsable(input.usable, input.skill)) return false;

  const actionConfig = resolveActionConfig(input.usable);
  let skillSucceeded = true;
  if (isSkill(input.usable, input.skill)) {
    skillSucceeded = consumeSkillUse(
      input.attacker,
      input.skill ?? input.usable
    );
  }

  // A skill that failed (no SP...) plays no effect.
  const effect = skillSucceeded ? playSkillEffect(input, actionConfig) : undefined;
  const usedConfig = withPlayedEffect(actionConfig, effect);
  const action = buildActionContext({
    ...input,
    action: usedConfig,
  });
  const hook = getUseHook(input.usable);

  if (input.playVisual !== false) {
    emitActionBattleClientVisual({
      moment: input.skill ? "castSkill" : "attack",
      entity: input.attacker,
      skill: input.skill,
      target: firstTarget(input.target),
      result: input.skill
        ? {
            metadata: {
              visual: usedConfig?.visual,
            },
          }
        : undefined,
    });
  }

  if (!skillSucceeded) {
    emitActionBattleClientVisual({
      moment: "miss",
      entity: input.attacker,
      target: firstTarget(input.target),
      skill: input.skill,
      result: {
        damage: 0,
        cancelled: true,
        metadata: { miss: true },
      },
    });
    return true;
  }

  if (hook) {
    hook.hook.call(hook.target, input.attacker, input.target, action);
    return true;
  }

  if (usedConfig?.mode === "projectile") {
    action.projectile((usedConfig.projectile ?? {}) as ActionBattleProjectileOptions);
    return true;
  }

  afterHitDelay(input.attacker, input.target, effect?.hitDelayMs, () => {
    if (usedConfig?.area) {
      const center = firstTarget(input.target) ?? input.attacker;
      const hitbox = (center as any).hitbox?.() ?? { w: 0, h: 0 };
      action.area(
        { x: (center as any).x() + hitbox.w / 2, y: (center as any).y() + hitbox.h / 2 },
        usedConfig.area
      );
      return;
    }
    action.defaultEffect(input.target);
  });
  return true;
};

/**
 * A target that is only hit to react with `onProjectileHit` (a switch, a bush)
 * and is not a valid combat target: it takes no damage.
 */
const isReactionOnlyTarget = (action: ActionBattleUseContext, target?: ActionBattleEntity | null) =>
  !!target &&
  typeof (target as any).onProjectileHit === "function" &&
  !canActionBattleUseTarget(
    action.attacker,
    target,
    action.action?.target ?? "enemy",
    getActionBattleOptions().combat?.targets
  );

export const handleActionBattleProjectileImpact = (
  context: ActionBattleProjectileImpactContext
) => {
  const handler = projectileHandlers.get(context.projectile.id);
  if (!handler) return;
  const target = context.target;
  // A wall takes no effect.
  if (!target) return;
  handler.action.target = target ?? handler.action.target;
  if (handler.onImpact) {
    handler.onImpact(context, handler.action);
  } else if (!handler.action.action?.area && !isReactionOnlyTarget(handler.action, target)) {
    // An area action deals its damage when the projectile ends, not on contact.
    handler.action.defaultEffect(target ?? undefined);
  }
};

export const handleActionBattleProjectileDestroy = (projectileId: string) => {
  projectileHandlers.delete(projectileId);
};
