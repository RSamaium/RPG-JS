import { MapStreamClientController } from "@rpgjs/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createStudioMapClientProviders } from "./client-provider";
import { compileStudioMapStream, prepareStudioMapPayload } from "./map-streaming";

vi.mock("./components/draw-map-v2.ce", () => ({ default: {} }));
vi.mock("./map-loader", () => ({ default: vi.fn(), preloadMap: vi.fn() }));
// The loader of the client, with the packets given by the test instead of a connection
vi.mock("@rpgjs/client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@rpgjs/client")>(),
  provideClientMapStreaming: ({ adapter }: any) => [{
    useFactory: (packet: any) => ({
      load: async () => {
        const controller = new MapStreamClientController(adapter, packet.manifest);
        controller.receive(packet);
        return controller.toMapData();
      },
    }),
  }],
}));

const terrainSet = (id: string, texture: string) => ({
  _id: id,
  fileName: `${id}.png`,
  metadata: { textureGrid: { columns: 1, rows: 1, tileSize: 48 }, terrainTextures: [{ id: texture, index: 0 }] },
});

function packetOf(terrainSets: string[]) {
  const definition = compileStudioMapStream(prepareStudioMapPayload({
    _id: "town",
    updatedAt: "revision-1",
    creationDetails: { version: "v2" },
    params: { width: 4, height: 4, baseTerrain: terrainSet("summer", "grass"), terrainTilesets: [terrainSet("summer", "grass"), terrainSet("winter", "snow")] },
    terrainLayer: { width: 192, height: 192, tileSize: 48, terrainSets },
    terrain: [], terrainByTileset: [], elementsLow: [], elementsHigh: [], elementsAlwaysLow: [],
  }), { chunkSize: 4 });
  return { mapId: "town", manifest: definition.manifest, chunks: Object.values(definition.chunks), removed: [] as string[] };
}

const loaderOf = (packet: unknown) => createStudioMapClientProviders()[0].useFactory(packet);

function mockPictures() {
  vi.stubGlobal("Image", class {
    width = 48;
    height = 48;
    onload?: () => void;
    set src(_source: string) { queueMicrotask(() => this.onload?.()); }
  });
  const createElement = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation(((tag: string) => tag === "canvas"
    ? { getContext: () => ({ drawImage() {} }), toDataURL: () => "data:both" }
    : createElement(tag)) as any);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a streamed map with several terrain sets", () => {
  it("is drawn from one picture that holds them all, as the direct loader does", async () => {
    mockPictures();
    const loader = loaderOf(packetOf(["summer", "winter"]));

    const { terrainRenderData } = (await loader.load("town")).data;

    expect(terrainRenderData.sourceTexture).toBe("data:both");
    expect(terrainRenderData.asset.terrainTextures.map((texture: { id: string }) => texture.id)).toEqual(["grass", "snow"]);
    expect(terrainRenderData.streamUpdate.activeRegions).toHaveLength(1);
  });

  it("puts them together again when the map is published while the player is on it", async () => {
    mockPictures();
    const packet = packetOf(["summer", "winter"]);
    const loader = loaderOf(packet);
    const map = await loader.load("town");
    const shown = { data: Object.assign(() => map, { set: vi.fn() }), replaceStreamedStaticHitboxes() {}, clearStreamedStaticHitboxes() {} };
    map.streamController.attach(shown);

    const manifest = { ...packet.manifest, revision: "revision-2" };
    map.streamController.reset(manifest);
    map.streamController.receive({ ...packet, manifest });

    await vi.waitFor(() => expect(shown.data.set.mock.lastCall?.[0].data.terrainRenderData).toMatchObject({
      sourceTexture: "data:both",
      streamUpdate: { revision: "revision-2", dirtyRegions: [expect.any(Object)] },
    }));
  });

  it("changes nothing for a map with one set", async () => {
    const loader = loaderOf(packetOf([]));

    const { terrainRenderData } = (await loader.load("town")).data;

    expect(terrainRenderData.sourceTexture).toContain("summer.png");
  });
});
