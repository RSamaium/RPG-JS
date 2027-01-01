import { Container as PixiContainer } from "pixi.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  resolveTerrainHoleWaveDescriptors,
  shouldRenderTerrainGridWithSoftMasks,
  StudioTerrainChunkRenderer,
  StudioTerrainWallOcclusionRenderer,
  StudioTerrainWallShadowRenderer,
} from "./terrain-chunk-renderer";
import { registerTerrainDrawings, resetTerrainDrawings } from "./terrain-drawings";
import { TerrainWorkerClient } from "./terrain-worker-client";

function createTerrainMap(width = 2304, height = 768) {
  return {
    terrainRenderData: {
      widthTiles: width / 48,
      heightTiles: height / 48,
      tileSize: 48,
      width,
      height,
      asset: null,
      sourceTexture: "",
      terrainControl: null,
      terrainGrid: [],
      morphologyFeatures: [],
      waterAnimation: {
        enabled: false,
        speed: 1,
        intensity: 0,
        direction: 0,
      },
      version: "streamed:revision-1:1",
    },
  };
}

function createInstrumentedRenderer() {
  const renderer = new StudioTerrainChunkRenderer(
    { sortableChildren: false } as any,
    { chunkSize: 768 }
  );
  const renderChunk = vi
    .spyOn(renderer as any, "renderChunk")
    .mockImplementation((...args: unknown[]) => {
      const [key, , bounds] = args as [string, unknown, any];
      (renderer as any).chunks.set(key, {
        key,
        ...bounds,
        sprite: { destroyed: false, visible: true },
      });
    });
  const destroyChunk = vi
    .spyOn(renderer as any, "destroyChunk")
    .mockImplementation(() => undefined);
  return { renderer, renderChunk, destroyChunk };
}

describe("StudioTerrainChunkRenderer terrain control cache", () => {
  it("does not reuse a buffer when region content changes after the base64 prefix", () => {
    const renderer = new StudioTerrainChunkRenderer({ sortableChildren: false } as any);
    const getBuffer = (control: any) =>
      (renderer as any).getTerrainControlBuffer(control, null);
    const baseRegion = {
      key: "0:0",
      x: 0,
      y: 0,
      width: 3,
      height: 1,
      encoding: "rgba8-base64",
    };
    const first = getBuffer({
      source: "",
      width: 3,
      height: 1,
      regions: [{ ...baseRegion, data: "AQIDBAUGBwgJCgsM" }],
    });
    const second = getBuffer({
      source: "",
      width: 3,
      height: 1,
      regions: [{ ...baseRegion, data: "AQIDBAUGBwgJCgAA" }],
    });

    expect(second).not.toBe(first);
    expect(Array.from(second.data)).not.toEqual(Array.from(first.data));
  });
});

describe("StudioTerrainChunkRenderer legacy terrain composition", () => {
  it("keeps filled water holes available for surface undulation when map waves are disabled", () => {
    expect(resolveTerrainHoleWaveDescriptors([
      { id: "pond", kind: "hole", params: { fillHeight: 32 }, strokes: [] },
    ] as any, { enabled: false, intensity: 1 })).toHaveLength(1);
  });

  it("selects soft-mask composition for texture grids without a control texture", () => {
    const map = createTerrainMap(96, 48);
    map.terrainRenderData.asset = {
      sourceTexture: "terrain.png",
      textureGrid: { columns: 2, rows: 1, tileSize: 48 },
      terrainTextures: [
        { id: "grass", index: 0, label: "Grass" },
        { id: "dirt", index: 1, label: "Dirt" },
      ],
      transitions: [],
    } as any;
    (map.terrainRenderData as any).terrainGrid = [[
      { source: "terrain-texture", terrainTextureId: "grass", textureIndex: 0, collision: false },
      { source: "terrain-texture", terrainTextureId: "dirt", textureIndex: 1, collision: false },
    ]];

    expect(shouldRenderTerrainGridWithSoftMasks(map.terrainRenderData as any)).toBe(true);

    map.terrainRenderData.terrainControl = { source: "control.png" } as any;
    expect(shouldRenderTerrainGridWithSoftMasks(map.terrainRenderData as any)).toBe(false);
  });
});

