import { MAXHP } from "@rpgjs/server";
import { afterEach, describe, expect, test, vi } from "vitest";
import { AiDebug, AiState, AttackPattern, BattleAi } from "./ai.server";
import {
  callAction,
  chase,
  holdPosition,
  idle,
  ifTargetVisible,
  moveToPoint,
  run,
  setSpeed,
  teleportNearTarget,
  teleportTo,
  visual,
} from "./core/ai-behavior-tree";
import { setActionBattleSystems } from "./core/context";
import { ACTION_BATTLE_CLIENT_VISUAL_ID } from "./visual";

const createEvent = () => ({
  id: "monster-1",
  hp: 0,
  param: {
    [MAXHP]: 10,
  },
  attachShape: vi.fn(),
  flash: vi.fn(),
  showHit: vi.fn(),
  setGraphicAnimation: vi.fn(),
  mergeComponents: vi.fn(),
  componentsTop: vi.fn(() => null),
  stopMoveTo: vi.fn(),
  moveTo: vi.fn(),
  teleport: vi.fn(async () => undefined),
  speed: 4,
  getCurrentMap: vi.fn(() => ({})),
  remove: vi.fn(),
  x: vi.fn(() => 0),
  y: vi.fn(() => 0),
  direction: vi.fn(() => "down"),
  changeDirection: vi.fn(),
});

const createPlayer = () => ({
  id: "player-1",
  exp: 0,
  gold: 0,
  addItem: vi.fn(() => ({ name: () => "Potion" })),
  showNotification: vi.fn(),
  t: vi.fn((key: string, params?: Record<string, unknown>) => `${key}:${JSON.stringify(params)}`),
  getCurrentMap: vi.fn(() => ({
    database: () => ({
      potion: { icon: "potion-icon" },
    }),
  })),
});

describe("AiDebug", () => {
  test("emits structured and filtered decision logs only when enabled", () => {
    const debug = vi.spyOn(console, "debug").mockImplementation(() => {});
    AiDebug.enabled = false;
    AiDebug.filterEventId = null;
    AiDebug.categories = [];

    AiDebug.log("decision", "enemy-1", "disabled");
    expect(debug).not.toHaveBeenCalled();

    AiDebug.enabled = true;
    AiDebug.filterEventId = "enemy-1";
    AiDebug.categories = ["decision"];
    AiDebug.log("movement", "enemy-1", "filtered category");
    AiDebug.log("decision", "enemy-2", "filtered enemy");
    AiDebug.log("decision", "enemy-1", "selected", { id: "fireball" });

    expect(debug).toHaveBeenCalledOnce();
    expect(debug).toHaveBeenCalledWith(
      "[ActionBattle AI]",
      expect.objectContaining({
        category: "decision",
        eventId: "enemy-1",
        message: "selected",
        data: { id: "fireball" },
      })
    );

    AiDebug.enabled = false;
    AiDebug.filterEventId = null;
    AiDebug.categories = [];
    debug.mockRestore();
  });
});

describe("BattleAi health presentation", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    setActionBattleSystems({});
  });

  test("reuses the standard RPGJS HP component above the entity graphic", () => {
    const event = createEvent();
    const ai = new BattleAi(event as any, {
      presentation: {
        role: "boss",
        healthBar: {
          style: { width: 120, fillColor: "#cc2244" },
        },
      },
    });

    expect(event.mergeComponents).toHaveBeenCalledWith(
      "top",
      [
        expect.objectContaining({
          id: "rpg:hpBar",
          props: expect.objectContaining({
            style: expect.objectContaining({
              width: 120,
              height: 9,
              fillColor: "#cc2244",
            }),
            text: undefined,
          }),
        }),
      ],
      expect.objectContaining({
        width: 120,
        marginBottom: 4,
      })
    );
    ai.destroy();
  });

  test("can disable the standard HP component for one AI", () => {
    const event = createEvent();
    const ai = new BattleAi(event as any, {
      presentation: { healthBar: false },
    });

    expect(event.mergeComponents).not.toHaveBeenCalled();
    ai.destroy();
  });

  test("does not duplicate an HP component already supplied by the game", () => {
    const event = createEvent();
    event.componentsTop.mockReturnValue(
      JSON.stringify({
        components: [[{ id: "rpg:hpBar", type: "hpBar" }]],
        layout: {},
      })
    );
    const ai = new BattleAi(event as any);

    expect(event.mergeComponents).not.toHaveBeenCalled();
    ai.destroy();
  });

  test("keeps the skill impact media in AI-owned hurt visuals", () => {
    const clientVisual = vi.fn();
    const event = createEvent();
    event.hp = 10;
    event.getCurrentMap.mockReturnValue({ clientVisual });
    const ai = new BattleAi(event as any);

    ai.handleDamage(createPlayer() as any, {
      damage: 3,
      defeated: false,
      skill: {
        id: "arcane",
        name: "Arcane",
        animation: "arcane-impact",
      },
    });

    expect(clientVisual).toHaveBeenCalledWith(
      ACTION_BATTLE_CLIENT_VISUAL_ID,
      expect.objectContaining({
        moment: "hurt",
        skill: expect.objectContaining({
          id: "arcane",
          animation: "arcane-impact",
        }),
      }),
    );
    ai.destroy();
  });
});

