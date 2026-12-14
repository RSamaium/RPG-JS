import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { testing, type TestingFixture } from "@rpgjs/testing";
import { createModule, defineModule, Direction } from "@rpgjs/common";
import { RpgPlayer, RpgServer } from "../src";
import { normalizeServerMovementInput } from "../src/rooms/map-input";

// Issue #543: a diagonal move (`diagonalMovement` of the client) is a move input with a vector.
const serverModule = defineModule<RpgServer>({
  maps: [{ id: "diagonal-map", file: "" }],
  player: {
    async onConnected(player) {
      await player.changeMap("diagonal-map", { x: 200, y: 200 });
    },
  },
});

let fixture: TestingFixture;
let serverMap: any;

beforeEach(async () => {
  fixture = await testing(createModule("DiagonalMovement", [{ server: serverModule }]));
});

afterEach(async () => {
  await fixture.clear();
});

const join = async (): Promise<RpgPlayer> => {
  const client = await fixture.createClient();
  const player = await client.waitForMapChange("diagonal-map");
  serverMap = player.getCurrentMap() as any;
  return player;
};

describe("diagonal movement", () => {
  test("normalizes the vector of a move input and keeps the 4-way facing", () => {
    const diagonal = normalizeServerMovementInput({ type: "move", direction: Direction.Left, vector: { x: -10, y: -10 } }) as any;
    expect(diagonal).toMatchObject({ type: "move", direction: Direction.Left });
    expect(diagonal.vector.x).toBeCloseTo(-Math.SQRT1_2);
    expect(diagonal.vector.y).toBeCloseTo(-Math.SQRT1_2);
    // a vector that is not a direction falls back to the 4-way move
    expect(normalizeServerMovementInput({ type: "move", direction: Direction.Up, vector: { x: 0, y: 0 } })).toBe(Direction.Up);
    expect(normalizeServerMovementInput({ type: "move", direction: Direction.Up, vector: { x: "a", y: 1 } })).toBe(Direction.Up);
    expect(normalizeServerMovementInput({ type: "move", direction: Direction.Up })).toBe(Direction.Up);
  });

  test("moves on both axes at the speed of a straight move, facing the given direction", async () => {
    const player = await join();
    const now = Date.now();
    const velocity = () => {
      const { x, y } = serverMap.physic.getEntityByUUID(player.id).velocity;
      return { x, y };
    };

    // a straight move first: the reference speed
    await serverMap.onInput(player, { input: Direction.Right, frame: 1, tick: 0, timestamp: now });
    await serverMap.nextTickAsync();
    const straight = velocity();

    // a vector longer than 1 is not faster
    await serverMap.onInput(player, {
      input: { type: "move", direction: Direction.Left, vector: { x: -5, y: -5 } },
      frame: 2,
      tick: 1,
      timestamp: now + 1000,
    });
    const start = { x: player.x(), y: player.y() };
    await serverMap.nextTickAsync();
    const diagonal = velocity();

    expect(straight.x).toBeGreaterThan(0);
    expect(straight.y).toBe(0);
    expect(diagonal.x).toBeLessThan(0);
    expect(diagonal.x).toBeCloseTo(diagonal.y, 6);
    expect(Math.hypot(diagonal.x, diagonal.y)).toBeCloseTo(straight.x, 6);
    // the player moved up and left, and faces left
    expect(player.x()).toBeLessThan(start.x);
    expect(player.y()).toBeLessThan(start.y);
    expect(player.direction()).toBe(Direction.Left);
  });
});
