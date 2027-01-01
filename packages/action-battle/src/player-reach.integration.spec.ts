import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { testing, type TestingFixture } from "@rpgjs/testing";
import { Control, createModule, defineModule } from "@rpgjs/common";
import type { RpgEvent, RpgPlayer } from "@rpgjs/server";
import { createActionBattleServer } from "./server";
import { createActionEnemy } from "./enemies/factory";

const battle = createActionBattleServer();
let fixture: TestingFixture;
let player: RpgPlayer;

beforeEach(async () => {
  const server = defineModule({
    maps: [{ id: "arena", file: "", width: 800, height: 800 }],
    player: {
      async onConnected(p: RpgPlayer) {
        await p.changeMap("arena", { x: 400, y: 400 });
      },
    },
  });
  fixture = await testing(createModule("PlayerReachTest", [
    { server, client: defineModule({}) },
    { server: battle, client: defineModule({}) },
  ]));
  player = await (await fixture.createClient()).waitForMapChange("arena");
});

afterEach(async () => {
  await fixture.clear();
});

const sides = { right: [1, 0], left: [-1, 0], down: [0, 1], up: [0, -1] } as const;

/** Whether a blow hits an enemy at `gap` pixels from the edge of the player's body. */
const hits = async (direction: keyof typeof sides, gap: number) => {
  const map = player.getCurrentMap()!;
  const [dx, dy] = sides[direction];
  const id = await map.createDynamicEvent({
    id: "enemy",
    x: 400 + dx * (32 + gap),
    y: 400 + dy * (32 + gap),
    event: {
      onInit(this: RpgEvent) {
        createActionEnemy(this, { stats: { maxHp: 500, pdef: 0 } });
      },
    },
  });
  const handleDamage = vi.spyOn((map.getEvent(id!) as any).battleAi, "handleDamage");
  await player.teleport({ x: 400, y: 400 });
  player.changeDirection(direction as any);
  (battle as any).player.onInput(player, { action: Control.Action, data: { direction } });
  await new Promise((resolve) => setTimeout(resolve, 200));
  return handleDamage.mock.calls.length > 0;
};

describe.each(["right", "left", "down", "up"] as const)("a blow to the %s", (direction) => {
  test("hits an enemy 28 pixels away", async () => {
    expect(await hits(direction, 28)).toBe(true);
  });

  test("does not hit an enemy 36 pixels away", async () => {
    expect(await hits(direction, 36)).toBe(false);
  });
});