describe("StudioTerrainChunkRenderer streamed invalidation", () => {
  it("renders only active chunks and preserves chunks outside a dirty region", async () => {
    const { renderer, renderChunk, destroyChunk } = createInstrumentedRenderer();
    const map = createTerrainMap();
    const firstUpdate = {
      revision: "revision-1",
      generation: 1,
      dirtyRegions: [{ x: 0, y: 0, width: 1536, height: 768 }],
      activeRegions: [{ x: 0, y: 0, width: 1536, height: 768 }],
    };

    await renderer.renderMap(map, { streamUpdate: firstUpdate });
    expect(renderChunk.mock.calls.map(([key]) => key).sort()).toEqual(["0:0", "1:0"]);
    const firstChunk = (renderer as any).chunks.get("0:0");

    renderChunk.mockClear();
    map.terrainRenderData.version = "streamed:revision-1:2";
    await renderer.renderMap(map, {
      streamUpdate: {
        ...firstUpdate,
        generation: 2,
        dirtyRegions: [{ x: 768, y: 0, width: 768, height: 768 }],
      },
    });

    expect(renderChunk.mock.calls.map(([key]) => key)).toEqual(["1:0"]);
    expect((renderer as any).chunks.get("0:0")).toBe(firstChunk);
    expect(destroyChunk).not.toHaveBeenCalled();
  });

  it("keeps what the camera sees now when it moved while the chunks were painted", async () => {
    const { renderer } = createInstrumentedRenderer();
    const map = createTerrainMap(768, 1536);
    const update = {
      revision: "revision-1",
      generation: 1,
      dirtyRegions: [{ x: 0, y: 0, width: 768, height: 1536 }],
      activeRegions: [{ x: 0, y: 0, width: 768, height: 1536 }],
    };
    const drawn = renderer.renderMap(map, {
      streamUpdate: update,
      viewportBounds: { x: 0, y: 0, width: 600, height: 400 },
    });
    // The camera joins the hero: nothing new to paint, only another view
    renderer.updateChunkVisibility({ x: 0, y: 1000, width: 600, height: 400 }, 0);
    await drawn;

    expect((renderer as any).chunks.get("0:1").sprite.visible).toBe(true);
    expect((renderer as any).chunks.get("0:0").sprite.visible).toBe(false);
  });

  it("destroys an evicted renderer chunk without rebuilding retained chunks", async () => {
    const { renderer, renderChunk, destroyChunk } = createInstrumentedRenderer();
    const map = createTerrainMap();
    const firstUpdate = {
      revision: "revision-1",
      generation: 1,
      dirtyRegions: [{ x: 0, y: 0, width: 1536, height: 768 }],
      activeRegions: [{ x: 0, y: 0, width: 1536, height: 768 }],
    };
    await renderer.renderMap(map, { streamUpdate: firstUpdate });
    const retainedChunk = (renderer as any).chunks.get("0:0");
    const removedChunk = (renderer as any).chunks.get("1:0");

    renderChunk.mockClear();
    map.terrainRenderData.version = "streamed:revision-1:2";
    await renderer.renderMap(map, {
      streamUpdate: {
        revision: "revision-1",
        generation: 2,
        dirtyRegions: [{ x: 768, y: 0, width: 768, height: 768 }],
        activeRegions: [{ x: 0, y: 0, width: 768, height: 768 }],
      },
    });

    expect(renderChunk).not.toHaveBeenCalled();
    expect(destroyChunk).toHaveBeenCalledWith(removedChunk);
    expect((renderer as any).chunks.get("0:0")).toBe(retainedChunk);
    expect((renderer as any).chunks.has("1:0")).toBe(false);
  });

  it("uses half-open dirty bounds and fully refreshes a new revision", async () => {
    const { renderer, renderChunk } = createInstrumentedRenderer();
    const map = createTerrainMap();
    await renderer.renderMap(map, {
      streamUpdate: {
        revision: "revision-1",
        generation: 1,
        dirtyRegions: [{ x: 0, y: 0, width: 768, height: 768 }],
        activeRegions: [{ x: 0, y: 0, width: 2304, height: 768 }],
      },
    });
    expect(renderChunk.mock.calls.map(([key]) => key).sort()).toEqual([
      "0:0",
      "1:0",
      "2:0",
    ]);

    renderChunk.mockClear();
    map.terrainRenderData.version = "streamed:revision-1:2";
    await renderer.renderMap(map, {
      streamUpdate: {
        revision: "revision-1",
        generation: 2,
        dirtyRegions: [{ x: 0, y: 0, width: 768, height: 768 }],
        activeRegions: [{ x: 0, y: 0, width: 2304, height: 768 }],
      },
    });
    expect(renderChunk.mock.calls.map(([key]) => key)).toEqual(["0:0"]);

    renderChunk.mockClear();
    map.terrainRenderData.version = "streamed:revision-2:1";
    await renderer.renderMap(map, {
      streamUpdate: {
        revision: "revision-2",
        generation: 1,
        dirtyRegions: [{ x: 1536, y: 0, width: 768, height: 768 }],
        activeRegions: [{ x: 1536, y: 0, width: 768, height: 768 }],
      },
    });
    expect(renderChunk.mock.calls.map(([key]) => key)).toEqual(["2:0"]);
    expect([...(renderer as any).chunks.keys()]).toEqual(["2:0"]);
  });

  it("keeps full-map rendering for non-streamed terrain", async () => {
    const { renderer, renderChunk } = createInstrumentedRenderer();
    await renderer.renderMap(createTerrainMap());
    expect(renderChunk.mock.calls.map(([key]) => key).sort()).toEqual([
      "0:0",
      "1:0",
      "2:0",
    ]);
  });

  it("renders the chunks nearest to the middle of the map first", async () => {
    const { renderer, renderChunk } = createInstrumentedRenderer();
    await renderer.renderMap(createTerrainMap());
    expect(renderChunk.mock.calls.map(([key]) => key)[0]).toBe("1:0");
  });

  it("renders the chunks nearest to the viewport first", async () => {
    const { renderer, renderChunk } = createInstrumentedRenderer();
    await renderer.renderMap(createTerrainMap(), {
      viewportBounds: { x: 1500, y: 0, width: 800, height: 600 },
      viewportMargin: 1500,
    });
    expect(renderChunk.mock.calls.map(([key]) => key)[0]).toBe("2:0");
  });

  it("rasterizes non-streamed chunks lazily as the viewport moves", async () => {
    const { renderer, renderChunk } = createInstrumentedRenderer();
    const map = createTerrainMap(3072, 1536);

    await renderer.renderMap(map, {
      viewportBounds: { x: 0, y: 0, width: 700, height: 700 },
      viewportMargin: 0,
    });
    expect(renderChunk.mock.calls.map(([key]) => key)).toEqual(["0:0"]);

    renderChunk.mockClear();
    await renderer.renderMap(map, {
      viewportBounds: { x: 800, y: 0, width: 700, height: 700 },
      viewportMargin: 0,
    });
    expect(renderChunk.mock.calls.map(([key]) => key)).toEqual(["1:0"]);
    expect([...(renderer as any).chunks.keys()]).toEqual(["0:0", "1:0"]);
  });

  it("waits for terrain assets and drops an obsolete render request", async () => {
    const { renderer, renderChunk } = createInstrumentedRenderer();
    const map = createTerrainMap(768, 768);
    map.terrainRenderData.sourceTexture = "terrain.png";
    map.terrainRenderData.terrainControl = {
      source: "control.png",
      width: 768,
      height: 768,
      palette: [],
    } as any;
    const pending = new Map<string, {
      promise: Promise<HTMLImageElement>;
      resolve: (image: HTMLImageElement) => void;
    }>();
    for (const source of ["terrain.png", "control.png"]) {
      let resolve!: (image: HTMLImageElement) => void;
      const promise = new Promise<HTMLImageElement>((done) => { resolve = done; });
      pending.set(source, { promise, resolve });
    }
    vi.spyOn(renderer as any, "loadImage").mockImplementation(
      (...args: unknown[]) => pending.get(String(args[0]))!.promise
    );

    const obsolete = renderer.renderMap(map);
    map.terrainRenderData.version = "streamed:revision-1:2";
    const current = renderer.renderMap(map);
    expect(renderChunk).not.toHaveBeenCalled();

    pending.get("terrain.png")?.resolve({} as HTMLImageElement);
    pending.get("control.png")?.resolve({} as HTMLImageElement);
    await Promise.all([obsolete, current]);
    expect(renderChunk).toHaveBeenCalledTimes(1);
  });

  it("moves the water drawn by a shader on every frame, and only syncs it where it can be seen", () => {
    const { renderer } = createInstrumentedRenderer();
    const visible = { phase: 0, speed: 2 };
    const hidden = { phase: 0, speed: 1 };
    const syncVisible = vi.fn();
    const syncHidden = vi.fn();
    (renderer as any).chunks.set("0:0", {
      sprite: { visible: true },
      waterOverlay: { sprite: { destroyed: false, visible: true }, regions: [visible], gpu: { sync: syncVisible } },
    });
    (renderer as any).chunks.set("1:0", {
      sprite: { visible: false },
      waterOverlay: { sprite: { destroyed: false, visible: false }, regions: [hidden], gpu: { sync: syncHidden } },
    });

    renderer.update(16);
    renderer.update(16);

    expect(visible.phase).toBeCloseTo(0.064);
    expect(hidden.phase).toBeCloseTo(0.032); // the waves keep their speed where nobody looks
    expect(syncVisible).toHaveBeenCalledTimes(2);
    expect(syncHidden).not.toHaveBeenCalled();
  });

  it("updates water animation drawn on the CPU smoothly at no more than thirty frames per second", () => {
    const { renderer } = createInstrumentedRenderer();
    const region = { phase: 0, speed: 1 };
    (renderer as any).chunks.set("0:0", {
      sprite: { visible: false },
      waterOverlay: {
        sprite: { destroyed: false, visible: false },
        regions: [region],
        cpu: {},
      },
    });

    for (let index = 0; index < 2; index += 1) renderer.update(16);
    expect(region.phase).toBe(0);
    renderer.update(16);
    expect(region.phase).toBeCloseTo(0.048);
  });

  describe("water animation budget", () => {
    const overlays = (count: number) => Array.from({ length: count }, (_, index) => ({
      id: index,
      sprite: { destroyed: false, visible: true },
      regions: [{ phase: 0, speed: 1 }],
      cpu: {},
    }));
    const setup = (count: number, costMs: number) => {
      const { renderer } = createInstrumentedRenderer();
      const list = overlays(count);
      list.forEach((overlay, index) => (renderer as any).chunks.set(`${index}:0`, { sprite: { visible: true }, waterOverlay: overlay }));
      let clock = 0;
      vi.spyOn(performance, "now").mockImplementation(() => clock);
      const drawn: number[] = [];
      vi.spyOn(renderer as any, "drawWaterOverlay").mockImplementation((overlay: any) => { drawn.push(overlay.id); clock += costMs; });
      return { renderer, list, drawn };
    };
    afterEach(() => vi.restoreAllMocks());

    it("redraws as many water overlays as fit in the budget, and the others on the next update", () => {
      const { renderer, drawn } = setup(4, 4);

      renderer.update(40);
      expect(drawn).toEqual([0, 1]); // 4 ms each: the budget (6 ms) is spent after two
      renderer.update(40);
      expect(drawn).toEqual([0, 1, 2, 3]); // the others take their turn
      renderer.update(40);
      expect(drawn.slice(4)).toEqual([0, 1]); // and it goes round again
    });

    it("always redraws at least one overlay, even if it alone is over the budget", () => {
      const { renderer, drawn } = setup(3, 50);

      renderer.update(40);
      renderer.update(40);
      renderer.update(40);

      expect(drawn).toEqual([0, 1, 2]);
    });

    it("keeps the waves moving at their speed for the overlays that wait", () => {
      const { renderer, list } = setup(4, 4);

      renderer.update(40);

      list.forEach((overlay) => expect(overlay.regions[0]!.phase).toBeCloseTo(0.04)); // all of them, drawn or not
    });

    it("draws every overlay in one update when they are cheap", () => {
      const { renderer, drawn } = setup(4, 1);

      renderer.update(40);

      expect(drawn).toEqual([0, 1, 2, 3]);
    });
  });
});

