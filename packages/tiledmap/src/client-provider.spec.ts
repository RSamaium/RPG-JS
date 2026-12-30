import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { game, load } = vi.hoisted(() => ({
  game: { mode: "standalone", track: vi.fn(<T>(file: Promise<T>) => file) },
  load: vi.fn(async (_url: string) => ({})),
}));
vi.mock("pixi.js", async (original) => ({ ...await original<typeof import("pixi.js")>(), Assets: { load } }));
vi.mock("./tiled.ce", () => ({ default: {} }));
vi.mock("./client", () => ({ default: {} }));
vi.mock("./physics", () => ({ prepareTiledPhysicsData: vi.fn() }));
vi.mock("@rpgjs/client", async () => {
  const RpgClientEngine = class {};
  const WebSocketToken = "socket";
  return {
    RpgClientEngine,
    WebSocketToken,
    provideClientMapStreaming: vi.fn(),
    inject: (token: unknown) => token === WebSocketToken ? { mode: game.mode } : { sceneLoading: { track: game.track } },
  };
});

import { loadDirectTiledMap, preloadTiledMap } from "./client-provider";

const tmx = `<?xml version="1.0"?><map version="1.10" orientation="orthogonal" width="1" height="1" tilewidth="32" tileheight="32">
<tileset firstgid="1" source="grass.tsx"/><tileset firstgid="5" source="walls.tsx"/>
<layer id="1" name="ground" width="1" height="1"><data encoding="csv">1</data></layer></map>`;
const tsx = (name: string) => `<?xml version="1.0"?><tileset name="${name}" tilewidth="32" tileheight="32" tilecount="4" columns="2"><image source="${name}.png" width="64" height="64"/></tileset>`;
const options = { basePath: "map" };

describe("the files of a Tiled map in standalone mode", () => {
  const requests: string[] = [];
  beforeEach(() => {
    requests.length = 0;
    game.mode = "standalone";
    vi.clearAllMocks();
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      requests.push(url);
      if (url.includes("missing")) return new Response("", { status: 404 });
      return new Response(url.endsWith(".tmx") ? tmx : url.endsWith(".tsx") ? tsx(url.split("/")[1].slice(0, -4)) : "picture");
    }));
  });
  afterEach(() => void vi.unstubAllGlobals());

  it("shows the map with its pictures, and counts them", async () => {
    const map = await loadDirectTiledMap("town", options);
    expect(load.mock.calls.flat()).toEqual(["map/grass.png", "map/walls.png"]);
    expect(game.track).toHaveBeenCalledTimes(2);
    expect(map.parsedMap.tilesets.map((tileset: any) => [tileset.firstgid, tileset.image.source])).toEqual([[1, "map/grass.png"], [5, "map/walls.png"]]);
  });

  it("still opens a map that lacks a picture", async () => {
    load.mockRejectedValueOnce(new Error("404"));
    await expect(loadDirectTiledMap("town", options)).resolves.toMatchObject({ id: "town" });
  });

  it("downloads a map in advance without drawing it, then uses it once", async () => {
    await preloadTiledMap("cave", options);
    expect(requests).toEqual(["map/cave.tmx", "map/grass.tsx", "map/walls.tsx", "map/grass.png", "map/walls.png"]);
    expect(fetch).toHaveBeenLastCalledWith("map/walls.png", { priority: "low" });
    expect(load).not.toHaveBeenCalled();

    requests.length = 0;
    await loadDirectTiledMap("cave", options);
    expect(requests).toEqual([]);
    await loadDirectTiledMap("cave", options);
    expect(requests).toContain("map/cave.tmx");
  });

  it("does not keep a map that failed", async () => {
    await expect(preloadTiledMap("missing", options)).rejects.toThrow("Unable to load Tiled map 'missing': 404");
    await expect(loadDirectTiledMap("missing", options)).rejects.toThrow("missing");
  });

  it("reads nothing in MMORPG mode: the sources stay on the server", () => {
    game.mode = "mmorpg";
    expect(preloadTiledMap("cave", options)).toBeUndefined();
    expect(requests).toEqual([]);
  });
});
