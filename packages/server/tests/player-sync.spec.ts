import { describe, expect, test } from "vitest";
import { Direction } from "@rpgjs/common";
import { RpgPlayer } from "../src";

describe("player synchronized properties", () => {
  test("uses the configured default value on first registration", () => {
    const player = new RpgPlayer() as RpgPlayer & {
      selectedActorId: (() => string | null) & { set(value: string | null): void };
    };

    player.setSync({
      selectedActorId: {
        $default: "hero",
        $syncWithClient: false,
        $permanent: true,
      },
    });

    expect(player.selectedActorId()).toBe("hero");
  });

  test("preserves an existing permanent value when the schema is reapplied", () => {
    const player = new RpgPlayer() as RpgPlayer & {
      selectedActorId: (() => string | null) & { set(value: string | null): void };
    };
    const schema = {
      selectedActorId: {
        $default: null,
        $syncWithClient: false,
        $permanent: true,
      },
    } as const;

    player.setSync(schema);
    player.selectedActorId.set("luna");
    const property = player.selectedActorId;

    player.setSync(schema);

    expect(player.selectedActorId).toBe(property);
    expect(player.selectedActorId()).toBe("luna");
    expect(player.snapshot().selectedActorId).toBe("luna");
  });
});

describe("player teleport", () => {
  test("moves the acknowledged position too, so that the client follows", async () => {
    const player = new RpgPlayer();
    player.map = {} as NonNullable<typeof player.map>;
    player._lastFramePositions = { frame: 62, serverTick: 497, position: { x: 891, y: 1550, direction: Direction.Right } };

    await player.teleport({ x: 853.4, y: 1512 });

    expect(player._lastFramePositions).toEqual({
      frame: 62, serverTick: 497, position: { x: 853, y: 1512, direction: Direction.Right },
    });
  });
});
