import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { testing, type TestingFixture } from "@rpgjs/testing";
import { createModule, defineModule, Direction } from "@rpgjs/common";
import { RpgPlayer, RpgServer } from "../src";

// Issue #589: the body kept the speed of its creation as its highest velocity.
const serverModule = defineModule<RpgServer>({
  maps: [{ id: "speed-map", file: "" }],
  player: {
    async onConnected(player) {
      await player.changeMap("speed-map", { x: 200, y: 200 });
    },
  },
});

let fixture: TestingFixture;
let player: RpgPlayer;
let map: any;

beforeEach(async () => {
  fixture = await testing(createModule("PlayerSpeed", [{ server: serverModule }]));
  const client = await fixture.createClient();
  player = await client.waitForMapChange("speed-map");
  map = player.getCurrentMap() as any;
});

afterEach(async () => {
  await fixture.clear();
});

/** Pixels covered in one step of the physics. */
const step = async (): Promise<number> => {
  const before = map.getBodyPosition(player.id).x;
  await map.movePlayer(player, Direction.Right);
  await map.nextTickAsync();
  return map.getBodyPosition(player.id).x - before;
};

describe("speed of a player already on the map", () => {
  test.each([5, 6, 8, 16])("moves in proportion to its speed (%i)", async (speed) => {
    const reference = await step();
    player.speed = speed;
    expect(await step()).toBeCloseTo((reference * speed) / 4, 3);
  });

  test("comes back to its first speed", async () => {
    const reference = await step();
    player.speed = 10;
    await step();
    player.speed = 4;
    expect(await step()).toBeCloseTo(reference, 3);
    expect(map.getBody(player.id).maxLinearVelocity).toBe(200);
  });

  test("a slow player walks slowly, and a knockback pushes it as before", async () => {
    const reference = await step();
    player.speed = 2;
    expect(await step()).toBeCloseTo(reference / 2, 3);
    expect(map.getBody(player.id).maxLinearVelocity).toBe(200);
  });
});