describe("StudioTerrainChunkRenderer overlapping renders", () => {
  it("resolves a render only once the chunks already on their way have arrived", async () => {
    const { renderer } = createInstrumentedRenderer();
    const map = createTerrainMap();
    let painting = 0;
    (renderer as any).worker = {
      ahead: 1,
      setData: () => undefined,
      sketch: async () => { throw new Error("no sketch"); },
      dispose: () => undefined,
      paint: async () => {
        painting += 1;
        await new Promise((resolve) => setTimeout(resolve, 25));
        return { canvas: {} as HTMLCanvasElement, water: null };
      },
    };

    const first = renderer.renderMap(map);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const second = renderer.renderMap(map);
    let secondDone = false;
    void second.then(() => { secondDone = true; });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(secondDone).toBe(false);

    await Promise.all([first, second]);
    // Whichever call resolves, no chunk is missing when it does.
    expect([...(renderer as any).chunks.keys()].sort()).toEqual(["0:0", "1:0", "2:0"]);
    // A chunk is not painted twice for the same state.
    expect(painting).toBe(3);
  });
});

describe("StudioTerrainWallOcclusionRenderer", () => {
  it("paints the walls once when the scene asks for them again while they are being painted", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const create = vi
      .spyOn(StudioTerrainChunkRenderer.prototype, "createWallOcclusionSprites")
      .mockImplementation(async () => { await gate; return []; });
    try {
      const walls = new StudioTerrainWallOcclusionRenderer();
      const map = createTerrainMap();
      const requests = [walls.renderMap(map), walls.renderMap(map), walls.renderMap(map)];
      release();
      const results = await Promise.all(requests);
      expect(create).toHaveBeenCalledTimes(1);
      expect(results[1]).toBe(results[0]);
      // Painted: a new request for the same terrain does not paint again.
      await walls.renderMap(map);
      expect(create).toHaveBeenCalledTimes(1);
    } finally {
      create.mockRestore();
    }
  });
});

