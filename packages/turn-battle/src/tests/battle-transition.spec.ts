import { describe, expect, test } from "vitest";
import { battleTransition } from "../client/battle-transition";

describe("the transition of a battle", () => {
  const defaults = { transition: { enter: "shatter", exit: "fade" } } as const;

  test("the battle wins over the default of the client, one way at a time", () => {
    const boss = { transition: { enter: { id: "swirl", duration: 900 } } };
    expect(battleTransition(boss, defaults, "enter")).toEqual({ id: "swirl", duration: 900 });
    expect(battleTransition(boss, defaults, "exit")).toBe("fade");
  });

  test("none keeps the fade of the battle, even with a default", () => {
    expect(battleTransition({ transition: { enter: "none", exit: { id: "none" } } }, defaults, "enter")).toBeUndefined();
    expect(battleTransition({ transition: { exit: { id: "none" } } }, defaults, "exit")).toBeUndefined();
    expect(battleTransition({}, {}, "enter")).toBeUndefined();
  });
});
