import {
  builtInTerrainPresets,
  type RasterImage,
  type TerrainPresetInput,
} from "@rpgjs/render-map2d";
import type { StudioTerrainRenderData, TerrainTextureMetadata } from "../types";
import { findTerrainTexture, getTerrainRenderMode } from "./terrain-texture";

/** The pixels of a terrain texture, with what the terrain says about it. */
export interface TerrainDrawingTexture extends RasterImage {
  /** The texture as the terrain declares it. The fields RPGJS does not know are in `metadata.extra`. */
  readonly metadata: Readonly<TerrainTextureMetadata>;
}

/**
 * What a drawing of a ground receives. The buffers hold RGBA pixels, row by row, and cover the chunk being painted and the
 * `margin` of the drawing around it.
 */
export interface TerrainPresetDrawingInput extends Omit<TerrainPresetInput, "originX" | "originY" | "timeMs"> {
  /** Left of the buffers on the map, in pixels: a pattern placed from it continues from one chunk to the next. */
  originX: number;
  /** Top of the buffers on the map, in pixels. */
  originY: number;
  /** Id of the texture of the ground being drawn. */
  textureId: string;
  /**
   * Gives the pixels and the metadata of a texture of the terrain.
   *
   * @param id - Id of the texture. Defaults to the texture of the ground being drawn.
   * @returns The texture, or `undefined` when the terrain has none with this id.
   */
  texture(id?: string): TerrainDrawingTexture | undefined;
}

/** A drawing laid over the ground of the textures whose render mode is `{ type: "custom", shaderKey }`. */
export interface TerrainPresetDrawing {
  /**
   * How far from a pixel the drawing reads the mask, in map pixels. Too small, a seam shows between two chunks.
   * Defaults to three tiles.
   *
   * @param params - The `params` of the render mode of the texture.
   */
  margin?(params: Readonly<Record<string, unknown>>): number;
  /**
   * Draws over the ground. It must give the same pixels for the same place of the map whatever the chunk: no random number,
   * no clock, and nothing kept from one call to the next.
   *
   * @param input - The mask of the ground, its place on the map and its textures.
   * @returns RGBA pixels of `width` x `height`, laid over the ground.
   */
  draw(input: TerrainPresetDrawingInput): Uint8ClampedArray;
}

/** The terrain drawings of a game. */
export interface TerrainDrawings {
  /** Drawings of the grounds, by `shaderKey`. One with the key of a drawing of RPGJS replaces it. */
  presets?: Record<string, TerrainPresetDrawing>;
}

/** World tiles read around a chunk by a drawing that gives no margin. */
const DEFAULT_MARGIN_TILES = 3;

const presets = new Map<string, TerrainPresetDrawing>();
const warned = new Set<string>();

/**
 * @title Register terrain drawings
 *
 * Adds drawings to the terrain painter of Studio maps. Call it once, in a file imported by the page and by the terrain worker
 * (see the `terrainWorker` option of `provideStudioGame`), before the first map is painted. It is client side only, and works
 * in standalone RPG and MMORPG modes: the collisions and the data of the map do not change.
 *
 * A map that uses a registered drawing is painted by the page when the game gives no `terrainWorker`.
 *
 * @param drawings - The drawings to add. A key registered twice keeps the last drawing.
 *
 * @example
 * ```ts
 * import { registerTerrainDrawings } from "@rpgjs/studio/terrain";
 *
 * registerTerrainDrawings({
 *   presets: {
 *     // the textures with the render mode { type: "custom", shaderKey: "dots" }
 *     dots: {
 *       margin: () => 0,
 *       draw({ width, height, originX, originY, mask }) {
 *         const pixels = new Uint8ClampedArray(width * height * 4);
 *         for (let y = 0; y < height; y += 1) {
 *           for (let x = 0; x < width; x += 1) {
 *             const offset = (y * width + x) * 4;
 *             const dot = (originX + x) % 16 === 0 && (originY + y) % 16 === 0;
 *             if (dot && mask[offset + 3] > 0) pixels.set([255, 255, 255, 255], offset);
 *           }
 *         }
 *         return pixels;
 *       },
 *     },
 *   },
 * });
 * ```
 */
export function registerTerrainDrawings(drawings: TerrainDrawings): void {
  for (const [key, drawing] of Object.entries(drawings.presets ?? {})) {
    if (typeof drawing?.draw !== "function") {
      throw new TypeError(`[studio] the terrain drawing "${key}" has no draw function`);
    }
    presets.set(key, drawing);
  }
}

/** @internal Forgets the registered drawings and the warnings already given (tests). */
export function resetTerrainDrawings(): void {
  presets.clear();
  warned.clear();
}