describe("StudioTerrainChunkRenderer pipeline", () => {
  it("asks the worker for the next chunk before the previous one has been handled", async () => {
    const { renderer } = createInstrumentedRenderer();
    const map = createTerrainMap();
    let inFlight = 0;
    let maxInFlight = 0;
    (renderer as any).worker = {
      ahead: 1,
      setData: () => undefined,
      sketch: async () => { throw new Error("no sketch"); },
      dispose: () => undefined,
      paint: async () => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 20));
        inFlight -= 1;
        return { canvas: {} as HTMLCanvasElement, water: null };
      },
    };

    await renderer.renderMap(map);

    expect(maxInFlight).toBeGreaterThanOrEqual(2);
    expect([...(renderer as any).chunks.keys()].sort()).toEqual(["0:0", "1:0", "2:0"]);
  });
});

describe("StudioTerrainChunkRenderer several workers", () => {
  const view = (x: number) => ({ viewportBounds: { x, y: 0, width: 700, height: 700 }, viewportMargin: 0 });
  const painted = () => ({ canvas: {} as HTMLCanvasElement, water: null });

  /** Workers that answer when the test says so, in the order they were asked. */
  function setup(ahead: number) {
    const { renderer, renderChunk } = createInstrumentedRenderer();
    const asked: Array<{ key: string; answer: () => void }> = [];
    (renderer as any).worker = {
      ahead,
      setData: () => undefined,
      sketch: async () => { throw new Error("no sketch"); },
      dispose: () => undefined,
      paint: (bounds: { x: number; y: number }) => new Promise((resolve) => {
        asked.push({ key: `${bounds.x / 768}:${bounds.y / 768}`, answer: () => resolve(painted()) });
      }),
    };
    return { renderer, renderChunk, asked };
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

  it("asks for as many chunks ahead as the workers can take", async () => {
    const { renderer, asked } = setup(3);
    void renderer.renderMap(createTerrainMap(768 * 6, 768));
    await settle();
    expect(asked).toHaveLength(4);
  });

  it("paints what is seen now before the rest, and paints no chunk twice", async () => {
    const { renderer, asked } = setup(1);
    const map = createTerrainMap(768 * 8, 768);
    const first = renderer.renderMap(map, { viewportBounds: { x: 0, y: 0, width: 768 * 5, height: 700 }, viewportMargin: 0 });
    await settle();
    expect(asked).toHaveLength(2);
    const second = renderer.renderMap(map, view(768 * 7));
    await settle();
    expect(asked[2]!.key).toBe("7:0");
    for (let index = 0; index < asked.length; index += 1) {
      asked[index]!.answer();
      await settle();
    }
    await Promise.all([first, second]);
    // The first render stopped: what it had not asked for is left to the next request that needs it.
    expect(asked).toHaveLength(3);

    const again = renderer.renderMap(map, { viewportBounds: { x: 0, y: 0, width: 768 * 8, height: 700 }, viewportMargin: 0 });
    for (let index = 3; index < 8; index += 1) {
      await settle();
      asked[index]?.answer();
    }
    await again;
    const keys = asked.map(({ key }) => key);
    expect(new Set(keys).size).toBe(keys.length);
    expect((renderer as any).chunks.size).toBe(8);
  });

  it("says when what is seen is painted", async () => {
    const { renderer } = createInstrumentedRenderer();
    const map = createTerrainMap(3072, 768);
    await renderer.renderMap(map, view(0));
    expect(renderer.isPainted(map, view(0).viewportBounds)).toBe(true);
    expect(renderer.isPainted(map, view(1600).viewportBounds)).toBe(false);
    expect(renderer.isPainted(map, null)).toBe(true);
  });

  it("does not wait for what a streamed map has not disclosed", async () => {
    const { renderer } = createInstrumentedRenderer();
    const map = createTerrainMap();
    const region = { x: 0, y: 0, width: 768, height: 768 };
    (map.terrainRenderData as any).streamUpdate = { revision: "one", generation: 1, dirtyRegions: [region], activeRegions: [region] };
    await renderer.renderMap(map);
    expect(renderer.isPainted(map, { x: 0, y: 0, width: 2304, height: 768 })).toBe(true);
  });

  it("paints around the view, which stays what is seen", async () => {
    const { renderer, renderChunk } = createInstrumentedRenderer();
    const map = createTerrainMap(768 * 6, 768);
    await renderer.renderMap(map, view(0));
    renderChunk.mockClear();
    await renderer.paintAround(map);
    expect(renderChunk.mock.calls.map(([key]) => key)).toEqual(["1:0"]);
    expect((renderer as any).viewportBounds).toEqual(view(0).viewportBounds);
    expect((renderer as any).chunks.get("1:0").sprite.visible).toBe(false);
  });

  it("keeps the chunks a stream update interrupted for the next one", async () => {
    const { renderer, asked } = setup(1);
    const map = createTerrainMap(768 * 3, 768);
    const all = { x: 0, y: 0, width: 768 * 3, height: 768 };
    const update = (generation: number, dirty: typeof all) => {
      map.terrainRenderData.version = `streamed:one:${generation}`;
      return renderer.renderMap(map, { streamUpdate: { revision: "one", generation, dirtyRegions: [dirty], activeRegions: [all] } });
    };
    const first = update(1, all);
    await settle();
    const second = update(2, { x: 0, y: 0, width: 768, height: 768 });
    for (let index = 0; index < 8; index += 1) {
      await settle();
      asked[index]?.answer();
    }
    await Promise.all([first, second]);
    expect([...(renderer as any).chunks.keys()].sort()).toEqual(["0:0", "1:0", "2:0"]);
  });
});

describe("StudioTerrainChunkRenderer sketch", () => {
  it("lies under the chunks until the whole map is painted, the last ones appearing over it", async () => {
    const world = new PixiContainer();
    const renderer = new StudioTerrainChunkRenderer(world, { chunkSize: 768 });
    const canvas = () => Object.assign(document.createElement("canvas"), { width: 4, height: 4 });
    (renderer as any).worker = {
      ahead: 1,
      setData: () => undefined,
      sketch: async () => ({ canvas: canvas(), water: null }),
      dispose: () => undefined,
      paint: async () => ({ canvas: canvas(), water: null }),
    };
    const sketch = () => world.children.find((child) => child.label === "StudioTerrain:sketch");
    const map = createTerrainMap(1536, 768);

    await renderer.renderMap(map, { viewportBounds: { x: 0, y: 0, width: 700, height: 700 }, viewportMargin: 0 });
    expect([sketch()!.width, sketch()!.height, sketch()!.zIndex]).toEqual([1536, 768, -1]);
    expect((renderer as any).chunks.get("0:0").sprite.alpha).toBe(1);

    await renderer.paintAround(map);
    const last = (renderer as any).chunks.get("1:0").sprite;
    expect(last.alpha).toBe(0);
    renderer.update(80);
    expect(last.alpha).toBeCloseTo(0.5);
    expect(sketch()).toBeDefined();
    renderer.update(80);
    expect(last.alpha).toBe(1);
    expect(sketch()).toBeUndefined();
    renderer.destroy();
  });
});

describe("StudioTerrainChunkRenderer worker recovery", () => {
  const painted = () => ({ canvas: {} as HTMLCanvasElement, water: null });
  const lane = (paint: () => Promise<unknown>) => ({
    setData: () => undefined,
    sketch: async () => { throw new Error("no sketch"); },
    paintWalls: async () => paint(),
    paint,
    dispose: vi.fn(),
  });
  const failing = () => lane(async () => { throw new Error("worker stopped"); });

  afterEach(() => vi.restoreAllMocks());

  it("starts another worker after one stopped", async () => {
    const create = vi.spyOn(TerrainWorkerClient, "create")
      .mockReturnValueOnce(failing() as any)
      .mockImplementation(() => lane(async () => painted()) as any);
    const { renderer } = createInstrumentedRenderer();
    const here = vi.spyOn(renderer as any, "paintChunkLayers").mockImplementation(painted);

    await renderer.renderMap(createTerrainMap());

    expect((renderer as any).chunks.size).toBe(3);
    expect(create.mock.calls.length).toBeGreaterThan(1);
    // Only the chunk the first worker failed on is painted by the page.
    expect(here).toHaveBeenCalledTimes(1);
  });

  it("paints on the page for good after three workers stopped", async () => {
    vi.spyOn(TerrainWorkerClient, "create").mockImplementation(() => failing() as any);
    const { renderer } = createInstrumentedRenderer();
    const here = vi.spyOn(renderer as any, "paintChunkLayers").mockImplementation(painted);

    await renderer.renderMap(createTerrainMap(768 * 6, 768));

    expect(here).toHaveBeenCalledTimes(6);
    expect((renderer as any).workerDisabled).toBe(true);
  });

  it("paints the walls with another worker when the first one stopped", async () => {
    vi.spyOn(TerrainWorkerClient, "create")
      .mockReturnValueOnce(failing() as any)
      .mockImplementation(() => lane(async () => []) as any);
    const { renderer } = createInstrumentedRenderer();
    const here = vi.fn(async () => []);

    await (renderer as any).paintWalls(createTerrainMap().terrainRenderData, { type: "walls-occlusion", sliceWidth: 24 }, here);

    expect(here).not.toHaveBeenCalled();
  });
});

describe("walls asked for again in another state while they are painted", () => {
  /** Two states asked one after the other; the first is painted last. */
  async function overlap(walls: { renderMap(map: any): Promise<any[]> }, method: "createWallOcclusionSprites" | "createWallShadowSprites") {
    const sprite = (label: string) => ({ label, destroyed: false, destroy: vi.fn() });
    const old = sprite("old");
    const recent = sprite("recent");
    const answers = new Map<string, (sprites: unknown[]) => void>();
    vi.spyOn(StudioTerrainChunkRenderer.prototype, method).mockImplementation(((map: any) =>
      new Promise((resolve) => answers.set(map.terrainRenderData.version, resolve))) as any);
    const at = (version: string) => {
      const map = createTerrainMap();
      map.terrainRenderData.version = version;
      return map;
    };
    const first = walls.renderMap(at("one"));
    const second = walls.renderMap(at("two"));
    answers.get("two")!([recent]);
    expect(await second).toEqual([recent]);
    answers.get("one")!([old]);
    expect(await first).toEqual([recent]);
    expect(old.destroy).toHaveBeenCalled();
    expect(recent.destroy).not.toHaveBeenCalled();
    expect(await walls.renderMap(at("two"))).toEqual([recent]);
  }

  afterEach(() => vi.restoreAllMocks());

  it("shows the most recent walls", () => overlap(new StudioTerrainWallOcclusionRenderer(), "createWallOcclusionSprites"));

  it("shows the most recent wall shadows", () => {
    const shadows = new StudioTerrainWallShadowRenderer();
    const lighting = { sun: { enabled: true }, shadows: { enabled: true } } as any;
    return overlap({ renderMap: (map) => shadows.renderMap(map, lighting) }, "createWallShadowSprites");
  });

  it("shows no wall shadow on a map without a sun", async () => {
    const shadows = new StudioTerrainWallShadowRenderer();
    const map = { id: "map", width: 256, height: 256, tileSize: 64, terrains: [] };
    await expect(shadows.renderMap(map, null)).resolves.toEqual([]);
  });
});

describe("StudioTerrainChunkRenderer with the drawings of a game", () => {
  const draw = ({ width, height }: { width: number; height: number }) => new Uint8ClampedArray(width * height * 4);
  const createMap = (shaderKey: string, margin = {}) => {
    const map = createTerrainMap() as any;
    Object.assign(map.terrainRenderData, {
      asset: { terrainTextures: [{ id: "path", index: 0, label: "Path", defaultRenderMode: { type: "custom", shaderKey } }], transitions: [] },
      terrainControl: { source: "", width: 2304, height: 768, palette: ["path"] },
      ...margin,
    });
    return map;
  };
  const render = async (map: any) => {
    const painted = () => ({ canvas: {} as HTMLCanvasElement, water: null });
    const create = vi.spyOn(TerrainWorkerClient, "create").mockImplementation(() => ({
      setData: () => undefined, sketch: async () => { throw new Error("no sketch"); }, paint: async () => painted(), dispose: () => undefined,
    }) as any);
    const { renderer, renderChunk } = createInstrumentedRenderer();
    const here = vi.spyOn(renderer as any, "paintChunkLayers").mockImplementation(painted);
    await renderer.renderMap(map);
    return { renderer, renderChunk, page: here.mock.calls.length, workers: create.mock.calls.length };
  };

  afterEach(() => {
    TerrainWorkerClient.configure();
    resetTerrainDrawings();
    vi.restoreAllMocks();
  });

  it("paints on the page a map that needs them when the game gives no worker, and only this one", async () => {
    registerTerrainDrawings({ presets: { strips: { draw } } });
    expect(await render(createMap("strips"))).toMatchObject({ page: 3, workers: 0 });
    vi.restoreAllMocks();
    expect(await render(createMap("carpet"))).toMatchObject({ page: 0 });
  });

  it("paints it in the worker of the game", async () => {
    registerTerrainDrawings({ presets: { strips: { draw } } });
    TerrainWorkerClient.configure(() => ({}) as Worker);
    expect(await render(createMap("strips"))).toMatchObject({ page: 0 });
  });

  it("says once that a drawing does not exist", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await render(createMap("unknown"));
    await render(createMap("unknown"));
    expect(warn.mock.calls.filter(([message]) => String(message).includes('"unknown"'))).toHaveLength(1);
  });

  it("paints again the chunks that read what a stream update changed", async () => {
    registerTerrainDrawings({ presets: { strips: { draw, margin: () => 200 } } });
    const stream = (generation: number, dirty: object) => createMap("strips", {
      version: `streamed:1:${generation}`,
      streamUpdate: { revision: "1", generation, activeRegions: [{ x: 0, y: 0, width: 2304, height: 768 }], dirtyRegions: [dirty] },
    });
    const { renderer, renderChunk } = await render(stream(1, { x: 0, y: 0, width: 2304, height: 768 }));
    renderChunk.mockClear();
    // 150 pixels from the second chunk
    await renderer.renderMap(stream(2, { x: 500, y: 0, width: 118, height: 768 }));
    expect(renderChunk.mock.calls.map(([key]) => key).sort()).toEqual(["0:0", "1:0"]);
  });

  it("paints on the page the walls of the game when it gives no worker, and the other walls in the worker", async () => {
    registerTerrainDrawings({ walls: { kit: { face: draw } } });
    const create = vi.spyOn(TerrainWorkerClient, "create").mockImplementation(() => ({ paintWalls: async () => [], dispose: () => undefined }) as any);
    const paintWalls = async (wallStyle: string) => {
      const { renderer } = createInstrumentedRenderer();
      const data = { ...createTerrainMap().terrainRenderData, morphologyFeatures: [{ id: "w", kind: "wall", params: { wallStyle }, strokes: [] }] };
      const here = vi.fn(async () => []);
      await (renderer as any).paintWalls(data, { type: "walls-occlusion", sliceWidth: 24 }, here);
      return here.mock.calls.length;
    };
    expect(await paintWalls("kit")).toBe(1);
    expect(create).not.toHaveBeenCalled();
    expect(await paintWalls("rock")).toBe(0);
  });
});
