"use client";

import { provideClientMapStreaming } from "@rpgjs/client";
import MapComponentV2 from "./components/draw-map-v2.ce";
import loadMap, { preloadMap } from "./map-loader";
import { mergeStudioTerrainSets } from "./map-renderer/terrain-renderer/terrain-set-atlas";
import { resolveAssetSource } from "./spritesheet-utils";
import {
  applyStudioMapStreamChunk,
  createStudioMapStreamState,
  getStudioMapStreamData,
  removeStudioMapStreamChunk,
  replaceStudioMapStreamTerrain,
  type StudioMapStreamChunkData,
  type StudioMapStreamManifestData,
  type StudioMapStreamState,
} from "./map-streaming";

export function resolveStreamedAudioSource(value: unknown): string {
  if (!value) return "";
  if (typeof value === "string") {
    const source = value.trim();
    if (source.startsWith("{")) {
      try {
        return resolveStreamedAudioSource(JSON.parse(source));
      } catch {
        // not JSON, treat as a plain file name
      }
    }
    return resolveAssetSource(source);
  }
  if (typeof value === "object") {
    const media = value as Record<string, unknown>;
    const source = media.fileName ?? media.src ?? media.url;
    return typeof source === "string" ? resolveAssetSource(source) : "";
  }
  return "";
}

/** Makes one picture of the terrain sets of the map, as the direct loader does: the chunks are then drawn from it. */
async function mergeStreamedTerrainSets(state: StudioMapStreamState): Promise<void> {
  const terrain = state.manifest.renderData.map.terrainRenderData;
  if (!terrain) return;
  const merged = await mergeStudioTerrainSets(terrain);
  if (merged !== terrain) replaceStudioMapStreamTerrain(state, merged);
}

export function createStudioMapClientProviders(): any[] {
  const terrains = new WeakMap<StudioMapStreamState, Promise<void>>();
  const providers = provideClientMapStreaming<
    StudioMapStreamManifestData,
    StudioMapStreamChunkData,
    StudioMapStreamState
  >({
    adapter: {
      component: MapComponentV2,
      createState: (manifest) => {
        const state = createStudioMapStreamState(manifest);
        terrains.set(state, mergeStreamedTerrainSets(state).catch((error) => {
          console.warn("[StudioGame] the terrain sets of the map could not be merged", error);
        }));
        return state;
      },
      applyChunk: applyStudioMapStreamChunk,
      removeChunk: removeStudioMapStreamChunk,
      getData: getStudioMapStreamData,
      getParams: (manifest) => ({
        backgroundMusic: resolveStreamedAudioSource(
          manifest.renderData.map.params?.backgroundMusic
        ),
        backgroundAmbientSound: resolveStreamedAudioSource(
          manifest.renderData.map.params?.backgroundAmbientSound
        ),
      }),
    },
    directLoad: loadMap,
    preload: preloadMap,
  });
  return providers.map((provider: any) => ({
    ...provider,
    useFactory: (context: unknown) => waitForTerrains(provider.useFactory(context), terrains),
  }));
}

/** The map is given once its terrain is ready, and published again when a new revision brings another one. */
function waitForTerrains(service: any, terrains: WeakMap<StudioMapStreamState, Promise<void>>): any {
  const load = service.load.bind(service);
  const followed = new WeakSet<object>();
  service.load = async (mapId: string) => {
    const map = await load(mapId);
    const controller: any = map?.streamController;
    if (!controller) return map;
    if (!followed.has(controller)) {
      followed.add(controller);
      const reset = controller.reset.bind(controller);
      controller.reset = (manifest: unknown) => {
        reset(manifest);
        const state = controller.state;
        terrains.get(state)?.then(() => {
          if (controller.state === state) controller.publish();
        });
      };
    }
    await terrains.get(controller.state);
    return controller.toMapData();
  };
  return service;
}
