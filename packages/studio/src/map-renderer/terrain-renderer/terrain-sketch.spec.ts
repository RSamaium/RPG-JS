import { afterEach, describe, expect, it, vi } from "vitest";
import type { StudioTerrainControlTexture, StudioTerrainMorphologyFeature, StudioTerrainRenderData } from "../types";
import { findDrawnBounds, StudioTerrainChunkPainter } from "./terrain-chunk-painter";
import { paintTerrainSketch } from "./terrain-sketch";

const calls = vi.hoisted(() => [] as unknown[][]);

vi.mock("../canvas-env", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../canvas-env")>()),
  createCanvasElement: () => {
    const createImageData = (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) });
    return {
      width: 0,
      height: 0,
      getContext: () => new Proxy({ createImageData } as Record<string, unknown>, {
        get: (target, name: string) => target[name] ?? ((...args: unknown[]) => void calls.push([name, ...args])),
        set: (_, name: string, value) => { calls.push([name, value]); return true; },
      }),
    };
  },
}));

const pixels = (width: number, height: number, values: number[]) => ({ width, height, data: Uint8ClampedArray.from(values) });

afterEach(() => void (calls.length = 0));

describe("paintTerrainSketch", () => {
  const data = {
    asset: {
      sourceTexture: "atlas.png",
      textureGrid: { columns: 3, rows: 1, tileSize: 1 },
      terrainTextures: ["red", "green", "blue"].map((id, index) => ({ id, index, label: id })),
      transitions: [],
    },
    sourceTexture: "atlas.png",
    width: 64,
    height: 32,
    tileSize: 32,
    terrainControl: { source: "control.png", width: 64, height: 32, palette: ["red", "green"] },
    terrainGrid: [],
    morphologyFeatures: [
      { id: "street", kind: "hole", params: { fillTextureId: "blue" }, strokes: [{ radius: 16, points: [{ x: 0, y: 16 }, { x: 64, y: 16 }] }] },
      { id: "wall", kind: "wall", params: {}, strokes: [{ radius: 5, points: [{ x: 1, y: 1 }] }] },
    ],
  } as unknown as StudioTerrainRenderData;
  const atlas = pixels(3, 1, [200, 0, 0, 255, 0, 200, 0, 255, 0, 0, 200, 255]);

  it("has the mean colour of the terrain of each place, with the holes over it", () => {
    const canvas = paintTerrainSketch(data, atlas, pixels(2, 1, [0, 0, 0, 255, 1, 0, 0, 255]))!;

    expect([canvas.width, canvas.height]).toEqual([4, 2]);
    const painted = calls.find(([name]) => name === "putImageData")![1] as { data: Uint8ClampedArray };
    expect([...painted.data.slice(0, 16)]).toEqual([200, 0, 0, 255, 200, 0, 0, 255, 0, 200, 0, 255, 0, 200, 0, 255]);
    expect(calls.filter(([name]) => ["strokeStyle", "lineWidth", "moveTo", "lineTo"].includes(name as string))).toEqual([
      ["strokeStyle", "rgb(0,0,200)"],
      ["lineWidth", 32],
      ["moveTo", 0, 16],
      ["lineTo", 64, 16],
    ]);
  });

  it("leaves transparent what has no terrain", () => {
    paintTerrainSketch({ ...data, morphologyFeatures: [] }, atlas, pixels(2, 1, [0, 0, 0, 255, 0, 0, 0, 0]));
    const painted = calls.find(([name]) => name === "putImageData")![1] as { data: Uint8ClampedArray };
    expect([...painted.data.slice(4, 12)]).toEqual([200, 0, 0, 255, 0, 0, 0, 0]);
  });

  it("is nothing for a terrain without an asset", () => {
    expect(paintTerrainSketch({ ...data, asset: null }, atlas, null)).toBeNull();
  });
});

describe("findDrawnBounds", () => {
  const read = (points: Array<[number, number]>) => {
    const data = new Uint8ClampedArray(9 * 7 * 4);
    for (const [x, y] of points) data[(y * 9 + x) * 4 + 3] = 1;
    return findDrawnBounds(data, 9, 7);
  };

  it("goes from the first to the last pixel", () => {
    expect(read([[4, 2]])).toEqual({ minX: 4, minY: 2, maxX: 4, maxY: 2 });
    expect(read([[3, 1], [8, 4], [0, 5]])).toEqual({ minX: 0, minY: 1, maxX: 8, maxY: 5 });
    expect(read([[0, 0], [8, 6]])).toEqual({ minX: 0, minY: 0, maxX: 8, maxY: 6 });
  });

  it("is nothing in an empty picture", () => expect(read([])).toBeNull());
});