describe("BattleAi defeat flow", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    setActionBattleSystems({});
  });

  test("awards the attacker and requests a defeated remove transition", () => {
    const event = createEvent();
    const attacker = createPlayer();
    const ai = new BattleAi(event as any, {
      animations: {
        die: {
          animationName: "die",
          repeat: 1,
          delayMs: 700,
        },
      },
      rewards: {
        exp: 25,
        gold: 7,
        items: [{ itemId: "potion", amount: 2, chance: 100 }],
        showNotification: true,
      },
    });

    expect(ai.handleDamage(attacker as any, { damage: 10, defeated: true })).toBe(true);

    expect(attacker.exp).toBe(25);
    expect(attacker.gold).toBe(7);
    expect(attacker.addItem).toHaveBeenCalledWith("potion", 2);
    expect(attacker.showNotification).toHaveBeenCalledWith(
      'rpg.notification.reward.exp-gold:{"exp":25,"gold":7}',
    );
    expect(attacker.showNotification).toHaveBeenCalledWith(
      'rpg.notification.reward.item:{"amount":2,"name":"Potion"}',
      { icon: "potion-icon" },
    );
    expect(event.setGraphicAnimation).not.toHaveBeenCalledWith("die", 1);
    expect(event.remove).toHaveBeenCalledWith({
      reason: "defeated",
      data: {
        animation: expect.objectContaining({
          animationName: "die",
          delayMs: 700,
        }),
        deathPresentation: {
          effect: "explosionSmall",
          durationMs: 450,
          scale: 1.4,
          shake: true,
        },
      },
      transition: {
        animation: "die",
        graphic: undefined,
        effect: "explosionSmall",
        duration: 700,
      },
      timeoutMs: 700,
    });
  });

  test("pops gold and items as world loot with rewards.drop", () => {
    const event = createEvent();
    const dropLoot = vi.fn(async () => []);
    event.getCurrentMap = vi.fn(() => ({ dropLoot }) as any);
    (event as any).hitbox = () => ({ w: 32, h: 32 });
    event.x = vi.fn(() => 100);
    event.y = vi.fn(() => 50);
    const attacker = createPlayer();
    const ai = new BattleAi(event as any, {
      rewards: { exp: 12, gold: 9, items: ["potion"], drop: { ownership: "attacker" } },
    });

    ai.handleDamage(attacker as any, { damage: 10, defeated: true });

    expect(attacker.exp).toBe(12);
    expect(attacker.gold).toBe(0);
    expect(attacker.addItem).not.toHaveBeenCalled();
    expect(dropLoot).toHaveBeenCalledWith(expect.objectContaining({
      x: 116,
      y: 66,
      ownership: "attacker",
      owner: attacker,
      rewards: expect.objectContaining({ gold: 9 }),
    }));
  });

  test("supports the context onDefeated callback and manual reward control", () => {
    const event = createEvent();
    const attacker = createPlayer();
    const onDefeated = vi.fn(({ reward }) => {
      expect(reward.awarded).toBe(false);
      reward.giveTo(attacker as any);
      expect(reward.awarded).toBe(true);
    });
    const ai = new BattleAi(event as any, {
      autoAwardRewards: false,
      rewards: {
        exp: 10,
      },
      onDefeated,
    });

    ai.handleDamage(attacker as any, { damage: 10, defeated: true });

    expect(onDefeated).toHaveBeenCalledWith(
      expect.objectContaining({
        event,
        attacker,
        reward: expect.any(Object),
        remove: expect.any(Function),
      })
    );
    expect(attacker.exp).toBe(10);
    expect(event.remove).toHaveBeenCalledWith({
      reason: "defeated",
      data: {
        animation: null,
        deathPresentation: {
          effect: "explosionSmall",
          durationMs: 450,
          scale: 1.4,
          shake: true,
        },
      },
      transition: {
        animation: undefined,
        graphic: undefined,
        effect: "explosionSmall",
        duration: 450,
      },
      timeoutMs: 450,
    });
  });

  test("can disable the fallback death presentation", () => {
    const event = createEvent();
    const ai = new BattleAi(event as any, {
      presentation: { death: false },
    });

    ai.handleDamage(createPlayer() as any, { damage: 10, defeated: true });

    expect(event.remove).toHaveBeenCalledWith({
      reason: "defeated",
      data: {
        animation: null,
        deathPresentation: false,
      },
      transition: undefined,
      timeoutMs: 0,
    });
  });
});

