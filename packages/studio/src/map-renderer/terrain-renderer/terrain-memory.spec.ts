import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StudioTerrainMorphologyFeature, StudioTerrainRenderData } from "../types";
import { StudioTerrainChunkPainter } from "./terrain-chunk-painter";

const made = vi.hoisted(() => [] as Array<{ width: number; height: number; largest: number }>);
const peak = vi.hoisted(() => ({ held: 0 }));

// Canvases that are full everywhere, and remember how large they were.
vi.mock("../canvas-env", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../canvas-env")>()),
  createCanvasElement: () => {
    const pixels = (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4).fill(255) });
    const context = new Proxy({} as Record<string, unknown>, {
      get: (target, name: string) => {
        if (name === "getImageData") return (_x: number, _y: number, width: number, height: number) => pixels(width, height);
        if (name === "createImageData") return pixels;
        return target[name] ?? (() => undefined);
      },
    });
    const canvas = {
      size: [0, 0],
      largest: 0,
      get width() { return this.size[0]!; },
      set width(value: number) { this.size[0] = value; this.largest = Math.max(this.largest, value * this.size[1]!); },
      get height() { return this.size[1]!; },
      set height(value: number) { this.size[1] = value; this.largest = Math.max(this.largest, value * this.size[0]!); },
      getContext: () => context,
    };
    made.push(canvas);
    peak.held = Math.max(peak.held, made.filter(({ width }) => width > 0).length);
    return canvas;
  },
}));

const feature = (kind: "hole" | "wall", params: Record<string, unknown>) =>
  ({ id: kind, kind, params, strokes: [{ radius: 60, points: [{ x: 0, y: 400 }, { x: 1600, y: 400 }] }] }) as unknown as StudioTerrainMorphologyFeature;

const terrain = (...morphologyFeatures: StudioTerrainMorphologyFeature[]) =>
  ({
    asset: null, sourceTexture: "", width: 1600, height: 800, widthTiles: 50, heightTiles: 25, tileSize: 32, terrainGrid: [], terrainControl: null,
    morphologyFeatures, waterAnimation: { enabled: true, strength: 1, speed: 1 }, terrainEdges: [],
  }) as unknown as StudioTerrainRenderData;

const river = feature("hole", { depth: 40, fillHeight: 30, fillColor: "#3080c0" });
const chunk = { x: 0, y: 256, width: 256, height: 256 };
const held = () => made.filter(({ width }) => width > 0);

class Painter extends StudioTerrainChunkPainter {
  edgesMade = 0;
  protected override createTerrainMorphologyDirectionalEdgeMask(...args: Parameters<StudioTerrainChunkPainter["createTerrainMorphologyDirectionalEdgeMask"]>) {
    this.edgesMade += 1;
    return super.createTerrainMorphologyDirectionalEdgeMask(...args);
  }
  drawChunk(data: StudioTerrainRenderData, bounds: typeof chunk) {
    this.morphologyClipBounds = bounds;
    this.drawHole(this.createCanvasBuffer(bounds.width, bounds.height).ctx, data, null, river);
    this.morphologyClipBounds = null;
  }
  water(data: StudioTerrainRenderData) {
    return this.paintChunkLayers(data, null, null, chunk, [], false);
  }
}

beforeEach(() => {
  made.length = 0;
  peak.held = 0;
});

describe("the canvases of the terrain painter", () => {
  it("that made a river are released, except the masks the next chunks need", () => {
    const painter = new Painter();
    const data = terrain(river);
    painter.drawChunk(data, chunk);
    const afterFirst = held().length;
    // The canvas of the chunk, and the whole, smoothed and filled masks of the river.
    expect(afterFirst).toBe(4);
    painter.drawChunk(data, { ...chunk, x: 256 });
    expect(held()).toHaveLength(afterFirst + 1);
  });

  it("that make the edges of a river are as large as the chunk, not as the river", () => {
    const painter = new Painter();
    const data = terrain(river);
    painter.drawChunk(data, chunk);
    made.length = 0;
    painter.drawChunk(data, { ...chunk, x: 512 });
    expect(made.length).toBeGreaterThan(5);
    expect(Math.max(...made.map(({ largest }) => largest))).toBeLessThanOrEqual((256 + 96 * 2) ** 2);
  });

  it("of the edges of a hole are not made for its waves", () => {
    const painter = new Painter();
    expect(painter.water(terrain(river))).not.toBeNull();
    expect(painter.edgesMade).toBe(0);
  });

  it("that made a wall are released once it is cut into slices, which keep theirs", () => {
    const slices = new StudioTerrainChunkPainter().paintWallOcclusionSlices(terrain(feature("wall", { height: 60 })), null, 400);
    expect(slices.length).toBeGreaterThan(0);
    expect(slices.every(({ canvas }) => canvas.width > 0)).toBe(true);
    // Only the mask of the wall is left with them.
    expect(held()).toHaveLength(slices.length + 1);
  });

  it("that shade a tall wall are not all held at the same time", () => {
    new StudioTerrainChunkPainter().paintWallOcclusionSlices(terrain(feature("wall", { height: 160 })), null, 400);
    // Dozens of shades, over the parts of the wall and its picture.
    expect(made.length).toBeGreaterThan(50);
    expect(peak.held).toBeLessThan(20);
  });
});
