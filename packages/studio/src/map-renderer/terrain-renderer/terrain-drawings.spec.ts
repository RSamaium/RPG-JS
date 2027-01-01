import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import type { StudioTerrainRenderData } from "../types";
import { StudioTerrainChunkPainter } from "./terrain-chunk-painter";
import { registerTerrainDrawings, resetTerrainDrawings, type TerrainPresetDrawing, type TerrainPresetDrawingInput } from "./terrain-drawings";
import { normalizeTerrainAssetMetadata } from "./terrain-texture";

/** The few operations of a 2D canvas a ground is painted with, on plain pixels. */
const { SoftCanvas } = vi.hoisted(() => {
  class SoftCanvas {
    private w = 1;
    private h = 1;
    data = new Uint8ClampedArray(4);
    context: any;
    constructor(width = 1, height = 1) {
      this.w = width;
      this.h = height;
      this.clear();
    }
    get width() { return this.w; }
    set width(value: number) { this.w = value; this.clear(); }
    get height() { return this.h; }
    set height(value: number) { this.h = value; this.clear(); }
    private clear() { this.data = new Uint8ClampedArray(this.w * this.h * 4); }
    getContext() {
      if (this.context) return this.context;
      const canvas = this;
      let left = 0, top = 0;
      const saved: number[][] = [];
      const put = (x: number, y: number, color: ArrayLike<number>) => {
        if (x < 0 || y < 0 || x >= canvas.w || y >= canvas.h || !color[3]) return;
        const offset = (y * canvas.w + x) * 4, alpha = color[3] / 255;
        for (let c = 0; c < 3; c += 1) canvas.data[offset + c] = color[c]! * alpha + canvas.data[offset + c]! * (1 - alpha);
        canvas.data[offset + 3] = color[3] + canvas.data[offset + 3]! * (1 - alpha);
      };
      const at = (source: SoftCanvas, x: number, y: number) => source.data.subarray((y * source.w + x) * 4, (y * source.w + x) * 4 + 4);
      const createImageData = (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) });
      this.context = {
        save: () => void saved.push([left, top]),
        restore: () => void ([left, top] = saved.pop()!),
        translate: (x: number, y: number) => { left += x; top += y; },
        setTransform: () => { left = top = 0; },
        createPattern: (source: SoftCanvas) => source,
        createImageData,
        putImageData: (image: { data: Uint8ClampedArray }) => canvas.data.set(image.data),
        getImageData: (x: number, y: number, width: number, height: number) => {
          const image = createImageData(width, height);
          for (let row = 0; row < height; row += 1) {
            for (let column = 0; column < width; column += 1) image.data.set(at(canvas, x + column, y + row), (row * width + column) * 4);
          }
          return image;
        },
        drawImage: (source: SoftCanvas, ...args: number[]) => {
          const [sx, sy, sw, sh, dx, dy, dw, dh] = args.length === 8 ? args : [0, 0, source.w, source.h, args[0], args[1], source.w, source.h];
          for (let y = 0; y < dh!; y += 1) {
            for (let x = 0; x < dw!; x += 1) {
              put(left + dx! + x, top + dy! + y, at(source, Math.floor(sx! + (x * sw!) / dw!), Math.floor(sy! + (y * sh!) / dh!)));
            }
          }
        },
        fillRect(x: number, y: number, width: number, height: number) {
          const pattern = this.fillStyle as SoftCanvas;
          for (let row = y; row < y + height; row += 1) {
            for (let column = x; column < x + width; column += 1) put(left + column, top + row, at(pattern, column % pattern.w, row % pattern.h));
          }
        },
      };
      return this.context;
    }
  }
  return { SoftCanvas };
});

vi.mock("../canvas-env", () => ({ createCanvasElement: (width?: number, height?: number) => new SoftCanvas(width, height) }));

type Bounds = { x: number; y: number; width: number; height: number };

const picture = (width: number, height: number, color: (x: number, y: number) => number[]) => {
  const canvas = new SoftCanvas(width, height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) canvas.data.set(color(x, y), (y * width + x) * 4);
  return Object.assign(canvas, { naturalWidth: width, naturalHeight: height, close: () => undefined });
};
const atlas = picture(16, 8, (x, y) => (x < 8 ? [20 + x, 120 + y, 30, 255] : [160 + x, 90 + y, 60, 255]));
// A disc of the ground "path" in the ground "grass"
const control = picture(96, 48, (x, y) => [Math.hypot(x - 48, y - 24) < 19 ? 1 : 0, 0, 0, 255]);

