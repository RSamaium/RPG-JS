import type { ElementLiquidRegion } from "../element-submersion";
import {
  resolveTerrainLiquidPalette,
  type TerrainLiquidPalette,
  composeTerrainLayerPixels,
  renderNineSlice,
  resolveTerrainMorphologyLiquidGeometry,
  type RasterImage,
  type TerrainMorphologyLiquidEdgeMetrics,
} from "@rpgjs/render-map2d";
import { createCanvasElement } from "../canvas-env";
import {
  drawGroundEdges,
  drawTerrainPreset,
  drawWallPart,
  getWallDrawing,
  hasGroundEdges,
  resolveGroundEdgesMargin,
  resolveTerrainPresetMargin,
  type TerrainDrawingTexture,
} from "./terrain-drawings";
import { getTerrainMorphologyHeight, getTerrainMorphologyMaskPadding } from "./terrain-morphology-size";
import { paintTerrainSketch } from "./terrain-sketch";
import { createRockFacePixels, renderRockFacePixels } from "./rock-face-pattern";
import {
  STUDIO_TERRAIN_TILE_SIZE,
  type TerrainAssetMetadata,
  type TerrainRenderMode,
  type TerrainTextureMetadata,
  type StudioCollisionPolygon,
  type StudioTerrainControlTexture,
  type StudioTerrainMorphologyFeature,
  type StudioTerrainRenderBounds,
  type StudioTerrainRenderData,
  type StudioTerrainRockTexture,
  type StudioTerrainStreamUpdate,
  type StudioWaterAnimationOptions,
} from "../types";
import {
  createTerrainPatternCanvas,
  findTerrainTexture,
  getTerrainRenderMode,
  isWaterTerrainTexture,
  resolveEffectiveTerrainTextureGrid,
  resolveTerrainTileAtlasSourceRect,
  resolveTerrainTextureSourceRect,
  shouldRenderTerrainGridWithSoftMasks,
} from "./terrain-texture";
import type { StudioViewportBounds } from "../viewport-culling";



export { getTerrainMorphologyHeight, getTerrainMorphologyMaskPadding, shouldRenderTerrainGridWithSoftMasks };

export const DEFAULT_CHUNK_SIZE = 768;
export const SOLID_BLACK_TERRAIN_TEXTURE_ID = "__solid_black__";
export const WATER_ANIMATION_FRAME_DURATION = 1 / 30;
/**
 * Time the water may take in one update (ms). Each water overlay is a chunk-sized canvas drawn on the CPU; with several of
 * them in view, drawing all of them every update stalls the game loop. The ones that do not fit wait for the next update.
 */
export const WATER_UPDATE_BUDGET_MS = 6;
export const ROCK_FACE_TEXTURE_WIDTH = 256;
export const ROCK_FACE_TEXTURE_HEIGHT = 128;

/** Water animation inputs of a chunk, made without Pixi (in the terrain worker or on the page). */
/** What the water animation draws into: the canvases of an overlay, without its Pixi sprite. */
export interface TerrainWaterAnimationTarget {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  frame: CanvasBuffer;
  waveMask: CanvasBuffer;
  surface: HTMLCanvasElement;
  regions: TerrainWaterRegion[];
  originX: number;
  originY: number;
}

/** A canvas the wall occlusion or the wall shadow is made of, with where and how the page places it. */
export interface TerrainWallSlice {
  canvas: HTMLCanvasElement;
  x: number;
  y: number;
  zIndex: number;
  label: string;
}

export interface TerrainWaterOverlayData {
  overlayBounds: { x: number; y: number; width: number; height: number };
  regions: TerrainWaterRegion[];
  surface: HTMLCanvasElement;
}

export interface TerrainWaterRegion {
  mask: HTMLCanvasElement;
  bounds: { x: number; y: number; width: number; height: number };
  phase: number;
  speed: number;
  intensity: number;
  direction: number;
  seed: number;
}

/** @internal */
export interface TerrainWaterWaveOptions {
  speed: number;
  intensity: number;
  direction: number;
}

/** @internal */
export interface TerrainHoleWaveDescriptor {
  feature: StudioTerrainMorphologyFeature;
  options: TerrainWaterWaveOptions;
}

/** @internal */
export interface TerrainWaveRenderStrength {
  refractionAlpha: number;
  refractionAcrossAmplitude: number;
  refractionFlowAmplitude: number;
  glowAlpha: number;
  waveAlpha: number;
  lineWidth: number;
}

/** @internal */
export interface CanvasOffsetDrawRegion {
  sourceX: number;
  sourceY: number;
  destinationX: number;
  destinationY: number;
  width: number;
  height: number;
}

