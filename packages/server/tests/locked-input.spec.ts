import { Direction } from "@rpgjs/common";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { MapInputProcessor } from "../src/rooms/map-input-processor";

type ProcessorHost = ConstructorParameters<typeof MapInputProcessor>[0];

const setup = () => {
  const player: any = {
    id: "hero",
    canMove: true,
    isConnected: () => true,
    knockbackActive: () => false,
    serverMovementActive: () => false,
    pendingInputs: [],
    lastProcessedInputTs: 0,
    lastProcessedClientInputTs: 0,
  };
  const moves: Direction[] = [];
  const host = {
    getPlayer: () => player,
    getPlayers: () => [player],
    getTick: () => 1,
    getBodyPosition: () => ({ x: 0, y: 0 }),
    movePlayer: vi.fn(async (_player: unknown, direction: Direction) => { moves.push(direction); }),
    dashBody: vi.fn(),
    stopMovement: vi.fn(),
  };
  const processor = new MapInputProcessor(host as unknown as ProcessorHost);
  const receive = (frame: number) => player.pendingInputs.push({
    input: Direction.Right, frame, timestamp: Date.now(), receivedAt: Date.now(),
  });
  return { player, moves, host, processor, receive };
};

describe("moves received while the player cannot move", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(10_000); });
  afterEach(() => { vi.useRealTimers(); });

  test("wait for the end of a short lock", async () => {
    const { player, moves, host, processor, receive } = setup();
    player.canMove = false;
    receive(1);
    receive(2);
    await processor.process(player);
    expect(moves).toEqual([]);
    expect(host.stopMovement).toHaveBeenCalled();

    vi.advanceTimersByTime(60);
    player.canMove = true;
    await processor.process(player);
    vi.advanceTimersByTime(17);
    await processor.process(player);
    expect(moves).toEqual([Direction.Right, Direction.Right]);
    expect(player.pendingInputs).toEqual([]);
  });

  test("are forgotten after a longer one, such as a dialog", async () => {
    const { player, moves, processor, receive } = setup();
    player.canMove = false;
    receive(1);
    await processor.process(player);
    vi.advanceTimersByTime(400);
    await processor.process(player);
    player.canMove = true;
    await processor.process(player);
    expect(moves).toEqual([]);
  });
});
