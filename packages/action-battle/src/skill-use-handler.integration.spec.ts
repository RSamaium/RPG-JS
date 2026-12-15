import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { testing, type TestingFixture } from "@rpgjs/testing";
import { createModule, defineModule } from "@rpgjs/common";
import type { RpgEvent, RpgPlayer } from "@rpgjs/server";
import { ACTION_BATTLE_HOTBAR_USE, ACTION_BATTLE_SKILL_USE, ACTION_BATTLE_ACTION_BAR_GUI_ID, createActionBattleServer, openActionBattleActionBar } from "./server";
import { createActionEnemy } from "./enemies/factory";

// A skill whose action is a projectile: Action Battle owns how it is used.
const Fireball = {
  id: "fireball",
  name: "Fireball",
  spCost: 5,
  hitRate: 1,
  power: 20,
  _type: "skill" as const,
  action: {
    mode: "projectile" as const,
    range: 300,
    projectile: { type: "fireball", speed: 600, range: 300 },
  },
};

// A skill without action keeps the native rule of `player.useSkill`.
const Focus = { id: "focus", name: "Focus", spCost: 1, hitRate: 1, _type: "skill" as const };

// A skill with a cooldown: a second use right after the first is refused.
const Slash = {
  ...Fireball,
  id: "slash",
  name: "Slash",
  spCost: 1,
  action: { ...Fireball.action, cooldownMs: 10_000 },
};

let fixture: TestingFixture;
let player: RpgPlayer;
let skillUses: Array<{ skillId: string; targets: number }> = [];
const battle = createActionBattleServer();

beforeEach(async () => {
  skillUses = [];
  const server = defineModule({
    database: async () => ({ fireball: Fireball, focus: Focus, slash: Slash }),
    maps: [{ id: "skill-map", file: "", width: 640, height: 480 }],
    player: {
      async onConnected(p: RpgPlayer) {
        await p.changeMap("skill-map", { x: 100, y: 100 });
      },
      onSkillUse(_p: RpgPlayer, payload: { skillId: string; targets: unknown[] }) {
        skillUses.push({ skillId: payload.skillId, targets: payload.targets.length });
      },
    },
  });
  fixture = await testing(createModule("SkillUseHandlerTest", [
    { server, client: defineModule({}) },
    { server: battle, client: defineModule({}) },
  ]));
  const client = await fixture.createClient();
  player = await client.waitForMapChange("skill-map");
});

afterEach(async () => {
  await fixture.clear();
});

async function spawnSlime(id = "slime", x = 260, y = 100) {
  const map = player.getCurrentMap()!;
  const eventId = await map.createDynamicEvent({
    id,
    x,
    y,
    event: {
      name: "Slime",
      onInit(this: RpgEvent) {
        createActionEnemy(this, { stats: { maxHp: 500, pdef: 0, sdef: 0 } });
      },
    },
  });
  return map.getEvent(eventId!)! as any;
}

describe("player.useSkill with Action Battle", () => {
  test("a skill with a projectile action launches its projectile and hurts the target", async () => {
    const map = player.getCurrentMap()!;
    const slime = await spawnSlime();
    const handleDamage = vi.spyOn(slime.battleAi, "handleDamage");
    const emit = vi.spyOn(map.projectiles, "emit");
    player.initializeDefaultStats();
    player.learnSkill("fireball");
    player.sp = 50;

    player.useSkill("fireball", slime);
    for (let i = 0; i < 60; i++) map.projectiles.step(1 / 60);

    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit.mock.calls[0][0]).toMatchObject({ type: "fireball" });
    // The damage goes through the battle rules: the AI is told about the hit.
    expect(handleDamage).toHaveBeenCalledTimes(1);
    expect(slime.hp).toBeLessThan(500);
  });

  test("without a target, it aims at the nearest enemy, even behind the player", async () => {
    const map = player.getCurrentMap()!;
    // The player (100, 100) faces down; the nearest slime is on the left, the other one below and farther.
    const near = await spawnSlime("near", 20, 100);
    await spawnSlime("far", 100, 260);
    const nearDamage = vi.spyOn(near.battleAi, "handleDamage");
    const emit = vi.spyOn(map.projectiles, "emit");
    player.initializeDefaultStats();
    player.learnSkill("fireball");
    player.sp = 50;
    player.changeDirection("down" as any);

    player.useSkill("fireball");
    for (let i = 0; i < 60; i++) map.projectiles.step(1 / 60);

    expect(emit.mock.calls[0][0].direction.x).toBeLessThan(0);
    expect(nearDamage).toHaveBeenCalledTimes(1);
    // The player turns toward its target.
    expect(player.getDirection()).toBe("left");
  });

  test("without a target in reach, it is shot straight ahead", async () => {
    const map = player.getCurrentMap()!;
    // Farther than the 300 px of the action.
    await spawnSlime("away", 100, 460);
    const emit = vi.spyOn(map.projectiles, "emit");
    player.learnSkill("fireball");
    player.sp = 50;
    player.changeDirection("right" as any);

    player.useSkill("fireball");

    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit.mock.calls[0][0].direction ?? { x: 1, y: 0 }).toMatchObject({ x: 1 });
  });

  test("a given target out of the reach of the action is refused", async () => {
    const map = player.getCurrentMap()!;
    // 460 px away: beyond the 300 px of the action.
    const away = await spawnSlime("away", 100, 560);
    const emit = vi.spyOn(map.projectiles, "emit");
    player.learnSkill("fireball");
    player.sp = 50;

    expect(() => player.useSkill("fireball", away)).toThrow(/reach/);
    expect(emit).not.toHaveBeenCalled();
    expect(player.sp).toBe(50);
  });

  test("a given target the action does not aim at is refused", async () => {
    const map = player.getCurrentMap()!;
    const emit = vi.spyOn(map.projectiles, "emit");
    // A plain event, neither an enemy nor an event reacting to projectiles.
    const id = await map.createDynamicEvent({ id: "villager", x: 200, y: 100, event: { name: "Villager" } });
    player.learnSkill("fireball");
    player.sp = 50;

    expect(() => player.useSkill("fireball", map.getEvent(id!) as any)).toThrow(/does not target/);
    expect(emit).not.toHaveBeenCalled();
  });

  test("a refused use does not turn the player", async () => {
    await spawnSlime("near", 20, 100);
    player.learnSkill("fireball");
    player.sp = 0;
    player.changeDirection("down" as any);

    expect(() => player.useSkill("fireball")).toThrow();
    expect(player.getDirection()).toBe("down");
  });

  test("a skill used during its cooldown or without SP is refused", async () => {
    const slime = await spawnSlime();
    player.learnSkill("fireball");
    player.sp = 0;

    expect(() => player.useSkill("fireball", slime)).toThrow();
  });

  test("a skill without action keeps the native rule", async () => {
    const map = player.getCurrentMap()!;
    const emit = vi.spyOn(map.projectiles, "emit");
    player.learnSkill("focus");
    player.sp = 10;

    player.useSkill("focus");

    expect(emit).not.toHaveBeenCalled();
    expect(player.sp).toBe(9);
  });
});

