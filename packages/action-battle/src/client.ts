import {
  PrebuiltComponentAnimations,
  RpgClient,
  RpgClientEngine,
  WebSocketToken,
  inject,
  registerHotbarActivationHandler,
  type AbstractWebsocket,
} from "@rpgjs/client";
import { defineModule } from "@rpgjs/common";
import {
  setActionBattleOptions,
  startTargeting,
  startAttackPreview,
  stopAttackPreview,
} from "./ui/state";
import { ActionBattleOptions } from "./types";
import { normalizeActionBattleOptions, isActionBattleEnabled } from "./config";
import { getNormalizedActionBattleAttackProfile } from "./core/attack-runtime";
import { resolveAttackHitbox } from "./core/defaults";
import {
  applyActionBattleAttackDirection,
  resolveActionBattleAttackDirection,
} from "./attack-input";
import { withActionBattleAnimationUnlocked } from "./locomotion";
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
  resolveActionBattleComboDelay,
  resolveActionBattleComboProfile,
  type ActionBattleComboState,
} from "./core/player-combat";
import type {
  ActionBattleAttackProfile,
  NormalizedActionBattleAttackProfile,
} from "./types";
import { resolveActionBattleUi } from "./ui";
import {
  ACTION_BATTLE_HIT_FX_COMPONENT_ID,
  ACTION_BATTLE_DAMAGE_COMPONENT_ID,
  ACTION_BATTLE_TELEGRAPH_COMPONENT_ID,
  ACTION_BATTLE_SOFT_TARGET_COMPONENT_ID,
  createActionBattleClientVisuals,
  playActionBattleVisual,
  setActionBattlePreviewStarter,
} from "./visual";
import {
  ACTION_BATTLE_COMBAT_AUDIO_ID,
  createActionBattleCombatAudioVisual,
  playLocalActionBattleAttackAudio,
} from "./audio";
// @ts-ignore CanvasEngine components are compiled by @canvasengine/compiler.
import AttackTelegraphComponent from "./components/attack-telegraph.ce";
// @ts-ignore CanvasEngine components are compiled by @canvasengine/compiler.
import DamagePopupComponent from "./components/damage-popup.ce";
// @ts-ignore CanvasEngine components are compiled by @canvasengine/compiler.
import SoftTargetComponent from "./components/soft-target.ce";
import { activateActionBattleSkill } from "./ui/skill-activation";

export const ACTION_BATTLE_SKILL_PROJECTILE_TYPE = "action-battle-skill";
const ACTION_BATTLE_WEAPON_PROFILE = "action-battle:weapon-profile";

type LocalWeapon = { profile: ActionBattleAttackProfile | null; ranged: boolean };
const NO_WEAPON: LocalWeapon = { profile: null, ranged: false };
// How the equipped weapon of the local player attacks, as told by the server, per connection: each client engine (and each
// reconnection) has its own socket, so one never reads the weapon of another.
const weaponsBySocket = new WeakMap<object, LocalWeapon>();

const currentSocket = (): object | undefined => {
  try {
    return inject<AbstractWebsocket>(WebSocketToken) as unknown as object | undefined;
  } catch {
    // No client context (a unit test, a tool): no weapon was told, the base profile applies.
    return undefined;
  }
};

const bindWeaponProfile = () => {
  const socket = currentSocket();
  if (!socket || weaponsBySocket.has(socket)) return;
  weaponsBySocket.set(socket, NO_WEAPON);
  (socket as AbstractWebsocket).on(ACTION_BATTLE_WEAPON_PROFILE, (payload: any) => {
    weaponsBySocket.set(socket, {
      profile: payload?.profile && typeof payload.profile === "object" ? payload.profile : null,
      ranged: payload?.ranged === true,
    });
  });
};

const localWeapon = (): LocalWeapon => {
  const socket = currentSocket();
  return (socket && weaponsBySocket.get(socket)) || NO_WEAPON;
};

/** Attack profile of the local player, resolved like the server does for its weapon. */
const resolveLocalAttackProfile = (options: ActionBattleOptions) => {
  const base = getNormalizedActionBattleAttackProfile(options);
  const weapon = localWeapon();
  if (!weapon.profile) return base;
  return normalizeActionBattleAttackProfile(
    mergeAttackProfileOverrides(base, weapon.profile),
    {
      lockMovement: options.attack?.lockMovement,
      lockDurationMs: options.attack?.lockDurationMs,
      hitboxes: options.attack?.hitboxes,
    }
  );
};

