import { describe, expect, it } from "vitest";
// Vite exposes component source through its raw import during tests.
import drawMapV2Source from "./draw-map-v2.ce?raw";

describe("Studio v2 ground-shadow layer", () => {
  it("mounts extracted shadows below the event layer and keeps normal elements in it", () => {
    const groundShadowLayer = drawMapV2Source.indexOf("pixiChildren={groundShadowPixiChildren}");
    const eventLayer = drawMapV2Source.indexOf("<StudioEventLayer");

    expect(groundShadowLayer).toBeGreaterThan(-1);
    expect(eventLayer).toBeGreaterThan(groundShadowLayer);
    expect(drawMapV2Source).toContain("...elementsLowPixiChildren(),");
  });
});

describe("Studio v2 map component", () => {
  it("has one root: CanvasEngine drops the mount and the tick of a component that has several", () => {
    const template = drawMapV2Source.slice(0, drawMapV2Source.indexOf("<script"));
    const roots = template.split("\n").filter((line: string) => /^(<[A-Za-z]|@)/.test(line));
    expect(roots).toEqual(["<Container>"]);
  });
});
