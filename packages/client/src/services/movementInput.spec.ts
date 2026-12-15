import { describe, expect, it } from "vitest";
import { Direction } from "@rpgjs/common";
import {
  combineHeldDirections,
  directionKeysOnTwoAxes,
  trackDirectionKey,
} from "./movementInput";

// Issue #543: the `diagonalMovement` option combines the held directions into one move.
describe("combineHeldDirections", () => {
  const SQRT1_2 = Math.SQRT1_2;

  it("keeps a plain direction for one key held", () => {
    expect(combineHeldDirections([Direction.Up], Direction.Up)).toBe(Direction.Up);
    expect(combineHeldDirections([], Direction.Left)).toBe(Direction.Left);
  });

  it("makes a normalized diagonal for two axes, facing the key pressed last", () => {
    const upThenLeft = combineHeldDirections([Direction.Up, Direction.Left], Direction.Up) as any;
    expect(upThenLeft.type).toBe("move");
    expect(upThenLeft.direction).toBe(Direction.Left);
    expect(upThenLeft.vector.x).toBeCloseTo(-SQRT1_2);
    expect(upThenLeft.vector.y).toBeCloseTo(-SQRT1_2);
    expect(Math.hypot(upThenLeft.vector.x, upThenLeft.vector.y)).toBeCloseTo(1);

    const rightThenDown = combineHeldDirections([Direction.Right, Direction.Down], Direction.Right) as any;
    expect(rightThenDown.direction).toBe(Direction.Down);
    expect(rightThenDown.vector.x).toBeCloseTo(SQRT1_2);
    expect(rightThenDown.vector.y).toBeCloseTo(SQRT1_2);
  });

  it("cancels opposite keys and keeps the other axis", () => {
    expect(combineHeldDirections([Direction.Left, Direction.Right], Direction.Left)).toBe(Direction.Left);
    expect(combineHeldDirections([Direction.Left, Direction.Right, Direction.Up], Direction.Left)).toBe(Direction.Up);
  });

  it("adds the key sending the input when it is not in the held list yet", () => {
    const move = combineHeldDirections([Direction.Down], Direction.Right) as any;
    expect(move.direction).toBe(Direction.Right);
    expect(move.vector.x).toBeCloseTo(SQRT1_2);
    expect(move.vector.y).toBeCloseTo(SQRT1_2);
  });
});

// The keys held, tracked from the native events as `character.ce` does, and one frame of the game: the keyboard
// directive calls the `keyDown` of the controls it applies, then the tick runs.
describe("two direction keys held", () => {
  const key = (type: "keydown" | "keyup", code: string, keyName: string) => ({ type, code, key: keyName, keyCode: 0 });
  const W = Direction.Up;
  const D = Direction.Right;

  const frame = (keys: Map<string, Direction>, directiveSends: Direction[], diagonalMovement: boolean) => {
    const inputs: unknown[] = [];
    const send = (direction: Direction) => {
      const held = Array.from(new Set(keys.values()));
      inputs.push(diagonalMovement ? combineHeldDirections(held, direction) : direction);
    };
    // A control `keyDown` (character.ce `processControlDirection`)
    for (const direction of directiveSends) {
      if (!directionKeysOnTwoAxes(keys)) send(direction);
    }
    // The tick (character.ce `processHeldKeyboardDiagonal`)
    const held = directionKeysOnTwoAxes(keys);
    if (held) send(held[held.length - 1]);
    return inputs;
  };

  it("sends one move per frame with letter keys, toward the key pressed last (option off)", () => {
    const keys = new Map<string, Direction>();
    trackDirectionKey(keys, key("keydown", "KeyD", "d"), D);
    trackDirectionKey(keys, key("keydown", "KeyW", "w"), W);
    // With letter bindings, the CanvasEngine directive applies every key held: up, then right
    for (let i = 0; i < 5; i++) {
      expect(frame(keys, [W, D], false)).toEqual([W]);
    }
  });

  it("sends one diagonal per frame with letter keys (option on)", () => {
    const keys = new Map<string, Direction>();
    trackDirectionKey(keys, key("keydown", "KeyD", "d"), D);
    trackDirectionKey(keys, key("keydown", "KeyW", "w"), W);
    const inputs = frame(keys, [W, D], true) as any[];
    expect(inputs).toHaveLength(1);
    expect(inputs[0].direction).toBe(W);
    expect(inputs[0].vector.x).toBeCloseTo(Math.SQRT1_2);
    expect(inputs[0].vector.y).toBeCloseTo(-Math.SQRT1_2);
  });

  it("sends the diagonal from the tick with arrow keys, where the directive sends nothing", () => {
    const keys = new Map<string, Direction>();
    trackDirectionKey(keys, key("keydown", "ArrowDown", "ArrowDown"), Direction.Down);
    trackDirectionKey(keys, key("keydown", "ArrowRight", "ArrowRight"), Direction.Right);
    expect(frame(keys, [], false)).toEqual([Direction.Right]);
  });

  it("lets the controls send a single key, with no move from the tick", () => {
    const keys = new Map<string, Direction>();
    trackDirectionKey(keys, key("keydown", "KeyD", "d"), D);
    expect(frame(keys, [D], false)).toEqual([D]);
  });

  it("releases a key whose release comes with Shift held", () => {
    const keys = new Map<string, Direction>();
    trackDirectionKey(keys, key("keydown", "KeyW", "w"), W);
    // Shift (the default dash) pressed, then W released: the key name is now "W"
    trackDirectionKey(keys, key("keyup", "KeyW", "W"), W);
    trackDirectionKey(keys, key("keydown", "KeyD", "d"), D);
    expect(directionKeysOnTwoAxes(keys)).toBeNull();
    expect(frame(keys, [D], true)).toEqual([D]);
  });

  it("does not see two axes for opposite keys", () => {
    const keys = new Map<string, Direction>();
    trackDirectionKey(keys, key("keydown", "KeyA", "a"), Direction.Left);
    trackDirectionKey(keys, key("keydown", "KeyD", "d"), Direction.Right);
    expect(directionKeysOnTwoAxes(keys)).toBeNull();
  });
});
