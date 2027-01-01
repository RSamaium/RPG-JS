import { describe, expect, test } from "vitest";
import { slashBody, slashShapes } from "./slash";

const blow = (direction: string, progress: number) =>
  slashShapes({ direction, progress, x: 100, y: 100, radius: 50, color: 0xfff3b0, accentColor: 0xffffff });
const middle = (points: number[]) => {
  const mean = (axis: number) => points.filter((_, index) => index % 2 === axis).reduce((sum, value) => sum + value, 0) / (points.length / 2);
  return { x: mean(0), y: mean(1) };
};

describe("the slash of a blow on the map", () => {
  test.each([
    ["left", -1, 0],
    ["right", 1, 0],
    ["up", 0, -1],
    ["down", 0, 1],
  ])("is in front of a hero who looks %s", (direction, dx, dy) => {
    const { x, y } = middle(blow(direction, 0.4)[0]!.points);
    if (dx) expect((x - 100) * dx).toBeGreaterThan(15);
    if (dy) expect((y - 100) * dy).toBeGreaterThan(15);
  });

  test("sweeps from above when seen from the side, on both sides alike", () => {
    expect(middle(blow("right", 0.08)[0]!.points).y).toBeLessThan(middle(blow("right", 0.9)[0]!.points).y);
    const left = middle(blow("left", 0.4)[0]!.points);
    const right = middle(blow("right", 0.4)[0]!.points);
    expect(left.x - 100).toBeCloseTo(100 - right.x);
    expect(left.y).toBeCloseTo(right.y);
  });

  test("is pointed at both ends, and stays within the reach of the blade", () => {
    const [, blade] = blow("down", 0.4);
    const { points } = blade!;
    // The first and the last points of the outer edge meet those of the inner one
    expect(points.slice(0, 2)).toEqual([expect.closeTo(points.at(-2)!), expect.closeTo(points.at(-1)!)]);
    for (let index = 0; index < points.length; index += 2) {
      expect(Math.hypot(points[index]! - 100, points[index + 1]! - 100)).toBeLessThanOrEqual(50.001);
    }
  });

  test("fades, then nothing is left", () => {
    expect(blow("down", 0.95)[1]!.alpha).toBeLessThan(blow("down", 0.4)[1]!.alpha);
    expect(blow("down", 1)).toEqual([]);
    expect(blow("down", 0)).toEqual([]);
  });
});

describe("the reach of the blade", () => {
  const hitbox = { w: 32, h: 32 };

  test("follows the height of the picture", () => {
    const small = slashBody(hitbox, { top: -32, bottom: 32 });
    const tall = slashBody(hitbox, { top: -80, bottom: 32 });
    expect(tall.radius).toBeGreaterThan(small.radius);
    expect(tall.y).toBeLessThan(small.y);
  });

  test("does not count the empty margin around the body", () => {
    const cropped = slashBody(hitbox, { top: -48, bottom: 32 });
    const withMargin = slashBody(hitbox, { top: -68, bottom: 52 });
    expect(withMargin).toEqual(cropped);
  });

  test("never goes past the zone that the blow hits", () => {
    const tall = { top: -78, bottom: 32 };
    expect(slashBody(hitbox, tall).radius).toBeCloseTo(66);
    expect(slashBody(hitbox, tall, 48)).toEqual({ ...slashBody(hitbox, tall), radius: 48 });
    expect(slashBody(hitbox, null, 20).radius).toBe(20);
    // A longer zone does not stretch the blade, and one inside the body does not hide it
    expect(slashBody(hitbox, tall, 200).radius).toBeCloseTo(66);
    expect(slashBody(hitbox, tall, 4).radius).toBe(16);
  });

  test("falls back on the hitbox without a picture", () => {
    expect(slashBody(hitbox)).toEqual({ x: 16, y: 16, radius: 32 * 1.3 });
    expect(slashBody(hitbox, { top: Number.NaN, bottom: Number.NaN }).radius).toBeCloseTo(32 * 1.3);
  });
});
