import { describe, expect, it } from "vitest";
import { Direction } from "@rpgjs/common";
import { combineHeldDirections } from "./movementInput";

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