describe("BattleAi vision setup", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    setActionBattleSystems({});
  });

  test("retries vision attachment when the physics body is not ready yet", () => {
    vi.useFakeTimers();
    const event = createEvent();
    const visionShape = { id: "vision_monster-1" };
    event.attachShape.mockReturnValueOnce(undefined).mockReturnValueOnce(visionShape);

    const ai = new BattleAi(event as any);

    expect(event.attachShape).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(60);

    expect(event.attachShape).toHaveBeenCalledTimes(2);
    expect(event.attachShape).toHaveBeenLastCalledWith("vision_monster-1", {
      radius: 150,
      width: 300,
      height: 300,
      angle: 360,
    });

    ai.destroy();
  });
});

describe("BattleAi behavior tree", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    setActionBattleSystems({});
  });

  test("executes simplified behavior intents", () => {
    vi.useFakeTimers();
    const event = createEvent();
    event.attachShape.mockReturnValue({ id: "vision_monster-1" });
    const player = {
      ...createPlayer(),
      x: vi.fn(() => 20),
      y: vi.fn(() => 0),
    };
    const ai = new BattleAi(event as any, {
      simpleBehavior: {
        when: [ifTargetVisible(chase())],
      },
    });

    ai.onDetectInShape(player as any, {});
    vi.advanceTimersByTime(100);

    expect(event.moveTo).toHaveBeenCalledWith(player);
    ai.destroy();
  });

  test("composes named AI presets with local overrides", () => {
    vi.useFakeTimers();
    const event = createEvent();
    event.attachShape.mockReturnValue({ id: "vision_monster-1" });
    setActionBattleSystems({
      ai: {
        presets: {
          slime: {
            preset: "aggressive",
            visionRange: 220,
            simpleBehavior: {
              otherwise: chase(),
            },
          },
        },
      },
    });

    const ai = new BattleAi(event as any, {
      preset: "slime",
      attackRange: 70,
    });

    expect(event.attachShape).toHaveBeenCalledWith("vision_monster-1", {
      radius: 220,
      width: 440,
      height: 440,
      angle: 360,
    });
    ai.destroy();
  });

  test("local behavior tree overrides preset simple behavior", () => {
    vi.useFakeTimers();
    const event = createEvent();
    event.attachShape.mockReturnValue({ id: "vision_monster-1" });
    const player = {
      ...createPlayer(),
      hp: 10,
      x: vi.fn(() => 20),
      y: vi.fn(() => 0),
    };
    setActionBattleSystems({
      ai: {
        presets: {
          ranged: {
            simpleBehavior: {
              otherwise: chase(),
            },
          },
        },
      },
    });

    const ai = new BattleAi(event as any, {
      preset: "ranged",
      behaviorTree: () => ({ status: "success", intent: idle() }),
    });

    ai.onDetectInShape(player as any, {});
    vi.advanceTimersByTime(100);

    expect(event.moveTo).not.toHaveBeenCalled();
    expect(event.stopMoveTo).toHaveBeenCalled();
    ai.destroy();
  });

  test("stands still while the map does not tick (a map editor paused it), and goes on when it ticks again", () => {
    vi.useFakeTimers();
    const event = createEvent();
    event.attachShape.mockReturnValue({ id: "vision_monster-1" });
    let ticking = false;
    event.getCurrentMap.mockReturnValue({ isAutoTickEnabled: () => ticking });
    const ai = new BattleAi(event as any, {});
    const update = vi.spyOn(ai as any, "updateAiBehavior").mockImplementation(() => {});

    vi.advanceTimersByTime(300);
    expect(update).not.toHaveBeenCalled();

    ticking = true;
    vi.advanceTimersByTime(100);
    expect(update).toHaveBeenCalledTimes(1);
    ai.destroy();
  });

  test("stands still, and stops walking, while its map says the enemies are held (battleAiHeld)", () => {
    vi.useFakeTimers();
    const event = createEvent();
    event.attachShape.mockReturnValue({ id: "vision_monster-1" });
    const map = { battleAiHeld: true } as { battleAiHeld: boolean };
    event.getCurrentMap.mockReturnValue(map);
    const ai = new BattleAi(event as any, {});
    const update = vi.spyOn(ai as any, "updateAiBehavior").mockImplementation(() => {});

    vi.advanceTimersByTime(200);
    expect(update).not.toHaveBeenCalled();
    expect(event.stopMoveTo).toHaveBeenCalled();

    map.battleAiHeld = false;
    vi.advanceTimersByTime(100);
    expect(update).toHaveBeenCalledTimes(1);
    ai.destroy();
  });

  test("does not target an already defeated player", () => {
    const event = createEvent();
    event.attachShape.mockReturnValue({ id: "vision_monster-1" });
    const ai = new BattleAi(event as any);
    const player = {
      ...createPlayer(),
      hp: 0,
      x: vi.fn(() => 20),
      y: vi.fn(() => 0),
    };

    ai.onDetectInShape(player as any, {});

    expect(ai.getTarget()).toBeNull();
    ai.destroy();
  });

  test("approaches a visible target while alert but not yet in combat range", () => {
    vi.useFakeTimers();
    const event = createEvent();
    event.attachShape.mockReturnValue({ id: "vision_monster-1" });
    const player = {
      ...createPlayer(),
      hp: 10,
      x: vi.fn(() => 120),
      y: vi.fn(() => 0),
    };
    const ai = new BattleAi(event as any, {
      attackRange: 50,
      visionRange: 150,
    });

    ai.onDetectInShape(player as any, {});
    vi.advanceTimersByTime(100);

    expect(event.moveTo).toHaveBeenCalledWith(player);
    ai.destroy();
  });

  test("normalizes position move targets before calling RPGJS moveTo", () => {
    vi.useFakeTimers();
    const event = createEvent();
    event.attachShape.mockReturnValue({ id: "vision_monster-1" });

    const ai = new BattleAi(event as any, {
      patrolWaypoints: [{ x: 32, y: 48 }],
      moveToCooldown: 0,
    });

    expect(event.moveTo).toHaveBeenCalledWith({ x: 32, y: 48 });
    ai.destroy();
  });

  test("targets its attacker after taking non-lethal damage", () => {
    vi.useFakeTimers();
    const event = createEvent();
    event.hp = 9;
    event.attachShape.mockReturnValue({ id: "vision_monster-1" });
    const player = {
      ...createPlayer(),
      hp: 10,
      x: vi.fn(() => 120),
      y: vi.fn(() => 0),
    };
    const ai = new BattleAi(event as any, {
      attackRange: 50,
      visionRange: 150,
    });

    ai.handleDamage(player as any, { damage: 1, defeated: false });

    expect(ai.getTarget()).toBe(player);
    ai.destroy();
  });

  test("waits for damage recovery before chasing its attacker", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const event = createEvent();
    event.hp = 9;
    event.attachShape.mockReturnValue({ id: "vision_monster-1" });
    const player = {
      ...createPlayer(),
      hp: 10,
      x: vi.fn(() => 120),
      y: vi.fn(() => 0),
    };
    const ai = new BattleAi(event as any, {
      attackRange: 50,
      visionRange: 150,
      hitstunMs: 100,
      moveToCooldown: 0,
    });

    ai.handleDamage(player as any, { damage: 1, defeated: false });
    vi.advanceTimersByTime(200);
    expect(event.moveTo).not.toHaveBeenCalledWith(player);

    vi.advanceTimersByTime(100);
    expect(event.moveTo).toHaveBeenCalledWith(player);
    ai.destroy();
  });

  test("chases its attacker after hitstun ends", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const event = createEvent();
    event.hp = 9;
    event.attachShape.mockReturnValue({ id: "vision_monster-1" });
    const player = {
      ...createPlayer(),
      hp: 10,
      x: vi.fn(() => 120),
      y: vi.fn(() => 0),
    };
    const ai = new BattleAi(event as any, {
      attackRange: 50,
      visionRange: 150,
      hitstunMs: 100,
      moveToCooldown: 0,
    });

    ai.handleDamage(player as any, { damage: 1, defeated: false });
    vi.advanceTimersByTime(300);

    expect(event.moveTo).toHaveBeenCalledWith(player);
    ai.destroy();
  });

  test("behavior tree idle fallback does not block target acquisition", () => {
    vi.useFakeTimers();
    const event = createEvent();
    const player = {
      ...createPlayer(),
      hp: 10,
      x: vi.fn(() => 30),
      y: vi.fn(() => 0),
    };
    const map = {
      getPlayers: vi.fn(() => [player]),
      getEvents: vi.fn(() => [event]),
    };
    event.getCurrentMap.mockReturnValue(map);
    event.attachShape.mockReturnValue({ id: "vision_monster-1" });

    const ai = new BattleAi(event as any, {
      simpleBehavior: {
        otherwise: idle(),
      },
    });

    vi.advanceTimersByTime(100);

    expect(ai.getTarget()).toBe(player);
    ai.destroy();
  });

  test("clears its target when the player is defeated", () => {
    vi.useFakeTimers();
    const event = createEvent();
    event.attachShape.mockReturnValue({ id: "vision_monster-1" });
    const player = {
      ...createPlayer(),
      hp: 10,
      x: vi.fn(() => 20),
      y: vi.fn(() => 0),
    };
    const ai = new BattleAi(event as any);

    ai.onDetectInShape(player as any, {});
    expect(ai.getTarget()).toBe(player);

    player.hp = 0;
    vi.advanceTimersByTime(100);

    expect(ai.getTarget()).toBeNull();
    expect(event.stopMoveTo).toHaveBeenCalled();
    ai.destroy();
  });

  test("leaves a player who lost the connection", () => {
    vi.useFakeTimers();
    const event = createEvent();
    event.attachShape.mockReturnValue({ id: "vision_monster-1" });
    let connected = true;
    const player = { ...createPlayer(), hp: 10, x: vi.fn(() => 20), y: vi.fn(() => 0), isConnected: () => connected };
    const ai = new BattleAi(event as any);

    ai.onDetectInShape(player as any, {});
    expect(ai.getTarget()).toBe(player);

    connected = false;
    vi.advanceTimersByTime(100);
    expect(ai.getTarget()).toBeNull();
    ai.destroy();
  });

  test("can target hostile BattleAi events by faction", () => {
    vi.useFakeTimers();
    const event = createEvent();
    const hostile = {
      ...createEvent(),
      id: "bandit-1",
      hp: 10,
      x: vi.fn(() => 30),
      y: vi.fn(() => 0),
      battleAi: {
        getFaction: () => "bandits",
        getTargets: () => "players",
      },
    };
    const map = {
      getPlayers: vi.fn(() => []),
      getEvents: vi.fn(() => [event, hostile]),
    };
    event.getCurrentMap.mockReturnValue(map);
    event.attachShape.mockReturnValue({ id: "vision_monster-1" });

    const ai = new BattleAi(event as any, {
      faction: "guards",
      targets: ["bandits"],
    });

    vi.advanceTimersByTime(100);

    expect(ai.getTarget()).toBe(hostile);
    ai.destroy();
  });

  test("dash attacks emit an attack visual before the dash hit", () => {
    vi.useFakeTimers();
    const clientVisual = vi.fn();
    const event = createEvent();
    event.getCurrentMap.mockReturnValue({ clientVisual });
    event.attachShape.mockReturnValue({ id: "vision_monster-1" });
    const player = {
      ...createPlayer(),
      hp: 10,
      x: vi.fn(() => 20),
      y: vi.fn(() => 0),
    };
    const ai = new BattleAi(event as any, {
      attackPatterns: [AttackPattern.DashAttack],
      attackRange: 50,
      moveToCooldown: 0,
    });

    ai.onDetectInShape(player as any, {});
    (ai as any).state = AiState.Combat;
    (ai as any).performDashAttack();
    expect(clientVisual.mock.calls.some(([, data]) => data.moment === "attack")).toBe(false);
    vi.advanceTimersByTime(250);

    expect(clientVisual).toHaveBeenCalledWith(
      ACTION_BATTLE_CLIENT_VISUAL_ID,
      expect.objectContaining({
        moment: "attack",
        objectId: "monster-1",
        targetId: "player-1",
        pattern: AttackPattern.DashAttack,
      })
    );
    ai.destroy();
  });

  test("selects distance-appropriate special attacks without repetition", () => {
    const event = createEvent();
    const player = {
      ...createPlayer(),
      hp: 10,
      x: vi.fn(() => 20),
      y: vi.fn(() => 0),
    };
    const ai = new BattleAi(event as any, {
      attackRange: 100,
      attackPatterns: [
        AttackPattern.Zone,
        AttackPattern.DashAttack,
        AttackPattern.Melee,
      ],
    });
    ai.onDetectInShape(player as any, {});

    expect((ai as any).selectAttackCandidates(20)).toEqual([
      AttackPattern.Zone,
      AttackPattern.Melee,
    ]);
    (ai as any).lastAttackPattern = AttackPattern.Zone;
    expect((ai as any).selectAttackCandidates(20)).toEqual([
      AttackPattern.Melee,
    ]);
    expect((ai as any).selectAttackCandidates(90)).toEqual([
      AttackPattern.DashAttack,
      AttackPattern.Melee,
    ]);
    ai.destroy();
  });

  test("falls back to a basic attack while the preferred skill cools down", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const event = createEvent();
    const onUse = vi.fn();
    const skill = {
      id: "fire",
      spCost: 0,
      action: { cooldownMs: 800 },
      onUse,
    };
    const player = {
      ...createPlayer(),
      hp: 10,
      x: vi.fn(() => 20),
      y: vi.fn(() => 0),
    };
    const ai = new BattleAi(event as any, {
      attackSkill: skill,
      attackRange: 50,
    });
    ai.onDetectInShape(player as any, {});
    const firstEvaluations = (ai as any).evaluateSkillActions(1000);
    const firstAction = (ai as any).selectCombatAction(firstEvaluations, 20);
    expect(firstAction).toMatchObject({
      kind: "skill",
      evaluation: { id: "fire" },
    });

    expect((ai as any).performPlannedSkill(firstAction.evaluation)).toBe(true);
    vi.advanceTimersByTime(500);
    expect(onUse).toHaveBeenCalledTimes(1);

    vi.setSystemTime(1600);
    const cooldownEvaluations = (ai as any).evaluateSkillActions(1600);
    expect(cooldownEvaluations[0].rejection).toBe("cooldown");
    expect((ai as any).selectCombatAction(cooldownEvaluations, 20)).toEqual({
      kind: "basic",
    });
    ai.destroy();
  });

  test("selects a learned ranged skill while keeping other learned skills", () => {
    vi.useFakeTimers();
    const event = createEvent();
    const clientVisual = vi.fn();
    const melee = {
      id: "slash",
      spCost: 0,
      action: { mode: "melee", target: "enemy" },
    };
    const projectile = {
      id: () => "fireball",
      skillType: () => "magical",
      animation: () => "fireball-impact",
      spCost: 0,
      targeting: { range: 6 },
      action: { mode: "projectile", target: "enemy" },
    };
    (event as any).skills = vi.fn(() => [melee, projectile]);
    event.getCurrentMap.mockReturnValue({
      tileWidth: 32,
      tileHeight: 32,
      getPlayers: () => [],
      getEvents: () => [],
      clientVisual,
    });
    const player = {
      ...createPlayer(),
      hp: 10,
      x: vi.fn(() => 150),
      y: vi.fn(() => 0),
    };
    const ai = new BattleAi(event as any, { attackRange: 50 });
    ai.onDetectInShape(player as any, {});

    const evaluations = (ai as any).evaluateSkillActions(1000);
    expect(evaluations.map((entry: any) => entry.id)).toEqual([
      "slash",
      "fireball",
    ]);
    const selection = (ai as any).selectCombatAction(evaluations, 150);
    expect(selection).toMatchObject({
      kind: "skill",
      evaluation: { id: "fireball", mode: "projectile" },
    });
    (ai as any).state = AiState.Combat;
    expect((ai as any).performPlannedSkill(selection.evaluation)).toBe(true);
    vi.advanceTimersByTime(250);
    expect(clientVisual).toHaveBeenCalledWith(
      ACTION_BATTLE_CLIENT_VISUAL_ID,
      expect.objectContaining({
        moment: "castSkill",
        skill: expect.objectContaining({
          id: "fireball",
          skillType: "magical",
          animation: "fireball-impact",
        }),
      })
    );
    ai.destroy();
  });

  test("strafes laterally while already inside its preferred range", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const event = createEvent();
    const player = {
      ...createPlayer(),
      hp: 10,
      x: vi.fn(() => 40),
      y: vi.fn(() => 0),
    };
    const ai = new BattleAi(event as any, {
      attackRange: 50,
      moveToCooldown: 0,
    });
    ai.onDetectInShape(player as any, {});

    (ai as any).handleSmartCombatMovement(40, [], 1000);

    expect(event.moveTo).toHaveBeenCalledWith({ x: 0, y: 32 });
    ai.destroy();
  });

  test("executes advanced server intents and emits a generic visual cue", () => {
    vi.useFakeTimers();
    const clientVisual = vi.fn();
    const event = createEvent();
    event.getCurrentMap.mockReturnValue({ clientVisual });
    event.attachShape.mockReturnValue({ id: "vision_monster-1" });
    const customRun = vi.fn();
    const customAction = vi.fn();
    setActionBattleSystems({
      ai: {
        actions: {
          enrage: customAction,
        },
      },
    });
    const ai = new BattleAi(event as any, {
      moveToCooldown: 0,
      behaviorTree: () => ({
        status: "success",
        intent: [
          run(customRun),
          setSpeed(7),
          moveToPoint({ x: 40, y: 60 }),
          holdPosition(),
          teleportTo({ x: 80, y: 90 }),
          visual({ kind: "rage", durationMs: 500 }),
          callAction("enrage", { multiplier: 2 }),
        ],
      }),
    });

    vi.advanceTimersByTime(100);

    expect(customRun).toHaveBeenCalledWith(
      expect.objectContaining({ event, memory: expect.any(Object) })
    );
    expect(event.speed).toBe(7);
    expect(event.moveTo).toHaveBeenCalledWith({ x: 40, y: 60 });
    expect(event.teleport).toHaveBeenCalledWith({ x: 80, y: 90 });
    expect(customAction).toHaveBeenCalledWith(
      expect.objectContaining({ event }),
      { multiplier: 2 }
    );
    expect(clientVisual).toHaveBeenCalledWith(
      ACTION_BATTLE_CLIENT_VISUAL_ID,
      expect.objectContaining({
        moment: "ai",
        objectId: "monster-1",
        visual: {
          kind: "rage",
          durationMs: 500,
        },
      })
    );
    ai.destroy();
  });

  test("continues with default AI when a registered action is unknown", () => {
    vi.useFakeTimers();
    const event = createEvent();
    event.attachShape.mockReturnValue({ id: "vision_monster-1" });
    const player = {
      ...createPlayer(),
      hp: 10,
      x: vi.fn(() => 120),
      y: vi.fn(() => 0),
    };
    const ai = new BattleAi(event as any, {
      attackRange: 50,
      visionRange: 150,
      moveToCooldown: 0,
      behaviorTree: () => ({
        status: "success",
        intent: callAction("not-registered"),
      }),
    });

    ai.onDetectInShape(player as any, {});
    vi.advanceTimersByTime(100);

    expect(event.moveTo).toHaveBeenCalledWith(player);
    ai.destroy();
  });

  test("teleports near the current target using a server-selected position", () => {
    vi.useFakeTimers();
    const event = createEvent();
    event.attachShape.mockReturnValue({ id: "vision_monster-1" });
    const player = {
      ...createPlayer(),
      hp: 10,
      x: vi.fn(() => 100),
      y: vi.fn(() => 50),
    };
    const ai = new BattleAi(event as any, {
      behaviorTree: () => ({
        status: "success",
        intent: teleportNearTarget({
          distance: 30,
          angleDegrees: 0,
        }),
      }),
    });

    ai.onDetectInShape(player as any, {});
    vi.advanceTimersByTime(100);

    expect(event.teleport).toHaveBeenCalledWith({ x: 130, y: 50 });
    ai.destroy();
  });
});


