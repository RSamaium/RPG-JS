/// <reference path="./types/canvas-engine.d.ts" />

import { inject, provideClientMapStreaming, RpgClientEngine, WebSocketToken, type AbstractWebsocket } from "@rpgjs/client";
import { TiledParser } from "@canvasengine/tiled";
import { Assets } from "pixi.js";
import client from "./client";
import Tiled from "./tiled.ce";
import { tilesetImages } from "./tileset-images";
import { prepareTiledPhysicsData } from "./physics";
import type { TiledMapOptions } from "./index";
import {
  applyTiledMapStreamChunk,
  createTiledMapStreamState,
  removeTiledMapStreamChunk,
  type TiledMapStreamChunkData,
  type TiledMapStreamManifestData,
  type TiledMapStreamState,
} from "./streaming";

interface TiledMapFiles {
  source: string;
  parsedMap: any;
}

/** Descriptions of the maps loaded in advance, each used once. */
const loadedInAdvance = new Map<string, TiledMapFiles>();

async function fetchText(url: string, what: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Unable to load ${what}: ${response.status} ${response.statusText}`);
  return response.text();
}

async function fetchTiledMap(map: string, basePath: string): Promise<TiledMapFiles> {
  const source = await fetchText(`${basePath}/${map}.tmx`, `Tiled map '${map}'`);
  const parsedMap = new TiledParser(source).parseMap();
  parsedMap.tilesets = await Promise.all(parsedMap.tilesets.map(async (tileset: any) => {
    const data = await fetchText(`${basePath}/${tileset.source}`, `Tiled tileset '${tileset.source}'`);
    const parsedTileset = new TiledParser(data).parseTileset();
    parsedTileset.image.source = `${basePath}/${parsedTileset.image.source}`;
    return { ...tileset, ...parsedTileset };
  }));
  return { source, parsedMap };
}

/**
 * Download the files of a map the player may go to soon. Standalone only: in MMORPG mode, the TMX and TSX files stay on
 * the server.
 */
export function preloadTiledMap(map: string, options: TiledMapOptions): Promise<void> | undefined {
  if (inject<AbstractWebsocket>(WebSocketToken)?.mode !== "standalone") return undefined;
  return (async () => {
    const files = await fetchTiledMap(map, options.basePath);
    // One at a time: the current map keeps the connection.
    for (const url of tilesetImages(files.parsedMap)) {
      const response = await fetch(url, { priority: "low" });
      // Read to the end, or the browser does not keep it.
      await response.blob();
    }
    loadedInAdvance.set(map, files);
  })();
}

export async function loadDirectTiledMap(map: string, options: TiledMapOptions) {
  const { source, parsedMap } = loadedInAdvance.get(map) ?? await fetchTiledMap(map, options.basePath);
  loadedInAdvance.delete(map);
  const { sceneLoading } = inject(RpgClientEngine);
  // The map appears complete. A missing picture is reported by the component that draws it.
  await Promise.all(tilesetImages(parsedMap).map((url) => sceneLoading.track(Assets.load(url)).catch(() => undefined)));
  const mapObject: any = {
    data: source,
    component: Tiled,
    parsedMap,
    id: map,
    params: { basePath: options.basePath },
  };
  prepareTiledPhysicsData(mapObject, mapObject);
  await options.onLoadMap?.(map);
  return mapObject;
}

export function createTiledMapClientProviders(
  options: TiledMapOptions,
): { client: typeof client; providers: any[] } {
  return {
    client,
    providers: [
      ...provideClientMapStreaming<TiledMapStreamManifestData, TiledMapStreamChunkData, TiledMapStreamState>({
        adapter: {
          component: Tiled,
          createState: createTiledMapStreamState,
          applyChunk: applyTiledMapStreamChunk,
          removeChunk: removeTiledMapStreamChunk,
          getData: (state) => state.parsedMap,
          getParams: (manifest) => ({ basePath: manifest.renderData.basePath }),
        },
        directLoad: (map) => loadDirectTiledMap(map, options),
        preload: (map) => preloadTiledMap(map, options),
      }),
    ],
  };
}