export interface TerrainViewportBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ImageBuffer {
  key: string;
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface TerrainControlLayer {
  terrainTextureId: string;
  paletteIndex: number;
  source: { x: number; y: number; width: number; height: number };
}

export interface TerrainControlRenderLayer {
  terrainTextureId: string;
  paletteIndex: number;
  priority: number;
  blendRadius: number;
  mode: TerrainRenderMode;
}

export interface CanvasBuffer {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
}

export interface TerrainMorphologyMaskBuffer {
  canvas: HTMLCanvasElement;
  bounds: { x: number; y: number; width: number; height: number };
  alphaBounds?: { minX: number; minY: number; maxX: number; maxY: number };
}

interface LiquidSurface {
  mask: TerrainMorphologyMaskBuffer;
  smoothedMask: TerrainMorphologyMaskBuffer;
  fillMask: TerrainMorphologyMaskBuffer;
  geometry: ReturnType<typeof resolveTerrainMorphologyLiquidGeometry>;
}

/** How far around a chunk the edges of a liquid are made from: their widths and blurs stay within it. */
const LIQUID_EDGE_REACH = 96;

/** Gives the memory of canvases back at once, without waiting for the garbage collector. */
function releaseCanvases(canvases: HTMLCanvasElement[]): void {
  for (const canvas of canvases) {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export interface TerrainWallRenderParts {
  mask: TerrainMorphologyMaskBuffer;
  topEdge: TerrainMorphologyMaskBuffer;
  bottomEdge: TerrainMorphologyMaskBuffer;
  faceMask: TerrainMorphologyMaskBuffer;
  leftEdge: TerrainMorphologyMaskBuffer;
  rightEdge: TerrainMorphologyMaskBuffer;
  smoothness: number;
  height: number;
}

export interface TerrainHoleRenderParts {
  mask: TerrainMorphologyMaskBuffer;
  topEdge: TerrainMorphologyMaskBuffer;
  bottomEdge: TerrainMorphologyMaskBuffer;
  faceMask: TerrainMorphologyMaskBuffer;
  softFaceMask: TerrainMorphologyMaskBuffer;
  leftEdge: TerrainMorphologyMaskBuffer;
  rightEdge: TerrainMorphologyMaskBuffer;
  smoothness: number;
  depth: number;
}

export interface TerrainHoleFillGeometry {
  dropY: number;
  inset: number;
  level: number;
}

/** @internal */
export interface RgbaColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface StudioTerrainWallShadowStyle {
  offsetX: number;
  offsetY: number;
  blur: number;
  alpha: number;
  color: string;
}

export interface StudioTerrainChunkRendererOptions {
  /** Renderer chunk size in world pixels. */
  chunkSize?: number;
  /** Draw collision polygons into regenerated terrain chunks. */
  debugCollisions?: boolean;
  /** Render wall foreground separately from the terrain base. */
  splitWallForeground?: boolean;
  /** Consolidated client stream update used for spatial invalidation. */
  streamUpdate?: StudioTerrainStreamUpdate | null;
  /** Local world viewport used to lazily rasterize non-streamed terrain. */
  viewportBounds?: StudioViewportBounds | null;
  /** Extra world pixels rasterized around the current viewport. */
  viewportMargin?: number;
  /** The bounds are painted ahead, for later: what is seen stays the last viewport given without this option. */
  background?: boolean;
}

export function decodeTerrainControlRegion(
  region: NonNullable<StudioTerrainControlTexture["regions"]>[number]
): Uint8ClampedArray | null {
  try {
    const binary = atob(region.data);
    const encoded = Uint8Array.from(binary, (character) =>
      character.charCodeAt(0)
    );
    const expectedLength = region.width * region.height * 4;
    if (region.encoding === "rgba8-base64") {
      return encoded.length === expectedLength
        ? new Uint8ClampedArray(encoded)
        : null;
    }

    const output = new Uint8ClampedArray(expectedLength);
    let sourceOffset = 0;
    let targetOffset = 0;
    while (
      sourceOffset + 8 <= encoded.length &&
      targetOffset < output.length
    ) {
      const run =
        (encoded[sourceOffset] |
          (encoded[sourceOffset + 1] << 8) |
          (encoded[sourceOffset + 2] << 16) |
          (encoded[sourceOffset + 3] << 24)) >>>
        0;
      const r = encoded[sourceOffset + 4];
      const g = encoded[sourceOffset + 5];
      const b = encoded[sourceOffset + 6];
      const a = encoded[sourceOffset + 7];
      sourceOffset += 8;
      for (let index = 0; index < run && targetOffset < output.length; index += 1) {
        output[targetOffset++] = r;
        output[targetOffset++] = g;
        output[targetOffset++] = b;
        output[targetOffset++] = a;
      }
    }
    return targetOffset === output.length ? output : null;
  } catch {
    return null;
  }
}

export function createTerrainControlRenderLayers(
  asset: TerrainAssetMetadata,
  palette: string[]
): TerrainControlRenderLayer[] {
  return palette
    .map((terrainTextureId, paletteIndex): TerrainControlRenderLayer | null => {
      const texture = findTerrainTexture(asset, terrainTextureId) ?? findTerrainTexture(asset, paletteIndex);
      if (!texture) return null;
      const mode = getTerrainRenderMode(texture);
      return {
        terrainTextureId,
        paletteIndex,
        priority: resolveTerrainLayerPriority(texture, paletteIndex),
        blendRadius: resolveTerrainLayerBlendRadius(asset, terrainTextureId, mode),
        mode,
      };
    })
    .filter((layer): layer is TerrainControlRenderLayer => layer !== null)
    .sort((left, right) => left.priority - right.priority || left.paletteIndex - right.paletteIndex);
}

export function resolveTerrainLayerPriority(texture: ReturnType<typeof findTerrainTexture>, paletteIndex: number): number {
  const priority = Number((texture as { priority?: unknown } | null | undefined)?.priority);
  return Number.isFinite(priority) ? priority : paletteIndex;
}

export function resolveTerrainLayerBlendRadius(
  asset: TerrainAssetMetadata,
  terrainTextureId: string,
  mode: TerrainRenderMode
): number {
  const transitionRadii = resolveTerrainTransitionRules(asset, terrainTextureId).map((transition) =>
    resolveTerrainModeBlendRadius(transition.mode)
  );
  return Math.max(resolveTerrainModeBlendRadius(mode), ...transitionRadii);
}

export function resolveTerrainModeBlendRadius(mode: TerrainRenderMode): number {
  if (mode.type === "hard") return 0;
  if (mode.type === "nine-slice") return 0;
  if (mode.type === "fade") {
    const width = Number(mode.width);
    return Number.isFinite(width) && width > 0 ? width : 18;
  }
  if (mode.type === "water") return mode.border === false ? 8 : 16;
  if (mode.type === "custom") {
    const width = Number(mode.params?.blendRadius ?? mode.params?.width);
    return Number.isFinite(width) && width >= 0 ? width : 18;
  }
  return 18;
}

export function resolveTerrainTransitionRules(
  asset: TerrainAssetMetadata,
  terrainTextureId: string
): Array<{ from: string; to: string; mode: TerrainRenderMode; priority?: number }> {
  return asset.transitions
    .filter((transition) => transition.from === terrainTextureId || transition.to === terrainTextureId)
    .sort((left, right) => (right.priority ?? 0) - (left.priority ?? 0));
}

export function resolveTransitionNeighborIds(
  asset: TerrainAssetMetadata,
  terrainTextureId: string,
  predicate: (mode: TerrainRenderMode) => boolean
): string[] {
  return resolveTerrainTransitionRules(asset, terrainTextureId)
    .filter((transition) => predicate(transition.mode))
    .map((transition) => (transition.from === terrainTextureId ? transition.to : transition.from))
    .filter((neighborId, index, all) => all.indexOf(neighborId) === index);
}

export function intersectBounds(
  first: { x: number; y: number; width: number; height: number },
  second: { x: number; y: number; width: number; height: number }
): { x: number; y: number; width: number; height: number } | null {
  const x = Math.max(first.x, second.x);
  const y = Math.max(first.y, second.y);
  const right = Math.min(first.x + first.width, second.x + second.width);
  const bottom = Math.min(first.y + first.height, second.y + second.height);
  if (right <= x || bottom <= y) return null;
  return { x, y, width: right - x, height: bottom - y };
}

export function expandBounds(
  bounds: StudioTerrainRenderBounds,
  margin: number
): StudioTerrainRenderBounds {
  return {
    x: bounds.x - margin,
    y: bounds.y - margin,
    width: bounds.width + margin * 2,
    height: bounds.height + margin * 2,
  };
}

export function unionBounds(
  bounds: StudioTerrainRenderBounds[]
): StudioTerrainRenderBounds | null {
  if (bounds.length === 0) return null;
  const x = Math.min(...bounds.map((entry) => entry.x));
  const y = Math.min(...bounds.map((entry) => entry.y));
  const right = Math.max(...bounds.map((entry) => entry.x + entry.width));
  const bottom = Math.max(...bounds.map((entry) => entry.y + entry.height));
  return {
    x: Math.floor(x),
    y: Math.floor(y),
    width: Math.max(1, Math.ceil(right) - Math.floor(x)),
    height: Math.max(1, Math.ceil(bottom) - Math.floor(y)),
  };
}

export async function yieldToMainThread(): Promise<void> {
  const scheduler = (globalThis as typeof globalThis & {
    scheduler?: { yield?: () => Promise<void> };
  }).scheduler;
  if (typeof scheduler?.yield === "function") {
    await scheduler.yield();
    return;
  }
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

export function getTerrainMorphologySmoothness(feature: StudioTerrainMorphologyFeature): number {
  return getTerrainMorphologySmoothnessFromParams(feature.params);
}

export function getTerrainMorphologySmoothnessFromParams(params: StudioTerrainMorphologyFeature["params"]): number {
  return clampNumber(1 - Number(params.roughness ?? 0), 0, 1);
}

export interface TerrainMorphologyFeatureMetrics {
  pointMinX: number;
  pointMinY: number;
  pointMaxX: number;
  pointMaxY: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  maxRadius: number;
}

export let terrainMorphologyFeatureMetricsCache = new WeakMap<
  StudioTerrainMorphologyFeature,
  TerrainMorphologyFeatureMetrics | null
>();

export function resetTerrainMorphologyFeatureMetricsCache(): void {
  terrainMorphologyFeatureMetricsCache = new WeakMap();
}

export function getTerrainMorphologyFeatureMetrics(
  feature: StudioTerrainMorphologyFeature
): TerrainMorphologyFeatureMetrics | null {
  if (terrainMorphologyFeatureMetricsCache.has(feature)) {
    return terrainMorphologyFeatureMetricsCache.get(feature) ?? null;
  }

  let pointMinX = Number.POSITIVE_INFINITY;
  let pointMinY = Number.POSITIVE_INFINITY;
  let pointMaxX = Number.NEGATIVE_INFINITY;
  let pointMaxY = Number.NEGATIVE_INFINITY;
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let maxRadius = 1;

  for (const stroke of feature.strokes) {
    const radius = Math.max(1, Number(stroke.radius) || 1);
    maxRadius = Math.max(maxRadius, radius);
    for (const point of stroke.points) {
      pointMinX = Math.min(pointMinX, point.x);
      pointMinY = Math.min(pointMinY, point.y);
      pointMaxX = Math.max(pointMaxX, point.x);
      pointMaxY = Math.max(pointMaxY, point.y);
      minX = Math.min(minX, point.x - radius);
      minY = Math.min(minY, point.y - radius);
      maxX = Math.max(maxX, point.x + radius);
      maxY = Math.max(maxY, point.y + radius);
    }
  }

  const metrics = [pointMinX, pointMinY, pointMaxX, pointMaxY, minX, minY, maxX, maxY].every(Number.isFinite)
    ? { pointMinX, pointMinY, pointMaxX, pointMaxY, minX, minY, maxX, maxY, maxRadius }
    : null;
  terrainMorphologyFeatureMetricsCache.set(feature, metrics);
  return metrics;
}

export function getTerrainMorphologyBounds(
  data: StudioTerrainRenderData,
  feature: StudioTerrainMorphologyFeature,
  padding = 0
): { x: number; y: number; width: number; height: number } | null {
  const metrics = getTerrainMorphologyFeatureMetrics(feature);
  if (!metrics) return null;

  const x = Math.max(0, Math.min(data.width, Math.floor(metrics.minX - padding)));
  const y = Math.max(0, Math.min(data.height, Math.floor(metrics.minY - padding)));
  const right = Math.max(x, Math.min(data.width, Math.ceil(metrics.maxX + padding)));
  const bottom = Math.max(y, Math.min(data.height, Math.ceil(metrics.maxY + padding)));
  return {
    x,
    y,
    width: Math.max(1, right - x),
    height: Math.max(1, bottom - y),
  };
}

export function isTerrainMorphologyPointNearLocalBounds(
  point: { x: number; y: number },
  radius: number,
  offsetX: number,
  offsetY: number,
  width: number,
  height: number
): boolean {
  return (
    point.x + radius >= offsetX &&
    point.y + radius >= offsetY &&
    point.x - radius <= offsetX + width &&
    point.y - radius <= offsetY + height
  );
}

export function isTerrainMorphologySegmentNearLocalBounds(
  from: { x: number; y: number },
  to: { x: number; y: number },
  radius: number,
  offsetX: number,
  offsetY: number,
  width: number,
  height: number
): boolean {
  return (
    Math.max(from.x, to.x) + radius >= offsetX &&
    Math.max(from.y, to.y) + radius >= offsetY &&
    Math.min(from.x, to.x) - radius <= offsetX + width &&
    Math.min(from.y, to.y) - radius <= offsetY + height
  );
}

export function drawTerrainMorphologyOrganicBlob(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  roughness: number,
  points: number
): void {
  const shape: Array<{ x: number; y: number }> = [];
  const seed = x * 0.017 + y * 0.011 + radius * 0.029;

  for (let index = 0; index < points; index += 1) {
    const angle = (index / points) * Math.PI * 2;
    const coarse = terrainMorphologyNoise(Math.cos(angle) * 1.8 + seed, Math.sin(angle) * 1.8 - seed, 31);
    const fine = terrainMorphologyNoise(Math.cos(angle) * 4.5 - seed, Math.sin(angle) * 4.5 + seed, 37);
    const variation = (coarse - 0.5) * roughness + (fine - 0.5) * roughness * 0.42;
    const localRadius = radius * (1 + variation);
    shape.push({
      x: x + Math.cos(angle) * localRadius,
      y: y + Math.sin(angle) * localRadius,
    });
  }

  ctx.beginPath();
  for (let index = 0; index < shape.length; index += 1) {
    const current = shape[index];
    const next = shape[(index + 1) % shape.length];
    const midX = (current.x + next.x) * 0.5;
    const midY = (current.y + next.y) * 0.5;
    if (index === 0) {
      ctx.moveTo(midX, midY);
    } else {
      ctx.quadraticCurveTo(current.x, current.y, midX, midY);
    }
  }
  ctx.closePath();
}

export function drawTerrainMorphologyRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
): void {
  const roundRect = (ctx as CanvasRenderingContext2D & { roundRect?: CanvasRenderingContext2D["roundRect"] }).roundRect;
  if (roundRect) {
    ctx.beginPath();
    roundRect.call(ctx, x, y, width, height, radius);
    return;
  }

  const clampedRadius = Math.min(radius, width * 0.5, height * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + clampedRadius, y);
  ctx.lineTo(x + width - clampedRadius, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + clampedRadius);
  ctx.lineTo(x + width, y + height - clampedRadius);
  ctx.quadraticCurveTo(x + width, y + height, x + width - clampedRadius, y + height);
  ctx.lineTo(x + clampedRadius, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - clampedRadius);
  ctx.lineTo(x, y + clampedRadius);
  ctx.quadraticCurveTo(x, y, x + clampedRadius, y);
  ctx.closePath();
}

export function getTerrainMorphologyLocalMaskBounds(
  mask: TerrainMorphologyMaskBuffer
): { maxX: number; maxY: number; minX: number; minY: number } | null {
  if (mask.alphaBounds) return mask.alphaBounds;
  const data = mask.canvas.getContext("2d", { willReadFrequently: true })?.getImageData(0, 0, mask.canvas.width, mask.canvas.height).data;
  if (!data) return null;

  return findDrawnBounds(data, mask.canvas.width, mask.canvas.height);
}

/** Bounds of what is not transparent, read from the edges: the mask of a long street covers the whole map. */
export function findDrawnBounds(
  data: Uint8ClampedArray,
  width: number,
  height: number
): { maxX: number; maxY: number; minX: number; minY: number } | null {
  const alphaAt = (pixel: number) => data[pixel * 4 + 3]!;
  const count = width * height;
  let first = 0;
  while (first < count && alphaAt(first) === 0) first += 1;
  if (first === count) return null;
  let last = count - 1;
  while (alphaAt(last) === 0) last -= 1;

  const minY = Math.floor(first / width);
  const maxY = Math.floor(last / width);
  let minX = width;
  let maxX = -1;
  for (let y = minY; y <= maxY; y += 1) {
    const row = y * width;
    for (let x = 0; x < minX; x += 1) if (alphaAt(row + x) !== 0) minX = x;
    for (let x = width - 1; x > maxX; x -= 1) if (alphaAt(row + x) !== 0) maxX = x;
  }
  return { maxX, maxY, minX, minY };
}

export function resolveTerrainHoleFillGeometry(
  mask: TerrainMorphologyMaskBuffer,
  feature: StudioTerrainMorphologyFeature,
  depth = getTerrainMorphologyHeight(feature)
): TerrainHoleFillGeometry | null {
  const level = clampNumber(Number(feature.params.fillHeight ?? 0) / 100, 0, 1);
  if (level <= 0) return null;

  const bounds = getTerrainMorphologyLocalMaskBounds(mask);
  if (!bounds) return null;
  const width = bounds.maxX - bounds.minX + 1;
  const height = bounds.maxY - bounds.minY + 1;
  const minDimension = Math.min(width, height);
  const wallMargin = Math.round(clampNumber(minDimension * 0.035, 4, 10));

  return {
    level,
    dropY: Math.round((1 - level) * depth * 0.78),
    inset: Math.round(wallMargin + minDimension * 0.05 * (1 - level)),
  };
}

export function terrainMorphologyNoise(x: number, y: number, seed = 0): number {
  const value = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453;
  return value - Math.floor(value);
}

export function hashTerrainString(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash = Math.imul(hash ^ value.charCodeAt(index), 16777619);
  }
  return hash >>> 0;
}

export function stringParam(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

export function createTerrainControlLayers(
  asset: TerrainAssetMetadata,
  palette: string[],
  imageWidth: number,
  imageHeight: number
): TerrainControlLayer[] {
  return palette
    .map((terrainTextureId, paletteIndex): TerrainControlLayer | null => {
      const texture = findTerrainTexture(asset, terrainTextureId) ??
        findTerrainTexture(asset, paletteIndex);
      if (!texture) return null;
      const source = resolveTerrainTextureSourceRect(asset, texture, imageWidth, imageHeight);
      return {
        terrainTextureId,
        paletteIndex,
        source,
      };
    })
    .filter((layer): layer is TerrainControlLayer => layer !== null);
}

export function sampleTerrainControlColor(
  sourceBuffer: ImageBuffer,
  controlBuffer: ImageBuffer,
  control: StudioTerrainControlTexture,
  layers: TerrainControlLayer[],
  sourceTileSize: number,
  transitionWidth: number,
  worldX: number,
  worldY: number
): RgbaColor {
  const current = readTerrainControlPixel(controlBuffer, control, layers, worldX, worldY);
  if (!current) return TRANSPARENT;

  const baseColor = sampleTerrainLayerColor(
    sourceBuffer,
    current.layer,
    sourceTileSize,
    worldX,
    worldY,
    current.light
  );
  let r = baseColor.r;
  let g = baseColor.g;
  let b = baseColor.b;
  let outputAlpha = current.coverage;
  const searchWidth = Math.max(transitionWidth, current.coverage < 0.999 ? 12 : 0);

  if (
    searchWidth > 0 &&
    shouldSearchTerrainTransition(
      controlBuffer,
      control,
      layers,
      current.layer.paletteIndex,
      searchWidth,
      worldX,
      worldY,
      current.coverage
    )
  ) {
    let neighborR = 0;
    let neighborG = 0;
    let neighborB = 0;
    let neighborWeight = 0;
    let priorityNeighborR = 0;
    let priorityNeighborG = 0;
    let priorityNeighborB = 0;
    let priorityNeighborWeight = 0;
    let nearestPriorityDistance = searchWidth + 1;
    let softBoundary = 0;

    for (let stepIndex = 1; stepIndex <= 8; stepIndex += 1) {
      const distance = Math.max(1, searchWidth * (stepIndex / 8));
      const proximity = 1 - clampNumber(distance / Math.max(searchWidth, 1), 0, 1);

      for (let dir = 0; dir < TERRAIN_TRANSITION_DIRECTIONS.length; dir += 1) {
        const direction = TERRAIN_TRANSITION_DIRECTIONS[dir];
        const neighbor = readTerrainControlPixel(
          controlBuffer,
          control,
          layers,
          worldX + direction.x * distance,
          worldY + direction.y * distance
        );
        if (!neighbor) continue;

        const diagonalPenalty = dir >= 4 ? 0.72 : 1;
        const weight = (0.08 + proximity * proximity) * diagonalPenalty;
        if (neighbor.layer.paletteIndex === current.layer.paletteIndex) {
          if (neighbor.coverage < 0.999) {
            softBoundary = Math.max(softBoundary, proximity);
          }
          continue;
        }

        const neighborColor = sampleTerrainLayerColor(
          sourceBuffer,
          neighbor.layer,
          sourceTileSize,
          worldX,
          worldY,
          current.light
        );
        neighborR += neighborColor.r * weight;
        neighborG += neighborColor.g * weight;
        neighborB += neighborColor.b * weight;
        neighborWeight += weight;

        if (neighbor.layer.paletteIndex < current.layer.paletteIndex) {
          priorityNeighborR += neighborColor.r * weight;
          priorityNeighborG += neighborColor.g * weight;
          priorityNeighborB += neighborColor.b * weight;
          priorityNeighborWeight += weight;
          nearestPriorityDistance = Math.min(nearestPriorityDistance, distance);
        }
      }
    }

    if (current.coverage < 0.999 && neighborWeight > 0) {
      const brushCoverage = smoothstep(0, 1, current.coverage);
      r = mix(neighborR / neighborWeight, baseColor.r, brushCoverage);
      g = mix(neighborG / neighborWeight, baseColor.g, brushCoverage);
      b = mix(neighborB / neighborWeight, baseColor.b, brushCoverage);
      outputAlpha = 1;
    } else if (transitionWidth > 0 && priorityNeighborWeight > 0 && nearestPriorityDistance <= searchWidth) {
      const edge = 1 - smoothstep(0, searchWidth, nearestPriorityDistance);
      const softBoundarySuppression = 1 - smoothstep(0, 0.95, softBoundary);
      const blendAmount = clampNumber(Math.pow(edge, 0.7) * 0.52 * softBoundarySuppression, 0, 0.52);
      r = mix(baseColor.r, priorityNeighborR / priorityNeighborWeight, blendAmount);
      g = mix(baseColor.g, priorityNeighborG / priorityNeighborWeight, blendAmount);
      b = mix(baseColor.b, priorityNeighborB / priorityNeighborWeight, blendAmount);
    }
  }

  return {
    r: clampByte(r),
    g: clampByte(g),
    b: clampByte(b),
    a: clampByte(baseColor.a * outputAlpha),
  };
}

export function shouldSearchTerrainTransition(
  controlBuffer: ImageBuffer,
  control: StudioTerrainControlTexture,
  layers: TerrainControlLayer[],
  paletteIndex: number,
  searchWidth: number,
  worldX: number,
  worldY: number,
  coverage: number
): boolean {
  if (coverage < 0.999) return true;
  const probeDistance = Math.max(1, searchWidth);
  for (const direction of TERRAIN_TRANSITION_DIRECTIONS) {
    const neighbor = readTerrainControlPixel(
      controlBuffer,
      control,
      layers,
      worldX + direction.x * probeDistance,
      worldY + direction.y * probeDistance
    );
    if (!neighbor || neighbor.layer.paletteIndex !== paletteIndex || neighbor.coverage < 0.999) {
      return true;
    }
  }
  return false;
}

export function readTerrainControlPixel(
  controlBuffer: ImageBuffer,
  control: StudioTerrainControlTexture,
  layers: TerrainControlLayer[],
  worldX: number,
  worldY: number
): { layer: TerrainControlLayer; light: number; coverage: number } | null {
  if (worldX < 0 || worldY < 0 || worldX >= control.width || worldY >= control.height) {
    return null;
  }
  const x = clampInteger(Math.floor(worldX * (controlBuffer.width / control.width)), 0, controlBuffer.width - 1);
  const y = clampInteger(Math.floor(worldY * (controlBuffer.height / control.height)), 0, controlBuffer.height - 1);
  const offset = (y * controlBuffer.width + x) * 4;
  const coverage = controlBuffer.data[offset + 3] / 255;
  if (coverage <= 0) return null;
  const paletteIndex = controlBuffer.data[offset] + controlBuffer.data[offset + 1] * 256;
  const layer = layers.find((candidate) => candidate.paletteIndex === paletteIndex);
  if (!layer) return null;
  return {
    layer,
    light: controlBuffer.data[offset + 2] / 128,
    coverage,
  };
}

export function sampleTerrainLayerColor(
  sourceBuffer: ImageBuffer,
  layer: TerrainControlLayer,
  sourceTileSize: number,
  worldX: number,
  worldY: number,
  light: number
): RgbaColor {
  const localX = resolveTerrainTextureRepeatLocal(worldX, sourceTileSize);
  const localY = resolveTerrainTextureRepeatLocal(worldY, sourceTileSize);
  const x = clampInteger(
    Math.floor(layer.source.x + localX * Math.max(1, layer.source.width - 1)),
    0,
    sourceBuffer.width - 1
  );
  const y = clampInteger(
    Math.floor(layer.source.y + localY * Math.max(1, layer.source.height - 1)),
    0,
    sourceBuffer.height - 1
  );
  const offset = (y * sourceBuffer.width + x) * 4;
  return {
    r: sourceBuffer.data[offset] * light,
    g: sourceBuffer.data[offset + 1] * light,
    b: sourceBuffer.data[offset + 2] * light,
    a: sourceBuffer.data[offset + 3],
  };
}

export function resolveTerrainTransitionWidth(asset: TerrainAssetMetadata): number {
  const fadeWidths = asset.transitions
    .map((transition) => terrainRenderModeWidth(transition.mode))
    .filter((width) => width > 0);
  if (fadeWidths.length > 0) return Math.max(...fadeWidths);

  const textureWidths = asset.terrainTextures
    .map((texture) => terrainRenderModeWidth(texture.defaultRenderMode))
    .filter((width) => width > 0);
  return textureWidths.length > 0 ? Math.max(...textureWidths) : 18;
}

export function terrainRenderModeWidth(mode: TerrainRenderMode | undefined): number {
  if (!mode) return 0;
  if (mode.type === "nine-slice") return 0;
  if (mode.type === "fade") {
    const width = Number(mode.width);
    return Number.isFinite(width) && width > 0 ? width : 18;
  }
  if (mode.type === "water") return mode.border === false ? 8 : 16;
  if (mode.type === "custom") {
    const width = Number(mode.params?.blendRadius ?? mode.params?.width);
    return Number.isFinite(width) && width > 0 ? width : 18;
  }
  return 0;
}

export function resolveTerrainTextureRepeatLocal(world: number, period: number): number {
  return positiveModulo(world / Math.max(period, 1), 1);
}

export function drawWaterAnimationFrame(overlay: TerrainWaterAnimationTarget): void {
  const { canvas, ctx } = overlay;
  const width = canvas.width;
  const height = canvas.height;
  resetCanvasContext(ctx);
  ctx.clearRect(0, 0, width, height);

  for (const region of overlay.regions) {
    drawWaterAnimationRegion(overlay, region);
  }
}

export function drawWaterAnimationRegion(overlay: TerrainWaterAnimationTarget, region: TerrainWaterRegion): void {
  const { canvas, ctx, frame, waveMask, surface } = overlay;
  const width = canvas.width;
  const height = canvas.height;
  const phase = region.phase + region.seed * 4;
  const frameCtx = frame.ctx;
  const renderBounds = region.bounds;
  const strength = resolveTerrainWaveRenderStrength(region.intensity);

  resetCanvasContext(frameCtx);
  frameCtx.clearRect(
    renderBounds.x,
    renderBounds.y,
    renderBounds.width,
    renderBounds.height
  );

  drawDirectionalWaterRefraction(
    frameCtx,
    surface,
    region,
    phase,
    width,
    height,
    overlay.originX,
    overlay.originY
  );

  frameCtx.save();
  frameCtx.globalCompositeOperation = "screen";
  frameCtx.globalAlpha = strength.glowAlpha;
  frameCtx.fillStyle = "#b4ebff";
  frameCtx.fillRect(
    renderBounds.x,
    renderBounds.y,
    renderBounds.width,
    renderBounds.height
  );
  frameCtx.restore();

  // The wave lines are drawn with an alpha of 0 for now: drawing them changes nothing, so it is not done.
  if (strength.waveAlpha > 0) {
    drawDirectionalWaveMask(
      waveMask,
      region,
      phase,
      width,
      height,
      overlay.originX,
      overlay.originY
    );
    resetCanvasContext(waveMask.ctx);

    frameCtx.save();
    frameCtx.globalAlpha = strength.waveAlpha;
    drawCanvasBounds(frameCtx, waveMask.canvas, renderBounds);
    frameCtx.restore();
  }

  frameCtx.globalCompositeOperation = "destination-in";
  frameCtx.drawImage(region.mask, region.bounds.x, region.bounds.y);
  frameCtx.globalCompositeOperation = "source-over";
  drawCanvasBounds(ctx, frame.canvas, renderBounds);
}

export function drawDirectionalWaterRefraction(
  ctx: CanvasRenderingContext2D,
  surface: HTMLCanvasElement,
  region: TerrainWaterRegion,
  phase: number,
  width: number,
  height: number,
  originX: number,
  originY: number
): void {
  const angle = degreesToRadians(region.direction - 90);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const centerX = width * 0.5;
  const centerY = height * 0.5;
  const projected = projectBoundsIntoRotatedSpace(region.bounds, centerX, centerY, cos, sin);
  const refractionBandHeight = 48;
  const drift = positiveModulo(phase * 12, refractionBandHeight);
  const flow = resolveTerrainWaveDirectionVector(region.direction);
  const across = { x: flow.y, y: -flow.x };
  const centerWorld = { x: originX + centerX, y: originY + centerY };
  const centerFlow = centerWorld.x * flow.x + centerWorld.y * flow.y;
  const globalMinY = projected.minY + centerFlow;
  const firstGlobalBand =
    Math.floor((globalMinY - drift) / refractionBandHeight) * refractionBandHeight + drift;
  const firstBand = firstGlobalBand - centerFlow;
  const strength = resolveTerrainWaveRenderStrength(region.intensity);

  ctx.globalAlpha = strength.refractionAlpha;
  for (let y = firstBand; y <= projected.maxY + refractionBandHeight; y += refractionBandHeight) {
    const globalY = y + centerFlow;
    const acrossOffset =
      Math.sin(globalY * 0.075 + phase * 2.4) * strength.refractionAcrossAmplitude;
    const flowOffset =
      Math.sin(globalY * 0.035 - phase * 1.7) * strength.refractionFlowAmplitude;
    ctx.save();
    ctx.translate(centerX, centerY);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.rect(
      projected.minX - 4,
      y,
      projected.maxX - projected.minX + 8,
      refractionBandHeight + 0.5
    );
    ctx.clip();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const offsetX = across.x * acrossOffset + flow.x * flowOffset;
    const offsetY = across.y * acrossOffset + flow.y * flowOffset;
    const bandBounds = resolveRotatedRectangleBounds(
      {
        x: projected.minX - 4,
        y,
        width: projected.maxX - projected.minX + 8,
        height: refractionBandHeight + 0.5,
      },
      centerX,
      centerY,
      cos,
      sin
    );
    const drawRegion = resolveCanvasOffsetDrawRegion(
      surface.width,
      surface.height,
      width,
      height,
      offsetX,
      offsetY,
      bandBounds
    );
    if (drawRegion) {
      ctx.drawImage(
        surface,
        drawRegion.sourceX,
        drawRegion.sourceY,
        drawRegion.width,
        drawRegion.height,
        drawRegion.destinationX,
        drawRegion.destinationY,
        drawRegion.width,
        drawRegion.height
      );
    }
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

export function drawDirectionalWaveMask(
  waveMask: CanvasBuffer,
  region: TerrainWaterRegion,
  phase: number,
  width: number,
  height: number,
  originX: number,
  originY: number
): void {
  const ctx = waveMask.ctx;
  resetCanvasContext(ctx);
  ctx.clearRect(region.bounds.x, region.bounds.y, region.bounds.width, region.bounds.height);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  const angle = degreesToRadians(region.direction - 90);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const centerX = width * 0.5;
  const centerY = height * 0.5;
  const projected = projectBoundsIntoRotatedSpace(region.bounds, centerX, centerY, cos, sin);
  const bandSpacing = 32;
  const drift = positiveModulo(phase * 28, bandSpacing);
  const flow = resolveTerrainWaveDirectionVector(region.direction);
  const across = { x: flow.y, y: -flow.x };
  const centerWorld = { x: originX + centerX, y: originY + centerY };
  const centerFlow = centerWorld.x * flow.x + centerWorld.y * flow.y;
  const centerAcross = centerWorld.x * across.x + centerWorld.y * across.y;
  const globalMinY = projected.minY + centerFlow;
  const firstGlobalBand = Math.floor((globalMinY - drift) / bandSpacing) * bandSpacing + drift;
  const firstBand = firstGlobalBand - centerFlow;

  ctx.save();
  ctx.translate(centerX, centerY);
  ctx.rotate(angle);
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = resolveTerrainWaveRenderStrength(region.intensity).lineWidth;
  for (let y = firstBand; y <= projected.maxY + bandSpacing; y += bandSpacing) {
    ctx.beginPath();
    for (let x = projected.minX - 18; x <= projected.maxX + 18; x += 12) {
      const globalX = x + centerAcross;
      const globalY = y + centerFlow;
      const waveY =
        y +
        Math.sin((globalX + region.seed * 31) * 0.055 + phase * 3 + globalY * 0.07) *
          (2 + region.intensity * 4);
      if (x <= projected.minX - 18) ctx.moveTo(x, waveY);
      else ctx.lineTo(x, waveY);
    }
    ctx.stroke();
  }
  ctx.restore();
}

export function projectBoundsIntoRotatedSpace(
  bounds: { x: number; y: number; width: number; height: number },
  centerX: number,
  centerY: number,
  cos: number,
  sin: number
): { minX: number; minY: number; maxX: number; maxY: number } {
  const corners = [
    { x: bounds.x, y: bounds.y },
    { x: bounds.x + bounds.width, y: bounds.y },
    { x: bounds.x, y: bounds.y + bounds.height },
    { x: bounds.x + bounds.width, y: bounds.y + bounds.height },
  ];
  const projected = corners.map((point) => {
    const x = point.x - centerX;
    const y = point.y - centerY;
    return {
      x: x * cos + y * sin,
      y: -x * sin + y * cos,
    };
  });
  return {
    minX: Math.min(...projected.map((point) => point.x)),
    minY: Math.min(...projected.map((point) => point.y)),
    maxX: Math.max(...projected.map((point) => point.x)),
    maxY: Math.max(...projected.map((point) => point.y)),
  };
}

export function resolveRotatedRectangleBounds(
  bounds: { x: number; y: number; width: number; height: number },
  centerX: number,
  centerY: number,
  cos: number,
  sin: number
): { x: number; y: number; width: number; height: number } {
  const corners = [
    { x: bounds.x, y: bounds.y },
    { x: bounds.x + bounds.width, y: bounds.y },
    { x: bounds.x, y: bounds.y + bounds.height },
    { x: bounds.x + bounds.width, y: bounds.y + bounds.height },
  ].map((point) => ({
    x: centerX + point.x * cos - point.y * sin,
    y: centerY + point.x * sin + point.y * cos,
  }));
  const minX = Math.min(...corners.map((point) => point.x));
  const minY = Math.min(...corners.map((point) => point.y));
  const maxX = Math.max(...corners.map((point) => point.x));
  const maxY = Math.max(...corners.map((point) => point.y));
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** @internal */
export function resolveCanvasOffsetDrawRegion(
  sourceWidth: number,
  sourceHeight: number,
  destinationWidth: number,
  destinationHeight: number,
  offsetX: number,
  offsetY: number,
  clipBounds: { x: number; y: number; width: number; height: number }
): CanvasOffsetDrawRegion | null {
  const destinationX = Math.max(0, clipBounds.x, offsetX);
  const destinationY = Math.max(0, clipBounds.y, offsetY);
  const destinationMaxX = Math.min(
    destinationWidth,
    clipBounds.x + clipBounds.width,
    offsetX + sourceWidth
  );
  const destinationMaxY = Math.min(
    destinationHeight,
    clipBounds.y + clipBounds.height,
    offsetY + sourceHeight
  );
  if (destinationMaxX <= destinationX || destinationMaxY <= destinationY) return null;

  return {
    sourceX: destinationX - offsetX,
    sourceY: destinationY - offsetY,
    destinationX,
    destinationY,
    width: destinationMaxX - destinationX,
    height: destinationMaxY - destinationY,
  };
}

/** @internal */
export function resolveWaterMaskChunkIntersection(
  maskBounds: { x: number; y: number; width: number; height: number },
  alphaBounds: { x: number; y: number; width: number; height: number },
  chunkBounds: { x: number; y: number; width: number; height: number }
): {
  bounds: { x: number; y: number; width: number; height: number };
  sourceX: number;
  sourceY: number;
} | null {
  const alphaWorldX = maskBounds.x + alphaBounds.x;
  const alphaWorldY = maskBounds.y + alphaBounds.y;
  const worldX = Math.max(alphaWorldX, chunkBounds.x);
  const worldY = Math.max(alphaWorldY, chunkBounds.y);
  const worldMaxX = Math.min(
    alphaWorldX + alphaBounds.width,
    chunkBounds.x + chunkBounds.width
  );
  const worldMaxY = Math.min(
    alphaWorldY + alphaBounds.height,
    chunkBounds.y + chunkBounds.height
  );
  if (worldMaxX <= worldX || worldMaxY <= worldY) return null;

  return {
    bounds: {
      x: worldX - chunkBounds.x,
      y: worldY - chunkBounds.y,
      width: worldMaxX - worldX,
      height: worldMaxY - worldY,
    },
    sourceX: worldX - maskBounds.x,
    sourceY: worldY - maskBounds.y,
  };
}

export function cropCanvasMask(
  source: HTMLCanvasElement,
  bounds: { x: number; y: number; width: number; height: number }
): HTMLCanvasElement {
  const canvas = createCanvasElement();
  canvas.width = Math.max(1, Math.ceil(bounds.width));
  canvas.height = Math.max(1, Math.ceil(bounds.height));
  const ctx = canvas.getContext("2d");
  ctx?.drawImage(
    source,
    bounds.x,
    bounds.y,
    bounds.width,
    bounds.height,
    0,
    0,
    bounds.width,
    bounds.height
  );
  return canvas;
}

export function drawCanvasBounds(
  ctx: CanvasRenderingContext2D,
  source: HTMLCanvasElement,
  bounds: { x: number; y: number; width: number; height: number }
): void {
  if (bounds.width <= 0 || bounds.height <= 0) return;
  ctx.drawImage(
    source,
    bounds.x,
    bounds.y,
    bounds.width,
    bounds.height,
    bounds.x,
    bounds.y,
    bounds.width,
    bounds.height
  );
}

export function resetCanvasContext(ctx: CanvasRenderingContext2D): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.filter = "none";
}

/** @internal */
export function resolveTerrainWaveHighlightColor(color: RgbaColor, amount = 0.36): RgbaColor {
  const multiplier = 1 + clampNumber(amount, 0, 1);
  return {
    r: clampByte(color.r * multiplier),
    g: clampByte(color.g * multiplier),
    b: clampByte(color.b * multiplier),
    a: clampByte(color.a),
  };
}

/** @internal */
export function resolveTerrainWaveDirectionVector(direction: number): { x: number; y: number } {
  const radians = degreesToRadians(normalizeWaveDirection(direction));
  return {
    x: snapNearZero(Math.cos(radians)),
    y: snapNearZero(Math.sin(radians)),
  };
}

/** @internal */
export function resolveTerrainWaveOptions(
  options?: Partial<StudioWaterAnimationOptions> | null
): TerrainWaterWaveOptions {
  return {
    speed: clampNumber(readFiniteNumber(options?.speed) ?? 1, 0.1, 4),
    intensity: clampNumber(readFiniteNumber(options?.intensity) ?? 0.45, 0, 1),
    direction: normalizeWaveDirection(readFiniteNumber(options?.direction) ?? 90),
  };
}

/** @internal */
export function resolveTerrainHoleWaveOptions(
  feature: StudioTerrainMorphologyFeature,
  fallback?: Partial<StudioWaterAnimationOptions> | null
): TerrainWaterWaveOptions {
  const defaults = resolveTerrainWaveOptions(fallback);
  return {
    speed: clampNumber(readFiniteNumber(feature.params.waveSpeed) ?? defaults.speed, 0.1, 4),
    intensity: clampNumber(readFiniteNumber(feature.params.waveIntensity) ?? defaults.intensity, 0, 1),
    direction: normalizeWaveDirection(readFiniteNumber(feature.params.waveDirection) ?? defaults.direction),
  };
}

/** @internal */
export function resolveTerrainHoleWaveDescriptors(
  features: StudioTerrainMorphologyFeature[],
  fallback?: Partial<StudioWaterAnimationOptions> | null
): TerrainHoleWaveDescriptor[] {
  return features
    .filter(
      (feature) =>
        feature.kind === "hole" && (readFiniteNumber(feature.params.fillHeight) ?? 0) > 0
    )
    .map((feature) => ({
      feature,
      options: resolveTerrainHoleWaveOptions(feature, fallback),
    }));
}

/** @internal */
export function isTerrainWaveAnimated(options: TerrainWaterWaveOptions): boolean {
  return options.intensity > 0;
}

/** @internal */
export function resolveTerrainWaveRenderStrength(intensity: number): TerrainWaveRenderStrength {
  const value = clampNumber(intensity, 0, 1);
  return {
    refractionAlpha: Math.min(1, value * 1.3),
    refractionAcrossAmplitude: value * (2.5 + value * 2.5),
    refractionFlowAmplitude: value * (0.8 + value * 0.8),
    glowAlpha: value * 0.08,
    waveAlpha: 0,
    lineWidth: 1 + value * 2,
  };
}

export function resolveWaterMaskAlphaBounds(
  mask: HTMLCanvasElement
): { x: number; y: number; width: number; height: number } | null {
  const ctx = mask.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  return findAlphaBounds(
    ctx.getImageData(0, 0, mask.width, mask.height).data,
    mask.width,
    mask.height,
    { x: 0, y: 0, width: mask.width, height: mask.height }
  );
}

export function readFiniteNumber(value: unknown): number | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? numberValue : undefined;
}

export function normalizeWaveDirection(value: number): number {
  return positiveModulo(Number.isFinite(value) ? value : 90, 360);
}

export function degreesToRadians(value: number): number {
  return value * Math.PI / 180;
}

export function snapNearZero(value: number): number {
  return Math.abs(value) < 1e-10 ? 0 : value;
}

export function stableStringHash(value: string): number {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
  }
  return hash;
}

export function positiveModulo(value: number, modulo: number): number {
  return ((value % modulo) + modulo) % modulo;
}

export function mix(from: number, to: number, amount: number): number {
  return from + (to - from) * amount;
}

export function smoothstep(edge0: number, edge1: number, value: number): number {
  if (edge0 === edge1) return value < edge0 ? 0 : 1;
  const t = clampNumber((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function clampByte(value: number): number {
  return clampInteger(Math.round(value), 0, 255);
}

export function clampInteger(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Number.isFinite(value) ? value : min));
}

export function findAlphaBounds(
  data: Uint8ClampedArray,
  canvasWidth: number,
  canvasHeight: number,
  bounds: { x: number; y: number; width: number; height: number },
  threshold = 4
): { x: number; y: number; width: number; height: number } | null {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  const startX = clampInteger(Math.floor(bounds.x), 0, canvasWidth - 1);
  const startY = clampInteger(Math.floor(bounds.y), 0, canvasHeight - 1);
  const endX = clampInteger(Math.ceil(bounds.x + bounds.width), startX + 1, canvasWidth);
  const endY = clampInteger(Math.ceil(bounds.y + bounds.height), startY + 1, canvasHeight);

  for (let y = startY; y < endY; y += 1) {
    for (let x = startX; x < endX; x += 1) {
      const alpha = data[(y * canvasWidth + x) * 4 + 3];
      if (alpha <= threshold) continue;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY) || !Number.isFinite(maxX) || !Number.isFinite(maxY)) {
    return null;
  }

  return {
    x: minX,
    y: minY,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
  };
}

export function findAlphaBands(
  data: Uint8ClampedArray,
  canvasWidth: number,
  canvasHeight: number,
  bounds: { x: number; y: number; width: number; height: number },
  threshold = 4
): Array<{ y: number; height: number }> {
  const startX = clampInteger(Math.floor(bounds.x), 0, canvasWidth - 1);
  const startY = clampInteger(Math.floor(bounds.y), 0, canvasHeight - 1);
  const endX = clampInteger(Math.ceil(bounds.x + bounds.width), startX + 1, canvasWidth);
  const endY = clampInteger(Math.ceil(bounds.y + bounds.height), startY + 1, canvasHeight);
  const bands: Array<{ y: number; height: number }> = [];
  const maxGap = 2;
  let bandStart = -1;
  let lastAlphaY = -1;

  for (let y = startY; y < endY; y += 1) {
    let hasAlpha = false;
    for (let x = startX; x < endX; x += 1) {
      if (data[(y * canvasWidth + x) * 4 + 3] > threshold) {
        hasAlpha = true;
        break;
      }
    }

    if (hasAlpha) {
      if (bandStart < 0) bandStart = y;
      lastAlphaY = y;
      continue;
    }

    if (bandStart >= 0 && y - lastAlphaY > maxGap) {
      bands.push({ y: bandStart, height: lastAlphaY - bandStart + 1 });
      bandStart = -1;
      lastAlphaY = -1;
    }
  }

  if (bandStart >= 0) {
    bands.push({ y: bandStart, height: lastAlphaY - bandStart + 1 });
  }

  return bands;
}

export const TRANSPARENT: RgbaColor = { r: 0, g: 0, b: 0, a: 0 };

export const TERRAIN_TRANSITION_DIRECTIONS = [
  { x: 1, y: 0 },
  { x: -1, y: 0 },
  { x: 0, y: 1 },
  { x: 0, y: -1 },
  { x: 0.70710678, y: 0.70710678 },
  { x: -0.70710678, y: 0.70710678 },
  { x: 0.70710678, y: -0.70710678 },
  { x: -0.70710678, y: -0.70710678 },
] as const;

export function drawStrokePath(ctx: CanvasRenderingContext2D, points: Array<{ x: number; y: number }>): void {
  ctx.beginPath();
  points.forEach((point, index) => {
    if (index === 0) ctx.moveTo(point.x, point.y);
    else ctx.lineTo(point.x, point.y);
  });
}

export function featureIntersectsBounds(
  feature: StudioTerrainMorphologyFeature,
  bounds: { x: number; y: number; width: number; height: number }
): boolean {
  const metrics = getTerrainMorphologyFeatureMetrics(feature);
  if (!metrics) return false;
  const margin = Math.max(metrics.maxRadius, STUDIO_TERRAIN_TILE_SIZE) * 2 + getTerrainMorphologyHeight(feature) + 32;
  const left = metrics.pointMinX - margin;
  const top = metrics.pointMinY - margin;
  const right = metrics.pointMaxX + margin;
  const bottom = metrics.pointMaxY + margin;
  return rectsIntersect(bounds, { x: left, y: top, width: right - left, height: bottom - top });
}

export function rectsIntersect(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number }
): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

export function isFiniteBounds(bounds: { x: number; y: number; width: number; height: number }): boolean {
  return (
    Number.isFinite(bounds.x) &&
    Number.isFinite(bounds.y) &&
    Number.isFinite(bounds.width) &&
    Number.isFinite(bounds.height) &&
    bounds.width > 0 &&
    bounds.height > 0
  );
}

export function clampNumber(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Number.isFinite(value) ? value : min));
}

export function fallbackTerrainColor(textureId: string): string {
  let hash = 0;
  for (let i = 0; i < textureId.length; i += 1) {
    hash = (hash * 31 + textureId.charCodeAt(i)) >>> 0;
  }
  const hue = hash % 360;
  return `hsl(${hue} 32% 42%)`;
}

export function cropRasterImage(
  source: ImageBuffer,
  bounds: { x: number; y: number; width: number; height: number }
): RasterImage {
  const width = Math.max(1, Math.floor(bounds.width));
  const height = Math.max(1, Math.floor(bounds.height));
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const sourceStart = ((Math.floor(bounds.y) + y) * source.width + Math.floor(bounds.x)) * 4;
    pixels.set(source.data.subarray(sourceStart, sourceStart + width * 4), y * width * 4);
  }
  return { width, height, pixels };
}

