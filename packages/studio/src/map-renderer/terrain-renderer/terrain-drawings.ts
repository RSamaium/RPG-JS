import {
  builtInTerrainPresets,
  type RasterImage,
  type TerrainPresetInput,
} from "@rpgjs/render-map2d";
import type { StudioTerrainMorphologyFeature, StudioTerrainRenderData, TerrainTextureMetadata } from "../types";
import { findTerrainTexture, getTerrainRenderMode, shouldRenderTerrainGridWithSoftMasks } from "./terrain-texture";
import { getTerrainMorphologyMaskPadding } from "./terrain-morphology-size";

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

/** What the drawings of a wall and of the edges between grounds receive. The buffers hold RGBA pixels, row by row. */
export interface TerrainDrawingInput {
  width: number;
  height: number;
  /** Left of the buffers on the map, in pixels: a pattern placed from it continues from one chunk, or one wall, to the next. */
  originX: number;
  /** Top of the buffers on the map, in pixels. */
  originY: number;
  /** Size of a tile of the map, in pixels. */
  tileSize: number;
  /**
   * Gives the pixels and the metadata of a texture of the terrain.
   *
   * @param id - Id of the texture.
   * @returns The texture, or `undefined` when the terrain has none with this id.
   */
  texture(id: string): TerrainDrawingTexture | undefined;
}

/** What the drawing of a wall receives. The buffers cover the whole wall, with the room its face takes below it. */
export interface TerrainWallDrawingInput extends TerrainDrawingInput {
  /** RGBA pixels, opaque where the top of the wall is. The face goes down from its lower edges. */
  mask: Uint8ClampedArray;
  /** Height of the face, in pixels. */
  faceHeight: number;
  /** The `params` of the wall: `wallStyle`, `textureId`, `surfaceTextureId` and the ones of the game. */
  params: Readonly<Record<string, unknown>>;
}

/** The drawing of the walls whose `params.wallStyle` is its key. A part that is not given draws nothing. */
export interface TerrainWallDrawing {
  /**
   * Draws what is on the floor, always under the characters: the top of the wall, its shadow on the ground.
   *
   * @param input - The mask of the wall, its place on the map and its textures.
   * @returns RGBA pixels of `width` x `height`.
   */
  base?(input: TerrainWallDrawingInput): Uint8ClampedArray;
  /**
   * Draws what stands up, and hides a character behind it: the face and the foot. The shadow that the lights of the map give
   * to the wall starts from the bottom of these pixels.
   *
   * @param input - The mask of the wall, its place on the map and its textures.
   * @returns RGBA pixels of `width` x `height`.
   */
  face?(input: TerrainWallDrawingInput): Uint8ClampedArray;
}

/** What the drawing of the edges between grounds receives, for the chunk being painted and the `margin` around it. */
export interface TerrainGroundEdgesInput extends TerrainDrawingInput {
  /** The ids of the textures used as grounds. */
  grounds: readonly string[];
  /** The ground of each pixel, as an index in `grounds`; `-1` where there is none. */
  ground: Int32Array;
  /** RGBA pixels already drawn: the grounds, blended, with their own drawings. */
  pixels: Uint8ClampedArray;
}

/** The drawing of the edges between grounds, laid over them once they are composed. */
export interface TerrainGroundEdgesDrawing {
  /**
   * How far from a pixel the drawing reads, in map pixels. Too small, a seam shows between two chunks. Defaults to three tiles.
   *
   * @param textures - The textures used as grounds by the map.
   */
  margin?(textures: readonly Readonly<TerrainTextureMetadata>[]): number;
  /**
   * Draws over the grounds. It must give the same pixels for the same place of the map whatever the chunk.
   *
   * @param input - The ground of each pixel, what is already drawn and the textures.
   * @returns RGBA pixels of `width` x `height`, laid over the grounds.
   */
  draw(input: TerrainGroundEdgesInput): Uint8ClampedArray;
}

/** The terrain drawings of a game. */
export interface TerrainDrawings {
  /** Drawings of the grounds, by `shaderKey`. One with the key of a drawing of RPGJS replaces it. */
  presets?: Record<string, TerrainPresetDrawing>;
  /** Drawings of the walls, by `wallStyle`. One with the key of a style of RPGJS (`rock`) replaces it. */
  walls?: Record<string, TerrainWallDrawing>;
  /** Drawing of the edges between grounds, for every map with several grounds. There is one: the last registered is used. */
  groundEdges?: TerrainGroundEdgesDrawing;
}