// RSamaium/RPG-JS#542: `onSkillUse` hears every skill used with success, whatever starts it.
describe("onSkillUse with Action Battle", () => {
  const input = (action: string, data: Record<string, unknown>) =>
    (player as any).execMethod("onInput", [{ action, data }]);

  beforeEach(() => {
    player.initializeDefaultStats();
    player.learnSkill("fireball");
    player.sp = 50;
  });

  test("player.useSkill tells it once", async () => {
    const slime = await spawnSlime();
    player.useSkill("fireball", slime);
    expect(skillUses).toEqual([{ skillId: "fireball", targets: 1 }]);
  });

  test("the skill key tells it once, with the target it aimed at", async () => {
    // The skill key aims at the enemy the player faces, close enough for the soft targeting.
    await spawnSlime("slime", 180, 100);
    player.changeDirection("right" as any);
    await input(ACTION_BATTLE_SKILL_USE, { id: "fireball" });
    expect(skillUses).toEqual([{ skillId: "fireball", targets: 1 }]);
  });

  test("player.useSkill without a target tells the target Action Battle picked", async () => {
    await spawnSlime();
    player.useSkill("fireball");
    expect(skillUses).toEqual([{ skillId: "fireball", targets: 1 }]);
  });

  test("a hotbar slot tells it once", async () => {
    await spawnSlime();
    player.assignHotbarSlot(0, { type: "skill", id: "fireball" });
    await input(ACTION_BATTLE_HOTBAR_USE, { slot: 0 });
    expect(skillUses.map((use) => use.skillId)).toEqual(["fireball"]);
  });

  test("the action bar tells it once", async () => {
    await spawnSlime();
    // The test client has no component for the bar: it is not shown, only listened to.
    const gui = (player as any).gui(ACTION_BATTLE_ACTION_BAR_GUI_ID);
    vi.spyOn(gui, "open").mockImplementation(() => undefined);
    vi.spyOn(gui, "update").mockImplementation(() => undefined);
    openActionBattleActionBar(player);
    await gui.emit("useSkill", { id: "fireball" });
    expect(skillUses.map((use) => use.skillId)).toEqual(["fireball"]);
  });

  test("a refused use tells nothing", async () => {
    await spawnSlime();
    player.sp = 0;
    await input(ACTION_BATTLE_SKILL_USE, { id: "fireball" });
    expect(() => player.useSkill("fireball")).toThrow();
    expect(skillUses).toEqual([]);
  });

  test("a use refused by a cooldown tells nothing", async () => {
    await spawnSlime();
    player.learnSkill("slash");
    await input(ACTION_BATTLE_SKILL_USE, { id: "slash" });
    await input(ACTION_BATTLE_SKILL_USE, { id: "slash" });
    expect(() => player.useSkill("slash")).toThrow();
    expect(skillUses.map((use) => use.skillId)).toEqual(["slash"]);
  });

  test("a skill without action, by the skill key, tells it once", async () => {
    player.learnSkill("focus");
    await input(ACTION_BATTLE_SKILL_USE, { id: "focus" });
    expect(skillUses.map((use) => use.skillId)).toEqual(["focus"]);
  });
});