export function isStudioTerrainRenderData(value: unknown): value is StudioTerrainRenderData {
  return Boolean(
    value &&
      typeof value === "object" &&
      Array.isArray((value as StudioTerrainRenderData).terrainGrid) &&
      typeof (value as StudioTerrainRenderData).width === "number" &&
      typeof (value as StudioTerrainRenderData).height === "number"
  );
}

export class StudioTerrainChunkPainter {
  protected imageCache = new Map<string, Promise<HTMLImageElement | null>>();
  protected loadedImages = new Map<string, HTMLImageElement>();
  protected imageBufferCache = new Map<string, ImageBuffer>();
  protected patternCache = new Map<string, HTMLCanvasElement>();
  protected destroyed = false;
  protected morphologyMaskCache = new WeakMap<StudioTerrainMorphologyFeature, TerrainMorphologyMaskBuffer | null>();
  protected terrainWallRenderPartsCache = new WeakMap<StudioTerrainMorphologyFeature, TerrainWallRenderParts | null>();
  protected terrainHoleRenderPartsCache = new WeakMap<StudioTerrainMorphologyFeature, TerrainHoleRenderParts | null>();
  protected morphologyColorOverlayCache = new WeakMap<HTMLCanvasElement, Map<string, HTMLCanvasElement>>();
  protected morphologyTextureFillCache = new WeakMap<HTMLCanvasElement, Map<string, HTMLCanvasElement>>();
  protected rockFacePixels = new Map<StudioTerrainRockTexture, Uint8ClampedArray>();
  protected rockFaceCanvases = new WeakMap<HTMLCanvasElement, { face: HTMLCanvasElement; shadow: HTMLCanvasElement } | null>();
  /** What the game draws for its walls. */
  private gameWallCanvases = new WeakMap<StudioTerrainMorphologyFeature, Partial<Record<"base" | "face", HTMLCanvasElement | null>>>();
  protected morphologyCanvasIds = new WeakMap<HTMLCanvasElement, number>();
  protected nextMorphologyCanvasId = 1;
  protected morphologyClipBounds: StudioTerrainRenderBounds | null = null;
  protected liquidPaletteCache = new Map<string, TerrainLiquidPalette | null>();
  protected liquidSurfaceCache = new WeakMap<StudioTerrainMorphologyFeature, LiquidSurface | null>();
  /** Canvases made by the drawing in progress, released after it; `null` while what is made is kept. */
  private scratchCanvases: HTMLCanvasElement[] | null = null;
  protected liquidContactVersion = "";
  protected controlArea: { key: string; buffer: ImageBuffer; paletteIndexes: Set<number>; masks: Map<number, HTMLCanvasElement> } | null = null;

  /** @internal Samples only an element's bounds; shares cached morphology masks. */
  async createLiquidContactRegion(data: StudioTerrainRenderData, bounds: StudioTerrainRenderBounds): Promise<ElementLiquidRegion | null> {
    if (this.destroyed || typeof document === "undefined") return null;
    const version = `${data.version}:${data.sourceTexture}:${data.streamUpdate?.revision}:${data.streamUpdate?.generation}`;
    if (this.liquidContactVersion !== version) {
      this.resetMorphologyRenderCaches();
      this.patternCache.clear();
      this.imageBufferCache.clear();
      this.liquidContactVersion = version;
    }
    const image = data.sourceTexture ? await this.loadImage(data.sourceTexture) : null;
    const width = Math.max(1, Math.ceil(bounds.width)), height = Math.max(1, Math.ceil(bounds.height));
    const surface = this.createCanvasBuffer(width, height);
    const contact = this.createCanvasBuffer(width, height);
    const paint = (mask: HTMLCanvasElement, textureId?: string, fillColor?: string, params: Record<string, unknown> = {}) => {
      const palette = this.getLiquidPalette(data, image, textureId, fillColor);
      const mode = getTerrainRenderMode(findTerrainTexture(data.asset, textureId));
      const layer = this.createCanvasBuffer(width, height);
      layer.ctx.translate(-bounds.x, -bounds.y);
      layer.ctx.fillStyle = (textureId && this.getPattern(layer.ctx, data, image, textureId))
        || fillColor || (palette ? `rgb(${palette.base.join(",")})` : "transparent");
      layer.ctx.fillRect(bounds.x, bounds.y, width, height);
      layer.ctx.setTransform(1, 0, 0, 1, 0, 0);
      layer.ctx.globalCompositeOperation = "destination-in";
      layer.ctx.drawImage(mask, 0, 0);
      surface.ctx.drawImage(layer.canvas, 0, 0);
      // Clear a previous material's contact before applying this material.
      contact.ctx.globalCompositeOperation = "destination-out";
      contact.ctx.drawImage(mask, 0, 0);
      contact.ctx.globalCompositeOperation = "source-over";
      if (!palette || params.border === false || (mode.type === "water" && mode.border === false)) return;
      const color = params.foam === false || (mode.type === "water" && mode.foam === false) ? palette.shadow : palette.highlight;
      layer.ctx.globalCompositeOperation = "source-in";
      layer.ctx.fillStyle = `rgb(${color.join(",")})`;
      layer.ctx.fillRect(0, 0, width, height);
      contact.ctx.drawImage(layer.canvas, 0, 0);
    };
    // Painted terrain and tile liquids use the same coverage as terrain rendering.
    const control = data.terrainControl;
    const controlImage = control?.source && !control.regions?.length ? await this.loadImage(control.source) : null;
    const controlBuffer = control ? this.getTerrainControlBuffer(control, controlImage) : null;
    for (const texture of data.asset?.terrainTextures ?? []) {
      if (getTerrainRenderMode(texture).type !== "water") continue;
      const mask = this.createCanvasBuffer(width, height);
      if (control && controlBuffer) {
        const index = control.palette.indexOf(texture.id);
        if (index >= 0) mask.ctx.drawImage(this.buildTerrainControlRawMask(controlBuffer, control, index, bounds), 0, 0);
      } else {
        for (let y = Math.max(0, Math.floor(bounds.y / data.tileSize)); y < Math.min(data.heightTiles, Math.ceil((bounds.y + height) / data.tileSize)); y++) {
          for (let x = Math.max(0, Math.floor(bounds.x / data.tileSize)); x < Math.min(data.widthTiles, Math.ceil((bounds.x + width) / data.tileSize)); x++) {
            if (data.terrainGrid[y]?.[x]?.terrainTextureId === texture.id) mask.ctx.fillRect(x * data.tileSize - bounds.x, y * data.tileSize - bounds.y, data.tileSize, data.tileSize);
          }
        }
      }
      paint(mask.canvas, texture.id);
    }
    for (const feature of data.morphologyFeatures) {
      if (feature.kind !== "hole" || !featureIntersectsBounds(feature, bounds)) continue;
      const liquid = this.getLiquidSurface(data, feature);
      // Holes remove underlying terrain liquid even when empty.
      const hole = this.buildTerrainMorphologyMask(data, feature);
      if (hole) for (const target of [surface, contact]) {
        target.ctx.globalCompositeOperation = "destination-out";
        target.ctx.drawImage(hole.canvas, hole.bounds.x - bounds.x, hole.bounds.y - bounds.y);
        target.ctx.globalCompositeOperation = "source-over";
      }
      if (!liquid || !(feature.params.fillTextureId || feature.params.fillColor)) continue;
      const mask = this.createCanvasBuffer(width, height);
      mask.ctx.drawImage(liquid.fillMask.canvas, liquid.fillMask.bounds.x - bounds.x, liquid.fillMask.bounds.y - bounds.y);
      paint(mask.canvas, stringParam(feature.params.fillTextureId), stringParam(feature.params.fillColor), feature.params);
    }
    const coverage = this.createCanvasBuffer(width, height);
    coverage.ctx.fillStyle = "white";
    const regions = data.streamUpdate?.activeRegions ?? [{ x: 0, y: 0, width: data.width, height: data.height }];
    for (const region of regions) coverage.ctx.fillRect(region.x - bounds.x, region.y - bounds.y, region.width, region.height);
    for (const target of [surface, contact]) {
      target.ctx.globalCompositeOperation = "destination-in";
      target.ctx.drawImage(coverage.canvas, 0, 0);
    }
    try {
      return { width, height, pixels: surface.ctx.getImageData(0, 0, width, height).data, contact: contact.ctx.getImageData(0, 0, width, height).data };
    } catch { return null; }
  }

  protected resetMorphologyRenderCaches(): void {
    this.liquidPaletteCache.clear();
    this.liquidSurfaceCache = new WeakMap();
    this.morphologyMaskCache = new WeakMap();
    this.terrainWallRenderPartsCache = new WeakMap();
    this.terrainHoleRenderPartsCache = new WeakMap();
    this.morphologyColorOverlayCache = new WeakMap();
    this.morphologyTextureFillCache = new WeakMap();
    this.rockFaceCanvases = new WeakMap();
    this.gameWallCanvases = new WeakMap();
    this.morphologyCanvasIds = new WeakMap();
    this.nextMorphologyCanvasId = 1;
    this.morphologyClipBounds = null;
    resetTerrainMorphologyFeatureMetricsCache();
  }

  /**
   * Draws one chunk with the 2D canvas API only (no Pixi): it runs on the page or in
   * the terrain worker, from the same code.
   */
  protected paintChunk(
    data: StudioTerrainRenderData,
    image: HTMLImageElement | null,
    controlImage: HTMLImageElement | null,
    bounds: { x: number; y: number; width: number; height: number },
    collisions: StudioCollisionPolygon[],
    splitWallForeground: boolean
  ): HTMLCanvasElement | null {
    const canvas = createCanvasElement();
    canvas.width = Math.max(1, Math.ceil(bounds.width));
    canvas.height = Math.max(1, Math.ceil(bounds.height));
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    ctx.imageSmoothingEnabled = false;
    ctx.translate(-bounds.x, -bounds.y);
    const renderedCompositedTerrain =
      this.drawTerrainControlTexture(ctx, data, image, controlImage, bounds) ||
      this.drawTerrainGridTexture(ctx, data, image, bounds);
    if (!renderedCompositedTerrain) {
      this.drawBaseTerrain(ctx, data, image, bounds);
      this.drawTerrainTransitions(ctx, data, bounds);
    }
    this.drawMorphology(ctx, data, image, bounds, splitWallForeground);
    this.drawDebugCollisions(ctx, collisions, bounds);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    return canvas;
  }

  /**
   * @internal Paints a chunk and its water data without touching Pixi. The terrain
   * worker calls it; the page calls it when no worker is available.
   */
  paintChunkLayers(
    data: StudioTerrainRenderData,
    image: HTMLImageElement | null,
    controlImage: HTMLImageElement | null,
    bounds: { x: number; y: number; width: number; height: number },
    collisions: StudioCollisionPolygon[],
    splitWallForeground: boolean
  ): { canvas: HTMLCanvasElement; water: TerrainWaterOverlayData | null } | null {
    const canvas = this.paintChunk(data, image, controlImage, bounds, collisions, splitWallForeground);
    if (!canvas) return null;
    const water = this.withScratchCanvases(
      () => this.computeWaterOverlayData(data, controlImage, bounds, canvas),
      (overlay) => (overlay ? [overlay.surface, ...overlay.regions.map((region) => region.mask)] : [])
    );
    return { canvas, water };
  }

