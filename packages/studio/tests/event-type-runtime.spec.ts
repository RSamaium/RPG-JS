import { describe, expect, test, vi } from "vitest";
import { ATK, MAXHP, MAXSP, STR } from "@rpgjs/server";
import { AttackPattern, EnemyType } from "@rpgjs/action-battle/server";
import { getGraphicKey, getGraphicScale } from "../src/graphic-key";
import {
  applyTriggerSettings,
  approachArrivingPlayer,
  holdApproach,
  getEventTypeRuntime,
  initializeEnemyNaturalAttackFromStudioConfig,
  initializeEnemyVitalsFromParameters,
  resolveEnemyBattleAiOptions,
} from "../src/event-type-runtime";
import { configureStudioEnemyInteraction } from "../src/enemy-interaction";
import { initializeStudioEnemy } from "../src/event-type-runtime";

describe("Studio event runtime", () => {
  test("uses the media id before fileName for Studio media graphics", () => {
    expect(
      getGraphicKey({
        _id: "8faef5ea-b787-4e2b-a623-1484141e2f07",
        fileName: "1777648912637-winkhiw5.png",
        metadata: {
          scale: 0.5,
        },
      }),
    ).toBe("8faef5ea-b787-4e2b-a623-1484141e2f07");
  });

  test("keeps fileName fallback for direct graphic assets", () => {
    expect(
      getGraphicKey({
        fileName: "characters/hero.png",
      }),
    ).toBe("characters/hero.png");
  });

  test("keeps Studio instance scale from params", () => {
    expect(
      getGraphicScale(
        { scale: 0.5 },
        { metadata: { scale: 2 } },
      ),
    ).toBe(0.5);
  });

  test("maps Studio enemy behavior payload to action battle AI options", () => {
    const options = resolveEnemyBattleAiOptions({
      name: "White Bear",
      behavior: {
        enemyType: "aggressive",
        attackCooldown: 1000,
        visionRange: 150,
        attackRange: 60,
        dodgeChance: 0.2,
        dodgeCooldown: 2000,
        fleeThreshold: 0.2,
        attackPatterns: ["melee", "combo", "dashAttack"],
        patrolWaypoints: [{ x: "10", y: 20 }],
        groupBehavior: false,
      },
      animations: {
        attack: "",
        hurt: "",
        die: "",
        castSpell: "",
      },
    });

    expect(options).toMatchObject({
      enemyType: EnemyType.Aggressive,
      targets: "players",
      attackCooldown: 1000,
      visionRange: 150,
      attackRange: 60,
      dodgeChance: 0.2,
      dodgeCooldown: 2000,
      fleeThreshold: 0.2,
      attackPatterns: [
        AttackPattern.Melee,
        AttackPattern.Combo,
        AttackPattern.DashAttack,
      ],
      patrolWaypoints: [{ x: 10, y: 20 }],
      groupBehavior: false,
    });
    expect(options.behavior).toBeUndefined();
  });

  test("normalizes a single Studio attack pattern string", () => {
    const options = resolveEnemyBattleAiOptions({
      behavior: {
        attackPatterns: "dashAttack",
      },
      animations: {},
    });

    expect(options.attackPatterns).toEqual([AttackPattern.DashAttack]);
  });

  test("maps the enemy battle music override and priority", () => {
    const options = resolveEnemyBattleAiOptions({
      audio: { combat: { battleMusic: "boss-theme" } },
      combatMusicPriority: 125,
      presentation: { role: "boss" },
    });

    expect(options.presentation).toMatchObject({
      role: "boss",
      music: {
        battle: "boss-theme",
        priority: 125,
      },
    });
  });

  test("maps Studio enemy animation media to serializable battle animation options", () => {
    const options = resolveEnemyBattleAiOptions({
      animations: {
        attack: { _id: "attack-media" },
        hurt: "hurt-media",
        die: { mediaId: "die-media" },
        castSpell: { id: "spell-media" },
      },
    });

    expect(options.animations).toEqual({
      attack: {
        animationName: "attack",
        graphic: "attack-media",
        repeat: 1,
      },
      hurt: {
        animationName: "attack",
        graphic: "hurt-media",
        repeat: 1,
      },
      stagger: {
        animationName: "attack",
        graphic: "hurt-media",
        repeat: 1,
      },
      die: {
        animationName: "attack",
        graphic: "die-media",
        repeat: 1,
        delayMs: 500,
      },
      castSkill: {
        animationName: "attack",
        graphic: "spell-media",
        repeat: 1,
      },
    });
  });

  test("initializes Studio enemy vitals from configured parameters", () => {
    const event: any = {
      hp: 0,
      sp: 0,
      param: {
        [MAXHP]: 32,
        [MAXSP]: 11,
      },
    };

    initializeEnemyVitalsFromParameters(event);

    expect(event.hp).toBe(32);
    expect(event.sp).toBe(11);
  });

  test("uses Studio strength as natural attack for enemies without weapon or skill", () => {
    const event: any = {
      param: {
        [STR]: 10,
      },
    };

    initializeEnemyNaturalAttackFromStudioConfig(event, {
      parameters: {
        [STR]: { start: 10, end: 635 },
      },
      startingEquipment: {
        weaponId: "",
      },
      skills: [],
    });

    expect(event.paramsModifier[ATK]).toEqual({ value: 10 });
    expect(event.param[ATK]).toBeUndefined();
  });

  test("does not synthesize natural attack when Studio already configured an attack source", () => {
    const event: any = {
      param: {
        [STR]: 10,
      },
    };

    initializeEnemyNaturalAttackFromStudioConfig(event, {
      parameters: {
        [ATK]: { start: 5, end: 50 },
        [STR]: { start: 10, end: 100 },
      },
    });

    initializeEnemyNaturalAttackFromStudioConfig(event, {
      parameters: {
        [STR]: { start: 10, end: 100 },
      },
      startingEquipment: {
        weaponId: "weapon-id",
      },
    });

    initializeEnemyNaturalAttackFromStudioConfig(event, {
      parameters: {
        [STR]: { start: 10, end: 100 },
      },
      skills: ["slash"],
    });

    expect(event.paramsModifier).toBeUndefined();
  });

  test("still maps behavior gauge settings when present", () => {
    const options = resolveEnemyBattleAiOptions({
      behavior: {
        enemyType: "defensive",
        baseScore: 42,
        updateInterval: "300",
        assaultThreshold: 70,
      },
      animations: {},
    });

    expect(options.enemyType).toBe(EnemyType.Defensive);
    expect(options.behavior).toEqual({
      baseScore: 42,
      updateInterval: 300,
      assaultThreshold: 70,
    });
  });

  test("applies Studio movement speed before starting approach movement", () => {
    const observed: Array<{ speed: number; frequency: number }> = [];
    const event: any = {
      speed: 4,
      frequency: 0,
      getCurrentMap: () => ({ getPlayers: () => [{ id: "player" }] }),
      moveTo: () => {
        observed.push({ speed: event.speed, frequency: event.frequency });
      },
      stopMoveTo: () => {},
      infiniteMoveRoute: () => {},
      setGraphicAnimation: () => {},
      changeDirection: () => {},
    };

    applyTriggerSettings({
      event,
      trigger: {
        movement: {
          type: "approach",
          speed: "slower",
          frequency: "normal",
        },
      },
      fallbackParams: {},
      eventType: "character",
      object: {},
    });

    expect(observed).toEqual([{ speed: 0.5, frequency: 100 }]);
  });

  test("an event that approaches starts with the first player to come, and turns to another when they left", () => {
    let players: { id: string }[] = [];
    const followed: string[] = [];
    const event: any = {
      __studioEnemyReady: true,
      getCurrentMap: () => map,
      moveTo: ({ id }: { id: string }) => followed.push(id),
      stopMoveTo: () => {},
      infiniteMoveRoute: () => {},
      changeDirection: () => {},
    };
    const map = { getPlayers: () => players, getEvents: () => [event] };
    const move = (type: string) => applyTriggerSettings({ event, trigger: { movement: { type } }, fallbackParams: {}, eventType: "enemy", object: {} });
    const comes = (id: string, ...others: string[]) => {
      players = [...others, id].map((id) => ({ id }));
      approachArrivingPlayer(map, { id });
    };

    move("approach");
    expect(followed).toEqual([]);

    comes("a");
    comes("b", "a");
    expect(followed).toEqual(["a"]);

    comes("c", "b");
    expect(followed).toEqual(["a", "c"]);

    move("fixed");
    comes("a");
    expect(followed).toEqual(["a", "c"]);
  });

  test("an event that acts when it is touched approaches until it touches the player, another one stops near them", () => {
    const moved = (type: string) => {
      const moveTo = vi.fn();
      const event: any = { __studioEnemyReady: true, getCurrentMap: () => ({ getPlayers: () => [{ id: "a" }] }), moveTo };
      applyTriggerSettings({ event, trigger: { type, movement: { type: "approach" } }, fallbackParams: {}, eventType: "enemy", object: {} });
      return moveTo.mock.calls[0]![1];
    };

    expect(moved("onTouch")).toEqual({ stopDistance: 8 });
    expect(moved("onAction")).toBeUndefined();
  });

  test("an enemy whose interaction is a touch approaches until it touches the player, whatever runs its page, and stays there meanwhile", async () => {
    const moveTo = vi.fn();
    const stopMoveTo = vi.fn();
    const onTouch = vi.fn(async () => {
      expect(stopMoveTo).toHaveBeenCalledTimes(1);
      expect(moveTo).toHaveBeenCalledTimes(1);
    });
    const event: any = { __studioEnemyReady: true, __studioEnemyTouch: onTouch, getCurrentMap: () => ({ getPlayers: () => [{ id: "a" }] }), moveTo, stopMoveTo };
    applyTriggerSettings({ event, trigger: { type: "onAction", movement: { type: "approach" } }, fallbackParams: {}, eventType: "enemy", object: {} });
    expect(moveTo.mock.calls[0]![1]).toEqual({ stopDistance: 8 });

    await getEventTypeRuntime("enemy").hooks!.onTouch!({ event, player: { id: "a" } } as any, async () => {});
    expect(onTouch).toHaveBeenCalledTimes(1);
    expect(moveTo).toHaveBeenCalledTimes(2);
  });

  test("an event that approaches stays where it is while its blocks run, then goes on, unless its page changed", () => {
    const moveTo = vi.fn();
    const stopMoveTo = vi.fn();
    const event: any = { __studioEnemyReady: true, getCurrentMap: () => ({ getPlayers: () => [{ id: "a" }] }), moveTo, stopMoveTo };
    const move = (type: string) => applyTriggerSettings({ event, trigger: { movement: { type } }, fallbackParams: {}, eventType: "enemy", object: {} });

    move("approach");
    const goOn = holdApproach(event);
    expect(stopMoveTo).toHaveBeenCalledTimes(1);
    goOn();
    expect(moveTo).toHaveBeenCalledTimes(2);

    const late = holdApproach(event);
    move("fixed");
    late();
    expect(moveTo).toHaveBeenCalledTimes(2);
  });

  test("an enemy moves as its page says, unless it fights in real time: its battle AI moves it", () => {
    const moved = (battleAi?: object, ready = true) => {
      const infiniteMoveRoute = vi.fn();
      const event: any = { __studioEnemyReady: ready, battleAi, stopMoveTo: () => {}, infiniteMoveRoute };
      applyTriggerSettings({ event, trigger: { movement: { type: "random" } }, fallbackParams: {}, eventType: "enemy", object: {} });
      return infiniteMoveRoute.mock.calls.length;
    };

    expect(moved()).toBe(1);
    expect(moved({})).toBe(0);
    // Not set up yet: whether it fights in real time is not known
    expect(moved(undefined, false)).toBe(0);
  });

  test("starts Studio random movement with stuck recovery", () => {
    const calls: any[] = [];
    const event: any = {
      speed: 4,
      frequency: 0,
      stopMoveTo: () => calls.push(["stopMoveTo"]),
      infiniteMoveRoute: (...args: any[]) => calls.push(["infiniteMoveRoute", ...args]),
      setGraphicAnimation: (...args: any[]) => calls.push(["setGraphicAnimation", ...args]),
      changeDirection: () => {},
    };

    applyTriggerSettings({
      event,
      trigger: {
        movement: {
          type: "random",
          speed: "faster",
          frequency: "normal",
        },
        pattern: "initial",
      },
      fallbackParams: {},
      eventType: "character",
      object: {},
    });

    const randomCall = calls.find(([name]) => name === "infiniteMoveRoute");
    expect(randomCall).toBeTruthy();
    expect(randomCall[2]?.onStuck?.()).toBe(true);
    expect(randomCall[2]?.frequencyRatio).toBeUndefined();
    expect(calls).toContainEqual(["setGraphicAnimation", "walk"]);
    expect(calls).not.toContainEqual(["setGraphicAnimation", "stand", Infinity]);
    expect(event.speed).toBeGreaterThan(4);
    expect(event.frequency).toBe(100);
  });

  test("applies Studio event params scale separately from graphic id", () => {
    const calls: any[] = [];
    const scaleCalls: any[] = [];
    const event: any = {
      setGraphic: (graphic: any) => calls.push(graphic),
      _graphicScale: {
        set: (scale: any) => scaleCalls.push(scale),
      },
      changeDirection: () => {},
      stopMoveTo: () => {},
      setGraphicAnimation: () => {},
    };

    applyTriggerSettings({
      event,
      trigger: {
        graphic: "characters/hero.png",
      },
      fallbackParams: {
        scale: 0.5,
      },
      eventType: "character",
      object: {},
    });

    expect(scaleCalls).toContain(0.5);
    expect(calls).toContain("characters/hero.png");
  });

  test("keeps Studio media metadata scale on the resolved spritesheet", () => {
    const calls: any[] = [];
    const scaleCalls: any[] = [];
    const event: any = {
      setGraphic: (graphic: any) => calls.push(graphic),
      _graphicScale: {
        set: (scale: any) => scaleCalls.push(scale),
      },
      changeDirection: () => {},
      stopMoveTo: () => {},
      setGraphicAnimation: () => {},
    };

    applyTriggerSettings({
      event,
      trigger: {
        graphic: {
          _id: "d823702e-3dc8-4f6e-8fc1-abea9ed8959c",
          fileName: "1782630508484-vv5ok8zi.png",
          metadata: {
            scale: 0.5,
          },
        },
      },
      fallbackParams: {},
      eventType: "free",
      object: {},
    });

    expect(scaleCalls).toContain(null);
    expect(calls).toContain("d823702e-3dc8-4f6e-8fc1-abea9ed8959c");
  });

  test("locks animated Studio event patterns as continuous walk animations", () => {
    const calls: any[] = [];
    const event: any = {
      animationFixed: false,
      speed: 4,
      frequency: 0,
      setGraphicAnimation: (...args: any[]) => calls.push(args),
      changeDirection: () => {},
      stopMoveTo: () => {},
    };

    applyTriggerSettings({
      event,
      trigger: {
        pattern: "animate",
        movement: { type: "fixed" },
      },
      fallbackParams: {},
      eventType: "character",
      object: {},
    });

    expect(calls).toContainEqual(["walk", Infinity]);
    expect(event.animationFixed).toBe(true);
  });

  test("applies mutually exclusive Studio rendering layer options", () => {
    const zValues: number[] = [];
    const event: any = {
      z: {
        set: (value: number) => zValues.push(value),
      },
      changeDirection: () => {},
      stopMoveTo: () => {},
      setGraphicAnimation: () => {},
    };

    applyTriggerSettings({
      event,
      trigger: {
        options: {
          alwaysOnBottom: true,
        },
      },
      fallbackParams: {},
      eventType: "character",
      object: {},
    });

    applyTriggerSettings({
      event,
      trigger: {
        options: {
          alwaysOnTop: true,
          alwaysOnBottom: true,
        },
      },
      fallbackParams: {},
      eventType: "character",
      object: {},
    });

    expect(zValues).toEqual([-1000, 1000]);
  });

  test("makes Studio event-touch triggers pass-through for other events", () => {
    const event: any = {
      z: {
        set: () => {},
      },
      changeDirection: () => {},
      stopMoveTo: () => {},
      setGraphicAnimation: () => {},
    };

    applyTriggerSettings({
      event,
      trigger: {
        type: "onTouch",
        typeData: {
          touchTarget: "event",
        },
      },
      fallbackParams: {},
      eventType: "free",
      object: {},
    });

    expect(event.throughEvent).toBe(true);
  });

  test("applies Studio event page hitbox settings", () => {
    const hitboxCalls: Array<[number, number]> = [];
    const event: any = {
      setHitbox: (width: number, height: number) => hitboxCalls.push([width, height]),
      changeDirection: () => {},
      stopMoveTo: () => {},
      setGraphicAnimation: () => {},
    };

    applyTriggerSettings({
      event,
      trigger: {
        hitbox: {
          width: 18,
          height: 26,
        },
      },
      fallbackParams: {},
      eventType: "character",
      object: {},
    });

    expect(hitboxCalls).toEqual([[18, 26]]);
  });

  test("applies physics-style Studio event hitbox settings", () => {
    const hitboxCalls: Array<[number, number]> = [];
    const event: any = {
      setHitbox: (width: number, height: number) => hitboxCalls.push([width, height]),
      changeDirection: () => {},
      stopMoveTo: () => {},
      setGraphicAnimation: () => {},
    };

    applyTriggerSettings({
      event,
      trigger: {},
      fallbackParams: {},
      eventType: "character",
      object: {
        hitbox: {
          w: 56,
          h: 50,
        },
      },
    });

    expect(hitboxCalls).toEqual([[56, 50]]);
  });

  test("resets Studio event hitbox to the default when no page hitbox is configured", () => {
    const hitboxCalls: Array<[number, number]> = [];
    const event: any = {
      setHitbox: (width: number, height: number) => hitboxCalls.push([width, height]),
      changeDirection: () => {},
      stopMoveTo: () => {},
      setGraphicAnimation: () => {},
    };

    applyTriggerSettings({
      event,
      trigger: {},
      fallbackParams: {},
      eventType: "character",
      object: {},
    });

    expect(hitboxCalls).toEqual([[32, 32]]);
  });
});

