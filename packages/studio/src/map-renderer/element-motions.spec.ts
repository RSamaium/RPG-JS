import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  moveElements,
  prefersReducedMotion,
  readElementMotionScene,
  registerElementMotions,
  resetElementMotions,
  type ElementMotionContext,
  type MovingElementView,
} from "./element-motions";

const VIEW = { x: 0, y: 0, width: 400, height: 300 };
const CONTEXT: ElementMotionContext = { seconds: 2, elapsed: 0.016, wind: { direction: 1, strength: 0.5 }, walkers: [] };

const createView = (motion: string, x = 100, y = 100): MovingElementView & { pose(): number[] } => {
  const part = () => {
    const scale = { x: 1, y: 1, set: (sx: number, sy: number) => { scale.x = sx; scale.y = sy; } };
    return { skew: { x: 0 }, scale };
  };
  const parts = [part(), part()];
  return {
    element: { id: "grass", motion, x, y, width: 40, height: 30, data: { stiffness: 2 } },
    parts,
    pose: () => parts.flatMap(({ skew, scale }) => [skew.x, scale.x, scale.y]),
  };
};
const REST = [0, 1, 1, 0, 1, 1];

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  resetElementMotions();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("element motions", () => {
  it("give their pose to every part of the element, with what the frame knows", () => {
    const wind = vi.fn(() => ({ skewX: 0.2, scaleY: 0.9 }));
    registerElementMotions({ wind });
    const view = createView("wind");
    moveElements([view], VIEW, CONTEXT);
    expect(wind).toHaveBeenCalledWith(view.element, CONTEXT);
    expect(view.pose()).toEqual([0.2, 1, 0.9, 0.2, 1, 0.9]);
  });

  it("only run for the elements in view, even when only their top or their side shows", () => {
    const wind = vi.fn();
    registerElementMotions({ wind });
    const inView = [createView("wind", 410, 100), createView("wind", 100, 320)];
    const away = [createView("wind", 900, 100), createView("wind", 100, 900), createView("wind", 100, -10), createView("wind", -300, 100)];
    moveElements([...inView, ...away], VIEW, CONTEXT);
    expect((wind.mock.calls as any[]).map(([element]) => element)).toEqual(inView.map(({ element }) => element));
  });

  it("put the elements back at rest when there is no motion any more", () => {
    registerElementMotions({ wind: () => ({ skewX: 0.2 }) });
    const view = createView("wind");
    moveElements([view], VIEW, CONTEXT);
    moveElements([view], null, null);
    expect(view.pose()).toEqual(REST);
  });

  it("leave the element at rest and warn once when they are unknown, fail or give no number", () => {
    registerElementMotions({
      broken: () => { throw new Error("boom"); },
      nan: () => ({ skewX: Number.NaN }),
      still: () => undefined,
    });
    for (const [name, warnings] of [["unknown", 1], ["broken", 1], ["nan", 1], ["still", 0]] as const) {
      vi.mocked(console.warn).mockClear();
      const view = createView(name);
      moveElements([view, createView(name)], VIEW, CONTEXT);
      moveElements([view], VIEW, CONTEXT);
      expect(view.pose(), name).toEqual(REST);
      expect(console.warn, name).toHaveBeenCalledTimes(warnings);
    }
  });

  it("refuse what is not a function", () => {
    expect(() => registerElementMotions({ wind: {} as any })).toThrow(TypeError);
  });

  it("follow the reduced motion setting, and run where there is none", () => {
    vi.stubGlobal("matchMedia", undefined);
    expect(prefersReducedMotion()).toBe(false);
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(prefers-reduced-motion: reduce)" }));
    expect(prefersReducedMotion()).toBe(true);
  });
});

describe("the scene given to the element motions", () => {
  const character = (x: number, y: number) => ({ x: () => x, y: () => y, hitbox: () => ({ w: 32, h: 16 }) });
  const sceneMap = {
    weather: () => ({ effect: "rain", params: { windDirection: -1, windStrength: 0.7 } }),
    players: () => ({ hero: character(184, 84), far: character(5000, 84) }),
    events: () => ({ npc: character(84, 84) }),
  };

  const presetOf = (name: string) => (name === "sandstorm" ? { windDirection: 1, windStrength: 0.9 } : undefined);

  it("has the wind of a weather preset, with what the weather changes of it", () => {
    const windOf = (weather: unknown) => readElementMotionScene({ weather: () => weather }, VIEW, 1, false, presetOf).wind;
    expect(windOf({ preset: "sandstorm" })).toEqual({ direction: 1, strength: 0.9 });
    expect(windOf({ preset: "sandstorm", params: { windStrength: 0.2 } })).toEqual({ direction: 1, strength: 0.2 });
    expect(windOf({ preset: "unknown" })).toEqual({ direction: 0, strength: 0 });
  });

  it("has the wind of the weather, and the feet of the characters near the view in map pixels", () => {
    expect(readElementMotionScene(sceneMap, VIEW, 2, false, presetOf)).toEqual({
      wind: { direction: -1, strength: 0.7 },
      walkers: [{ id: "hero", type: "player", x: 100, y: 50 }, { id: "npc", type: "event", x: 50, y: 50 }],
    });
  });

  it("leaves out the events that are not drawn, and has no wind and nobody in a map view without a scene", () => {
    expect(readElementMotionScene(sceneMap, VIEW, 1, true, presetOf).walkers.map(({ id }) => id)).toEqual(["hero"]);
    expect(readElementMotionScene(undefined, VIEW, 1, false, presetOf)).toEqual({ wind: { direction: 0, strength: 0 }, walkers: [] });
  });
});