  /** The whole terrain, small, in its mean colours (see `paintTerrainSketch`). */
  paintSketch(
    data: StudioTerrainRenderData,
    image: HTMLImageElement | null,
    controlImage: HTMLImageElement | null
  ): HTMLCanvasElement | null {
    const atlas = image ? this.getImageBuffer(data.sourceTexture, image) : null;
    if (!atlas) return null;
    return paintTerrainSketch(data, atlas, data.terrainControl ? this.getTerrainControlBuffer(data.terrainControl, controlImage) : null);
  }

  /** @internal Drops the morphology caches; the worker calls it when it receives new terrain data. */
  resetRenderCaches(): void {
    this.controlArea = null;
    this.patternCache.clear();
    this.resetMorphologyRenderCaches();
  }

  protected drawBaseTerrain(
    ctx: CanvasRenderingContext2D,
    data: StudioTerrainRenderData,
    image: HTMLImageElement | null,
    bounds: { x: number; y: number; width: number; height: number }
  ): void {
    const tileSize = data.tileSize;
    const minTileX = Math.max(0, Math.floor(bounds.x / tileSize));
    const minTileY = Math.max(0, Math.floor(bounds.y / tileSize));
    const maxTileX = Math.min(data.widthTiles - 1, Math.floor((bounds.x + bounds.width) / tileSize));
    const maxTileY = Math.min(data.heightTiles - 1, Math.floor((bounds.y + bounds.height) / tileSize));

    for (let tileY = minTileY; tileY <= maxTileY; tileY += 1) {
      for (let tileX = minTileX; tileX <= maxTileX; tileX += 1) {
        const cell = data.terrainGrid[tileY]?.[tileX];
        if (cell?.source === "tile-atlas" && image) {
          if (
            this.drawTerrainAtlasTile(
              ctx,
              data,
              image,
              cell.tileId ?? cell.textureIndex,
              tileX * tileSize,
              tileY * tileSize,
              tileSize,
              tileSize
            )
          ) {
            continue;
          }
        }
        const texture = findTerrainTexture(data.asset, cell?.terrainTextureId ?? cell?.textureIndex);
        if (!texture && !image) {
          this.fillTerrainRect(
            ctx,
            data,
            image,
            cell?.terrainTextureId ?? `terrain-${cell?.textureIndex ?? 0}`,
            tileX * tileSize,
            tileY * tileSize,
            tileSize,
            tileSize
          );
          continue;
        }
        this.fillTerrainRect(
          ctx,
          data,
          image,
          texture?.id ?? cell?.terrainTextureId ?? "terrain-0",
          tileX * tileSize,
          tileY * tileSize,
          tileSize,
          tileSize
        );
      }
    }
  }

  protected drawTerrainTransitions(
    ctx: CanvasRenderingContext2D,
    data: StudioTerrainRenderData,
    bounds: { x: number; y: number; width: number; height: number }
  ): void {
    const tileSize = data.tileSize;
    const minTileX = Math.max(0, Math.floor(bounds.x / tileSize) - 1);
    const minTileY = Math.max(0, Math.floor(bounds.y / tileSize) - 1);
    const maxTileX = Math.min(data.widthTiles - 1, Math.floor((bounds.x + bounds.width) / tileSize) + 1);
    const maxTileY = Math.min(data.heightTiles - 1, Math.floor((bounds.y + bounds.height) / tileSize) + 1);

    for (let tileY = minTileY; tileY <= maxTileY; tileY += 1) {
      for (let tileX = minTileX; tileX <= maxTileX; tileX += 1) {
        const cell = data.terrainGrid[tileY]?.[tileX];
        if (!cell) continue;
        if (cell.source === "tile-atlas") continue;
        const texture = findTerrainTexture(data.asset, cell.terrainTextureId);
        const mode = getTerrainRenderMode(texture);
        const fadeWidth = mode.type === "fade" ? Math.max(1, Number(mode.width ?? 18)) : 0;
        if (mode.type === "hard" || fadeWidth <= 0) continue;

        const x = tileX * tileSize;
        const y = tileY * tileSize;
        const neighbors = [
          { dx: 0, dy: -1, edge: "top" },
          { dx: 1, dy: 0, edge: "right" },
          { dx: 0, dy: 1, edge: "bottom" },
          { dx: -1, dy: 0, edge: "left" },
        ] as const;
        for (const neighbor of neighbors) {
          const other = data.terrainGrid[tileY + neighbor.dy]?.[tileX + neighbor.dx];
          if (!other || other.terrainTextureId === cell.terrainTextureId) continue;
          this.drawFadeEdge(ctx, x, y, tileSize, fadeWidth, neighbor.edge);
        }
      }
    }
  }

  protected drawMorphology(
    ctx: CanvasRenderingContext2D,
    data: StudioTerrainRenderData,
    image: HTMLImageElement | null,
    bounds: { x: number; y: number; width: number; height: number },
    splitWallForeground: boolean
  ): void {
    this.morphologyClipBounds = bounds;
    try {
      for (const feature of data.morphologyFeatures) {
        if (!featureIntersectsBounds(feature, bounds)) continue;
        if (feature.kind === "hole") {
          this.drawHole(ctx, data, image, feature);
        } else {
          if (splitWallForeground) {
            // The base of a wall of the game is on the floor; its face comes with the slices that hide the characters.
            if (getWallDrawing(feature)) this.drawGameWall(ctx, data, image, feature, "base");
            continue;
          } else {
            this.drawWall(ctx, data, image, feature);
          }
        }
      }
    } finally {
      this.morphologyClipBounds = null;
    }
  }

  protected drawTerrainControlTexture(
    ctx: CanvasRenderingContext2D,
    data: StudioTerrainRenderData,
    image: HTMLImageElement | null,
    controlImage: HTMLImageElement | null,
    bounds: { x: number; y: number; width: number; height: number }
  ): boolean {
    const control = data.terrainControl;
    if (!control || !data.asset || !image || control.palette.length === 0) {
      return false;
    }

    const controlBuffer = this.getTerrainControlBuffer(control, controlImage);
    if (!controlBuffer) return false;

    const layers = createTerrainControlRenderLayers(data.asset, control.palette);
    if (layers.length === 0) return false;

    const layerMargin = ({ mode, blendRadius }: TerrainControlRenderLayer) => Math.max(
      blendRadius + 8,
      mode.type === "nine-slice" ? data.tileSize * 3 : 0,
      mode.type === "custom" ? resolveTerrainPresetMargin(mode.shaderKey, mode.params ?? {}, data.tileSize) : 0
    );
    const margin = Math.ceil(Math.max(24, resolveGroundEdgesMargin(data), ...layers.map(layerMargin)));
    const renderBounds = intersectBounds(
      {
        x: Math.floor(bounds.x - margin),
        y: Math.floor(bounds.y - margin),
        width: Math.ceil(bounds.width + margin * 2),
        height: Math.ceil(bounds.height + margin * 2),
      },
      { x: 0, y: 0, width: control.width, height: control.height }
    );
    if (!renderBounds) return false;

    const width = Math.max(1, Math.ceil(renderBounds.width));
    const height = Math.max(1, Math.ceil(renderBounds.height));
    const composites: Array<{ pixels: Uint8ClampedArray; mask: Uint8ClampedArray }> = [];

    for (const layer of layers) {
      if (!this.getControlArea(controlBuffer, control, renderBounds).paletteIndexes.has(layer.paletteIndex)) continue;
      const rawMask = this.buildTerrainControlRawMask(controlBuffer, control, layer.paletteIndex, renderBounds);
      const softMask = this.buildTerrainControlMaskFromRaw(rawMask, layer.blendRadius);
      this.applyHardTerrainControlCutouts(softMask, controlBuffer, control, data.asset, layers, layer, renderBounds);

      const fill = this.createCanvasBuffer(width, height, true);
      if (!this.fillTerrainPatternInBounds(fill.ctx, data, image, layer.terrainTextureId, renderBounds)) {
        fill.ctx.fillStyle = fallbackTerrainColor(layer.terrainTextureId);
        fill.ctx.fillRect(0, 0, width, height);
      }

      composites.push({
        pixels: fill.ctx.getImageData(0, 0, width, height).data,
        mask: softMask.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, width, height).data,
      });
    }

    // No terrain is painted here: there is nothing to draw.
    if (composites.length === 0) return true;

    const output = this.createCanvasBuffer(width, height);
    const imageData = output.ctx.createImageData(width, height);
    imageData.data.set(composeTerrainLayerPixels(width, height, composites));
    output.ctx.putImageData(imageData, 0, 0);
    this.drawTerrainLayerEffects(output, controlBuffer, control, data, image, layers, renderBounds);
    if (hasGroundEdges(data)) {
      const scaleX = controlBuffer.width / Math.max(1, control.width);
      const scaleY = controlBuffer.height / Math.max(1, control.height);
      this.drawGameGroundEdges(output, data, image, renderBounds, control.palette, (x, y) => {
        const sampleX = clampInteger(Math.floor(x * scaleX), 0, controlBuffer.width - 1);
        const sampleY = clampInteger(Math.floor(y * scaleY), 0, controlBuffer.height - 1);
        const offset = (sampleY * controlBuffer.width + sampleX) * 4;
        const index = controlBuffer.data[offset]! + controlBuffer.data[offset + 1]! * 256;
        return controlBuffer.data[offset + 3]! > 0 && index < control.palette.length ? index : -1;
      });
    }

