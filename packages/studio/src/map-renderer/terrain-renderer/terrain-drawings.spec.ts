import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import type { StudioTerrainRenderData } from "../types";
import { StudioTerrainChunkPainter } from "./terrain-chunk-painter";
import {
  getRegisteredTerrainDrawings,
  registerTerrainDrawings,
  resetTerrainDrawings,
  warnUnknownTerrainDrawings,
  type TerrainGroundEdgesDrawing,
  type TerrainPresetDrawing,
  type TerrainPresetDrawingInput,
  type TerrainWallDrawing,
  type TerrainWallDrawingInput,
} from "./terrain-drawings";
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
          // A colour is only used for masks: it is opaque
          const pattern = typeof this.fillStyle === "string" ? null : this.fillStyle as SoftCanvas;
          for (let row = y; row < y + height; row += 1) {
            for (let column = x; column < x + width; column += 1) {
              put(left + column, top + row, pattern ? at(pattern, column % pattern.w, row % pattern.h) : [255, 255, 255, 255]);
            }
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

/** A line of `reach` pixels on the ground "path", along the ground "grass" on its left. */
const line: TerrainGroundEdgesDrawing = {
  margin: () => 5,
  draw({ width, height, originX, grounds, ground, pixels }) {
    const drawn = new Uint8ClampedArray(pixels.length);
    const at = (x: number, y: number) => grounds[ground[y * width + x]!];
    for (let y = 0; y < height; y += 1) {
      for (let x = 5; x < width; x += 1) {
        if (at(x, y) === "path" && at(x - 5, y) === "grass") drawn.set([pixels[(y * width + x) * 4]!, (originX + x) % 9 * 20, 255, 255], (y * width + x) * 4);
      }
    }
    return drawn;
  },
};

describe("the edges between grounds", () => {
  const halves = [{ x: 0, y: 0, width: 32, height: 48 }, { x: 32, y: 0, width: 64, height: 48 }];

  it("are laid over the grounds, the same on both sides of the border of two chunks", () => {
    const before = paint("nothing");
    registerTerrainDrawings({ groundEdges: line });
    const whole = paint("nothing");
    expect(whole.data).not.toEqual(before.data);
    // The ground "path" starts at 29 on this row
    expect([...crop(whole, { x: 30, y: 24, width: 1, height: 1 })]).toEqual([crop(before, { x: 30, y: 24, width: 1, height: 1 })[0], 60, 255, 255]);
    for (const bounds of halves) expect(crop(paint("nothing", bounds), { ...bounds, x: 0 })).toEqual(crop(whole, bounds));
  });

  it("are also drawn on a terrain stored as tiles", () => {
    const data = {
      ...createData("nothing"),
      terrainControl: null,
      terrainGrid: Array.from({ length: 6 }, () => Array.from({ length: 12 }, (_, x) => ({ source: "terrain-texture", terrainTextureId: x < 4 ? "grass" : "path" }))),
    } as unknown as StudioTerrainRenderData;
    registerTerrainDrawings({ groundEdges: line });
    const canvas = new StudioTerrainChunkPainter().paintChunkLayers(data, atlas as any, null, MAP, [], false)!.canvas as any;
    expect([...crop(canvas, { x: 33, y: 20, width: 1, height: 1 })].slice(1)).toEqual([120, 255, 255]);
    expect(crop(canvas, { x: 40, y: 20, width: 1, height: 1 })[2]).not.toBe(255);
  });

  it("are not asked for a map with one ground", () => {
    registerTerrainDrawings({ groundEdges: line });
    const data = createData("nothing");
    expect(getRegisteredTerrainDrawings(data)).toEqual(["groundEdges"]);
    expect(getRegisteredTerrainDrawings({ ...data, terrainControl: { ...data.terrainControl!, palette: ["grass"] } })).toEqual([]);
  });
});

describe("the walls of a game", () => {
  const wall = (wallStyle: string) => ({ id: "wall", kind: "wall", params: { wallStyle, height: 12, course: 4 }, strokes: [{ id: "s", radius: 8, points: [{ x: 48, y: 20 }] }] });
  const withWall = (wallStyle: string) => ({ ...createData("nothing"), morphologyFeatures: [wall(wallStyle)] }) as unknown as StudioTerrainRenderData;
  /** The top of the wall: 20 x 8 pixels from (38, 12), in a mask that starts at (30, 4) */
  const mask = () => ({
    canvas: picture(40, 40, (x, y) => (x >= 8 && x < 28 && y >= 8 && y < 16 ? [255, 255, 255, 255] : [0, 0, 0, 0])) as unknown as HTMLCanvasElement,
    bounds: { x: 30, y: 4, width: 40, height: 40 },
  });
  const fill = (color: number[], where: (input: TerrainWallDrawingInput, x: number, y: number) => boolean) => (input: TerrainWallDrawingInput) => {
    const pixels = new Uint8ClampedArray(input.mask.length);
    for (let y = 0; y < input.height; y += 1) for (let x = 0; x < input.width; x += 1) if (where(input, x, y)) pixels.set(color, (y * input.width + x) * 4);
    return pixels;
  };
  const isTop = ({ mask, width }: TerrainWallDrawingInput, x: number, y: number) => y >= 0 && mask[(y * width + x) * 4 + 3]! > 0;
  const kit: TerrainWallDrawing = {
    base: fill([1, 2, 3, 255], isTop),
    face: fill([9, 8, 7, 255], (input, x, y) => !isTop(input, x, y) && isTop(input, x, y - input.faceHeight)),
  };
  const createPainter = (Painter = StudioTerrainChunkPainter) => {
    const painter = new Painter();
    vi.spyOn(painter as any, "buildTerrainMorphologyMask").mockImplementation(mask);
    return painter;
  };
  const at = (canvas: any, x: number, y: number) => [...crop(canvas, { x, y, width: 1, height: 1 })];
  const chunk = (style: string, split: boolean, painter = createPainter()) =>
    painter.paintChunkLayers(withWall(style), atlas as any, control as any, MAP, [], split)!.canvas;

  it("have their base on the floor, and their face in the slices that hide the characters", () => {
    registerTerrainDrawings({ walls: { kit } });
    const floor = chunk("kit", true);
    expect(at(floor, 40, 14)).toEqual([1, 2, 3, 255]);
    expect(at(floor, 40, 26)).not.toEqual([9, 8, 7, 255]);

    const slices = createPainter().paintWallOcclusionSlices(withWall("kit"), atlas as any, 100);
    // The face: 8 rows, 12 pixels under the top
    expect(slices.map(({ canvas, x, y, zIndex }) => [x, y, canvas.width, canvas.height, zIndex])).toEqual([[38, 24, 20, 8, 32]]);
    expect(at(slices[0]!.canvas, 0, 0)).toEqual([9, 8, 7, 255]);

    const together = chunk("kit", false);
    expect([at(together, 40, 14), at(together, 40, 26)]).toEqual([[1, 2, 3, 255], [9, 8, 7, 255]]);
  });

  it("have a shadow that starts from their face, and none without a face", () => {
    registerTerrainDrawings({ walls: { kit, flat: { base: kit.base } } });
    const shade = (style: string) => {
      const painter = createPainter();
      const shadow = vi.spyOn(painter as any, "paintWallShadow").mockReturnValue(null);
      painter.paintWallShadowSlices(withWall(style), { offsetX: 1, offsetY: 1, blur: 1, alpha: 1, color: "#000" });
      return shadow.mock.calls.map(([parts]: any) => at(parts.faceMask.canvas, 8, 20));
    };
    expect(shade("kit")).toEqual([[9, 8, 7, 255]]);
    expect(shade("flat")).toEqual([]);
  });

  it("are drawn once for all their chunks, with their params", () => {
    const base = vi.fn(kit.base!);
    registerTerrainDrawings({ walls: { kit: { base } } });
    const painter = createPainter();
    const data = withWall("kit");
    for (const x of [0, 48]) painter.paintChunkLayers(data, atlas as any, control as any, { x, y: 0, width: 48, height: 48 }, [], true);
    expect(base).toHaveBeenCalledTimes(1);
    expect(base.mock.calls[0]![0]).toMatchObject({ width: 40, height: 40, originX: 30, originY: 4, tileSize: 8, faceHeight: 12, params: { course: 4 } });
  });

  it("leave the terrain painted when they fail", () => {
    const ground = paint("nothing");
    registerTerrainDrawings({ walls: { broken: { base: () => { throw new Error("boom"); }, face: kit.face } } });
    expect(crop(chunk("broken", true) as any, MAP)).toEqual(ground.data);
    expect(createPainter().paintWallOcclusionSlices(withWall("broken"), atlas as any, 100)).toHaveLength(1);
    expect(console.warn).toHaveBeenCalledTimes(1);
  });

  it("say once that a style does not exist", () => {
    for (const style of ["kit", "kit", "rock"]) warnUnknownTerrainDrawings({ ...withWall(style), terrainControl: null });
    expect(vi.mocked(console.warn).mock.calls.map(([message]) => message)).toEqual([expect.stringContaining('"kit"')]);
  });

  it("refuse a drawing without a base and a face", () => {
    expect(() => registerTerrainDrawings({ walls: { empty: {} } })).toThrow(TypeError);
    expect(() => registerTerrainDrawings({ groundEdges: {} as TerrainGroundEdgesDrawing })).toThrow(TypeError);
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
      const { bitmap } = await ask(key, bounds, key === "shade" ? ["presets.shade"] : []);
      expect(bitmap.data, key).toEqual(paint(key, bounds).data);
    }
  });

  it("does not paint a map whose drawing it lacks", async () => {
    const { ask } = await startWorker();
    expect(await ask("shade", MAP, ["presets.shade", "walls.kit", "groundEdges"]))
      .toMatchObject({ type: "error", missingDrawings: ["presets.shade", "walls.kit", "groundEdges"] });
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