describe("the terrains of a chunk", () => {
  // Terrain 0 on the left half, terrain 2 on the right one
  const control = { ...pixels(4, 2, [0, 0, 2, 2, 0, 0, 2, 2].flatMap((index) => [index, 0, 0, 255])), key: "control" };
  const layer = { source: "control.png", width: 400, height: 200, palette: ["red", "green", "blue"] } as unknown as StudioTerrainControlTexture;

  class Painter extends StudioTerrainChunkPainter {
    built: number[] = [];
    terrains = (bounds: { x: number; y: number; width: number; height: number }) =>
      [...this.getControlArea(control, layer, bounds).paletteIndexes].sort();
    mask = (index: number, bounds: { x: number; y: number; width: number; height: number }, buffer = control) =>
      this.buildTerrainControlRawMask(buffer, layer, index, bounds);
    protected override readTerrainControlMask(...args: Parameters<StudioTerrainChunkPainter["readTerrainControlMask"]>) {
      this.built.push(args[2]);
      return {} as HTMLCanvasElement;
    }
  }

  it("are the ones found in its bounds, and no other", () => {
    const painter = new Painter();
    expect(painter.terrains({ x: 0, y: 0, width: 150, height: 200 })).toEqual([0]);
    expect(painter.terrains({ x: 250, y: 0, width: 150, height: 200 })).toEqual([2]);
    expect(painter.terrains({ x: 100, y: 50, width: 200, height: 100 })).toEqual([0, 2]);
  });

  it("have their mask read once for a chunk, and again for other bounds or another control texture", () => {
    const painter = new Painter();
    const bounds = { x: 0, y: 0, width: 400, height: 200 };
    expect(painter.mask(0, bounds)).toBe(painter.mask(0, { ...bounds }));
    painter.mask(0, { ...bounds, x: 100 });
    painter.mask(0, { ...bounds, x: 100 }, { ...control });
    expect(painter.built).toEqual([0, 0, 0]);
  });
});

describe("the masks of a large hole", () => {
  const street = (points: Array<{ x: number; y: number }>, params = {}) =>
    ({ id: "street", kind: "hole", params: { depth: 3, ...params }, strokes: [{ radius: 100, points }] }) as unknown as StudioTerrainMorphologyFeature;
  const data = { width: 4000, height: 3000, tileSize: 48 } as StudioTerrainRenderData;
  const chunk = { x: 1536, y: 768, width: 768, height: 768 };

  class Painter extends StudioTerrainChunkPainter {
    area = (feature: StudioTerrainMorphologyFeature, bounds: typeof chunk) => {
      this.morphologyClipBounds = bounds;
      return this.getMorphologyArea(data, feature);
    };
  }

  it("are only as large as what the chunk needs", () => {
    const area = new Painter().area(street([{ x: 0, y: 100 }, { x: 4000, y: 2900 }]), chunk)!;
    expect(area.x).toBeLessThan(chunk.x - 60);
    expect(area.y).toBeLessThan(chunk.y - 60);
    expect(area.width).toBeLessThan(1000);
    expect(area.height).toBeLessThan(1000);
  });

  it("are the whole hole when it is small, or when it is filled: its level is read from its shape", () => {
    const painter = new Painter();
    expect(painter.area(street([{ x: 1700, y: 900 }, { x: 1900, y: 1000 }]), chunk)).toBeNull();
    expect(painter.area(street([{ x: 0, y: 100 }, { x: 4000, y: 2900 }], { fillHeight: 40 }), chunk)).toBeNull();
  });

  it("draw the strokes near the chunk where they are in the whole hole", () => {
    const stamps = (area: typeof chunk | null) => {
      const drawn: string[] = [];
      let moved = [0, 0];
      const painter = new (class extends StudioTerrainChunkPainter {
        build = () => this.buildTerrainMorphologyMask(data, street([{ x: 200, y: 1500 }, { x: 3800, y: 1500 }]), area);
        protected override drawStructuredTerrainMorphologyStamp(_: unknown, x: number, y: number) {
          drawn.push(`${Math.round(x)},${Math.round(y)}`);
        }
        protected override createCanvasBuffer(width: number, height: number) {
          const buffer = super.createCanvasBuffer(width, height);
          const pixels = new Uint8ClampedArray(buffer.canvas.width * buffer.canvas.height * 4).fill(255);
          return {
            canvas: { width: buffer.canvas.width, height: buffer.canvas.height, getContext: () => ({ getImageData: () => ({ data: pixels }) }) },
            ctx: { save() {}, restore() {}, setTransform() {}, translate: (x: number, y: number) => void (moved = [x, y]) },
          } as never;
        }
      })();
      const mask = painter.build()!;
      return { drawn, moved, mask };
    };
    const whole = stamps(null);
    const area = { x: 1400, y: 1300, width: 900, height: 400 };
    const near = stamps(area);

    expect(whole.moved).toEqual([0, 0]);
    expect(near.moved).toEqual([whole.mask.bounds.x - area.x, whole.mask.bounds.y - area.y]);
    expect([near.mask.canvas.width, near.mask.canvas.height]).toEqual([900, 400]);
    // The same stamps, at the same place of the hole, without the far ones.
    expect(near.drawn.length).toBeGreaterThan(0);
    expect(near.drawn.length).toBeLessThan(whole.drawn.length);
    expect(whole.drawn).toEqual(expect.arrayContaining(near.drawn));
  });
});