describe("generic enemy combat cadence", () => {
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  test("respects profile recovery and cooldown even with a zero global cooldown", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const event = createEvent();
    const ai = new BattleAi(event as any, { attackCooldown: 0, attackProfiles: {
      melee: { startupMs: 200, activeMs: 100, recoveryMs: 400, cooldownMs: 1200 },
    } });
    (ai as any).lockForAttack((ai as any).getAttackProfile(AttackPattern.Melee), AttackPattern.Melee);
    expect((ai as any).isAttackReady(1700)).toBe(false);
    expect((ai as any).isAttackReady(2199)).toBe(false);
    expect((ai as any).isAttackReady(2200)).toBe(true);
    ai.destroy();
  });

  test("does not rotate or replan movement during attack recovery", () => {
    vi.useFakeTimers();
    const event = createEvent();
    const ai = new BattleAi(event as any);
    (ai as any).target = { hp: 10, x: () => 30, y: () => 30 };
    (ai as any).actionLockedUntil = Date.now() + 1000;
    const facing = vi.spyOn(ai as any, 'faceTarget');
    (ai as any).updateAiBehavior();
    expect(facing).not.toHaveBeenCalled();
    expect(event.moveTo).not.toHaveBeenCalled();
    ai.destroy();
  });

  test("keeps an existing chase instead of restarting its movement", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const event = createEvent();
    event.getCurrentMap.mockReturnValue({ isMoving: () => true });
    const ai = new BattleAi(event as any, { moveToCooldown: 0 });
    const target = { id: 'target', x: () => 100, y: () => 100 };
    (ai as any).requestMoveTo(target);
    vi.setSystemTime(2000);
    (ai as any).requestMoveTo(target);
    expect(event.moveTo).toHaveBeenCalledTimes(1);
    ai.destroy();
  });
});