/** How far the blow hits beside the player, from the middle of its body. Unknown when only the server resolves the zone. */
const resolveLocalAttackReach = (entity: any, direction: string, options: ActionBattleOptions): number | undefined => {
  if (options.attack?.resolveHitboxes || (direction !== "left" && direction !== "right")) return undefined;
  const hitbox = entity?.hitbox?.() ?? { w: 32, h: 32 };
  const profile = entity?.__actionBattleAttackProfile ?? resolveLocalAttackProfile(options);
  const hit = resolveAttackHitbox({ x: () => 0, y: () => 0, hitbox }, direction, options.attack?.hitboxes, profile.hitboxes);
  return direction === "right" ? hit.x + hit.width - hitbox.w / 2 : hitbox.w / 2 - hit.x;
};

const beginLocalPlayerAttackLock = (
  engine: RpgClientEngine,
  profile: NormalizedActionBattleAttackProfile
): boolean => {
  const player = engine.scene?.getCurrentPlayer?.() as any;
  if (!player) return true;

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
    if (typeof engine.interruptCurrentPlayerMovement === "function") {
      engine.interruptCurrentPlayerMovement(player);
    } else {
      (engine.scene as any)?.stopMovement?.(player);
    }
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
    releaseActionBattleControls(player, "attack");
  }, profile.totalDurationMs);

  return true;
};

const resolveLocalPlayerDirection = (player: any) => {
  if (typeof player.getDirection === "function") return player.getDirection();
  if (typeof player.direction === "function") return player.direction();
  return player.direction ?? "down";
};

/** The action key talks to an NPC (or opens a chest) instead of attacking. */
const isFacingInteractiveEvent = (engine: RpgClientEngine, player: any): boolean => {
  const map = engine.scene as any;
  const ids: string[] = map?.getInteractableObjectIds?.(player.id, resolveActionBattleAttackDirection(player)) ?? [];
  return ids.some((id) => map.getObjectById?.(id)?.interactive?.() === true);
};

const localComboStates = new WeakMap<object, ActionBattleComboState>();

const getLocalComboState = (player: object): ActionBattleComboState => {
  let state = localComboStates.get(player);
  if (!state) {
    state = { comboIndex: 0, lastAttackAt: 0, queuedCombo: false };
    localComboStates.set(player, state);
  }
  return state;
};

const playLocalPlayerAttackAnimation = (
  player: any,
  options: ActionBattleOptions,
  pattern?: string
) => {
  withActionBattleAnimationUnlocked(player, () => {
    playActionBattleVisual(options.visual, {
      moment: "attack",
      entity: player,
      pattern,
      animations: options.animations,
    });
  });
};

/** The server decides: when a function reads what only the server knows and fails here, go on predicting. */
const isEnabledOnClient = (engine: RpgClientEngine, options: ActionBattleOptions) => {
  try {
    return isActionBattleEnabled({ player: engine.scene?.getCurrentPlayer?.() as any }, options);
  } catch {
    return true;
  }
};

const showLocalAttackPreview = (player: any, options: ActionBattleOptions) => {
  const attackPreview = options.ui?.attackPreview as any;
  if (!player || attackPreview?.enabled === false) return;
  playActionBattleVisual(options.visual, {
    moment: "preview",
    entity: player,
  });
};

