import { describe, expect, test } from "vitest";
import { arcLayout } from "./arc";

const main = { width: 68, height: 68 };
const names = ["dash", "heavy", "guard", "ranged", "back"];
const items = (count: number) => names.slice(0, count).map((name) => ({ name, width: 62, height: 62 }));

describe("arc of the mobile buttons", () => {
  test.each([1, 2, 3, 4, 5])("keeps %i buttons apart around the main one", (count) => {
    const { places, width, height } = arcLayout(main, items(count), { gap: 14 });
    const circles = Object.entries(places).map(([name, { left, top }]) => {
      const size = name === "action" ? 68 : 62;
      expect(left).toBeGreaterThanOrEqual(0);
      expect(top).toBeGreaterThanOrEqual(0);
      expect(left + size).toBeLessThanOrEqual(width + 1);
      expect(top + size).toBeLessThanOrEqual(height + 1);
      return { x: left + size / 2, y: top + size / 2, radius: size / 2 };
    });
    circles.forEach((a, index) => circles.slice(index + 1).forEach((b) => {
      expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(a.radius + b.radius);
    }));
  });

  test("leaves room for the joystick on a phone of 360 pixels", () => {
    expect(arcLayout(main, items(4), { gap: 14 }).width).toBeLessThan(200);
  });

  test("is mirrored for the left corner", () => {
    const right = arcLayout(main, items(4));
    const left = arcLayout(main, items(4), { mirrored: true });
    expect(left.width).toBe(right.width);
    expect(right.places.action.left).toBeGreaterThan(right.places.dash.left);
    expect(left.places.action.left).toBeLessThan(left.places.dash.left);
  });
});