const createData = (shaderKey: string) => ({
  widthTiles: 12,
  heightTiles: 6,
  tileSize: 8,
  width: 96,
  height: 48,
  sourceTexture: "atlas.png",
  version: shaderKey,
  terrainGrid: [],
  morphologyFeatures: [],
  waterAnimation: { enabled: false, speed: 1, intensity: 0, direction: 0 },
  asset: {
    sourceTexture: "atlas.png",
    tileAtlas: null,
    textureGrid: { columns: 2, rows: 1, tileSize: 8 },
    transitions: [],
    terrainTextures: [
      { id: "grass", index: 0, label: "Grass", defaultRenderMode: { type: "hard" } },
      { id: "path", index: 1, label: "Path", extra: { edge: 2 }, defaultRenderMode: { type: "custom", shaderKey, params: { reach: 40, blendRadius: 0 } } },
    ],
  },
  terrainControl: { source: "control.png", width: 96, height: 48, palette: ["grass", "path"] },
}) as unknown as StudioTerrainRenderData;

const MAP = { x: 0, y: 0, width: 96, height: 48 };

const paint = (shaderKey: string, bounds: Bounds = MAP) =>
  (new StudioTerrainChunkPainter().paintChunkLayers(createData(shaderKey), atlas as any, control as any, bounds, [], false)!
    .canvas as unknown as InstanceType<typeof SoftCanvas>);

const crop = (canvas: InstanceType<typeof SoftCanvas>, { x, y, width, height }: Bounds) =>
  canvas.getContext().getImageData(x, y, width, height).data as Uint8ClampedArray;

/** Draws what is `reach` pixels at most from the left edge of the ground, with a pattern placed on the map. */
const shade: TerrainPresetDrawing = {
  margin: (params) => Number(params.reach),
  draw({ width, height, originX, originY, mask, params }) {
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        let run = 0;
        while (run <= Number(params.reach) && x - run >= 0 && mask[(y * width + x - run) * 4 + 3]! > 0) run += 1;
        if (run > 0) pixels.set([run * 5, (originX + x) % 7 * 30, (originY + y) % 5 * 40, 255], (y * width + x) * 4);
      }
    }
    return pixels;
  },
};