    ctx.drawImage(output.canvas, renderBounds.x, renderBounds.y);
    return true;
  }

  /** Lays the edges of the game over the composed grounds. */
  private drawGameGroundEdges(
    output: CanvasBuffer,
    data: StudioTerrainRenderData,
    image: HTMLImageElement,
    bounds: StudioTerrainRenderBounds,
    grounds: readonly string[],
    groundAt: (x: number, y: number) => number
  ): void {
    const { width, height } = output.canvas;
    const ground = new Int32Array(width * height);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) ground[y * width + x] = groundAt(bounds.x + x, bounds.y + y);
    }
    const pixels = drawGroundEdges({
      width,
      height,
      originX: bounds.x,
      originY: bounds.y,
      tileSize: data.tileSize,
      grounds: [...grounds],
      ground,
      pixels: output.ctx.getImageData(0, 0, width, height).data,
      texture: (id) => this.readDrawingTexture(data, image, data.asset?.terrainTextures.find((texture) => texture.id === id)),
    });
    if (pixels) this.drawSharedTerrainPixels(output, pixels);
  }

  /** The pixels of a texture of the terrain, for the drawings of the game. */
  private readDrawingTexture(
    data: StudioTerrainRenderData,
    image: HTMLImageElement | null,
    metadata: TerrainTextureMetadata | null | undefined
  ): TerrainDrawingTexture | undefined {
    const buffer = image && this.getImageBuffer(data.sourceTexture, image);
    return metadata && buffer && data.asset
      ? { ...cropRasterImage(buffer, resolveTerrainTextureSourceRect(data.asset, metadata, buffer.width, buffer.height)), metadata }
      : undefined;
  }

  /**
   * Render legacy tile-grid terrain through the same soft-mask compositor as
   * control-texture terrain. The editor presents both storage formats with the
   * same fade semantics, so the runtime must not fall back to hard tile edges.
   */
  protected drawTerrainGridTexture(
    ctx: CanvasRenderingContext2D,
    data: StudioTerrainRenderData,
    image: HTMLImageElement | null,
    bounds: { x: number; y: number; width: number; height: number }
  ): boolean {
    const asset = data.asset;
    if (!image || !asset || !shouldRenderTerrainGridWithSoftMasks(data)) return false;

    const palette = asset.terrainTextures
      .slice()
      .sort((left, right) => left.index - right.index)
      .map((texture) => texture.id)
      .filter((id, index, all) => all.indexOf(id) === index);
    const layers = createTerrainControlRenderLayers(asset, palette);
    if (layers.length === 0) return false;

    const margin = Math.ceil(Math.max(24, resolveGroundEdgesMargin(data), ...layers.map((layer) => layer.blendRadius + 8)));
    const renderBounds = intersectBounds(
      {
        x: Math.floor(bounds.x - margin),
        y: Math.floor(bounds.y - margin),
        width: Math.ceil(bounds.width + margin * 2),
        height: Math.ceil(bounds.height + margin * 2),
      },
      { x: 0, y: 0, width: data.width, height: data.height }
    );
    if (!renderBounds) return false;

    const width = Math.max(1, Math.ceil(renderBounds.width));
    const height = Math.max(1, Math.ceil(renderBounds.height));
    const rawMasks = new Map<string, HTMLCanvasElement>();
    for (const layer of layers) {
      rawMasks.set(
        layer.terrainTextureId,
        this.buildTerrainGridRawMask(data, layer.terrainTextureId, renderBounds)
      );
    }

    const composites: Array<{ pixels: Uint8ClampedArray; mask: Uint8ClampedArray }> = [];
    for (const layer of layers) {
      const rawMask = rawMasks.get(layer.terrainTextureId)!;
      const softMask = this.buildTerrainControlMaskFromRaw(rawMask, layer.blendRadius);
      this.applyHardTerrainGridCutouts(softMask, asset, layers, layer, rawMasks);

      const fill = this.createCanvasBuffer(width, height, true);
      if (!this.fillTerrainPatternInBounds(fill.ctx, data, image, layer.terrainTextureId, renderBounds)) {
        fill.ctx.fillStyle = fallbackTerrainColor(layer.terrainTextureId);
        fill.ctx.fillRect(0, 0, width, height);
      }
      composites.push({
        pixels: fill.ctx.getImageData(0, 0, width, height).data,
        mask: softMask.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, width, height).data,
      });
    }

    const output = this.createCanvasBuffer(width, height);
    const imageData = output.ctx.createImageData(width, height);
    imageData.data.set(composeTerrainLayerPixels(width, height, composites));
    output.ctx.putImageData(imageData, 0, 0);
    if (hasGroundEdges(data)) {
      const indexes = new Map(palette.map((id, index) => [id, index]));
      this.drawGameGroundEdges(output, data, image, renderBounds, palette, (x, y) =>
        indexes.get(data.terrainGrid[Math.floor(y / data.tileSize)]?.[Math.floor(x / data.tileSize)]?.terrainTextureId ?? "") ?? -1
      );
    }
    ctx.drawImage(output.canvas, renderBounds.x, renderBounds.y);
    return true;
  }

  protected buildTerrainGridRawMask(
    data: StudioTerrainRenderData,
    terrainTextureId: string,
    bounds: { x: number; y: number; width: number; height: number }
  ): HTMLCanvasElement {
    const buffer = this.createCanvasBuffer(
      Math.max(1, Math.ceil(bounds.width)),
      Math.max(1, Math.ceil(bounds.height))
    );
    const tileSize = data.tileSize;
    const minTileX = Math.max(0, Math.floor(bounds.x / tileSize));
    const minTileY = Math.max(0, Math.floor(bounds.y / tileSize));
    const maxTileX = Math.min(data.widthTiles - 1, Math.ceil((bounds.x + bounds.width) / tileSize) - 1);
    const maxTileY = Math.min(data.heightTiles - 1, Math.ceil((bounds.y + bounds.height) / tileSize) - 1);
    buffer.ctx.fillStyle = "#fff";
    for (let tileY = minTileY; tileY <= maxTileY; tileY += 1) {
      for (let tileX = minTileX; tileX <= maxTileX; tileX += 1) {
        if (data.terrainGrid[tileY]?.[tileX]?.terrainTextureId !== terrainTextureId) continue;
        buffer.ctx.fillRect(
          tileX * tileSize - bounds.x,
          tileY * tileSize - bounds.y,
          tileSize,
          tileSize
        );
      }
    }
    return buffer.canvas;
  }

  protected applyHardTerrainGridCutouts(
    mask: HTMLCanvasElement,
    asset: TerrainAssetMetadata,
    layers: TerrainControlRenderLayer[],
    layer: TerrainControlRenderLayer,
    rawMasks: ReadonlyMap<string, HTMLCanvasElement>
  ): void {
    const hardNeighbors = new Set(resolveTransitionNeighborIds(asset, layer.terrainTextureId, (mode) => mode.type === "hard"));
    for (const other of layers) {
      if (other.terrainTextureId !== layer.terrainTextureId && other.mode.type === "nine-slice") {
        hardNeighbors.add(other.terrainTextureId);
      }
    }
    if (hardNeighbors.size === 0) return;
    const context = mask.getContext("2d");
    if (!context) return;
    context.save();
    context.globalCompositeOperation = "destination-out";
    for (const id of hardNeighbors) {
      const neighborMask = rawMasks.get(id);
      if (neighborMask) context.drawImage(neighborMask, 0, 0);
    }
    context.restore();
  }

  /** The terrains found in an area of the control texture, and their masks. The last area is kept: a chunk asks for the same one many times. */
  protected getControlArea(
    controlBuffer: ImageBuffer,
    control: StudioTerrainControlTexture,
    bounds: { x: number; y: number; width: number; height: number }
  ): { paletteIndexes: Set<number>; masks: Map<number, HTMLCanvasElement> } {
    const key = [bounds.x, bounds.y, bounds.width, bounds.height, control.width, control.height].join();
    if (this.controlArea?.buffer === controlBuffer && this.controlArea.key === key) return this.controlArea;
    const scaleX = controlBuffer.width / Math.max(1, control.width);
    const scaleY = controlBuffer.height / Math.max(1, control.height);
    const left = clampInteger(Math.floor(bounds.x * scaleX), 0, controlBuffer.width - 1);
    const right = clampInteger(Math.floor((bounds.x + bounds.width) * scaleX), 0, controlBuffer.width - 1);
    const top = clampInteger(Math.floor(bounds.y * scaleY), 0, controlBuffer.height - 1);
    const bottom = clampInteger(Math.floor((bounds.y + bounds.height) * scaleY), 0, controlBuffer.height - 1);
    const paletteIndexes = new Set<number>();
    for (let y = top; y <= bottom; y += 1) {
      for (let x = left; x <= right; x += 1) {
        const offset = (y * controlBuffer.width + x) * 4;
        if (controlBuffer.data[offset + 3]! > 0) {
          paletteIndexes.add(controlBuffer.data[offset]! + controlBuffer.data[offset + 1]! * 256);
        }
      }
    }
    this.controlArea = { key, buffer: controlBuffer, paletteIndexes, masks: new Map() };
    return this.controlArea;
  }

  protected buildTerrainControlRawMask(
    controlBuffer: ImageBuffer,
    control: StudioTerrainControlTexture,
    paletteIndex: number,
    bounds: { x: number; y: number; width: number; height: number }
  ): HTMLCanvasElement {
    const { masks } = this.getControlArea(controlBuffer, control, bounds);
    let mask = masks.get(paletteIndex);
    if (!mask) {
      mask = this.withKeptCanvases(() => this.readTerrainControlMask(controlBuffer, control, paletteIndex, bounds));
      masks.set(paletteIndex, mask);
    }
    return mask;
  }

  protected readTerrainControlMask(
    controlBuffer: ImageBuffer,
    control: StudioTerrainControlTexture,
    paletteIndex: number,
    bounds: { x: number; y: number; width: number; height: number }
  ): HTMLCanvasElement {
    const width = Math.max(1, Math.ceil(bounds.width));
    const height = Math.max(1, Math.ceil(bounds.height));
    const buffer = this.createCanvasBuffer(width, height);
    const imageData = buffer.ctx.createImageData(width, height);
    const targetR = paletteIndex % 256;
    const targetG = Math.floor(paletteIndex / 256);
    const scaleX = controlBuffer.width / Math.max(1, control.width);
    const scaleY = controlBuffer.height / Math.max(1, control.height);

    for (let y = 0; y < height; y += 1) {
      const sampleY = clampInteger(Math.floor((bounds.y + y) * scaleY), 0, controlBuffer.height - 1);
      for (let x = 0; x < width; x += 1) {
        const sampleX = clampInteger(Math.floor((bounds.x + x) * scaleX), 0, controlBuffer.width - 1);
        const sourceOffset = (sampleY * controlBuffer.width + sampleX) * 4;
        if (
          controlBuffer.data[sourceOffset] !== targetR ||
          controlBuffer.data[sourceOffset + 1] !== targetG ||
          controlBuffer.data[sourceOffset + 3] <= 0
        ) {
          continue;
        }

        const targetOffset = (y * width + x) * 4;
        imageData.data[targetOffset] = 255;
        imageData.data[targetOffset + 1] = 255;
        imageData.data[targetOffset + 2] = 255;
        imageData.data[targetOffset + 3] = controlBuffer.data[sourceOffset + 3];
      }
    }

    buffer.ctx.putImageData(imageData, 0, 0);
    return buffer.canvas;
  }

  protected buildTerrainControlMaskFromRaw(rawMask: HTMLCanvasElement, blur: number): HTMLCanvasElement {
    const mask = this.createCanvasBuffer(rawMask.width, rawMask.height, true);
    const radius = Math.max(0, Math.round(blur));
    if (radius <= 0) {
      mask.ctx.drawImage(rawMask, 0, 0);
      return mask.canvas;
    }

    mask.ctx.save();
    mask.ctx.filter = `blur(${radius}px)`;
    mask.ctx.drawImage(rawMask, 0, 0);
    mask.ctx.restore();
    return mask.canvas;
  }

  protected applyHardTerrainControlCutouts(
    mask: HTMLCanvasElement,
    controlBuffer: ImageBuffer,
    control: StudioTerrainControlTexture,
    asset: TerrainAssetMetadata,
    layers: TerrainControlRenderLayer[],
    layer: TerrainControlRenderLayer,
    bounds: { x: number; y: number; width: number; height: number }
  ): void {
    const hardNeighborIds = resolveTransitionNeighborIds(
      asset,
      layer.terrainTextureId,
      (mode) => mode.type === "hard"
    );
    if (hardNeighborIds.length === 0) return;

    const ctx = mask.getContext("2d");
    if (!ctx) return;

    ctx.save();
    ctx.globalCompositeOperation = "destination-out";
    for (const neighborId of hardNeighborIds) {
      const neighbor = layers.find((candidate) => candidate.terrainTextureId === neighborId);
      if (!neighbor) continue;
      ctx.drawImage(this.buildTerrainControlRawMask(controlBuffer, control, neighbor.paletteIndex, bounds), 0, 0);
    }
    ctx.restore();
  }

  protected fillTerrainPatternInBounds(
    ctx: CanvasRenderingContext2D,
    data: StudioTerrainRenderData,
    image: HTMLImageElement | null,
    textureId: string,
    bounds: { x: number; y: number; width: number; height: number }
  ): boolean {
    const pattern = this.getPattern(ctx, data, image, textureId);
    if (!pattern) return false;

    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = pattern;
    ctx.translate(-bounds.x, -bounds.y);
    ctx.fillRect(bounds.x, bounds.y, bounds.width, bounds.height);
    ctx.restore();
    return true;
  }

  protected drawTerrainLayerEffects(
    output: CanvasBuffer,
    controlBuffer: ImageBuffer,
    control: StudioTerrainControlTexture,
    data: StudioTerrainRenderData,
    image: HTMLImageElement,
    layers: TerrainControlRenderLayer[],
    bounds: { x: number; y: number; width: number; height: number }
  ): void {
    for (const layer of layers) {
      if (!this.getControlArea(controlBuffer, control, bounds).paletteIndexes.has(layer.paletteIndex)) continue;
      const rawMask = this.buildTerrainControlRawMask(controlBuffer, control, layer.paletteIndex, bounds);
      const maskPixels = rawMask.getContext("2d", { willReadFrequently: true })
        ?.getImageData(0, 0, rawMask.width, rawMask.height).data;
      if (!maskPixels) continue;

      if (layer.mode.type === "custom") {
        const own = this.readDrawingTexture(data, image, findTerrainTexture(data.asset, layer.terrainTextureId));
        const pixels = drawTerrainPreset(layer.mode.shaderKey, {
          source: own,
          width: output.canvas.width,
          height: output.canvas.height,
          tileSize: data.tileSize,
          mask: maskPixels,
          params: layer.mode.params ?? {},
          // A pattern repeated along an edge (the motif of a carpet border) continues from one chunk to the next.
          originX: bounds.x,
          originY: bounds.y,
          textureId: layer.terrainTextureId,
          texture: (id) => id === undefined || id === layer.terrainTextureId
            ? own
            : this.readDrawingTexture(data, image, data.asset?.terrainTextures.find((texture) => texture.id === id)),
        });
        if (pixels) this.drawSharedTerrainPixels(output, pixels);
      } else if (layer.mode.type === "nine-slice") {
        const texture = findTerrainTexture(data.asset, layer.terrainTextureId);
        const sourceBuffer = this.getImageBuffer(data.sourceTexture, image);
        if (texture && sourceBuffer && data.asset) {
          const rect = resolveTerrainTextureSourceRect(data.asset, texture, sourceBuffer.width, sourceBuffer.height);
          this.drawSharedTerrainPixels(output, renderNineSlice({
            width: output.canvas.width,
            height: output.canvas.height,
            mask: maskPixels,
            source: cropRasterImage(sourceBuffer, rect),
            center: layer.mode.center,
            renderTileSize: texture.renderTileSize ?? rect.width,
          }));
        }
      }

      if (layer.mode.type !== "water" && !isWaterTerrainTexture(null, layer.terrainTextureId)) {
        continue;
      }

      if (layer.mode.type === "water" && layer.mode.border === false) continue;
      const palette = this.getLiquidPalette(data, image, layer.terrainTextureId);
      if (!palette) continue;
      const edge = this.createTerrainControlLayerEdgeMask(output, control, layer.paletteIndex, bounds, 3);
      if (!edge) continue;
      const overlay = this.createCanvasBuffer(output.canvas.width, output.canvas.height);
      overlay.ctx.drawImage(edge, 0, 0);
      overlay.ctx.globalCompositeOperation = "source-in";
      const color = layer.mode.type === "water" && layer.mode.foam === false ? palette.shadow : palette.highlight;
      overlay.ctx.fillStyle = `rgb(${color.join(",")})`;
      overlay.ctx.fillRect(0, 0, overlay.canvas.width, overlay.canvas.height);
      output.ctx.save();
      output.ctx.globalAlpha = 0.22;
      output.ctx.drawImage(overlay.canvas, 0, 0);
      output.ctx.restore();
    }
  }

  protected drawSharedTerrainPixels(output: CanvasBuffer, pixels: Uint8ClampedArray): void {
    if (pixels.length !== output.canvas.width * output.canvas.height * 4) return;
    const buffer = this.createCanvasBuffer(output.canvas.width, output.canvas.height);
    const imageData = buffer.ctx.createImageData(output.canvas.width, output.canvas.height);
    imageData.data.set(pixels);
    buffer.ctx.putImageData(imageData, 0, 0);
    output.ctx.drawImage(buffer.canvas, 0, 0);
  }

  protected computeWaterOverlayData(
    data: StudioTerrainRenderData,
    controlImage: HTMLImageElement | null,
    bounds: { x: number; y: number; width: number; height: number },
    surface: HTMLCanvasElement
  ): TerrainWaterOverlayData | null {
    const holeRegions: TerrainWaterRegion[] = [];
    const holeMasks: Array<Pick<TerrainWaterRegion, "mask" | "bounds">> = [];

    const filledHoles = resolveTerrainHoleWaveDescriptors(
      data.morphologyFeatures,
      data.waterAnimation
    );
    for (const { feature, options } of filledHoles) {
      if (!featureIntersectsBounds(feature, bounds)) continue;
      const holeMask = this.buildTerrainMorphologyMask(data, feature);
      if (!holeMask) continue;
      const geometry = resolveTerrainHoleFillGeometry(holeMask, feature, getTerrainMorphologyHeight(feature));
      if (!geometry) continue;

      const reach = Math.ceil(Math.abs(geometry.inset) + Math.abs(geometry.dropY)) + 8;
      const nearMask = this.cropTerrainMorphologyMask(holeMask, expandBounds(bounds, reach));
      if (!nearMask) continue;
      const projectedMask = this.createTerrainMorphologyProjectedLevelMask(nearMask, geometry.inset, geometry.dropY);
      const projectedAlphaBounds = resolveWaterMaskAlphaBounds(projectedMask.canvas);
      if (!projectedAlphaBounds) continue;
      const intersection = resolveWaterMaskChunkIntersection(
        projectedMask.bounds,
        projectedAlphaBounds,
        bounds
      );
      if (!intersection) continue;

      const mask = this.createCanvasBuffer(
        intersection.bounds.width,
        intersection.bounds.height,
        true
      );
      mask.ctx.drawImage(
        projectedMask.canvas,
        intersection.sourceX,
        intersection.sourceY,
        intersection.bounds.width,
        intersection.bounds.height,
        0,
        0,
        intersection.bounds.width,
        intersection.bounds.height
      );
      const regionMask = { mask: mask.canvas, bounds: intersection.bounds };
      if (data.waterAnimation.enabled) holeMasks.push(regionMask);

      if (!isTerrainWaveAnimated(options)) continue;
      holeRegions.push({
        ...regionMask,
        phase: 0,
        ...options,
        seed: terrainMorphologyNoise(stableStringHash(feature.id) * 0.013, 0, 19),
      });
    }

    const terrainMask = data.waterAnimation.enabled
      ? data.terrainControl
        ? this.createTerrainControlWaterMask(data, controlImage, bounds)
        : this.createTerrainGridWaterMask(data, bounds)
      : null;
    const regions: TerrainWaterRegion[] = [];
    const mapOptions = resolveTerrainWaveOptions(data.waterAnimation);
    if (terrainMask) {
      const terrainMaskCtx = terrainMask.getContext("2d");
      if (terrainMaskCtx) {
        terrainMaskCtx.save();
        terrainMaskCtx.globalCompositeOperation = "destination-out";
        for (const holeMask of holeMasks) {
          terrainMaskCtx.drawImage(
            holeMask.mask,
            holeMask.bounds.x,
            holeMask.bounds.y
          );
        }
        terrainMaskCtx.restore();
      }
      const alphaBounds = resolveWaterMaskAlphaBounds(terrainMask);
      if (alphaBounds && isTerrainWaveAnimated(mapOptions)) {
        regions.push({
          mask: cropCanvasMask(terrainMask, alphaBounds),
          bounds: alphaBounds,
          phase: 0,
          ...mapOptions,
          seed: 0,
        });
      }
    }
    regions.push(...holeRegions);
    if (regions.length === 0) return null;

    const overlayBounds = unionBounds(regions.map((region) => region.bounds));
    if (!overlayBounds) return null;
    const localRegions = regions.map((region) => ({
      ...region,
      bounds: {
        ...region.bounds,
        x: region.bounds.x - overlayBounds.x,
        y: region.bounds.y - overlayBounds.y,
      },
    }));
    const croppedSurface = this.createCanvasBuffer(overlayBounds.width, overlayBounds.height, true);
    croppedSurface.ctx.drawImage(
      surface,
      overlayBounds.x,
      overlayBounds.y,
      overlayBounds.width,
      overlayBounds.height,
      0,
      0,
      overlayBounds.width,
      overlayBounds.height
    );
    return { overlayBounds, regions: localRegions, surface: croppedSurface.canvas };
  }

  protected createTerrainGridWaterMask(
    data: StudioTerrainRenderData,
    bounds: { x: number; y: number; width: number; height: number }
  ): HTMLCanvasElement | null {
    const tileSize = data.tileSize;
    const minTileX = Math.max(0, Math.floor(bounds.x / tileSize));
    const minTileY = Math.max(0, Math.floor(bounds.y / tileSize));
    const maxTileX = Math.min(data.widthTiles - 1, Math.floor((bounds.x + bounds.width) / tileSize));
    const maxTileY = Math.min(data.heightTiles - 1, Math.floor((bounds.y + bounds.height) / tileSize));
    const mask = this.createCanvasBuffer(bounds.width, bounds.height, true);
    let hasWater = false;

    mask.ctx.fillStyle = "#ffffff";
    for (let tileY = minTileY; tileY <= maxTileY; tileY += 1) {
      for (let tileX = minTileX; tileX <= maxTileX; tileX += 1) {
        const cell = data.terrainGrid[tileY]?.[tileX];
        if (!cell || !isWaterTerrainTexture(data.asset, cell.terrainTextureId ?? cell.textureIndex)) continue;
        hasWater = true;
        mask.ctx.fillRect(
          tileX * tileSize - bounds.x,
          tileY * tileSize - bounds.y,
          tileSize,
          tileSize
        );
      }
    }

    return hasWater ? mask.canvas : null;
  }

  protected createTerrainControlWaterMask(
    data: StudioTerrainRenderData,
    controlImage: HTMLImageElement | null,
    bounds: { x: number; y: number; width: number; height: number }
  ): HTMLCanvasElement | null {
    const control = data.terrainControl;
    if (!control || !data.asset) return null;
    const controlBuffer = this.getTerrainControlBuffer(control, controlImage);
    if (!controlBuffer) return null;
    const layers = createTerrainControlRenderLayers(data.asset, control.palette)
      .filter((layer) => layer.mode.type === "water" || isWaterTerrainTexture(data.asset, layer.terrainTextureId));
    if (layers.length === 0) return null;

    const mask = this.createCanvasBuffer(bounds.width, bounds.height, true);
    for (const layer of layers) {
      mask.ctx.drawImage(
        this.buildTerrainControlRawMask(controlBuffer, control, layer.paletteIndex, bounds),
        0,
        0
      );
    }
    return mask.canvas;
  }

  protected createTerrainControlLayerEdgeMask(
    output: CanvasBuffer,
    control: StudioTerrainControlTexture,
    paletteIndex: number,
    bounds: { x: number; y: number; width: number; height: number },
    blur: number
  ): HTMLCanvasElement | null {
    if (output.canvas.width <= 0 || output.canvas.height <= 0) return null;
    const controlImage = control.source
      ? this.loadedImages.get(control.source) ?? null
      : null;
    const controlBuffer = this.getTerrainControlBuffer(control, controlImage);
    if (!controlBuffer) return null;
    const rawMask = this.buildTerrainControlRawMask(controlBuffer, control, paletteIndex, bounds);
    const edge = this.createCanvasBuffer(rawMask.width, rawMask.height);
    edge.ctx.save();
    edge.ctx.filter = `blur(${Math.max(1, Math.round(blur))}px)`;
    edge.ctx.drawImage(rawMask, 0, 0);
    edge.ctx.restore();
    edge.ctx.save();
    edge.ctx.globalCompositeOperation = "destination-out";
    edge.ctx.drawImage(rawMask, 0, 0);
    edge.ctx.restore();
    return edge.canvas;
  }

  protected drawHole(
    ctx: CanvasRenderingContext2D,
    data: StudioTerrainRenderData,
    image: HTMLImageElement | null,
    feature: StudioTerrainMorphologyFeature
  ): void {
    const fillTextureId = stringParam(feature.params.fillTextureId);
    const fillHeight = Number(feature.params.fillHeight ?? 0);
    if ((fillTextureId || stringParam(feature.params.fillColor)) && Number.isFinite(fillHeight) && fillHeight > 0) {
      this.drawTerrainMorphologyLiquidEdge(ctx, feature, data, image);
      return;
    }
    const area = this.getMorphologyArea(data, feature);
    if (area) this.withScratchCanvases(() => this.drawEmptyHole(ctx, data, image, feature, area));
    else this.drawEmptyHole(ctx, data, image, feature, null);
  }

  private drawEmptyHole(
    ctx: CanvasRenderingContext2D,
    data: StudioTerrainRenderData,
    image: HTMLImageElement | null,
    feature: StudioTerrainMorphologyFeature,
    area: StudioTerrainRenderBounds | null
  ): void {
    const parts = this.createTerrainHoleRenderParts(data, feature, area);
    if (!parts) return;

    this.drawTerrainMorphologyMaskedColor(
      ctx,
      parts.mask,
      "#070604",
      0.58 - parts.smoothness * 0.12,
      "source-over",
      parts.smoothness > 0.6 ? "blur(1px)" : "blur(2px)"
    );
    this.drawTerrainMorphologyMaskedColor(
      ctx,
      parts.mask,
      "#020201",
      0.34 - parts.smoothness * 0.08,
      "multiply",
      "blur(7px)",
      0,
      Math.round(parts.depth * 0.28)
    );

    this.drawTerrainMorphologyTextureFill(ctx, parts.softFaceMask, stringParam(feature.params.textureId), data, image, "#2d251f", 1);
    this.drawTerrainMorphologySideDepthShading(ctx, parts.faceMask, parts.leftEdge, parts.rightEdge, feature, "recessed");
    this.drawTerrainMorphologyDepthBands(ctx, parts.topEdge, feature);
    this.drawTerrainMorphologyMaskedColor(ctx, parts.topEdge, "#080604", 0.58 - parts.smoothness * 0.12, "multiply", "blur(1px)", 0, 3);
    this.drawTerrainMorphologyMaskedColor(ctx, parts.bottomEdge, "#f4dfb1", 0.16 + parts.smoothness * 0.04, "screen", "none", 0, -1);
    this.drawTerrainMorphologyMaskedColor(ctx, parts.leftEdge, "#e7cca0", 0.13 - parts.smoothness * 0.03, "screen", "blur(1px)", -2, 0);
    this.drawTerrainMorphologyMaskedColor(ctx, parts.rightEdge, "#080604", 0.34 - parts.smoothness * 0.08, "multiply", "blur(1px)", 3, 0);
    this.drawTerrainHoleFillMorphology(ctx, parts.mask, feature, data, image);
  }

  protected getLiquidPalette(data: StudioTerrainRenderData, image: HTMLImageElement | null, textureId?: string, fillColor?: string): TerrainLiquidPalette | null {
    const key = `${data.sourceTexture}:${textureId ?? ""}:${fillColor ?? ""}`;
    if (this.liquidPaletteCache.has(key)) return this.liquidPaletteCache.get(key)!;
    const texture = findTerrainTexture(data.asset, textureId);
    const buffer = image ? this.getImageBuffer(data.sourceTexture, image) : null;
    const region = texture && data.asset && buffer
      ? resolveTerrainTextureSourceRect(data.asset, texture, buffer.width, buffer.height) : undefined;
    const palette = resolveTerrainLiquidPalette(buffer && region
      ? { width: buffer.width, height: buffer.height, pixels: buffer.data } : null, region, fillColor);
    this.liquidPaletteCache.set(key, palette);
    return palette;
  }

  protected getLiquidSurface(data: StudioTerrainRenderData, feature: StudioTerrainMorphologyFeature): LiquidSurface | null {
    if (this.liquidSurfaceCache.has(feature)) return this.liquidSurfaceCache.get(feature)!;
    return this.withKeptCanvases(() => this.createLiquidSurface(data, feature));
  }

  private createLiquidSurface(data: StudioTerrainRenderData, feature: StudioTerrainMorphologyFeature): LiquidSurface | null {
    const mask = this.buildTerrainMorphologyMask(data, feature);
    const bounds = mask && getTerrainMorphologyLocalMaskBounds(mask);
    if (!mask || !bounds || !(Number(feature.params.fillHeight) > 0)) {
      this.liquidSurfaceCache.set(feature, null);
      return null;
    }
    const geometry = resolveTerrainMorphologyLiquidGeometry({
      bounds, depth: getTerrainMorphologyHeight(feature), fillHeight: Number(feature.params.fillHeight), tileSize: data.tileSize,
    });
    const smoothedMask = this.createTerrainMorphologySmoothedLiquidMask(mask, geometry.metrics.contourSmoothingRadius, geometry.metrics.antiAliasWidth);
    const fillMask = this.createTerrainMorphologyProjectedLevelMask(smoothedMask, geometry.inset, geometry.dropY);
    const surface = { mask, geometry, smoothedMask, fillMask };
    this.liquidSurfaceCache.set(feature, surface);
    return surface;
  }

  protected drawTerrainMorphologyLiquidEdge(
    ctx: CanvasRenderingContext2D,
    feature: StudioTerrainMorphologyFeature,
    data: StudioTerrainRenderData,
    image: HTMLImageElement | null
  ): void {
    const surface = this.getLiquidSurface(data, feature);
    if (!surface) return;
    const clip = this.morphologyClipBounds;
    if (!clip) {
      this.drawLiquidSurface(ctx, feature, data, image, surface);
      return;
    }
    // The edges of a river are made for each chunk: only from what is near it, not at the size of the river.
    const area = expandBounds(clip, LIQUID_EDGE_REACH);
    this.withScratchCanvases(() => {
      const mask = this.cropTerrainMorphologyMask(surface.mask, area);
      const smoothedMask = this.cropTerrainMorphologyMask(surface.smoothedMask, area);
      const fillMask = this.cropTerrainMorphologyMask(surface.fillMask, area);
      if (mask && smoothedMask && fillMask) {
        this.drawLiquidSurface(ctx, feature, data, image, { ...surface, mask, smoothedMask, fillMask });
      }
    });
  }

  private drawLiquidSurface(
    ctx: CanvasRenderingContext2D,
    feature: StudioTerrainMorphologyFeature,
    data: StudioTerrainRenderData,
    image: HTMLImageElement | null,
    { mask, smoothedMask, fillMask, geometry }: LiquidSurface
  ): void {
    if (geometry.wallAlpha > 0) {
      const exposedWallBuffer = this.createCanvasBuffer(mask.canvas.width, mask.canvas.height);
      exposedWallBuffer.ctx.drawImage(mask.canvas, 0, 0);
      const exposedWall = { canvas: exposedWallBuffer.canvas, bounds: mask.bounds };
      this.subtractTerrainMorphologyMask(exposedWall, fillMask);
      this.drawTerrainMorphologyMaskedColor(ctx, exposedWall, "#070604", geometry.wallAlpha, "source-over", "blur(1px)");
    }

    const contactBand = this.createTerrainMorphologyOuterEdgeMask(
      fillMask,
      geometry.metrics.contactWidth,
      geometry.metrics.antiAliasWidth,
      smoothedMask
    );
    const innerTransition = this.createTerrainMorphologyInnerEdgeMask(
      fillMask,
      geometry.metrics.innerTransitionWidth,
      geometry.metrics.antiAliasWidth
    );
    const nearEdge = this.createTerrainMorphologyInnerEdgeMask(
      fillMask,
      geometry.metrics.nearEdgeWidth,
      geometry.metrics.antiAliasWidth
    );
    const meniscus = this.createTerrainMorphologyInnerEdgeMask(
      fillMask,
      geometry.metrics.meniscusWidth,
      geometry.metrics.antiAliasWidth
    );
    const palette = this.getLiquidPalette(data, image, stringParam(feature.params.fillTextureId), stringParam(feature.params.fillColor));
    const texture = findTerrainTexture(data.asset, stringParam(feature.params.fillTextureId));
    const mode = texture?.defaultRenderMode;
    const border = feature.params.border !== false && !(mode?.type === "water" && mode.border === false);
    const foam = feature.params.foam !== false && !(mode?.type === "water" && mode.foam === false);
    const css = (color: readonly number[]) => `rgb(${color.join(",")})`;

    if (border) this.drawTerrainMorphologyMaskedColor(ctx, contactBand, palette ? css(palette.shadow) : "#151515", 0.2, "multiply");
    this.drawTerrainMorphologyTextureFill(
      ctx,
      fillMask,
      stringParam(feature.params.fillTextureId),
      data,
      image,
      stringParam(feature.params.fillColor) ?? (palette ? css(palette.base) : "transparent"),
      0.96
    );
    if (palette && border) {
      this.drawTerrainMorphologyMaskedColor(ctx, innerTransition, css(palette.base), 0.10, "source-over");
      this.drawTerrainMorphologyMaskedColor(ctx, nearEdge, css(palette.shadow), 0.12, "multiply");
      if (foam) {
        this.drawTerrainMorphologyMaskedColor(ctx, meniscus, css(palette.highlight), 0.22, "source-over");
        this.drawTerrainMorphologyLiquidMeniscus(ctx, fillMask, feature.id, css(palette.highlight), geometry.metrics);
      }
    }
  }

  protected drawWall(
    ctx: CanvasRenderingContext2D,
    data: StudioTerrainRenderData,
    image: HTMLImageElement | null,
    feature: StudioTerrainMorphologyFeature
  ): void {
    if (getWallDrawing(feature)) {
      this.drawGameWall(ctx, data, image, feature, "base");
      this.drawGameWall(ctx, data, image, feature, "face");
      return;
    }
    const parts = this.createTerrainWallRenderParts(data, feature);
    if (!parts) return;

    this.drawWallBase(ctx, data, image, feature, parts);
    this.drawWallForeground(ctx, data, image, feature, parts);
  }

  /** Draws a part of a wall the game has its own drawing for. */
  private drawGameWall(
    ctx: CanvasRenderingContext2D,
    data: StudioTerrainRenderData,
    image: HTMLImageElement | null,
    feature: StudioTerrainMorphologyFeature,
    part: "base" | "face"
  ): void {
    const drawn = this.getGameWall(data, image, feature, part);
    if (drawn) this.drawMorphologyCanvas(ctx, drawn.canvas, drawn.bounds);
  }

  /** What the game draws for a part of a wall, made once for all the chunks the wall crosses. */
  private getGameWall(
    data: StudioTerrainRenderData,
    image: HTMLImageElement | null,
    feature: StudioTerrainMorphologyFeature,
    part: "base" | "face"
  ): TerrainMorphologyMaskBuffer | null {
    const mask = this.buildTerrainMorphologyMask(data, feature);
    if (!mask) return null;
    const drawn = this.gameWallCanvases.get(feature) ?? {};
    this.gameWallCanvases.set(feature, drawn);
    if (drawn[part] === undefined) {
      const { width, height } = mask.canvas;
      const pixels = drawWallPart(feature, part, {
        width,
        height,
        originX: mask.bounds.x,
        originY: mask.bounds.y,
        tileSize: data.tileSize,
        mask: mask.canvas.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, width, height).data,
        faceHeight: Math.round(getTerrainMorphologyHeight(feature)),
        params: feature.params,
        texture: (id) => this.readDrawingTexture(data, image, data.asset?.terrainTextures.find((texture) => texture.id === id)),
      });
      drawn[part] = pixels && this.withKeptCanvases(() => {
        const buffer = this.createCanvasBuffer(width, height, true);
        const imageData = buffer.ctx.createImageData(width, height);
        imageData.data.set(pixels);
        buffer.ctx.putImageData(imageData, 0, 0);
        return buffer.canvas;
      });
    }
    return drawn[part] ? { canvas: drawn[part]!, bounds: mask.bounds } : null;
  }

  protected drawWallBase(
    ctx: CanvasRenderingContext2D,
    data: StudioTerrainRenderData,
    image: HTMLImageElement | null,
    feature: StudioTerrainMorphologyFeature,
    parts = this.createTerrainWallRenderParts(data, feature)
  ): void {
    if (!parts) return;
    const rock = feature.params.wallStyle === "rock";
    if (rock && !stringParam(feature.params.textureId)) {
      // Procedural faces: their contact shadow on the floor belongs to the base.
      const canvases = this.getRockFaceCanvases(feature, parts);
      if (canvases) this.drawMorphologyCanvas(ctx, canvases.shadow, parts.mask.bounds);
    } else if (rock) {
      // Contact shadow on the floor at the foot of the face.
      this.drawTerrainMorphologyMaskedColor(ctx, parts.bottomEdge, "#070504", 0.55, "multiply", "blur(7px)", 0, parts.height + 4);
    }
    this.drawTerrainMorphologyTextureFill(
      ctx,
      parts.mask,
      stringParam(feature.params.surfaceTextureId),
      data,
      image,
      "#050505",
      stringParam(feature.params.surfaceTextureId) ? 0.92 : 0
    );
    if (rock) {
      this.drawTerrainMorphologyMaskedColor(ctx, parts.topEdge, "#9c8e79", 0.5, "source-over", "blur(1px)", 0, 0);
    }
  }

  protected drawWallForeground(
    ctx: CanvasRenderingContext2D,
    data: StudioTerrainRenderData,
    image: HTMLImageElement | null,
    feature: StudioTerrainMorphologyFeature,
    parts = this.createTerrainWallRenderParts(data, feature)
  ): void {
    if (!parts) return;
    if (feature.params.wallStyle === "rock") {
      this.drawRockWallForeground(ctx, data, image, feature, parts);
      return;
    }
    this.drawTerrainMorphologyMaskedColor(
      ctx,
      parts.faceMask,
      "#17110d",
      0.38 - parts.smoothness * 0.08,
      "multiply",
      parts.smoothness > 0.6 ? "blur(4px)" : "blur(5px)",
      0,
      7
    );
    this.drawTerrainMorphologyTextureFill(ctx, parts.faceMask, stringParam(feature.params.textureId), data, image, "#7d6f58", 0.86);
    this.drawTerrainMorphologySideDepthShading(ctx, parts.faceMask, parts.leftEdge, parts.rightEdge, feature, "raised");
    this.drawTerrainMorphologyDepthBands(ctx, parts.bottomEdge, feature);
    this.drawTerrainMorphologyMaskedColor(ctx, parts.bottomEdge, "#090705", 0.48 - parts.smoothness * 0.12, "multiply", "blur(1px)", 0, 3);
    this.drawTerrainMorphologyMaskedColor(ctx, parts.leftEdge, "#f0dbad", 0.18 - parts.smoothness * 0.05, "screen", "blur(1px)", -3, 0);
    this.drawTerrainMorphologyMaskedColor(ctx, parts.rightEdge, "#100c09", 0.34 - parts.smoothness * 0.1, "multiply", "blur(1px)", 4, 0);
    this.drawTerrainMorphologyMaskedColor(ctx, parts.faceMask, "#0f0b08", 0.34 - parts.smoothness * 0.08, "multiply", "blur(2px)", 0, parts.height - 2);
    this.drawTerrainMorphologyElevationRiserLines(ctx, parts.topEdge, parts.faceMask, feature);
    this.drawTerrainMorphologyMaskedColor(ctx, parts.bottomEdge, "#f0dfb9", 0.11 + parts.smoothness * 0.05, "screen", "none", 0, -1);
    this.drawTerrainMorphologyMaskedColor(ctx, parts.bottomEdge, "#211812", 0.5 - parts.smoothness * 0.12, "multiply", "none", 0, 2);
    this.drawTerrainMorphologyMaskedColor(ctx, parts.bottomEdge, "#120d09", 0.58 - parts.smoothness * 0.12, "multiply", "none", 0, parts.height);
  }

  /**
   * Rock style of a wall (dug caves), as in the Studio map editor. Without a `textureId`, the
   * faces are procedural and computed per pixel (see `getRockFaceCanvases`); with one, the
   * tileset texture fills the extruded face, lit from above. Both get a rock rim above each
   * face. The contact shadow and the top rim belong to the wall base.
   */
  protected drawRockWallForeground(
    ctx: CanvasRenderingContext2D,
    data: StudioTerrainRenderData,
    image: HTMLImageElement | null,
    feature: StudioTerrainMorphologyFeature,
    parts: TerrainWallRenderParts
  ): void {
    const textureId = stringParam(feature.params.textureId);
    if (textureId) {
      this.drawTerrainMorphologyTextureFill(ctx, parts.faceMask, textureId, data, image, "#584c42", 1);
      this.drawTerrainMorphologyMaskedColor(ctx, parts.faceMask, "#e8d9bf", 0.16, "screen", "blur(3px)", 0, -Math.round(parts.height * 0.55));
      this.drawTerrainMorphologyMaskedColor(ctx, parts.faceMask, "#0c0907", 0.5, "multiply", "blur(3px)", 0, Math.round(parts.height * 0.6));
      this.drawTerrainMorphologySideDepthShading(ctx, parts.faceMask, parts.leftEdge, parts.rightEdge, feature, "raised");
    } else {
      const canvases = this.getRockFaceCanvases(feature, parts);
      if (canvases) this.drawMorphologyCanvas(ctx, canvases.face, parts.mask.bounds);
    }
    this.drawTerrainMorphologyMaskedColor(ctx, parts.bottomEdge, "#b3a48c", 0.55, "source-over", "blur(1px)", 0, -1);
    this.drawTerrainMorphologyMaskedColor(ctx, parts.bottomEdge, "#1a1410", 0.45, "multiply", "none", 0, 2);
  }

  /**
   * Procedural rock faces of a wall, rendered once per wall mask with `renderRockFacePixels`
   * and the wall's `rockTexture`: the opaque face pixels (foreground) and their contact
   * shadow on the floor (base), as separate canvases aligned on the mask.
   */
  protected getRockFaceCanvases(
    feature: StudioTerrainMorphologyFeature,
    parts: TerrainWallRenderParts
  ): { face: HTMLCanvasElement; shadow: HTMLCanvasElement } | null {
    const mask = parts.mask;
    if (this.rockFaceCanvases.has(mask.canvas)) return this.rockFaceCanvases.get(mask.canvas) ?? null;

    const { width, height } = mask.canvas;
    const rockMask = mask.canvas.getContext("2d", { willReadFrequently: true })?.getImageData(0, 0, width, height).data;
    if (!rockMask) {
      this.rockFaceCanvases.set(mask.canvas, null);
      return null;
    }
    const texture = feature.params.rockTexture === "natural" ? "natural" : "masonry";
    const pixels = renderRockFacePixels({
      rockMask,
      width,
      height,
      originX: Math.round(mask.bounds.x),
      faceHeight: Math.round(parts.height),
      texture: this.getRockFacePixels(texture),
      textureWidth: ROCK_FACE_TEXTURE_WIDTH,
      textureHeight: ROCK_FACE_TEXTURE_HEIGHT,
    });
    // Face pixels are opaque; shadow pixels are translucent (at most 150).
    const shadowPixels = new Uint8ClampedArray(pixels.length);
    for (let offset = 3; offset < pixels.length; offset += 4) {
      if (pixels[offset] > 0 && pixels[offset] < 255) {
        shadowPixels.set(pixels.subarray(offset - 3, offset + 1), offset - 3);
        pixels[offset] = 0;
      }
    }
    const toCanvas = (source: Uint8ClampedArray) => {
      const buffer = this.createCanvasBuffer(width, height);
      const imageData = buffer.ctx.createImageData(width, height);
      imageData.data.set(source);
      buffer.ctx.putImageData(imageData, 0, 0);
      return buffer.canvas as HTMLCanvasElement;
    };
    const canvases = { face: toCanvas(pixels), shadow: toCanvas(shadowPixels) };
    this.rockFaceCanvases.set(mask.canvas, canvases);
    return canvases;
  }

  protected getRockFacePixels(texture: StudioTerrainRockTexture): Uint8ClampedArray {
    let pixels = this.rockFacePixels.get(texture);
    if (!pixels) {
      pixels = createRockFacePixels(texture, ROCK_FACE_TEXTURE_WIDTH, ROCK_FACE_TEXTURE_HEIGHT);
      this.rockFacePixels.set(texture, pixels);
    }
    return pixels;
  }

  protected createTerrainWallRenderParts(
    data: StudioTerrainRenderData,
    feature: StudioTerrainMorphologyFeature
  ): TerrainWallRenderParts | null {
    if (this.terrainWallRenderPartsCache.has(feature)) {
      return this.terrainWallRenderPartsCache.get(feature) ?? null;
    }

    const mask = this.buildTerrainMorphologyMask(data, feature);
    if (!mask) {
      this.terrainWallRenderPartsCache.set(feature, null);
      return null;
    }

    const smoothness = getTerrainMorphologySmoothness(feature);
    const height = getTerrainMorphologyHeight(feature);
    const topEdge = this.createTerrainMorphologyDirectionalEdgeMask(mask, "top", Math.round(12 - smoothness * 4));
    const bottomEdge = this.createTerrainMorphologyDirectionalEdgeMask(mask, "bottom", Math.round(13 - smoothness * 5));
    const faceMask = this.createTerrainMorphologyExtrudedFaceMask(bottomEdge, feature);
    if (stringParam(feature.params.surfaceTextureId)) {
      // The editor draws an opaque wall top over the face; the game draws the top in the wall
      // base, below the face, so the face parts over the wall top are removed instead.
      this.subtractTerrainMorphologyMask(faceMask, mask);
    }
    // The face sides come from the wall's own sides, extruded like the face (as in the Studio
    // map editor): the face outline alone would also shade the slivers along vertical sides.
    const sideEdgeDistance = Math.round(16 - smoothness * 6);
    const leftEdge = this.createTerrainMorphologyExtrudedFaceMask(
      this.createTerrainMorphologyDirectionalEdgeMask(mask, "left", sideEdgeDistance),
      feature
    );
    const rightEdge = this.createTerrainMorphologyExtrudedFaceMask(
      this.createTerrainMorphologyDirectionalEdgeMask(mask, "right", sideEdgeDistance),
      feature
    );
    this.clipTerrainMorphologyMask(leftEdge, faceMask);
    this.clipTerrainMorphologyMask(rightEdge, faceMask);

    const parts = {
      mask,
      topEdge,
      bottomEdge,
      faceMask,
      leftEdge,
      rightEdge,
      smoothness,
      height,
    };
    this.terrainWallRenderPartsCache.set(feature, parts);
    return parts;
  }

  /**
   * The part of a large hole needed to draw the chunk being painted, or `null` to use the whole hole. A street that
   * crosses the map has masks as large as the map, for each worker; a small hole is drawn once for all its chunks.
   */
  protected getMorphologyArea(
    data: StudioTerrainRenderData,
    feature: StudioTerrainMorphologyFeature
  ): StudioTerrainRenderBounds | null {
    const clip = this.morphologyClipBounds;
    // The level of a filled hole is read from its whole shape.
    if (!clip || Number(feature.params.fillHeight) > 0) return null;
    const height = getTerrainMorphologyHeight(feature);
    const whole = getTerrainMorphologyBounds(data, feature, getTerrainMorphologyMaskPadding(feature));
    // Edges, face, depth bands and blurs reach this far from what they are made of.
    const area = whole && intersectBounds(whole, expandBounds(clip, Math.ceil(height * 2) + 64));
    if (!whole || !area || whole.width * whole.height <= area.width * area.height * 4) return null;
    const x = Math.floor(area.x);
    const y = Math.floor(area.y);
    return { x, y, width: Math.ceil(area.x + area.width) - x, height: Math.ceil(area.y + area.height) - y };
  }

  protected createTerrainHoleRenderParts(
    data: StudioTerrainRenderData,
    feature: StudioTerrainMorphologyFeature,
    area: StudioTerrainRenderBounds | null = null
  ): TerrainHoleRenderParts | null {
    if (!area && this.terrainHoleRenderPartsCache.has(feature)) {
      return this.terrainHoleRenderPartsCache.get(feature) ?? null;
    }

    const mask = this.buildTerrainMorphologyMask(data, feature, area);
    if (!mask) {
      if (!area) this.terrainHoleRenderPartsCache.set(feature, null);
      return null;
    }

    const smoothness = getTerrainMorphologySmoothness(feature);
    const topEdge = this.createTerrainMorphologyDirectionalEdgeMask(mask, "top", Math.round(13 - smoothness * 5));
    const bottomEdge = this.createTerrainMorphologyDirectionalEdgeMask(mask, "bottom", Math.round(11 - smoothness * 4));
    const leftEdge = this.createTerrainMorphologyDirectionalEdgeMask(mask, "left", Math.round(15 - smoothness * 5));
    const rightEdge = this.createTerrainMorphologyDirectionalEdgeMask(mask, "right", Math.round(15 - smoothness * 5));
    const faceMask = this.createTerrainMorphologyExtrudedFaceMask(topEdge, feature);
    this.clipTerrainMorphologyMask(faceMask, mask);
    const softFaceMask = this.createTerrainMorphologySoftMask(faceMask, smoothness > 0.6 ? 2 : 3, mask);
    const parts = {
      mask,
      topEdge,
      bottomEdge,
      faceMask,
      softFaceMask,
      leftEdge,
      rightEdge,
      smoothness,
      depth: getTerrainMorphologyHeight(feature),
    };
    if (!area) this.terrainHoleRenderPartsCache.set(feature, parts);
    return parts;
  }

  protected buildTerrainMorphologyMask(
    data: StudioTerrainRenderData,
    feature: StudioTerrainMorphologyFeature,
    area: StudioTerrainRenderBounds | null = null
  ): TerrainMorphologyMaskBuffer | null {
    if (area) return this.createTerrainMorphologyMask(data, feature, area);
    if (this.morphologyMaskCache.has(feature)) {
      return this.morphologyMaskCache.get(feature) ?? null;
    }
    return this.withKeptCanvases(() => this.createTerrainMorphologyMask(data, feature, null));
  }

  private createTerrainMorphologyMask(
    data: StudioTerrainRenderData,
    feature: StudioTerrainMorphologyFeature,
    area: StudioTerrainRenderBounds | null
  ): TerrainMorphologyMaskBuffer | null {
    const whole = getTerrainMorphologyBounds(data, feature, getTerrainMorphologyMaskPadding(feature));
    const bounds = area ?? whole;
    if (!bounds || !whole) {
      this.morphologyMaskCache.set(feature, null);
      return null;
    }

    const mask = this.createCanvasBuffer(Math.max(1, Math.ceil(bounds.width)), Math.max(1, Math.ceil(bounds.height)), true);
    // The rough outline of a stroke is drawn from its position in the whole hole: it is the same in every area.
    mask.ctx.translate(whole.x - bounds.x, whole.y - bounds.y);
    if (feature.operations?.length) {
      for (const operation of feature.operations) {
        if (operation.mode === "erase") {
          mask.ctx.save();
          mask.ctx.globalCompositeOperation = "destination-out";
          this.drawTerrainMorphologyEraserStrokeMask(mask.ctx, operation.stroke, feature.params, whole.x, whole.y);
          mask.ctx.restore();
        } else {
          this.drawStructuredTerrainMorphologyStrokeMask(mask.ctx, operation.stroke, feature.params, whole.x, whole.y, bounds);
        }
      }
    } else {
      for (const stroke of feature.strokes) {
        this.drawStructuredTerrainMorphologyStrokeMask(mask.ctx, stroke, feature.params, whole.x, whole.y, bounds);
      }

      if (feature.eraserStrokes?.length) {
        mask.ctx.save();
        mask.ctx.globalCompositeOperation = "destination-out";
        for (const stroke of feature.eraserStrokes) {
          this.drawTerrainMorphologyEraserStrokeMask(mask.ctx, stroke, feature.params, whole.x, whole.y);
        }
        mask.ctx.restore();
      }
    }
    mask.ctx.setTransform(1, 0, 0, 1, 0, 0);

    const result: TerrainMorphologyMaskBuffer = { canvas: mask.canvas, bounds };
    const alphaBounds = getTerrainMorphologyLocalMaskBounds(result);
    const built = alphaBounds ? { ...result, alphaBounds } : null;
    if (!area) this.morphologyMaskCache.set(feature, built);
    return built;
  }

  protected drawStructuredTerrainMorphologyStrokeMask(
    ctx: CanvasRenderingContext2D,
    stroke: StudioTerrainMorphologyFeature["strokes"][number],
    params: StudioTerrainMorphologyFeature["params"],
    offsetX: number,
    offsetY: number,
    area: StudioTerrainRenderBounds
  ): void {
    if (stroke.points.length === 0) return;

    const smoothness = getTerrainMorphologySmoothnessFromParams(params);
    const radius = Math.max(1, Number(stroke.radius) || 1);
    const spacing = Math.max(12, radius * (0.32 + smoothness * 0.14));

    ctx.save();
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = "#fff";

    const stamp = (x: number, y: number): void => {
      this.drawStructuredTerrainMorphologyStamp(ctx, x - offsetX, y - offsetY, radius, params);
    };

    for (let pointIndex = 0; pointIndex < stroke.points.length; pointIndex += 1) {
      const point = stroke.points[pointIndex];
      const previous = stroke.points[pointIndex - 1];

      if (!previous) {
        if (isTerrainMorphologyPointNearLocalBounds(point, radius, area.x, area.y, area.width, area.height)) {
          stamp(point.x, point.y);
        }
        continue;
      }

      if (!isTerrainMorphologySegmentNearLocalBounds(previous, point, radius, area.x, area.y, area.width, area.height)) {
        continue;
      }

      const dx = point.x - previous.x;
      const dy = point.y - previous.y;
      const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / spacing));
      for (let step = 1; step <= steps; step += 1) {
        const t = step / steps;
        stamp(previous.x + dx * t, previous.y + dy * t);
      }
    }

    ctx.restore();
  }

  protected drawTerrainMorphologyEraserStrokeMask(
    ctx: CanvasRenderingContext2D,
    stroke: StudioTerrainMorphologyFeature["strokes"][number],
    params: StudioTerrainMorphologyFeature["params"],
    offsetX: number,
    offsetY: number
  ): void {
    if (stroke.points.length === 0) return;

    const smoothness = getTerrainMorphologySmoothnessFromParams(params);
    const radius = Math.max(1, Number(stroke.radius) || 1);
    const roughness = "height" in params
      ? Math.pow(1 - smoothness, 1.04) * 0.34
      : (1 - smoothness) * 0.3;
    const points = Math.round(38 + smoothness * 34);
    const spacing = Math.max(12, radius * (0.32 + smoothness * 0.14));

    ctx.save();
    ctx.fillStyle = "#fff";

    const stamp = (x: number, y: number): void => {
      drawTerrainMorphologyOrganicBlob(
        ctx,
        x - offsetX,
        y - offsetY,
        radius * (1 + roughness * 0.2),
        roughness,
        points
      );
      ctx.fill();
    };

    const hasSegment = stroke.points.some((point, index) => {
      const previous = stroke.points[index - 1];
      return !!previous && Math.hypot(point.x - previous.x, point.y - previous.y) > 0.001;
    });

    if (stroke.points.length === 1 || !hasSegment) {
      const point = stroke.points[0];
      stamp(point.x, point.y);
      ctx.restore();
      return;
    }

    stroke.points.forEach((point, index) => {
      if (index === 0) {
        stamp(point.x, point.y);
        return;
      }

      const previous = stroke.points[index - 1];
      if (!previous) return;

      const dx = point.x - previous.x;
      const dy = point.y - previous.y;
      const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / spacing));
      for (let step = 1; step <= steps; step += 1) {
        const t = step / steps;
        stamp(previous.x + dx * t, previous.y + dy * t);
      }
    });
    ctx.restore();
  }

  protected drawStructuredTerrainMorphologyStamp(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    radius: number,
    params: StudioTerrainMorphologyFeature["params"]
  ): void {
    const smoothness = getTerrainMorphologySmoothnessFromParams(params);
    const roundness = clampNumber(Number(params.roundness), 0, 1);
    const roughness = (1 - smoothness) * 0.3;
    const points = Math.round(38 + smoothness * 34);
    const isHoleStamp = "depth" in params;
    const useStructuredStamp = !isHoleStamp && (smoothness > 0.62 || roundness < 0.28);
    const stampWidth = radius * (1.45 + roundness * 0.45);
    const stampHeight = radius * (1.18 + roundness * 0.72);
    const cornerRadius = Math.min(stampWidth, stampHeight) * 0.5 * roundness;

    if (useStructuredStamp) {
      drawTerrainMorphologyRoundRect(ctx, x - stampWidth * 0.5, y - stampHeight * 0.5, stampWidth, stampHeight, cornerRadius);
      ctx.fill();
      return;
    }

    drawTerrainMorphologyOrganicBlob(ctx, x, y, radius * (1 + roughness * 0.2), roughness, points);
    ctx.fill();
  }

  protected drawTerrainMorphologyTextureFill(
    ctx: CanvasRenderingContext2D,
    mask: TerrainMorphologyMaskBuffer,
    terrainTextureId: string | undefined,
    data: StudioTerrainRenderData,
    image: HTMLImageElement | null,
    fallbackColor: string,
    alpha = 1
  ): void {
    if (alpha <= 0) return;

    const cacheKey = `${terrainTextureId ?? ""}|${fallbackColor}`;
    let cache = this.morphologyTextureFillCache.get(mask.canvas);
    if (!cache) {
      cache = new Map();
      this.morphologyTextureFillCache.set(mask.canvas, cache);
    }
    let fillCanvas = cache.get(cacheKey);
    if (!fillCanvas) {
      const fill = this.createCanvasBuffer(mask.canvas.width, mask.canvas.height);
      const isSolidBlack = terrainTextureId === SOLID_BLACK_TERRAIN_TEXTURE_ID;
      const pattern = !isSolidBlack && terrainTextureId
        ? this.getPattern(fill.ctx, data, image, terrainTextureId)
        : null;
      if (pattern) {
        fill.ctx.save();
        fill.ctx.imageSmoothingEnabled = false;
        fill.ctx.fillStyle = pattern;
        fill.ctx.translate(-mask.bounds.x, -mask.bounds.y);
        fill.ctx.fillRect(mask.bounds.x, mask.bounds.y, mask.bounds.width, mask.bounds.height);
        fill.ctx.restore();
      } else {
        fill.ctx.fillStyle = isSolidBlack ? "#050505" : fallbackColor;
        fill.ctx.fillRect(0, 0, mask.canvas.width, mask.canvas.height);
      }

      fill.ctx.save();
      fill.ctx.globalCompositeOperation = "destination-in";
      fill.ctx.drawImage(mask.canvas, 0, 0);
      fill.ctx.restore();
      fillCanvas = fill.canvas;
      cache.set(cacheKey, fillCanvas);
    }

    ctx.save();
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = alpha;
    this.drawMorphologyCanvas(ctx, fillCanvas, mask.bounds);
    ctx.restore();
  }

  protected drawTerrainMorphologyMaskedColor(
    ctx: CanvasRenderingContext2D,
    mask: TerrainMorphologyMaskBuffer,
    color: string,
    alpha: number,
    operation: GlobalCompositeOperation,
    filter = "none",
    offsetX = 0,
    offsetY = 0,
    clipMask: TerrainMorphologyMaskBuffer = mask
  ): void {
    if (alpha <= 0) return;

    const clipId = this.getMorphologyCanvasId(clipMask.canvas);
    const cacheKey = `${clipId}|${color}|${filter}|${offsetX}|${offsetY}`;
    let cache = this.morphologyColorOverlayCache.get(mask.canvas);
    if (!cache) {
      cache = new Map();
      this.morphologyColorOverlayCache.set(mask.canvas, cache);
    }
    let overlayCanvas = cache.get(cacheKey);
    if (!overlayCanvas) {
      const overlay = this.createCanvasBuffer(mask.canvas.width, mask.canvas.height);
      overlay.ctx.save();
      overlay.ctx.filter = filter;
      overlay.ctx.drawImage(mask.canvas, offsetX, offsetY);
      overlay.ctx.restore();
      overlay.ctx.save();
      overlay.ctx.globalCompositeOperation = "source-in";
      overlay.ctx.fillStyle = color;
      overlay.ctx.fillRect(0, 0, mask.canvas.width, mask.canvas.height);
      overlay.ctx.restore();
      overlay.ctx.save();
      overlay.ctx.globalCompositeOperation = "destination-in";
      overlay.ctx.drawImage(clipMask.canvas, 0, 0);
      overlay.ctx.restore();
      overlayCanvas = overlay.canvas;
      if (!this.scratchCanvases) cache.set(cacheKey, overlayCanvas);
    }

    ctx.save();
    ctx.globalCompositeOperation = operation;
    ctx.globalAlpha = alpha;
    this.drawMorphologyCanvas(ctx, overlayCanvas, mask.bounds);
    ctx.restore();
    // The shades of a wall are dozens of canvases of its size: those that are not kept are released one by one.
    if (this.scratchCanvases) releaseCanvases([overlayCanvas]);
  }

  protected getMorphologyCanvasId(canvas: HTMLCanvasElement): number {
    const cached = this.morphologyCanvasIds.get(canvas);
    if (cached) return cached;
    const id = this.nextMorphologyCanvasId++;
    this.morphologyCanvasIds.set(canvas, id);
    return id;
  }

  protected drawMorphologyCanvas(
    ctx: CanvasRenderingContext2D,
    canvas: HTMLCanvasElement,
    bounds: StudioTerrainRenderBounds
  ): void {
    const intersection = this.morphologyClipBounds
      ? intersectBounds(bounds, this.morphologyClipBounds)
      : bounds;
    if (!intersection) return;
    ctx.drawImage(
      canvas,
      intersection.x - bounds.x,
      intersection.y - bounds.y,
      intersection.width,
      intersection.height,
      intersection.x,
      intersection.y,
      intersection.width,
      intersection.height
    );
  }

  protected drawTerrainMorphologyDepthBands(
    ctx: CanvasRenderingContext2D,
    edge: TerrainMorphologyMaskBuffer,
    feature: StudioTerrainMorphologyFeature
  ): void {
    const height = getTerrainMorphologyHeight(feature);
    const smoothness = getTerrainMorphologySmoothness(feature);
    const bandStep = Math.round(10 + smoothness * 5);

    for (let y = bandStep; y <= height; y += bandStep) {
      const depth = y / height;
      this.drawTerrainMorphologyMaskedColor(
        ctx,
        edge,
        "#15110d",
        0.11 - smoothness * 0.03 + depth * (0.16 - smoothness * 0.04),
        "multiply",
        smoothness > 0.6 ? "blur(2px)" : "blur(1px)",
        Math.round(Math.sin(y * 0.2) * (1 - smoothness) * 1.5),
        y
      );
    }
  }

  protected drawTerrainMorphologySideDepthShading(
    ctx: CanvasRenderingContext2D,
    faceMask: TerrainMorphologyMaskBuffer,
    leftEdge: TerrainMorphologyMaskBuffer,
    rightEdge: TerrainMorphologyMaskBuffer,
    feature: StudioTerrainMorphologyFeature,
    mode: "raised" | "recessed"
  ): void {
    const height = getTerrainMorphologyHeight(feature);
    const smoothness = getTerrainMorphologySmoothness(feature);
    const step = Math.round(7 + smoothness * 5);
    const sideReach = Math.round(clampNumber(height * 0.045, 3, 8));
    const darkBase = mode === "raised" ? 0.12 : 0.16;
    const lightBase = mode === "raised" ? 0.08 : 0.1;

    for (let y = step; y <= height; y += step) {
      const depthRatio = y / height;
      const offsetY = mode === "raised" ? y : Math.round(y * 0.72);
      const sideOffset = Math.max(1, Math.round(sideReach * (0.55 + depthRatio * 0.45)));

      this.drawTerrainMorphologyMaskedColor(
        ctx,
        rightEdge,
        "#080604",
        darkBase + depthRatio * (0.18 - smoothness * 0.05),
        "multiply",
        smoothness > 0.62 ? "blur(2px)" : "blur(1px)",
        sideOffset,
        offsetY,
        faceMask
      );
      this.drawTerrainMorphologyMaskedColor(
        ctx,
        leftEdge,
        "#f4dfb4",
        lightBase + depthRatio * (0.08 - smoothness * 0.03),
        "screen",
        "blur(1px)",
        -Math.max(1, Math.round(sideOffset * 0.72)),
        offsetY,
        faceMask
      );
    }

    this.drawTerrainMorphologyMaskedColor(
      ctx,
      rightEdge,
      "#070504",
      mode === "raised" ? 0.32 - smoothness * 0.08 : 0.26 - smoothness * 0.06,
      "multiply",
      "blur(3px)",
      sideReach,
      Math.round(height * 0.48),
      faceMask
    );
  }

  protected drawTerrainMorphologyElevationRiserLines(
    ctx: CanvasRenderingContext2D,
    topEdge: TerrainMorphologyMaskBuffer,
    faceMask: TerrainMorphologyMaskBuffer,
    feature: StudioTerrainMorphologyFeature
  ): void {
    const height = getTerrainMorphologyHeight(feature);
    const smoothness = getTerrainMorphologySmoothness(feature);

    this.drawTerrainMorphologyMaskedColor(ctx, topEdge, "#fff3c6", 0.34 - smoothness * 0.06, "screen", "blur(1px)", 0, -1);
    this.drawTerrainMorphologyMaskedColor(ctx, topEdge, "#120d09", 0.24 - smoothness * 0.05, "multiply", "blur(1px)", 0, 2, faceMask);
    this.drawTerrainMorphologyMaskedColor(ctx, topEdge, "#1b130d", 0.13 - smoothness * 0.03, "multiply", "blur(2px)", 0, Math.round(height * 0.45), faceMask);
  }

  protected drawTerrainHoleFillMorphology(
    ctx: CanvasRenderingContext2D,
    mask: TerrainMorphologyMaskBuffer,
    feature: StudioTerrainMorphologyFeature,
    data: StudioTerrainRenderData,
    image: HTMLImageElement | null
  ): void {
    const depth = getTerrainMorphologyHeight(feature);
    const geometry = resolveTerrainHoleFillGeometry(mask, feature, depth);
    if (!geometry) return;
    const fillMask = this.createTerrainMorphologyProjectedLevelMask(mask, geometry.inset, geometry.dropY);
    const softFillMask = this.createTerrainMorphologySoftMask(fillMask, 7, mask);

    this.drawTerrainMorphologyTextureFill(
      ctx,
      softFillMask,
      stringParam(feature.params.fillTextureId),
      data,
      image,
      stringParam(feature.params.fillColor) ?? "rgba(60, 128, 151, 0.88)",
      0.86
    );

    const levelLine = this.createTerrainMorphologyLevelLineMask(mask, fillMask);
    this.drawTerrainMorphologyMaskedColor(ctx, levelLine, "#f5f0d8", 0.42, "screen", "blur(1px)");
  }

  protected createTerrainMorphologyDirectionalEdgeMask(
    source: TerrainMorphologyMaskBuffer,
    edge: "bottom" | "left" | "right" | "top",
    distance: number
  ): TerrainMorphologyMaskBuffer {
    const target = this.createCanvasBuffer(source.canvas.width, source.canvas.height);
    const edgeDistance = Math.max(1, Math.round(distance));
    const offset = {
      bottom: { x: 0, y: -edgeDistance },
      left: { x: edgeDistance, y: 0 },
      right: { x: -edgeDistance, y: 0 },
      top: { x: 0, y: edgeDistance },
    } satisfies Record<"bottom" | "left" | "right" | "top", { x: number; y: number }>;

    target.ctx.drawImage(source.canvas, 0, 0);
    target.ctx.save();
    target.ctx.globalCompositeOperation = "destination-out";
    target.ctx.drawImage(source.canvas, offset[edge].x, offset[edge].y);
    target.ctx.restore();
    return { canvas: target.canvas, bounds: source.bounds };
  }

  protected createTerrainMorphologyExtrudedFaceMask(
    source: TerrainMorphologyMaskBuffer,
    feature: StudioTerrainMorphologyFeature
  ): TerrainMorphologyMaskBuffer {
    const target = this.createCanvasBuffer(source.canvas.width, source.canvas.height);
    const height = getTerrainMorphologyHeight(feature);
    const smoothness = getTerrainMorphologySmoothness(feature);
    // As in the Studio map editor: wall faces are extruded straight and densely, so their
    // sides stay clean; only holes sway.
    const step = feature.kind === "wall" ? Math.max(2, Math.round(3 + smoothness)) : Math.round(4 + smoothness * 2);

    for (let y = 0; y <= height; y += step) {
      const sway = feature.kind === "wall" ? 0 : Math.round(Math.sin(y * 0.18) * (1 - smoothness) * 2);
      target.ctx.drawImage(source.canvas, sway, y);
    }

    return { canvas: target.canvas, bounds: source.bounds };
  }

  protected createTerrainMorphologySoftMask(
    source: TerrainMorphologyMaskBuffer,
    blur: number,
    clipMask: TerrainMorphologyMaskBuffer = source
  ): TerrainMorphologyMaskBuffer {
    const target = this.createCanvasBuffer(source.canvas.width, source.canvas.height);
    target.ctx.save();
    target.ctx.filter = `blur(${Math.max(1, Math.round(blur))}px)`;
    target.ctx.drawImage(source.canvas, 0, 0);
    target.ctx.restore();
    const result = { canvas: target.canvas, bounds: source.bounds };
    this.clipTerrainMorphologyMask(result, clipMask);
    return result;
  }

  protected createTerrainMorphologySmoothedLiquidMask(
    source: TerrainMorphologyMaskBuffer,
    radius: number,
    antiAliasWidth: number
  ): TerrainMorphologyMaskBuffer {
    const smoothingRadius = Math.max(1, Math.round(radius));
    const padding = smoothingRadius + Math.max(1, Math.round(antiAliasWidth)) + 2;
    const padded = this.createCanvasBuffer(source.canvas.width + padding * 2, source.canvas.height + padding * 2);
    padded.ctx.drawImage(source.canvas, padding, padding);

    const expanded = this.createTerrainMorphologyDilatedCanvas(padded.canvas, smoothingRadius);
    const closed = this.createTerrainMorphologyErodedCanvas(expanded, smoothingRadius);
    const softened = this.createCanvasBuffer(closed.width, closed.height);
    softened.ctx.save();
    softened.ctx.filter = `blur(${Math.max(1, Math.round(antiAliasWidth))}px)`;
    softened.ctx.drawImage(closed, 0, 0);
    softened.ctx.restore();

    const result = this.createCanvasBuffer(source.canvas.width, source.canvas.height);
    result.ctx.drawImage(
      softened.canvas,
      padding,
      padding,
      source.canvas.width,
      source.canvas.height,
      0,
      0,
      source.canvas.width,
      source.canvas.height
    );
    releaseCanvases([padded.canvas, expanded, closed, softened.canvas]);
    return { canvas: result.canvas, bounds: source.bounds };
  }

  protected createTerrainMorphologyDilatedCanvas(source: HTMLCanvasElement, distance: number): HTMLCanvasElement {
    const target = this.createCanvasBuffer(source.width, source.height);
    const radius = Math.max(1, Math.round(distance));
    const samples = Math.round(clampNumber(12 + radius * 2, 16, 28));
    target.ctx.drawImage(source, 0, 0);
    for (let index = 0; index < samples; index += 1) {
      const angle = index / samples * Math.PI * 2;
      target.ctx.drawImage(source, Math.round(Math.cos(angle) * radius), Math.round(Math.sin(angle) * radius));
    }
    return target.canvas;
  }

  protected createTerrainMorphologyErodedCanvas(source: HTMLCanvasElement, distance: number): HTMLCanvasElement {
    const target = this.createCanvasBuffer(source.width, source.height);
    const radius = Math.max(1, Math.round(distance));
    const samples = Math.round(clampNumber(12 + radius * 2, 16, 28));
    target.ctx.drawImage(source, 0, 0);
    target.ctx.save();
    target.ctx.globalCompositeOperation = "destination-in";
    for (let index = 0; index < samples; index += 1) {
      const angle = index / samples * Math.PI * 2;
      target.ctx.drawImage(source, Math.round(Math.cos(angle) * radius), Math.round(Math.sin(angle) * radius));
    }
    target.ctx.restore();
    return target.canvas;
  }

  protected createTerrainMorphologyInnerEdgeMask(
    source: TerrainMorphologyMaskBuffer,
    distance: number,
    blur = 0
  ): TerrainMorphologyMaskBuffer {
    const edgeDistance = Math.max(1, Math.round(distance));
    const eroded = this.createCanvasBuffer(source.canvas.width, source.canvas.height);
    eroded.ctx.drawImage(source.canvas, 0, 0);
    eroded.ctx.save();
    eroded.ctx.globalCompositeOperation = "destination-in";
    for (let index = 0; index < 12; index += 1) {
      const angle = index / 12 * Math.PI * 2;
      eroded.ctx.drawImage(source.canvas, Math.round(Math.cos(angle) * edgeDistance), Math.round(Math.sin(angle) * edgeDistance));
    }
    eroded.ctx.restore();

    const edge = this.createCanvasBuffer(source.canvas.width, source.canvas.height);
    edge.ctx.drawImage(source.canvas, 0, 0);
    edge.ctx.save();
    edge.ctx.globalCompositeOperation = "destination-out";
    edge.ctx.drawImage(eroded.canvas, 0, 0);
    edge.ctx.restore();
    if (blur <= 0) return { canvas: edge.canvas, bounds: source.bounds };

    const softened = this.createCanvasBuffer(source.canvas.width, source.canvas.height);
    softened.ctx.save();
    softened.ctx.filter = `blur(${Math.max(1, Math.round(blur))}px)`;
    softened.ctx.drawImage(edge.canvas, 0, 0);
    softened.ctx.restore();
    const result = { canvas: softened.canvas, bounds: source.bounds };
    this.clipTerrainMorphologyMask(result, source);
    return result;
  }

  protected createTerrainMorphologyOuterEdgeMask(
    source: TerrainMorphologyMaskBuffer,
    distance: number,
    blur: number,
    clipMask: TerrainMorphologyMaskBuffer
  ): TerrainMorphologyMaskBuffer {
    const edgeDistance = Math.max(1, Math.round(distance));
    const dilated = this.createCanvasBuffer(source.canvas.width, source.canvas.height);
    dilated.ctx.drawImage(source.canvas, 0, 0);
    for (let index = 0; index < 16; index += 1) {
      const angle = index / 16 * Math.PI * 2;
      dilated.ctx.drawImage(source.canvas, Math.round(Math.cos(angle) * edgeDistance), Math.round(Math.sin(angle) * edgeDistance));
    }
    dilated.ctx.save();
    dilated.ctx.globalCompositeOperation = "destination-out";
    dilated.ctx.drawImage(source.canvas, 0, 0);
    dilated.ctx.restore();

    const edge = this.createCanvasBuffer(source.canvas.width, source.canvas.height);
    edge.ctx.save();
    edge.ctx.filter = blur > 0 ? `blur(${Math.max(1, Math.round(blur))}px)` : "none";
    edge.ctx.drawImage(dilated.canvas, 0, 0);
    edge.ctx.restore();
    edge.ctx.save();
    edge.ctx.globalCompositeOperation = "destination-out";
    edge.ctx.drawImage(source.canvas, 0, 0);
    edge.ctx.restore();
    const result = { canvas: edge.canvas, bounds: source.bounds };
    this.clipTerrainMorphologyMask(result, clipMask);
    return result;
  }

  protected subtractTerrainMorphologyMask(
    target: TerrainMorphologyMaskBuffer,
    source: TerrainMorphologyMaskBuffer
  ): void {
    const context = target.canvas.getContext("2d");
    if (!context) return;
    context.save();
    context.globalCompositeOperation = "destination-out";
    context.drawImage(source.canvas, 0, 0);
    context.restore();
  }

  protected drawTerrainMorphologyLiquidMeniscus(
    ctx: CanvasRenderingContext2D,
    fillMask: TerrainMorphologyMaskBuffer,
    featureId: string,
    color: string,
    metrics: TerrainMorphologyLiquidEdgeMetrics
  ): void {
    const accent = this.createCanvasBuffer(fillMask.canvas.width, fillMask.canvas.height);
    const accentBand = this.createTerrainMorphologyInnerEdgeMask(
      fillMask,
      metrics.meniscusWidth + 1,
      metrics.antiAliasWidth
    );
    const seed = hashTerrainString(`morphology-liquid-edge:${featureId}`);
    const spacing = 9;
    const firstWorldX = Math.floor((fillMask.bounds.x - spacing) / spacing) * spacing;
    const firstWorldY = Math.floor((fillMask.bounds.y - spacing) / spacing) * spacing;
    const lastWorldX = fillMask.bounds.x + fillMask.canvas.width + spacing;
    const lastWorldY = fillMask.bounds.y + fillMask.canvas.height + spacing;
    accent.ctx.fillStyle = color;
    for (let worldY = firstWorldY; worldY < lastWorldY; worldY += spacing) {
      for (let worldX = firstWorldX; worldX < lastWorldX; worldX += spacing) {
        if (terrainMorphologyNoise(worldX * 0.09, worldY * 0.09, seed) < 0.43) continue;
        const radius = 3 + terrainMorphologyNoise(worldX, worldY, seed + 17) * 3;
        accent.ctx.beginPath();
        accent.ctx.arc(worldX - fillMask.bounds.x, worldY - fillMask.bounds.y, radius, 0, Math.PI * 2);
        accent.ctx.fill();
      }
    }
    accent.ctx.save();
    accent.ctx.globalCompositeOperation = "destination-in";
    accent.ctx.drawImage(accentBand.canvas, 0, 0);
    accent.ctx.restore();
    ctx.save();
    ctx.globalAlpha = 0.56;
    this.drawMorphologyCanvas(ctx, accent.canvas, fillMask.bounds);
    ctx.restore();
  }

  protected createTerrainMorphologyProjectedLevelMask(
    source: TerrainMorphologyMaskBuffer,
    inset: number,
    dropY: number
  ): TerrainMorphologyMaskBuffer {
    const target = this.createCanvasBuffer(source.canvas.width, source.canvas.height);
    target.ctx.drawImage(source.canvas, 0, dropY);
    target.ctx.save();
    target.ctx.globalCompositeOperation = "destination-in";
    target.ctx.drawImage(source.canvas, 0, 0);
    target.ctx.restore();

    if (inset > 0.5) {
      const rings = [inset * 0.48, inset];
      target.ctx.save();
      target.ctx.globalCompositeOperation = "destination-in";
      for (const distance of rings) {
        const samples = Math.round(clampNumber(8 + distance * 0.18, 10, 18));
        for (let index = 0; index < samples; index += 1) {
          const angle = (index / samples) * Math.PI * 2;
          target.ctx.drawImage(
            source.canvas,
            Math.round(Math.cos(angle) * distance),
            dropY + Math.round(Math.sin(angle) * distance)
          );
        }
      }
      target.ctx.restore();
    }

    return { canvas: target.canvas, bounds: source.bounds };
  }

  protected createTerrainMorphologyLevelLineMask(
    mask: TerrainMorphologyMaskBuffer,
    levelMask: TerrainMorphologyMaskBuffer
  ): TerrainMorphologyMaskBuffer {
    const target = this.createCanvasBuffer(mask.canvas.width, mask.canvas.height);
    target.ctx.save();
    target.ctx.filter = "blur(3px)";
    target.ctx.drawImage(levelMask.canvas, 0, 0);
    target.ctx.restore();
    target.ctx.save();
    target.ctx.globalCompositeOperation = "destination-out";
    target.ctx.drawImage(levelMask.canvas, 0, 0);
    target.ctx.restore();
    const result = { canvas: target.canvas, bounds: mask.bounds };
    this.clipTerrainMorphologyMask(result, mask);
    return result;
  }

  protected clipTerrainMorphologyMask(
    target: TerrainMorphologyMaskBuffer,
    clipMask: TerrainMorphologyMaskBuffer
  ): void {
    const targetContext = target.canvas.getContext("2d");
    if (!targetContext) return;
    targetContext.save();
    targetContext.globalCompositeOperation = "destination-in";
    targetContext.drawImage(clipMask.canvas, 0, 0);
    targetContext.restore();
  }

  protected fillTerrainRect(
    ctx: CanvasRenderingContext2D,
    data: StudioTerrainRenderData,
    image: HTMLImageElement | null,
    textureId: string,
    x: number,
    y: number,
    width: number,
    height: number
  ): void {
    const pattern = this.getPattern(ctx, data, image, textureId);
    if (pattern) {
      ctx.save();
      ctx.fillStyle = pattern;
      ctx.fillRect(x, y, width, height);
      ctx.restore();
      return;
    }
    ctx.fillStyle = fallbackTerrainColor(textureId);
    ctx.fillRect(x, y, width, height);
  }

  protected drawTerrainAtlasTile(
    ctx: CanvasRenderingContext2D,
    data: StudioTerrainRenderData,
    image: HTMLImageElement,
    tileId: number,
    x: number,
    y: number,
    width: number,
    height: number
  ): boolean {
    if (!data.asset) return false;
    const source = resolveTerrainTileAtlasSourceRect(
      data.asset,
      tileId,
      image.naturalWidth || image.width,
      image.naturalHeight || image.height
    );
    if (!source) return false;

    try {
      ctx.drawImage(
        image,
        source.x,
        source.y,
        source.width,
        source.height,
        x,
        y,
        width,
        height
      );
      return true;
    } catch {
      return false;
    }
  }

  protected strokeWithTerrainTexture(
    ctx: CanvasRenderingContext2D,
    data: StudioTerrainRenderData,
    image: HTMLImageElement | null,
    textureId: string,
    radius: number
  ): void {
    const pattern = this.getPattern(ctx, data, image, textureId, Math.max(16, radius));
    if (pattern) {
      ctx.strokeStyle = pattern;
      ctx.stroke();
      return;
    }
    ctx.strokeStyle = fallbackTerrainColor(textureId);
    ctx.stroke();
  }

  protected getPattern(
    ctx: CanvasRenderingContext2D,
    data: StudioTerrainRenderData,
    image: HTMLImageElement | null,
    textureId: string,
    sizeOverride?: number
  ): CanvasPattern | null {
    if (!data.asset || !image) return null;
    const texture = findTerrainTexture(data.asset, textureId);
    if (!texture) return null;
    const source = resolveTerrainTextureSourceRect(data.asset, texture, image.naturalWidth, image.naturalHeight);
    const renderSize = Math.max(1, Math.round(sizeOverride ?? texture.renderTileSize ?? source.width));
    const cacheKey = `${data.sourceTexture}:${texture.id}:${renderSize}`;
    let patternCanvas = this.patternCache.get(cacheKey);
    if (!patternCanvas) {
      patternCanvas = createTerrainPatternCanvas(image, source, renderSize);
      this.patternCache.set(cacheKey, patternCanvas);
    }
    return ctx.createPattern(patternCanvas, "repeat");
  }

  protected drawFadeEdge(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    tileSize: number,
    fadeWidth: number,
    edge: "top" | "right" | "bottom" | "left"
  ): void {
    ctx.save();
    let gradient: CanvasGradient;
    if (edge === "top") {
      gradient = ctx.createLinearGradient(0, y, 0, y + fadeWidth);
      gradient.addColorStop(0, "rgba(255,255,255,0.18)");
      gradient.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = gradient;
      ctx.fillRect(x, y, tileSize, fadeWidth);
    } else if (edge === "bottom") {
      gradient = ctx.createLinearGradient(0, y + tileSize, 0, y + tileSize - fadeWidth);
      gradient.addColorStop(0, "rgba(255,255,255,0.18)");
      gradient.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = gradient;
      ctx.fillRect(x, y + tileSize - fadeWidth, tileSize, fadeWidth);
    } else if (edge === "left") {
      gradient = ctx.createLinearGradient(x, 0, x + fadeWidth, 0);
      gradient.addColorStop(0, "rgba(255,255,255,0.18)");
      gradient.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = gradient;
      ctx.fillRect(x, y, fadeWidth, tileSize);
    } else {
      gradient = ctx.createLinearGradient(x + tileSize, 0, x + tileSize - fadeWidth, 0);
      gradient.addColorStop(0, "rgba(255,255,255,0.18)");
      gradient.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = gradient;
      ctx.fillRect(x + tileSize - fadeWidth, y, fadeWidth, tileSize);
    }
    ctx.globalCompositeOperation = "soft-light";
    ctx.restore();
  }

  protected drawDebugCollisions(
    ctx: CanvasRenderingContext2D,
    collisions: StudioCollisionPolygon[],
    bounds: { x: number; y: number; width: number; height: number }
  ): void {
    if (collisions.length === 0) return;
    ctx.save();
    ctx.lineWidth = 2;
    collisions.forEach((polygon) => {
      if (!rectsIntersect(bounds, polygon)) return;
      ctx.beginPath();
      polygon.points.forEach(([x, y], index) => {
        if (index === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.closePath();
      ctx.fillStyle = "rgba(239, 68, 68, 0.18)";
      ctx.strokeStyle = "rgba(239, 68, 68, 0.72)";
      ctx.fill();
      ctx.stroke();
    });
    ctx.restore();
  }

  protected createCanvasBuffer(width: number, height: number, willReadFrequently = false): CanvasBuffer {
    const canvas = createCanvasElement();
    canvas.width = Math.max(1, Math.ceil(width));
    canvas.height = Math.max(1, Math.ceil(height));
    const ctx = canvas.getContext("2d", willReadFrequently ? { willReadFrequently: true } : undefined);
    if (!ctx) throw new Error("Canvas 2D context unavailable");
    ctx.imageSmoothingEnabled = false;
    this.scratchCanvases?.push(canvas);
    return { canvas, ctx };
  }

  /**
   * Releases the canvases made by `work` as soon as it is done, except those of its result. They can be as large as
   * the map, in every worker, and the garbage collector takes long to notice them: a tab grew by gigabytes.
   */
  private withScratchCanvases<T>(work: () => T, keptOf: (result: T) => HTMLCanvasElement[] = () => []): T {
    const outer = this.scratchCanvases;
    const made: HTMLCanvasElement[] = [];
    let kept: HTMLCanvasElement[] = [];
    this.scratchCanvases = made;
    try {
      const result = work();
      kept = keptOf(result);
      return result;
    } finally {
      this.scratchCanvases = outer;
      outer?.push(...kept.filter((canvas) => made.includes(canvas)));
      releaseCanvases(made.filter((canvas) => !kept.includes(canvas)));
    }
  }

  /** The canvases made by `work` stay in the caches of the painter, for the next chunks. */
  private withKeptCanvases<T>(work: () => T): T {
    const outer = this.scratchCanvases;
    this.scratchCanvases = null;
    try {
      return work();
    } finally {
      this.scratchCanvases = outer;
    }
  }

  /** The part of a mask in `area`, or `null` when it has none. */
  private cropTerrainMorphologyMask(
    source: TerrainMorphologyMaskBuffer,
    area: StudioTerrainRenderBounds
  ): TerrainMorphologyMaskBuffer | null {
    const { canvas, bounds } = source;
    // Whole pixels of the mask, whose bounds may not be whole: a copy, not a resampling.
    const left = Math.max(0, Math.floor(area.x - bounds.x));
    const top = Math.max(0, Math.floor(area.y - bounds.y));
    const width = Math.min(canvas.width, Math.ceil(area.x + area.width - bounds.x)) - left;
    const height = Math.min(canvas.height, Math.ceil(area.y + area.height - bounds.y)) - top;
    if (width <= 0 || height <= 0) return null;
    const crop = this.createCanvasBuffer(width, height);
    crop.ctx.drawImage(canvas, -left, -top);
    return { canvas: crop.canvas, bounds: { x: bounds.x + left, y: bounds.y + top, width, height } };
  }

  protected loadImage(source: string): Promise<HTMLImageElement | null> {
    if (!source || typeof Image === "undefined") return Promise.resolve(null);
    if (!this.imageCache.has(source)) {
      this.imageCache.set(
        source,
        new Promise((resolve) => {
          const image = new Image();
          image.crossOrigin = "anonymous";
          image.onload = () => {
            this.loadedImages.set(source, image);
            resolve(image);
          };
          image.onerror = () => resolve(null);
          image.src = source;
          if (image.complete && image.naturalWidth > 0) {
            this.loadedImages.set(source, image);
            resolve(image);
          }
        })
      );
    }
    return this.imageCache.get(source)!;
  }

  protected getImageBuffer(source: string, image: HTMLImageElement): ImageBuffer | null {
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    if (width <= 0 || height <= 0) return null;
    const key = `${source}:${width}x${height}`;
    const cached = this.imageBufferCache.get(key);
    if (cached) return cached;

    try {
      const canvas = createCanvasElement();
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return null;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(image, 0, 0, width, height);
      const data = ctx.getImageData(0, 0, width, height).data;
      releaseCanvases([canvas]);
      const buffer = { key, width, height, data };
      this.imageBufferCache.set(key, buffer);
      return buffer;
    } catch {
      return null;
    }
  }

  protected getTerrainControlBuffer(
    control: StudioTerrainControlTexture,
    image: HTMLImageElement | null
  ): ImageBuffer | null {
    const regions = control.regions ?? [];
    if (regions.length === 0) {
      return image ? this.getImageBuffer(control.source, image) : null;
    }

    const key = `stream:${control.width}x${control.height}:${regions
      .map(
        (region) =>
          `${region.key}:${region.x},${region.y},${region.width}x${region.height}:${region.encoding}:${region.data}`
      )
      .sort()
      .join("|")}`;
    const cached = this.imageBufferCache.get(key);
    if (cached) return cached;

    const data = new Uint8ClampedArray(control.width * control.height * 4);
    for (const region of regions) {
      const pixels = decodeTerrainControlRegion(region);
      if (!pixels) continue;
      for (let y = 0; y < region.height; y += 1) {
        const sourceStart = y * region.width * 4;
        const targetStart =
          ((region.y + y) * control.width + region.x) * 4;
        data.set(
          pixels.subarray(sourceStart, sourceStart + region.width * 4),
          targetStart
        );
      }
    }
    const buffer = {
      key,
      width: control.width,
      height: control.height,
      data,
    };
    this.imageBufferCache.set(key, buffer);
    return buffer;
  }

  /**
   * Draws the wall occlusion of every wall feature and cuts it into slices (no Pixi): the
   * terrain worker calls it; the page calls it when no worker is available.
   */
  paintWallOcclusionSlices(
    data: StudioTerrainRenderData,
    image: HTMLImageElement | null,
    sliceWidth: number
  ): TerrainWallSlice[] {
    return this.withScratchCanvases(() => this.createWallOcclusionSlices(data, image, sliceWidth), (slices) => slices.map(({ canvas }) => canvas));
  }

  private createWallOcclusionSlices(
    data: StudioTerrainRenderData,
    image: HTMLImageElement | null,
    sliceWidth: number
  ): TerrainWallSlice[] {
    const slices: TerrainWallSlice[] = [];
    this.resetMorphologyRenderCaches();
    try {
      for (const feature of data.morphologyFeatures) {
        if (feature.kind !== "wall") continue;
        if (getWallDrawing(feature)) {
          const face = this.getGameWall(data, image, feature, "face");
          if (face) slices.push(...this.cutWallOcclusionSlices(face.canvas, face, feature.id, sliceWidth));
          continue;
        }
        const parts = this.createTerrainWallRenderParts(data, feature);
        if (!parts) continue;
        const rendered = this.createCanvasBuffer(parts.mask.canvas.width, parts.mask.canvas.height, true);
        rendered.ctx.save();
        rendered.ctx.translate(-parts.mask.bounds.x, -parts.mask.bounds.y);
        this.drawWallBase(rendered.ctx, data, image, feature, parts);
        this.drawWallForeground(rendered.ctx, data, image, feature, parts);
        rendered.ctx.restore();

        slices.push(...this.cutWallOcclusionSlices(rendered.canvas, parts.mask, feature.id, sliceWidth));
      }
    } finally {
      this.resetMorphologyRenderCaches();
    }
    return slices;
  }

  /** Draws the wall shadow of every wall feature (no Pixi). The image is only needed by the walls the game draws. */
  paintWallShadowSlices(
    data: StudioTerrainRenderData,
    style: StudioTerrainWallShadowStyle,
    image: HTMLImageElement | null = null
  ): TerrainWallSlice[] {
    return this.withScratchCanvases(() => this.createWallShadowSlices(data, style, image), (slices) => slices.map(({ canvas }) => canvas));
  }

  private createWallShadowSlices(
    data: StudioTerrainRenderData,
    style: StudioTerrainWallShadowStyle,
    image: HTMLImageElement | null
  ): TerrainWallSlice[] {
    const slices: TerrainWallSlice[] = [];
    this.resetMorphologyRenderCaches();
    try {
      for (const feature of data.morphologyFeatures) {
        if (feature.kind !== "wall") continue;
        const face = getWallDrawing(feature) && this.getGameWall(data, image, feature, "face");
        // A wall of the game without a face stands nowhere: it has no shadow.
        const parts = face === undefined
          ? this.createTerrainWallRenderParts(data, feature)
          : face && { mask: face, faceMask: face };
        if (!parts) continue;
        const slice = this.paintWallShadow(parts, feature.id, style);
        if (slice) slices.push(slice);
      }
    } finally {
      this.resetMorphologyRenderCaches();
    }
    return slices;
  }

  protected cutWallOcclusionSlices(
    canvas: HTMLCanvasElement,
    mask: TerrainMorphologyMaskBuffer,
    featureId: string,
    sliceWidth: number
  ): TerrainWallSlice[] {
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return [];

    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const slices: TerrainWallSlice[] = [];

    for (let sliceX = 0; sliceX < canvas.width; sliceX += sliceWidth) {
      const width = Math.min(sliceWidth, canvas.width - sliceX);
      const bands = findAlphaBands(imageData, canvas.width, canvas.height, {
        x: sliceX,
        y: 0,
        width,
        height: canvas.height,
      });

      bands.forEach((band, bandIndex) => {
        const alphaBounds = findAlphaBounds(imageData, canvas.width, canvas.height, {
          x: sliceX,
          y: band.y,
          width,
          height: band.height,
        });
        if (!alphaBounds) return;

        const slice = this.createCanvasBuffer(alphaBounds.width, alphaBounds.height, true);
        slice.ctx.drawImage(
          canvas,
          alphaBounds.x,
          alphaBounds.y,
          alphaBounds.width,
          alphaBounds.height,
          0,
          0,
          alphaBounds.width,
          alphaBounds.height
        );
        slices.push({
          canvas: slice.canvas,
          x: Math.round(mask.bounds.x + alphaBounds.x),
          y: Math.round(mask.bounds.y + alphaBounds.y),
          zIndex: Math.round(mask.bounds.y + alphaBounds.y + alphaBounds.height),
          label: `StudioWallOcclusion:${featureId}:${sliceX}:${bandIndex}`,
        });
      });
    }

    return slices;
  }

  protected paintWallShadow(
    parts: Pick<TerrainWallRenderParts, "mask" | "faceMask">,
    featureId: string,
    style: StudioTerrainWallShadowStyle
  ): TerrainWallSlice | null {
    const mask = parts.mask;
    const baseEdge = this.createTerrainMorphologyDirectionalEdgeMask(parts.faceMask, "bottom", 10);
    const spreadX = Math.ceil(Math.abs(style.offsetX) + style.blur * 2);
    const spreadY = Math.ceil(Math.abs(style.offsetY) + style.blur * 2 + 12);
    const canvas = this.createCanvasBuffer(
      Math.max(1, mask.canvas.width + spreadX * 2),
      Math.max(1, mask.canvas.height + spreadY * 2),
      true
    );
    const originX = spreadX;
    const originY = spreadY;

    canvas.ctx.save();
    canvas.ctx.globalAlpha = style.alpha * 1.35;
    for (let y = 0; y <= 5; y += 1) {
      canvas.ctx.drawImage(baseEdge.canvas, originX, originY + y);
    }
    canvas.ctx.restore();

    canvas.ctx.save();
    canvas.ctx.filter = `blur(${style.blur}px)`;
    for (let step = 1; step <= 5; step += 1) {
      const ratio = step / 5;
      canvas.ctx.globalAlpha = style.alpha * (0.58 - ratio * 0.32);
      canvas.ctx.drawImage(
        baseEdge.canvas,
        originX + style.offsetX * ratio,
        originY + 4 + style.offsetY * ratio
      );
    }
    canvas.ctx.restore();

    canvas.ctx.globalCompositeOperation = "source-in";
    canvas.ctx.fillStyle = style.color;
    canvas.ctx.fillRect(0, 0, canvas.canvas.width, canvas.canvas.height);
    canvas.ctx.globalCompositeOperation = "source-over";

    return {
      canvas: canvas.canvas,
      x: Math.round(mask.bounds.x - originX),
      y: Math.round(mask.bounds.y - originY),
      zIndex: 0,
      label: `StudioWallShadow:${featureId}`,
    };
  }
}