describe("enemy attack phase callbacks", () => {
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  test("does not execute a prepared hit against a replaced target or during recoil", () => {
    vi.useFakeTimers();
    const event = { ...createEvent(), knockbackActive: vi.fn(() => false) };
    const ai = new BattleAi(event as any);
    vi.spyOn(ai as any, "updateAiBehavior").mockImplementation(() => {});
    const target = { hp: 10 };
    (ai as any).target = target;
    const hit = vi.fn();
    const profile = (ai as any).getAttackProfile(AttackPattern.Melee);
    (ai as any).scheduleAttackStartup(profile, hit);
    event.knockbackActive.mockReturnValue(true);
    vi.advanceTimersByTime(profile.startupMs);
    expect(hit).not.toHaveBeenCalled();
    event.knockbackActive.mockReturnValue(false);
    (ai as any).scheduleAttackStartup(profile, hit);
    (ai as any).target = { hp: 10 };
    vi.advanceTimersByTime(profile.startupMs);
    expect(hit).not.toHaveBeenCalled();
    ai.destroy();
  });

  test("waits for a custom combo profile before starting the next strike", () => {
    vi.useFakeTimers();
    const ai = new BattleAi(createEvent() as any, { attackProfiles: {
      combo: { startupMs: 200, activeMs: 100, recoveryMs: 500, cooldownMs: 900 },
    } });
    (ai as any).target = { hp: 10, x: () => 20, y: () => 0 };
    (ai as any).state = AiState.Combat;
    vi.spyOn(ai as any, "updateAiBehavior").mockImplementation(() => {});
    vi.spyOn(ai as any, "executeMeleeAttack").mockImplementation(() => {});
    const visual = vi.spyOn(ai as any, "playAttackVisual").mockImplementation(() => {});
    (ai as any).performComboAttack();
    vi.advanceTimersByTime(899);
    expect(visual).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(visual).toHaveBeenCalledTimes(2);
    ai.destroy();
  });
});

test("archetype decisions preserve configured enemy attack patterns", () => {
  vi.useFakeTimers();
  const ai = new BattleAi(createEvent() as any, { attackPatterns: [AttackPattern.Zone] });
  (ai as any).applyAiDecision({ attackPatterns: [AttackPattern.Melee, AttackPattern.Combo] }, Date.now());
  expect((ai as any).attackPatterns).toEqual([AttackPattern.Zone]);
  ai.destroy();
  vi.useRealTimers();
});

test("a prepared melee hit does not turn to follow a target moving behind it", () => {
  vi.useFakeTimers();
  const ai = new BattleAi(createEvent() as any);
  const target = { hp: 10, x: vi.fn(() => 50), y: () => 0 };
  (ai as any).target = target;
  (ai as any).lockForAttack((ai as any).getAttackProfile(AttackPattern.Melee), AttackPattern.Melee);
  target.x.mockReturnValue(-50);
  expect((ai as any).resolveBasicHitboxes()[0].x).toBe(30);
  ai.destroy();
  vi.useRealTimers();
});