/** World tiles read around a chunk by a drawing that gives no margin. */
const DEFAULT_MARGIN_TILES = 3;

const presets = new Map<string, TerrainPresetDrawing>();
const walls = new Map<string, TerrainWallDrawing>();
let groundEdges: TerrainGroundEdgesDrawing | undefined;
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
  for (const [key, drawing] of Object.entries(drawings.walls ?? {})) {
    if (typeof drawing?.base !== "function" && typeof drawing?.face !== "function") {
      throw new TypeError(`[studio] the wall drawing "${key}" has no base and no face function`);
    }
    walls.set(key, drawing);
  }
  if (drawings.groundEdges) {
    if (typeof drawings.groundEdges.draw !== "function") {
      throw new TypeError("[studio] the drawing of the ground edges has no draw function");
    }
    groundEdges = drawings.groundEdges;
  }
}

/** @internal Forgets the registered drawings and the warnings already given (tests). */
export function resetTerrainDrawings(): void {
  presets.clear();
  walls.clear();
  groundEdges = undefined;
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

/** The margin a drawing gives, or the default one when it gives none or one that cannot be used. */
function readMargin(name: string, margin: (() => number) | undefined, tileSize: number): number {
  const fallback = tileSize * DEFAULT_MARGIN_TILES;
  if (!margin) return fallback;
  try {
    const value = margin();
    if (Number.isFinite(value) && value >= 0) return value;
    warnOnce(`margin:${name}`, `the margin of the terrain drawing "${name}" is not a positive number: ${value}`);
  } catch (error) {
    warnOnce(`margin:${name}`, `the margin of the terrain drawing "${name}" failed`, error);
  }
  return fallback;
}

/** Runs a drawing of the game. `null` when it failed: what it draws is left out. */
function runDrawing(name: string, { width, height }: { width: number; height: number }, draw: () => Uint8ClampedArray): Uint8ClampedArray | null {
  try {
    const pixels = draw();
    if (pixels?.length === width * height * 4) return pixels;
    warnOnce(`draw:${name}`, `the terrain drawing "${name}" is skipped: it must return ${width} x ${height} RGBA pixels`);
  } catch (error) {
    warnOnce(`draw:${name}`, `the terrain drawing "${name}" failed and is skipped`, error);
  }
  return null;
}

/** @internal How far around a chunk the drawing of a ground reads, in map pixels; 0 when nothing draws it. */
export function resolveTerrainPresetMargin(
  shaderKey: string,
  params: Readonly<Record<string, unknown>>,
  tileSize: number
): number {
  if (!hasTerrainPreset(shaderKey)) return 0;
  const drawing = presets.get(shaderKey);
  return readMargin(`presets.${shaderKey}`, drawing?.margin && (() => drawing.margin!(params)), tileSize);
}

/** @internal Runs the drawing of a ground. `null` when there is none, or when it failed: the ground stays as it is. */
export function drawTerrainPreset(shaderKey: string, input: TerrainPresetDrawingInput): Uint8ClampedArray | null {
  if (!hasTerrainPreset(shaderKey)) return null;
  const drawing = presets.get(shaderKey);
  if (!drawing) return builtInTerrainPresets[shaderKey]!(input);
  return runDrawing(`presets.${shaderKey}`, input, () => drawing.draw(input));
}

/** @internal The drawing of the game for a wall, if it has one. */
export const getWallDrawing = (feature: StudioTerrainMorphologyFeature): TerrainWallDrawing | undefined =>
  feature.kind === "wall" ? walls.get(String(feature.params.wallStyle ?? "")) : undefined;

/** @internal Runs a part of the drawing of a wall. `null` when it has no such part, or when it failed. */
export function drawWallPart(
  feature: StudioTerrainMorphologyFeature,
  part: "base" | "face",
  input: TerrainWallDrawingInput
): Uint8ClampedArray | null {
  const drawing = getWallDrawing(feature);
  return drawing?.[part] ? runDrawing(`walls.${feature.params.wallStyle}.${part}`, input, () => drawing[part]!(input)) : null;
}

/** The ids of the grounds of a map, when the edges between them can be drawn. */
function getGrounds(data: StudioTerrainRenderData): string[] {
  if (!data.asset) return [];
  const ids = data.terrainControl?.palette
    ?? (shouldRenderTerrainGridWithSoftMasks(data) ? data.asset.terrainTextures.map((texture) => texture.id) : []);
  return [...new Set(ids)];
}

/** @internal How far around a chunk the drawing of the ground edges reads, in map pixels; 0 when the map has none. */
export function resolveGroundEdgesMargin(data: StudioTerrainRenderData): number {
  const drawing = groundEdges;
  const grounds = getGrounds(data);
  if (!drawing || grounds.length < 2) return 0;
  const textures = (data.asset?.terrainTextures ?? []).filter((texture) => grounds.includes(texture.id));
  return readMargin("groundEdges", drawing.margin && (() => drawing.margin!(textures)), data.tileSize);
}

/** @internal Whether the edges between the grounds of a map are drawn by the game. */
export const hasGroundEdges = (data: StudioTerrainRenderData): boolean => groundEdges !== undefined && getGrounds(data).length > 1;

/** @internal Runs the drawing of the ground edges. `null` when there is none, or when it failed. */
export function drawGroundEdges(input: TerrainGroundEdgesInput): Uint8ClampedArray | null {
  const drawing = groundEdges;
  return drawing ? runDrawing("groundEdges", input, () => drawing.draw(input)) : null;
}

/** The render modes `custom` of the grounds of a map. Only a control texture is drawn with them. */
function getCustomModes(data: StudioTerrainRenderData): Array<{ shaderKey: string; params: Record<string, unknown> }> {
  if (!data.asset || !data.terrainControl) return [];
  return data.terrainControl.palette.flatMap((id, index) => {
    const mode = getTerrainRenderMode(findTerrainTexture(data.asset, id) ?? findTerrainTexture(data.asset, index));
    return mode.type === "custom" ? [{ shaderKey: mode.shaderKey, params: mode.params ?? {} }] : [];
  });
}

/** @internal The registered drawings a map, or only its walls, needs: a worker that lacks one of them cannot paint it. */
export const getRegisteredTerrainDrawings = (data: StudioTerrainRenderData, only?: "walls"): string[] => {
  const wallNames = data.morphologyFeatures.filter(getWallDrawing).map((feature) => `walls.${feature.params.wallStyle}`);
  if (only) return [...new Set(wallNames)];
  const presetNames = getCustomModes(data).filter((mode) => presets.has(mode.shaderKey)).map((mode) => `presets.${mode.shaderKey}`);
  return [...new Set([...presetNames, ...wallNames, ...(hasGroundEdges(data) ? ["groundEdges"] : [])])];
};

/** @internal The drawings of `names` that are not registered here. */
export const getMissingTerrainDrawings = (names: readonly string[]): string[] => {
  const known = new Set([
    ...[...presets.keys()].map((key) => `presets.${key}`),
    ...[...walls.keys()].map((key) => `walls.${key}`),
    ...(groundEdges ? ["groundEdges"] : []),
  ]);
  return names.filter((name) => !known.has(name));
};

/** @internal How far the registered drawings of a map reach: a change that close to a chunk changes its pixels. */
export const getRegisteredTerrainMargin = (data: StudioTerrainRenderData): number =>
  Math.max(
    resolveGroundEdgesMargin(data),
    ...getCustomModes(data)
      .filter((mode) => presets.has(mode.shaderKey))
      .map((mode) => resolveTerrainPresetMargin(mode.shaderKey, mode.params, data.tileSize)),
    ...data.morphologyFeatures.filter((feature) => getWallDrawing(feature)?.base).map(getTerrainMorphologyMaskPadding)
  );

/** @internal Says once which grounds and which walls of a map ask for a drawing that does not exist. */
export function warnUnknownTerrainDrawings(data: StudioTerrainRenderData): void {
  for (const { shaderKey } of getCustomModes(data)) {
    if (hasTerrainPreset(shaderKey)) continue;
    warnOnce(`unknown:${shaderKey}`, `no terrain drawing is registered for "${shaderKey}": the ground is painted without it`);
  }
  for (const feature of data.morphologyFeatures) {
    const style = feature.params.wallStyle;
    if (feature.kind !== "wall" || !style || style === "rock" || getWallDrawing(feature)) continue;
    warnOnce(`unknown-wall:${style}`, `no wall drawing is registered for "${style}": the wall is painted with the default style`);
  }
}

/** @internal Says once that the worker of the game does not register what the page does. */
export function warnMissingWorkerDrawings(keys: readonly string[]): void {
  warnOnce(
    `worker:${keys.join(",")}`,
    `the terrain worker of the game does not register ${keys.map((key) => `"${key}"`).join(", ")}: the page paints the terrain. Import the same file of drawings in the worker.`
  );
}
