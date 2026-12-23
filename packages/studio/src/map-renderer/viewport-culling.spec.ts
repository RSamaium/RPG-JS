import { describe, expect, it } from "vitest";
import { getStartViewportBounds } from "./viewport-culling";

const view = { x: 0, y: 0, width: 800, height: 600 };
const map = { width: 4000, height: 3000 };
const engine = (x: number, y: number, target: string | null = null) => ({
  cameraFollowTargetId: () => target,
  sceneMap: { getCurrentPlayer: () => ({ x: () => x, y: () => y }) },
});

describe("getStartViewportBounds", () => {
  it("is around the hero before the camera reaches them", () => {
    expect(getStartViewportBounds(engine(2000, 1500), view, map)).toEqual({ x: 1600, y: 1200, width: 800, height: 600 });
  });

  it("stays in the map, as the camera does", () => {
    expect(getStartViewportBounds(engine(50, 2990), view, map)).toEqual({ x: 0, y: 2400, width: 800, height: 600 });
    expect(getStartViewportBounds(engine(300, 200), view, { width: 500, height: 400 })).toEqual(view);
  });

  it("is not known while the position of the hero is not received", () => {
    expect(getStartViewportBounds(engine(0, 0), view, map)).toBeNull();
  });

  it("is what the camera shows when it does not follow the hero", () => {
    expect(getStartViewportBounds({ sceneMap: undefined }, view, map)).toBe(view);
    expect(getStartViewportBounds(engine(2000, 1500, "event-1"), view, map)).toBe(view);
    expect(getStartViewportBounds(engine(2000, 1500), view, { ...map, scale: 2 })).toBe(view);
    expect(getStartViewportBounds(engine(2000, 1500), null, map)).toBeNull();
  });
});