export const createActionBattleClient = (
  options: ActionBattleOptions = {}
) => {
  const normalized = normalizeActionBattleOptions(options);
  setActionBattleOptions(normalized);
  registerHotbarActivationHandler("action-battle.skill", (context) => {
    const skill = context.slot.activation?.payload?.skill as any;
    if (!skill) return false;
    const player = inject(RpgClientEngine).scene?.getCurrentPlayer?.() as any;
    return activateActionBattleSkill(skill, {
      direction: resolveLocalPlayerDirection(player),
      use: () => context.use(),
      target: (offset) =>
        startTargeting(skill, offset, (target) => context.use(target)),
    });
  });
  setActionBattlePreviewStarter((entity, previewOptions = {}) => {
    const direction = previewOptions.direction ?? resolveLocalPlayerDirection(entity);
    const durationMs = Math.max(
      1,
      previewOptions.durationMs ?? normalized.attack?.previewDurationMs ?? 240
    );
    const previewId = startAttackPreview({
      direction,
      durationMs,
      reach: resolveLocalAttackReach(entity, direction, normalized),
      color: previewOptions.color ?? normalized.attack?.previewColor,
      accentColor:
        previewOptions.accentColor ?? normalized.attack?.previewAccentColor,
    });
    setTimeout(() => stopAttackPreview(previewId), durationMs);
  });
  const resolvedUi = resolveActionBattleUi(normalized.ui);
  const hitComponent = PrebuiltComponentAnimations?.Hit;
  const fxComponent = PrebuiltComponentAnimations?.Fx;
  return defineModule<RpgClient>({
    componentAnimations: [
      ...(hitComponent
        ? [
            {
              id: "hit",
              component: hitComponent,
            },
          ]
        : []),
      ...(fxComponent
        ? [
            {
              id: ACTION_BATTLE_HIT_FX_COMPONENT_ID,
              component: fxComponent,
            },
          ]
        : []),
      {
        id: ACTION_BATTLE_TELEGRAPH_COMPONENT_ID,
        component: AttackTelegraphComponent,
      },
      {
        id: ACTION_BATTLE_DAMAGE_COMPONENT_ID,
        component: DamagePopupComponent,
      },
      {
        id: ACTION_BATTLE_SOFT_TARGET_COMPONENT_ID,
        component: SoftTargetComponent,
      },
    ],
    clientVisuals: {
      ...createActionBattleClientVisuals(normalized),
      [ACTION_BATTLE_COMBAT_AUDIO_ID]:
        createActionBattleCombatAudioVisual(normalized.audio),
    },
    gui: resolvedUi.gui,
    sprite: {
      componentsBehind: resolvedUi.sprite.componentsBehind,
      componentsInFront: resolvedUi.sprite.componentsInFront,
    },
    sceneMap: {
      onAfterLoading() {
        const engine = inject(RpgClientEngine);
        engine.music.resetOverride();
        const dodge = normalized.combat?.player?.dodge;
        if (dodge && typeof dodge === "object" && dodge.enabled !== false) {
          engine.dashDefaults = {
            duration: dodge.durationMs,
            cooldown: dodge.cooldownMs,
            additionalSpeed: dodge.additionalSpeed,
          };
        } else {
          engine.dashDefaults = {};
        }
      }
    },
    engine: {
      onStart() {
        bindWeaponProfile();
      },
      onConnected() {
        bindWeaponProfile();
      },
      onInput(engine: RpgClientEngine, { input, data }: any) {
        if (!isEnabledOnClient(engine, normalized)) return;
        if (input?.type === "dash") {
          const dodge = normalized.combat?.player?.dodge;
          if (dodge && typeof dodge === "object" && dodge.enabled !== false) {
            const current = engine.scene?.getCurrentPlayer?.() as any;
            if (current) getLocalComboState(current).queuedCombo = false;
            engine.processAction("action-battle:dodge", {
              direction: input.direction,
            });
          }
          return;
        }
        if (input !== "action") return;
        const player = engine.scene?.getCurrentPlayer?.() as any;
        if (!player) return;
        if (isFacingInteractiveEvent(engine, player)) return;
        const combo = getLocalComboState(player);
        const attack = () => {
          const now = Date.now();
          const base = resolveLocalAttackProfile(normalized);
          // Combo steps are melee swings: a ranged weapon keeps the timing of its own shot
          const { profile, step } = localWeapon().ranged
            ? { profile: base, step: 0 }
            : resolveActionBattleComboProfile(base, normalized, combo, now);
          if (profile.totalDurationMs > 0 && !beginLocalPlayerAttackLock(engine, profile)) return;
          combo.lastAttackAt = now;
          combo.comboIndex = step + 1;
          playLocalPlayerAttackAnimation(player, normalized, `combo-${step + 1}`);
          playLocalActionBattleAttackAudio(engine, normalized.audio, { moment: "attack", entity: player, engine });
          // The melee swing preview does not describe a shot.
          if (!localWeapon().ranged) showLocalAttackPreview(player, normalized);
        };
        // Pressed during another blow: it starts when that blow ends, as on the server
        const remaining = Number(player.__actionBattleAttackLockedUntil ?? 0) - Date.now();
        if (remaining > 0) {
          const delay = resolveActionBattleComboDelay(normalized, player.__actionBattleAttackProfile, combo, remaining);
          if (delay === null) return;
          combo.queuedCombo = true;
          setTimeout(() => {
            if (!combo.queuedCombo) return;
            combo.queuedCombo = false;
            if (player.knockbackActive?.()) return;
            applyActionBattleAttackDirection(player, resolveActionBattleAttackDirection(player, { data }));
            attack();
          }, delay);
          return;
        }
        applyActionBattleAttackDirection(player, resolveActionBattleAttackDirection(player, { data }));
        attack();
      },
    }
  });
};

export default createActionBattleClient();