const warnOnce = (key: string, message: string, ...details: unknown[]): void => {
  if (warned.has(key)) return;
  warned.add(key);
  console.warn(`[studio] ${message}`, ...details);
};

/** @internal Whether a ground with this key is drawn, by the game or by RPGJS. */
export const hasTerrainPreset = (shaderKey: string): boolean =>
  presets.has(shaderKey) || Object.prototype.hasOwnProperty.call(builtInTerrainPresets, shaderKey);

/** @internal How far around a chunk the drawing of a ground reads, in map pixels; 0 when nothing draws it. */
export function resolveTerrainPresetMargin(
  shaderKey: string,
  params: Readonly<Record<string, unknown>>,
  tileSize: number
): number {
  if (!hasTerrainPreset(shaderKey)) return 0;
  const fallback = tileSize * DEFAULT_MARGIN_TILES;
  const drawing = presets.get(shaderKey);
  if (!drawing?.margin) return fallback;
  try {
    const margin = drawing.margin(params);
    if (Number.isFinite(margin) && margin >= 0) return margin;
    warnOnce(`margin:${shaderKey}`, `the margin of the terrain drawing "${shaderKey}" is not a positive number: ${margin}`);
  } catch (error) {
    warnOnce(`margin:${shaderKey}`, `the margin of the terrain drawing "${shaderKey}" failed`, error);
  }
  return fallback;
}

/** @internal Runs the drawing of a ground. `null` when there is none, or when it failed: the ground stays as it is. */
export function drawTerrainPreset(shaderKey: string, input: TerrainPresetDrawingInput): Uint8ClampedArray | null {
  if (!hasTerrainPreset(shaderKey)) return null;
  const drawing = presets.get(shaderKey);
  if (!drawing) return builtInTerrainPresets[shaderKey]!(input);
  try {
    const pixels = drawing.draw(input);
    if (pixels?.length === input.width * input.height * 4) return pixels;
    warnOnce(
      `draw:${shaderKey}`,
      `the terrain drawing "${shaderKey}" is skipped: it must return ${input.width} x ${input.height} RGBA pixels`
    );
  } catch (error) {
    warnOnce(`draw:${shaderKey}`, `the terrain drawing "${shaderKey}" failed and is skipped`, error);
  }
  return null;
}

/** The render modes `custom` of the grounds of a map. Only a control texture is drawn with them. */
function getCustomModes(data: StudioTerrainRenderData): Array<{ shaderKey: string; params: Record<string, unknown> }> {
  if (!data.asset || !data.terrainControl) return [];
  return data.terrainControl.palette.flatMap((id, index) => {
    const mode = getTerrainRenderMode(findTerrainTexture(data.asset, id) ?? findTerrainTexture(data.asset, index));
    return mode.type === "custom" ? [{ shaderKey: mode.shaderKey, params: mode.params ?? {} }] : [];
  });
}

/** @internal The registered drawings a map needs: a worker that lacks one of them cannot paint it. */
export const getRegisteredTerrainDrawings = (data: StudioTerrainRenderData): string[] => [
  ...new Set(getCustomModes(data).map((mode) => mode.shaderKey).filter((key) => presets.has(key))),
];

/** @internal The drawings of `keys` that are not registered here. */
export const getMissingTerrainDrawings = (keys: readonly string[]): string[] => keys.filter((key) => !presets.has(key));

/** @internal How far the registered drawings of a map read: a change that close to a chunk changes its pixels. */
export const getRegisteredTerrainMargin = (data: StudioTerrainRenderData): number =>
  Math.max(
    0,
    ...getCustomModes(data)
      .filter((mode) => presets.has(mode.shaderKey))
      .map((mode) => resolveTerrainPresetMargin(mode.shaderKey, mode.params, data.tileSize))
  );

/** @internal Says once which grounds of a map ask for a drawing that does not exist. */
export function warnUnknownTerrainPresets(data: StudioTerrainRenderData): void {
  for (const { shaderKey } of getCustomModes(data)) {
    if (hasTerrainPreset(shaderKey)) continue;
    warnOnce(`unknown:${shaderKey}`, `no terrain drawing is registered for "${shaderKey}": the ground is painted without it`);
  }
}

/** @internal Says once that the worker of the game does not register what the page does. */
export function warnMissingWorkerDrawings(keys: readonly string[]): void {
  warnOnce(
    `worker:${keys.join(",")}`,
    `the terrain worker of the game does not register ${keys.map((key) => `"${key}"`).join(", ")}: the page paints the terrain. Import the same file of drawings in the worker.`
  );
}