beforeEach(() => void vi.spyOn(console, "warn").mockImplementation(() => undefined));
afterEach(() => {
  resetTerrainDrawings();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("registerTerrainDrawings", () => {
  it("draws over the grounds that ask for it", () => {
    const before = paint("shade");
    registerTerrainDrawings({ presets: { shade } });
    const after = paint("shade");

    expect(crop(after, { x: 48, y: 24, width: 1, height: 1 })).not.toEqual(crop(before, { x: 48, y: 24, width: 1, height: 1 }));
    expect(crop(after, { x: 2, y: 2, width: 8, height: 8 })).toEqual(crop(before, { x: 2, y: 2, width: 8, height: 8 }));
  });

  it("gives the same pixels on both sides of the border of two chunks", () => {
    registerTerrainDrawings({ presets: { shade } });
    const whole = paint("shade");
    for (const bounds of [{ x: 0, y: 0, width: 48, height: 48 }, { x: 48, y: 0, width: 48, height: 48 }]) {
      expect(crop(paint("shade", bounds), { ...bounds, x: 0 })).toEqual(crop(whole, bounds));
    }
  });

  it("receives the textures of the terrain with the fields RPGJS does not know", () => {
    const draw = vi.fn((input: TerrainPresetDrawingInput) => new Uint8ClampedArray(input.width * input.height * 4));
    registerTerrainDrawings({ presets: { textures: { draw } } });
    paint("textures");

    const input = draw.mock.calls[0]![0];
    expect(input.textureId).toBe("path");
    expect(input.texture()!.metadata.extra).toEqual({ edge: 2 });
    expect([...input.texture("grass")!.pixels.slice(0, 4)]).toEqual([20, 120, 30, 255]);
    expect(input.texture("unknown")).toBeUndefined();
  });

  it("skips a drawing that fails or gives the wrong size, and says it once", () => {
    const ground = paint("nothing");
    registerTerrainDrawings({
      presets: {
        broken: { draw: () => { throw new Error("boom"); } },
        short: { draw: () => new Uint8ClampedArray(4) },
      },
    });
    for (const key of ["broken", "broken", "short", "short"]) expect(paint(key).data).toEqual(ground.data);
    expect(console.warn).toHaveBeenCalledTimes(2);
  });

  it("keeps the default margin when the one of the drawing cannot be used", () => {
    const areas: number[] = [];
    const draw = (input: TerrainPresetDrawingInput) => {
      areas.push(input.originX);
      return new Uint8ClampedArray(input.width * input.height * 4);
    };
    registerTerrainDrawings({
      presets: { none: { draw }, wrong: { draw, margin: () => Number.NaN }, throws: { draw, margin: () => { throw new Error("boom"); } } },
    });
    for (const key of ["none", "wrong", "throws"]) paint(key, { x: 48, y: 0, width: 48, height: 48 });
    // Three tiles of 8 pixels
    expect(areas).toEqual([24, 24, 24]);
  });

  it("refuses a drawing without a draw function", () => {
    expect(() => registerTerrainDrawings({ presets: { empty: {} as TerrainPresetDrawing } })).toThrow(TypeError);
  });

  it("has precise types", () => {
    expectTypeOf<Parameters<TerrainPresetDrawing["draw"]>[0]["originX"]>().toEqualTypeOf<number>();
    expectTypeOf<ReturnType<TerrainPresetDrawing["draw"]>>().toEqualTypeOf<Uint8ClampedArray>();
  });
});

describe("the terrain worker", () => {
  const startWorker = async () => {
    const replies: any[] = [];
    const scope: any = { postMessage: (message: any) => void replies.push(message) };
    vi.stubGlobal("self", scope);
    vi.stubGlobal("fetch", async (source: string) => ({ ok: true, blob: async () => source }));
    vi.stubGlobal("createImageBitmap", async (source: unknown) =>
      source === "atlas.png" ? picture(16, 8, (x, y) => [...crop(atlas, { x, y, width: 1, height: 1 })])
        : source === "control.png" ? picture(96, 48, (x, y) => [...crop(control, { x, y, width: 1, height: 1 })])
          : source);
    vi.resetModules();
    const drawings = await import("./terrain-drawings");
    await import("./terrain-chunk-render.worker");
    const ask = async (shaderKey: string, bounds: Bounds, needed: string[]) => {
      await scope.onmessage({ data: { type: "init", data: createData(shaderKey), collisions: [], splitWallForeground: false, drawings: needed } });
      await scope.onmessage({ data: { type: "paint", requestId: 1, bounds } });
      return replies.pop();
    };
    return { drawings, ask };
  };

  it("paints the same pixels as the page, for a drawing of the game and for the ones of RPGJS", async () => {
    registerTerrainDrawings({ presets: { shade } });
    const { drawings, ask } = await startWorker();
    drawings.registerTerrainDrawings({ presets: { shade } });
    const bounds = { x: 48, y: 0, width: 48, height: 48 };
    for (const key of ["shade", "carpet", "grass-edge"]) {
      const { bitmap } = await ask(key, bounds, key === "shade" ? ["shade"] : []);
      expect(bitmap.data, key).toEqual(paint(key, bounds).data);
    }
  });

  it("does not paint a map whose drawing it lacks", async () => {
    const { ask } = await startWorker();
    expect(await ask("shade", MAP, ["shade"])).toMatchObject({ type: "error", missingDrawings: ["shade"] });
  });
});

describe("the metadata of a texture", () => {
  it("keeps the fields RPGJS does not know under extra, also when it is read again", () => {
    const read = (texture: object) => normalizeTerrainAssetMetadata({ metadata: { terrainTextures: [texture] } })!.terrainTextures[0]!;
    const texture = read({ id: "path", name: "Path", edge: { tile: 3 } });
    expect(texture).toEqual({ id: "path", index: 0, label: "Path", extra: { edge: { tile: 3 } } });
    expect(read(texture)).toEqual(texture);
    expect(read({ id: "path", label: "Path" })).not.toHaveProperty("extra");
  });
});