test('maps per-enemy attack timings and ignores empty or invalid overrides', () => {
  const options = resolveEnemyBattleAiOptions({ behavior: {
    attackCooldown: 900,
    attackProfiles: {
      melee: { startupMs: 0, activeMs: 120, recoveryMs: '400', cooldownMs: null },
      charged: { startupMs: -10, activeMs: 0, recoveryMs: Infinity },
    },
  } });
  expect(options.attackCooldown).toBe(900);
  expect(options.attackProfiles).toEqual({ melee: { startupMs: 0, activeMs: 120, recoveryMs: 400 } });
});

describe("Studio enemy interaction chosen by the host", () => {
  const createContext = (touchContext?: unknown) => {
    const event: any = { hp: 0, sp: 0, param: {}, getCurrentMap: () => map };
    const map: any = { database: () => ({ slime: { parameters: {} } }) };
    const player = { id: "hero" };
    return {
      event,
      player,
      context: {
        event,
        player,
        map,
        object: { typeData: { enemyId: "slime" } },
        params: {},
        eventType: "enemy",
        triggerType: "onTouch",
        touchContext,
        resolveActiveTrigger: () => null,
      } as any,
    };
  };

  test("starts no AI and calls the touch handler of the host", async () => {
    const onTouch = vi.fn();
    configureStudioEnemyInteraction(() => ({ onTouch }));
    try {
      const hooks = getEventTypeRuntime("enemy").hooks!;
      const { event, player, context } = createContext();
      await hooks.onInit!(context, async () => {});
      expect(event.battleAi).toBeUndefined();

      const next = vi.fn();
      await hooks.onTouch!(context, next);
      expect(onTouch).toHaveBeenCalledWith(player);
      expect(next).toHaveBeenCalledOnce();

      await hooks.onTouch!({ ...context, touchContext: { otherType: "event" } }, next);
      expect(onTouch).toHaveBeenCalledOnce();
    } finally {
      configureStudioEnemyInteraction(undefined);
    }
  });

  test('"none" starts no AI', async () => {
    configureStudioEnemyInteraction(() => "none");
    try {
      const { event, context } = createContext();
      await getEventTypeRuntime("enemy").hooks!.onInit!(context, async () => {});
      expect(event.battleAi).toBeUndefined();
    } finally {
      configureStudioEnemyInteraction(undefined);
    }
  });
});

describe("an enemy made by a script ($map.spawnEnemy)", () => {
  test("becomes the enemy of the database: its level, its graphic and the interaction of the host", () => {
    const onTouch = vi.fn();
    configureStudioEnemyInteraction(() => ({ onTouch }));
    try {
      const map: any = { database: () => ({}) };
      const event: any = { hp: 0, sp: 0, param: {}, getCurrentMap: () => map, setGraphic: vi.fn(), learnSkill: vi.fn() };
      initializeStudioEnemy(event, { parameters: {}, initialLevel: 3, graphic: "slime" }, map);

      expect(event.level).toBe(3);
      expect(event.setGraphic).toHaveBeenCalledWith("slime");
      expect(event.__studioEnemyTouch).toBe(onTouch);
      expect(event.battleAi).toBeUndefined();
    } finally {
      configureStudioEnemyInteraction(undefined);
    }
  });
});
