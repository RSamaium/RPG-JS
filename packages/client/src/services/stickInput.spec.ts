import { Direction } from "@rpgjs/common";
import { describe, expect, it } from "vitest";
import { resolveStickDirections } from "./stickInput";

const { Up, Down, Left, Right } = Direction;
const at = (degrees: number, length = 1): [number, number] => [
  Math.cos((degrees * Math.PI) / 180) * length,
  Math.sin((degrees * Math.PI) / 180) * length,
];

describe("directions of the gamepad stick", () => {
  it("combines the two axes in the corners", () => {
    expect(resolveStickDirections(0.7, 0.7, true).sort()).toEqual([Down, Right].sort());
    expect(resolveStickDirections(-0.7, -0.7, true).sort()).toEqual([Up, Left].sort());
    expect(resolveStickDirections(...at(60), true)).toEqual([Down, Right]);
  });

  it("goes straight when the stick is almost on an axis", () => {
    expect(resolveStickDirections(...at(15), true)).toEqual([Right]);
    expect(resolveStickDirections(...at(-80), true)).toEqual([Up]);
  });

  it("moves in every direction without diagonals, at any angle", () => {
    for (let angle = 0; angle < 360; angle += 5) {
      expect(resolveStickDirections(...at(angle, 0.9), false)).toHaveLength(1);
    }
  });

  it("ignores a stick at rest, that is never exactly at zero", () => {
    expect(resolveStickDirections(0.12, -0.2, true)).toEqual([]);
    expect(resolveStickDirections(NaN, 0, true)).toEqual([]);
  });

  it("does not switch at every frame when the stick trembles at a limit", () => {
    expect(resolveStickDirections(0.35, 0, true)).toEqual([]);
    expect(resolveStickDirections(0.35, 0, true, [Right])).toEqual([Right]);
    // 23 degrees: straight from a straight line, still diagonal from a diagonal
    expect(resolveStickDirections(...at(23), true, [Right])).toEqual([Right]);
    expect(resolveStickDirections(...at(23), true, [Right, Down])).toEqual([Right, Down]);
    expect(resolveStickDirections(0.68, 0.72, false, [Right])).toEqual([Right]);
    expect(resolveStickDirections(0.72, 0.68, false, [Down])).toEqual([Down]);
  });
});
