import type { ElementLiquidRegion } from "../element-submersion";
import { Container as PixiContainer, Rectangle, Sprite, Texture } from "pixi.js";
import { hasAutoLightingSunShadows, type LightingColor, type LightingState } from "@rpgjs/common";
import {
  resolveTerrainLiquidPalette,
  type TerrainLiquidPalette,
  builtInTerrainPresets,
  composeTerrainLayerPixels,
  renderNineSlice,
  resolveTerrainMorphologyLiquidGeometry,
  type RasterImage,
  type TerrainMorphologyLiquidEdgeMetrics,
  type TerrainPresetRenderer,
} from "@rpgjs/render-map2d";
import { buildStudioTerrainCollisionPolygons } from "../collision-polygons";
import { getRegisteredTerrainDrawings, getRegisteredTerrainMargin, warnUnknownTerrainDrawings } from "./terrain-drawings";
import { TerrainWorkerClient } from "./terrain-worker-client";
import { resolveTerrainAround, TerrainWorkerLanes } from "./terrain-worker-lanes";
import { createTerrainWaterGpuOverlay, type TerrainWaterGpuOverlay } from "./terrain-water-shader";
import { createCanvasElement } from "../canvas-env";
import { createRockFacePixels, renderRockFacePixels } from "./rock-face-pattern";
import { createStudioTerrainRenderData } from "../map-normalizer";
import {
  STUDIO_TERRAIN_TILE_SIZE,
  type TerrainAssetMetadata,
  type TerrainRenderMode,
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
} from "./terrain-texture";
import type { StudioViewportBounds } from "../viewport-culling";
import {
  CanvasBuffer,
  CanvasOffsetDrawRegion,
  DEFAULT_CHUNK_SIZE,
  ImageBuffer,
  ROCK_FACE_TEXTURE_HEIGHT,
  ROCK_FACE_TEXTURE_WIDTH,
  RgbaColor,
  SOLID_BLACK_TERRAIN_TEXTURE_ID,
  StudioTerrainChunkPainter,
  TerrainWaterAnimationTarget,
  TerrainWallSlice,
  StudioTerrainChunkRendererOptions,
  StudioTerrainWallShadowStyle,
  TERRAIN_TRANSITION_DIRECTIONS,
  TRANSPARENT,
  TerrainControlLayer,
  TerrainControlRenderLayer,
  TerrainHoleFillGeometry,
  TerrainHoleRenderParts,
  TerrainHoleWaveDescriptor,
  TerrainMorphologyFeatureMetrics,
  TerrainMorphologyMaskBuffer,
  TerrainViewportBounds,
  TerrainWallRenderParts,
  TerrainWaterOverlayData,
  TerrainWaterRegion,
  TerrainWaterWaveOptions,
  TerrainWaveRenderStrength,
  WATER_ANIMATION_FRAME_DURATION,
  WATER_UPDATE_BUDGET_MS,
  clampByte,
  clampInteger,
  clampNumber,
  createTerrainControlLayers,
  createTerrainControlRenderLayers,
  cropCanvasMask,
  cropRasterImage,
  decodeTerrainControlRegion,
  degreesToRadians,
  drawCanvasBounds,
  drawDirectionalWaterRefraction,
  drawDirectionalWaveMask,
  drawStrokePath,
  drawTerrainMorphologyOrganicBlob,
  drawTerrainMorphologyRoundRect,
  drawWaterAnimationFrame,
  drawWaterAnimationRegion,
  expandBounds,
  fallbackTerrainColor,
  featureIntersectsBounds,
  findAlphaBands,
  findAlphaBounds,
  getTerrainMorphologyBounds,
  getTerrainMorphologyFeatureMetrics,
  getTerrainMorphologyHeight,
  getTerrainMorphologyLocalMaskBounds,
  getTerrainMorphologySmoothness,
  getTerrainMorphologySmoothnessFromParams,
  hashTerrainString,
  intersectBounds,
  isFiniteBounds,
  isStudioTerrainRenderData,
  isTerrainMorphologyPointNearLocalBounds,
  isTerrainMorphologySegmentNearLocalBounds,
  isTerrainWaveAnimated,
  mix,
  normalizeWaveDirection,
  positiveModulo,
  projectBoundsIntoRotatedSpace,
  readFiniteNumber,
  readTerrainControlPixel,
  rectsIntersect,
  resetCanvasContext,
  resetTerrainMorphologyFeatureMetricsCache,
  resolveCanvasOffsetDrawRegion,
  resolveRotatedRectangleBounds,
  resolveTerrainHoleFillGeometry,
  resolveTerrainHoleWaveDescriptors,
  resolveTerrainHoleWaveOptions,
  resolveTerrainLayerBlendRadius,
  resolveTerrainLayerPriority,
  resolveTerrainModeBlendRadius,
  resolveTerrainTextureRepeatLocal,
  resolveTerrainTransitionRules,
  resolveTerrainTransitionWidth,
  resolveTerrainWaveDirectionVector,
  resolveTerrainWaveHighlightColor,
  resolveTerrainWaveOptions,
  resolveTerrainWaveRenderStrength,
  resolveTransitionNeighborIds,
  resolveWaterMaskAlphaBounds,
  resolveWaterMaskChunkIntersection,
  sampleTerrainControlColor,
  sampleTerrainLayerColor,
  shouldRenderTerrainGridWithSoftMasks,
  shouldSearchTerrainTransition,
  smoothstep,
  snapNearZero,
  stableStringHash,
  stringParam,
  terrainMorphologyFeatureMetricsCache,
  terrainMorphologyNoise,
  terrainRenderModeWidth,
  unionBounds,
  yieldToMainThread,
} from "./terrain-chunk-painter";
export * from "./terrain-chunk-painter";



interface TerrainChunk {
  key: string;
  x: number;
  y: number;
  width: number;
  height: number;
  canvas: HTMLCanvasElement;
  texture: Texture;
  sprite: Sprite;
  waterOverlay?: TerrainWaterOverlay;
}

interface TerrainWaterCpuOverlay extends TerrainWaterAnimationTarget {
  texture: Texture;
}

interface TerrainWaterOverlay {
  /** Placed in the world, holds the water of a chunk (a sprite drawn on the CPU, or the quads of the GPU version). */
  sprite: PixiContainer;
  regions: TerrainWaterRegion[];
  /** The water drawn by a shader. */
  gpu?: TerrainWaterGpuOverlay;
  /** The water drawn with 2D canvases, where there is no shader. */
  cpu?: TerrainWaterCpuOverlay;
}

export class StudioTerrainWallOcclusionRenderer {
  private readonly renderer = new StudioTerrainChunkRenderer(new PixiContainer());
  private sprites: Sprite[] = [];
  private renderVersion = "";
  private inflight: { version: string; promise: Promise<Sprite[]> } | null = null;

  async renderMap(map: any): Promise<Sprite[]> {
    const data = isStudioTerrainRenderData(map?.terrainRenderData)
      ? map.terrainRenderData
      : createStudioTerrainRenderData(map);
    const version = `${data.version}|wall-occlusion:v1`;
    if (version === this.renderVersion) {
      // What is being painted for another state is not wanted any more.
      this.inflight = null;
      return this.sprites;
    }

    // The scene asks again for the same walls while they are being painted: they are painted once.
    if (this.inflight?.version === version) return this.inflight.promise;
    const promise = (async () => {
      const nextSprites = await this.renderer.createWallOcclusionSprites(map);
      if (this.inflight?.promise !== promise) {
        // A more recent state was asked for meanwhile: it is the one to show.
        for (const sprite of nextSprites) sprite.destroy({ texture: true });
        return this.inflight?.promise ?? this.sprites;
      }
      this.clearSprites();
      this.sprites = nextSprites;
      this.renderVersion = version;
      return this.sprites;
    })();
    const entry = { version, promise };
    this.inflight = entry;
    try {
      return await promise;
    } finally {
      if (this.inflight === entry) this.inflight = null;
    }
  }

  updateSpriteVisibility(bounds?: StudioViewportBounds | null, margin = 0): void {
    updateTerrainSpriteVisibility(this.sprites, bounds, margin);
  }

  destroy(): void {
    this.clearSprites();
    this.renderer.destroy();
  }

  private clearSprites(): void {
    for (const sprite of this.sprites) {
      if (!sprite.destroyed) {
        sprite.destroy({ texture: true });
      }
    }
    this.sprites = [];
    this.renderVersion = "";
  }
}

export class StudioTerrainWallShadowRenderer {
  private readonly renderer = new StudioTerrainChunkRenderer(new PixiContainer());
  private sprites: Sprite[] = [];
  private renderVersion = "";
  private inflight: { version: string; promise: Promise<Sprite[]> } | null = null;

  async renderMap(map: any, lighting: LightingState | null | undefined): Promise<Sprite[]> {
    const data = isStudioTerrainRenderData(map?.terrainRenderData)
      ? map.terrainRenderData
      : createStudioTerrainRenderData(map);
    const style = resolveStudioTerrainWallShadowStyle(data, lighting);
    const version = `${data.version}|wall-shadow:v4|${JSON.stringify(style)}`;
    if (version === this.renderVersion) {
      // What is being painted for another state is not wanted any more.
      this.inflight = null;
      return this.sprites;
    }

    if (this.inflight?.version === version) return this.inflight.promise;
    const promise = (async () => {
      // Always waits, so that `inflight` is set before it is read below, even with nothing to paint.
      const nextSprites = await (style ? this.renderer.createWallShadowSprites(map, lighting) : []);
      if (this.inflight?.promise !== promise) {
        // A more recent state was asked for meanwhile: it is the one to show.
        for (const sprite of nextSprites) sprite.destroy({ texture: true });
        return this.inflight?.promise ?? this.sprites;
      }
      this.clearSprites();
      this.sprites = nextSprites;
      this.renderVersion = version;
      return this.sprites;
    })();
    const entry = { version, promise };
    this.inflight = entry;
    try {
      return await promise;
    } finally {
      if (this.inflight === entry) this.inflight = null;
    }
  }

  updateSpriteVisibility(bounds?: StudioViewportBounds | null, margin = 0): void {
    updateTerrainSpriteVisibility(this.sprites, bounds, margin);
  }

  destroy(): void {
    this.clearSprites();
    this.renderer.destroy();
  }

  private clearSprites(): void {
    for (const sprite of this.sprites) {
      if (!sprite.destroyed) {
        sprite.destroy({ texture: true });
      }
    }
    this.sprites = [];
    this.renderVersion = "";
  }
}

export function resolveStudioTerrainWallShadowStyle(
  data: StudioTerrainRenderData,
  lighting: LightingState | null | undefined
): StudioTerrainWallShadowStyle | null {
  if (!hasAutoLightingSunShadows(lighting)) return null;

  const sun = lighting?.sun ?? {};
  const shadows = lighting?.shadows ?? {};
  const intensity = clampNumber(sun.intensity ?? 0.85, 0, 1.5);
  if (intensity <= 0) return null;

  const shadowWeight = clampNumber(sun.shadowWeight ?? 1, 0, 3);
  const projection = clampNumber(data.tileSize * 0.62 * Math.max(0.55, shadowWeight), 14, data.tileSize * 1.15);

  return {
    offsetX: Math.round(projection * 0.58),
    offsetY: Math.round(projection),
    blur: clampNumber(data.tileSize * 0.13, 4, 10),
    alpha: clampNumber(0.22 + intensity * 0.2 * Math.max(0.65, shadowWeight), 0.12, 0.52),
    color: formatLightingColor(shadows.shadowColor, "#05070d"),
  };
}

function updateCanvasTexture(texture: Texture): void {
  const textureLike = texture as unknown as {
    update?: () => void;
    source?: { update?: () => void };
  };
  textureLike.source?.update?.();
  textureLike.update?.();
}

function updateTerrainSpriteVisibility(sprites: Sprite[], bounds?: StudioViewportBounds | null, margin = 0): void {
  if (!bounds || !isFiniteBounds(bounds)) {
    for (const sprite of sprites) {
      if (!sprite.destroyed) {
        sprite.visible = true;
      }
    }
    return;
  }

  const safeMargin = Math.max(0, Number(margin) || 0);
  const visibleBounds = {
    x: bounds.x - safeMargin,
    y: bounds.y - safeMargin,
    width: bounds.width + safeMargin * 2,
    height: bounds.height + safeMargin * 2,
  };

  for (const sprite of sprites) {
    if (sprite.destroyed) continue;
    sprite.visible = rectsIntersect(getSpriteLocalBounds(sprite), visibleBounds);
  }
}

function getSpriteLocalBounds(sprite: Sprite): { x: number; y: number; width: number; height: number } {
  const texture = sprite.texture;
  return {
    x: Number(sprite.x) || 0,
    y: Number(sprite.y) || 0,
    width: Math.max(1, Number(sprite.width) || Number(texture?.width) || 1),
    height: Math.max(1, Number(sprite.height) || Number(texture?.height) || 1),
  };
}

function setNearestTextureScale(texture: Texture): void {
  const source = (texture as unknown as { source?: { scaleMode?: string } }).source;
  if (source) {
    source.scaleMode = "nearest";
  }
}

function formatLightingColor(value: LightingColor | undefined, fallback: string): string {
  if (typeof value === "string" && value.trim()) {
    return value;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return `#${Math.max(0, Math.min(0xffffff, Math.round(value))).toString(16).padStart(6, "0")}`;
  }
  if (Array.isArray(value) && value.length >= 3) {
    const [r, g, b] = value.map((channel) => clampNumber(Math.round(Number(channel)), 0, 255));
    return `rgb(${r}, ${g}, ${b})`;
  }
  return fallback;
}

let chunkSizeOverride: number | undefined;

/**
 * Sets the chunk size, in world pixels, of the terrain renderers created from now on (before a map is loaded). A map
 * that is edited wants small chunks: drawing again what a stroke touched costs what the chunks it touches cost.
 */
export function setStudioTerrainChunkSize(size: number | undefined): void {
  chunkSizeOverride = size !== undefined && Number.isFinite(size) && size > 0 ? Math.round(size) : undefined;
}

const CHUNK_APPEAR_MS = 160;
/** Workers started by a renderer before it paints on the page for good: one that stopped does not slow the game down for ever. */
const MAX_WORKER_STARTS = 3;

export class StudioTerrainChunkRenderer extends StudioTerrainChunkPainter {
  private readonly world: PixiContainer;
  private readonly chunkSize: number;
  private chunks = new Map<string, TerrainChunk>();
  private renderVersion = "";
  private renderConfiguration = "";
  private streamRevision = "";
  private streamGeneration = -1;
  private renderRequestSerial = 0;
  private viewportBounds: TerrainViewportBounds | null = null;
  private viewportMargin = 0;
  private waterCursor = 0;
  private waterAnimationElapsed = 0;
  private worker: TerrainWorkerLanes | null = null;
  private workerDisabled = false;
  private workerStartsLeft = MAX_WORKER_STARTS;
  private chunkTokenCounter = 0;
  private chunkTokens = new Map<string, number>();
  private inflightChunks = new Map<string, { signature: string; done: Promise<void> }>();
  private renderedSignatures = new Map<string, string>();
  private paintRequests = new Map<string, { signature: string; promise: Promise<{ canvas: HTMLCanvasElement; water: TerrainWaterOverlayData | null }> }>();
  private workerData: StudioTerrainRenderData | null = null;
  /** Chunks asked for and not painted yet: a more recent stream update takes them over. */
  private unpaintedKeys = new Set<string>();
  /** The whole map in its mean colours, under the chunks that are not painted yet. */
  private sketch: Sprite | null = null;
  private sketchVersion = "";
  /** Chunks painted after the map was shown: they appear gently. */
  private appearing = new Set<{ nodes: Array<[PixiContainer, number]>; shown: number }>();
  private shownVersion = "";
  private wholeMapChunkCount = 0;
  /** Chunks this device could not paint (no canvas left): the map is shown without them. */
  private readonly skippedKeys = new Set<string>();

  constructor(world: PixiContainer, options: StudioTerrainChunkRendererOptions = {}) {
    super();
    this.world = world;
    this.chunkSize = Math.max(STUDIO_TERRAIN_TILE_SIZE, options.chunkSize ?? chunkSizeOverride ?? DEFAULT_CHUNK_SIZE);
    this.world.sortableChildren = true;
  }

  async renderMap(map: any, options: StudioTerrainChunkRendererOptions = {}): Promise<void> {
    if (this.destroyed || typeof document === "undefined") return;
    const data = isStudioTerrainRenderData(map?.terrainRenderData)
      ? map.terrainRenderData
      : createStudioTerrainRenderData(map);
    const debugCollisions = options.debugCollisions === true;
    const splitWallForeground = options.splitWallForeground === true;
    const configuration = `debug:${debugCollisions}|chunk:${this.chunkSize}|splitWall:${splitWallForeground}`;
    const version = `${data.version}|${configuration}`;
    const streamUpdate = options.streamUpdate ?? data.streamUpdate ?? null;
    const view = options.background ? this.viewportBounds : options.viewportBounds ?? this.viewportBounds;
    const viewMargin = options.background ? this.viewportMargin : options.viewportMargin ?? this.viewportMargin;
    const viewBefore = this.viewportBounds;
    const viewportKeys = !streamUpdate && options.viewportBounds
      ? this.collectChunkKeys([
          expandBounds(options.viewportBounds, Math.max(0, options.viewportMargin ?? 0)),
        ], data)
      : null;
    if (
      !streamUpdate &&
      version === this.renderVersion &&
      this.chunks.size > 0 &&
      (!viewportKeys || [...viewportKeys].every((key) => this.chunks.has(key)))
    ) {
      this.updateChunkVisibility(view, viewMargin);
      return;
    }
    if (
      streamUpdate &&
      version === this.renderVersion &&
      configuration === this.renderConfiguration &&
      streamUpdate.revision === this.streamRevision &&
      streamUpdate.generation === this.streamGeneration
    ) {
      return;
    }
    const renderAllActiveStreamChunks = Boolean(
      streamUpdate &&
        (
          !this.renderVersion ||
          configuration !== this.renderConfiguration ||
          streamUpdate.revision !== this.streamRevision
        )
    );
    const requestSerial = ++this.renderRequestSerial;
    warnUnknownTerrainDrawings(data);
    // The worker of RPGJS does not have the drawings of the game: the page, which has them, paints what needs them.
    const pageOnly = !TerrainWorkerClient.isCustom && getRegisteredTerrainDrawings(data).length > 0;
    const worker = pageOnly ? null : this.getWorker();
    // With a worker the images are decoded there; the page loads them only if it has to paint itself.
    let images = worker ? null : await this.loadChunkImages(data);
    if (this.destroyed || requestSerial !== this.renderRequestSerial) return;

    const previousVersion = this.renderVersion;
    if (!streamUpdate && previousVersion && previousVersion !== version) {
      for (const chunk of this.chunks.values()) this.destroyChunk(chunk);
      this.chunks.clear();
    }
    this.renderVersion = version;
    this.renderConfiguration = configuration;
    this.streamRevision = streamUpdate?.revision ?? "";
    this.streamGeneration = streamUpdate?.generation ?? -1;

    const activeKeys = streamUpdate
      ? this.collectChunkKeys(streamUpdate.activeRegions, data)
      : null;
    // A registered drawing reads around its chunk: a change that close changes its pixels too.
    const drawingMargin = streamUpdate ? getRegisteredTerrainMargin(data) : 0;
    const nextKeys = streamUpdate
      ? renderAllActiveStreamChunks
        ? activeKeys!
        : this.collectChunkKeys(streamUpdate.dirtyRegions.map((region) => expandBounds(region, drawingMargin)), data)
      : viewportKeys ?? this.collectAllChunkKeys(data);
    if (!streamUpdate && previousVersion === version) {
      for (const key of [...nextKeys]) {
        if (this.chunks.has(key)) nextKeys.delete(key);
      }
    }
    if (streamUpdate) {
      for (const key of this.unpaintedKeys) if (activeKeys!.has(key)) nextKeys.add(key);
    }
    this.unpaintedKeys = new Set(nextKeys);
    const collisions = debugCollisions ? buildStudioTerrainCollisionPolygons(map) : [];

    if (previousVersion !== version || streamUpdate) {
      this.resetMorphologyRenderCaches();
      this.workerData = null;
      this.skippedKeys.clear();
    }
    const orderedKeys = this.sortChunkKeysByDistance(
      [...nextKeys],
      data,
      view
    );
    this.wholeMapChunkCount = this.collectAllChunkKeys(data).size;
    // A chunk is painted for one state of the terrain. A newer call neither repeats a chunk already on its
    // way for that state nor throws away its result: it only drops a result a newer request for the chunk replaced.
    const signature = `${version}|${this.streamRevision}|${this.streamGeneration}`;
    for (const [key, asked] of this.paintRequests) if (asked.signature !== signature) this.paintRequests.delete(key);
    const isStale = () => this.destroyed || this.renderVersion !== version;
    const pending: Promise<void>[] = [];
    const wantsPaint = (candidate: string) =>
      !(activeKeys && !activeKeys.has(candidate)) && this.inflightChunks.get(candidate)?.signature !== signature;
    let renderedChunkCount = 0;
    for (let index = 0; index < orderedKeys.length; index += 1) {
      // What is seen now goes first: a newer request asks again for what it still needs.
      if (!streamUpdate && requestSerial !== this.renderRequestSerial) return;
      const key = orderedKeys[index]!;
      if (activeKeys && !activeKeys.has(key)) {
        const previous = this.chunks.get(key);
        if (previous) {
          this.destroyChunk(previous);
          this.chunks.delete(key);
        }
        this.unpaintedKeys.delete(key);
        continue;
      }
      // Already drawn for this very state by another render: nothing to paint again.
      if (this.chunks.has(key) && this.renderedSignatures.get(key) === signature) {
        this.unpaintedKeys.delete(key);
        continue;
      }
      const inflight = this.inflightChunks.get(key);
      if (inflight?.signature === signature) {
        // Already on its way for this state: this call is done only once it has arrived.
        pending.push(inflight.done);
        continue;
      }
      const token = ++this.chunkTokenCounter;
      this.chunkTokens.set(key, token);
      let finish!: () => void;
      this.inflightChunks.set(key, { signature, done: new Promise<void>((resolve) => { finish = resolve; }) });
      try {
        const bounds = this.getChunkBounds(key, data);
        let painted: { canvas: HTMLCanvasElement; water: TerrainWaterOverlayData | null } | null = null;
        const worker = pageOnly ? null : this.getWorker();
        if (worker) {
          try {
            if (this.workerData !== data) {
              worker.setData(data, collisions, splitWallForeground);
              this.workerData = data;
            }
            // The workers paint the next chunks while this thread builds the sprite of the one that has just arrived.
            const current = this.askWorkerToPaint(key, bounds, signature);
            for (const nextKey of orderedKeys.slice(index + 1, index + 1 + worker.ahead)) {
              if (!wantsPaint(nextKey)) continue;
              this.askWorkerToPaint(nextKey, this.getChunkBounds(nextKey, data), signature).catch(() => undefined);
            }
            if (!streamUpdate) void this.laySketch(data, version);
            painted = await current;
            this.paintRequests.delete(key);
          } catch {
            // This worker stopped (blocked, cloning failed...): paint here, and let another one take the next chunk.
            if (this.worker === worker) this.disableWorker();
          }
          if (isStale()) return;
        }
        if (!painted) {
          images ??= await this.loadChunkImages(data);
          if (isStale()) return;
          painted = this.paintChunkLayers(
            data,
            images.image,
            images.controlImage,
            bounds,
            collisions,
            splitWallForeground
          );
          if (!painted) {
            this.skippedKeys.add(key);
            this.unpaintedKeys.delete(key);
            continue;
          }
        }
        if (this.chunkTokens.get(key) !== token) continue;
        this.renderChunk(key, data, bounds, painted);
        this.renderedSignatures.set(key, signature);
        this.unpaintedKeys.delete(key);
        renderedChunkCount += 1;
      } finally {
        if (this.chunkTokens.get(key) === token) this.inflightChunks.delete(key);
        finish();
      }
      if (renderedChunkCount < orderedKeys.length) {
        await yieldToMainThread();
        if (isStale()) return;
      }
    }
    if (pending.length > 0) {
      await Promise.all(pending);
      if (isStale()) return;
    }
    if (requestSerial !== this.renderRequestSerial) return;

    if (!streamUpdate || renderAllActiveStreamChunks) {
      const retainedKeys = activeKeys ?? nextKeys;
      for (const [key, chunk] of this.chunks) {
        if (!retainedKeys.has(key) && !(viewportKeys && !streamUpdate)) {
          this.destroyChunk(chunk);
          this.chunks.delete(key);
        }
      }
    }

    this.shownVersion = version;
    if (this.chunks.size >= this.wholeMapChunkCount) this.dropSketch();
    // The camera moved while the chunks were painted: what it sees now stays shown, not what it saw when they were asked
    if (this.viewportBounds !== viewBefore) this.updateChunkVisibility(this.viewportBounds, this.viewportMargin);
    else this.updateChunkVisibility(view, viewMargin);
  }

  /**
   * Paints what is around the view once the view is painted, so that no hole is seen when the camera moves or zooms
   * out. A map whose chunk size was set (see `setStudioTerrainChunkSize`) is edited: all of it is painted.
   */
  async paintAround(map: any, options: StudioTerrainChunkRendererOptions = {}): Promise<void> {
    const data = map?.terrainRenderData;
    if (this.destroyed || !this.viewportBounds || !isStudioTerrainRenderData(data)) return;
    if (options.streamUpdate ?? data.streamUpdate) return;
    await this.renderMap(map, {
      ...options,
      background: true,
      viewportBounds: resolveTerrainAround(this.viewportBounds, data, chunkSizeOverride !== undefined),
      viewportMargin: 0,
    });
  }

  /** Whether every chunk in the bounds is painted. What a streamed map has not disclosed is not waited for. */
  isPainted(map: any, bounds: TerrainViewportBounds | null): boolean {
    const data = map?.terrainRenderData;
    if (!bounds || !isStudioTerrainRenderData(data)) return true;
    const keys = this.collectChunkKeys([bounds], data);
    const active = data.streamUpdate ? this.collectChunkKeys(data.streamUpdate.activeRegions, data) : keys;
    return [...keys].every((key) => this.chunks.has(key) || this.skippedKeys.has(key) || !active.has(key));
  }

  /** Lays the sketch of the map under its chunks, once for each state of the terrain. */
  private async laySketch(data: StudioTerrainRenderData, version: string): Promise<void> {
    if (!this.worker || this.sketchVersion === version) return;
    this.sketchVersion = version;
    this.dropSketch();
    const painted = await this.worker.sketch().catch(() => null);
    if (!painted || this.destroyed || this.sketchVersion !== version || this.chunks.size >= this.wholeMapChunkCount) return;
    const sprite = new Sprite(Texture.from(painted.canvas));
    sprite.width = data.width;
    sprite.height = data.height;
    sprite.zIndex = -1;
    sprite.eventMode = "none";
    sprite.label = "StudioTerrain:sketch";
    this.sketch = sprite;
    this.world.addChild(sprite);
  }

  private dropSketch(): void {
    // A chunk that is still appearing shows what is under it.
    if (!this.sketch || this.appearing.size > 0) return;
    this.sketch.destroy({ texture: true, textureSource: true });
    this.sketch = null;
  }

  private updateAppearing(deltaMs: number): void {
    if (this.appearing.size === 0) return;
    for (const chunk of this.appearing) {
      chunk.shown = Math.min(1, chunk.shown + deltaMs / CHUNK_APPEAR_MS);
      for (const [node, alpha] of chunk.nodes) if (!node.destroyed) node.alpha = alpha * chunk.shown;
      if (chunk.shown >= 1) this.appearing.delete(chunk);
    }
    if (this.chunks.size >= this.wholeMapChunkCount) this.dropSketch();
  }

  private collectAllChunkKeys(data: StudioTerrainRenderData): Set<string> {
    const keys = new Set<string>();
    const columns = Math.max(1, Math.ceil(data.width / this.chunkSize));
    const rows = Math.max(1, Math.ceil(data.height / this.chunkSize));
    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        keys.add(`${column}:${row}`);
      }
    }
    return keys;
  }

  private collectChunkKeys(
    regions: StudioTerrainRenderBounds[],
    data: StudioTerrainRenderData
  ): Set<string> {
    const keys = new Set<string>();
    const columns = Math.max(1, Math.ceil(data.width / this.chunkSize));
    const rows = Math.max(1, Math.ceil(data.height / this.chunkSize));
    for (const region of regions) {
      const left = Math.max(0, Math.min(data.width, Number(region.x) || 0));
      const top = Math.max(0, Math.min(data.height, Number(region.y) || 0));
      const right = Math.max(
        left,
        Math.min(data.width, (Number(region.x) || 0) + (Number(region.width) || 0))
      );
      const bottom = Math.max(
        top,
        Math.min(data.height, (Number(region.y) || 0) + (Number(region.height) || 0))
      );
      if (right <= left || bottom <= top) continue;
      const minColumn = Math.floor(left / this.chunkSize);
      const minRow = Math.floor(top / this.chunkSize);
      const maxColumn = Math.min(columns - 1, Math.ceil(right / this.chunkSize) - 1);
      const maxRow = Math.min(rows - 1, Math.ceil(bottom / this.chunkSize) - 1);
      for (let row = minRow; row <= maxRow; row += 1) {
        for (let column = minColumn; column <= maxColumn; column += 1) {
          keys.add(`${column}:${row}`);
        }
      }
    }
    return keys;
  }

  private getChunkBounds(
    key: string,
    data: StudioTerrainRenderData
  ): StudioTerrainRenderBounds {
    const [column, row] = key.split(":").map(Number);
    const x = column * this.chunkSize;
    const y = row * this.chunkSize;
    return {
      x,
      y,
      width: Math.min(this.chunkSize, data.width - x),
      height: Math.min(this.chunkSize, data.height - y),
    };
  }

  /** One paint request per chunk and state of the terrain, shared by the renders that need it. */
  private askWorkerToPaint(
    key: string,
    bounds: { x: number; y: number; width: number; height: number },
    signature: string
  ): Promise<{ canvas: HTMLCanvasElement; water: TerrainWaterOverlayData | null }> {
    const asked = this.paintRequests.get(key);
    if (asked?.signature === signature) return asked.promise;
    const promise = this.worker!.paint(bounds);
    const entry = { signature, promise };
    this.paintRequests.set(key, entry);
    // Kept until the chunk is drawn: a chunk asked ahead is not painted again when the camera moves meanwhile.
    promise.catch(() => {
      if (this.paintRequests.get(key) === entry) this.paintRequests.delete(key);
    });
    return promise;
  }

  private getWorker(): TerrainWorkerLanes | null {
    if (this.worker || this.workerDisabled) return this.worker;
    this.worker = TerrainWorkerLanes.create(() => TerrainWorkerClient.create());
    if (!this.worker) this.workerDisabled = true;
    return this.worker;
  }

  private disableWorker(): void {
    this.worker?.dispose();
    this.worker = null;
    this.workerData = null;
    this.workerStartsLeft -= 1;
    this.workerDisabled = this.workerStartsLeft <= 0;
  }

  private async loadChunkImages(
    data: StudioTerrainRenderData
  ): Promise<{ image: HTMLImageElement | null; controlImage: HTMLImageElement | null }> {
    const [image, controlImage] = await Promise.all([
      data.sourceTexture ? this.loadImage(data.sourceTexture) : Promise.resolve(null),
      data.terrainControl?.source && !data.terrainControl.regions?.length
        ? this.loadImage(data.terrainControl.source)
        : Promise.resolve(null),
    ]);
    return { image, controlImage };
  }

  /** Nearest to the middle of the screen first, so what is seen is ready first. */
  private sortChunkKeysByDistance(
    keys: string[],
    data: StudioTerrainRenderData,
    viewport: TerrainViewportBounds | null
  ): string[] {
    const centerX = viewport ? viewport.x + viewport.width / 2 : data.width / 2;
    const centerY = viewport ? viewport.y + viewport.height / 2 : data.height / 2;
    const distance = (key: string) => {
      const bounds = this.getChunkBounds(key, data);
      return Math.hypot(bounds.x + bounds.width / 2 - centerX, bounds.y + bounds.height / 2 - centerY);
    };
    return keys
      .map((key) => ({ key, distance: distance(key) }))
      .sort((a, b) => a.distance - b.distance)
      .map((entry) => entry.key);
  }

  updateChunkVisibility(bounds?: TerrainViewportBounds | null, margin = 0): void {
    this.viewportBounds = bounds ?? null;
    this.viewportMargin = Math.max(0, Number(margin) || 0);

    if (!bounds || !isFiniteBounds(bounds)) {
      for (const chunk of this.chunks.values()) {
        chunk.sprite.visible = true;
        if (chunk.waterOverlay) {
          chunk.waterOverlay.sprite.visible = true;
        }
      }
      return;
    }

    const visibleBounds = {
      x: bounds.x - this.viewportMargin,
      y: bounds.y - this.viewportMargin,
      width: bounds.width + this.viewportMargin * 2,
      height: bounds.height + this.viewportMargin * 2,
    };

    for (const chunk of this.chunks.values()) {
      const visible = rectsIntersect(chunk, visibleBounds);
      chunk.sprite.visible = visible;
      if (chunk.waterOverlay) {
        chunk.waterOverlay.sprite.visible = visible;
      }
    }
  }

  update(deltaTime: number): void {
    if (this.destroyed) return;
    const safeDelta = clampNumber(Number(deltaTime) || 16.67, 0, 120) / 1000;
    this.updateAppearing(safeDelta * 1000);

    // The water drawn by a shader moves on every frame: a frame is only a few uniforms.
    for (const chunk of this.chunks.values()) {
      const overlay = chunk.waterOverlay;
      if (!overlay?.gpu || overlay.sprite.destroyed) continue;
      for (const region of overlay.regions) region.phase += safeDelta * region.speed;
      if (overlay.sprite.visible) overlay.gpu.sync();
    }

    this.waterAnimationElapsed += safeDelta;
    if (this.waterAnimationElapsed < WATER_ANIMATION_FRAME_DURATION) return;
    const animationDelta = Math.min(this.waterAnimationElapsed, 0.3);
    this.waterAnimationElapsed %= WATER_ANIMATION_FRAME_DURATION;

    // The water drawn on the CPU is redrawn at thirty frames a second, within a time budget.
    const animated: TerrainWaterOverlay[] = [];
    for (const chunk of this.chunks.values()) {
      const overlay = chunk.waterOverlay;
      if (!overlay?.cpu || overlay.sprite.destroyed) continue;
      // The waves keep their speed for every overlay, drawn now or not.
      for (const region of overlay.regions) {
        region.phase += animationDelta * region.speed;
      }
      if (overlay.sprite.visible) animated.push(overlay);
    }
    if (animated.length === 0) return;

    // At least one overlay is drawn each update, then as many as fit in the budget, going round from where it stopped.
    const startedAt = performance.now();
    let drawn = 0;
    while (drawn < animated.length) {
      this.drawWaterOverlay(animated[(this.waterCursor + drawn) % animated.length]!);
      drawn += 1;
      if (performance.now() - startedAt > WATER_UPDATE_BUDGET_MS) break;
    }
    this.waterCursor = (this.waterCursor + drawn) % animated.length;
  }

  private drawWaterOverlay(overlay: TerrainWaterOverlay): void {
    const cpu = overlay.cpu;
    if (!cpu) return;
    drawWaterAnimationFrame(cpu);
    updateCanvasTexture(cpu.texture);
  }

  invalidateTerrain(bounds?: { x: number; y: number; width: number; height: number }): void {
    if (!bounds) {
      this.renderVersion = "";
      return;
    }
    const minX = Math.floor(bounds.x / this.chunkSize);
    const minY = Math.floor(bounds.y / this.chunkSize);
    const maxX = Math.ceil((bounds.x + bounds.width) / this.chunkSize) - 1;
    const maxY = Math.ceil((bounds.y + bounds.height) / this.chunkSize) - 1;
    for (let y = minY; y <= maxY; y += 1) {
      for (let x = minX; x <= maxX; x += 1) {
        const chunk = this.chunks.get(`${x}:${y}`);
        if (chunk) {
          this.destroyChunk(chunk);
          this.chunks.delete(chunk.key);
        }
      }
    }
    this.renderVersion = "";
  }

  destroy(): void {
    this.destroyed = true;
    this.renderRequestSerial += 1;
    for (const chunk of this.chunks.values()) {
      this.destroyChunk(chunk);
    }
    this.chunks.clear();
    this.appearing.clear();
    this.dropSketch();
    this.patternCache.clear();
    this.imageBufferCache.clear();
    this.viewportBounds = null;
    this.renderVersion = "";
    this.renderConfiguration = "";
    this.streamRevision = "";
    this.streamGeneration = -1;
    this.waterAnimationElapsed = 0;
    this.resetMorphologyRenderCaches();
    this.worker?.dispose();
    this.worker = null;
    this.workerData = null;
    this.world.removeChildren();
  }

  async createWallOcclusionSprites(map: any, options: { sliceWidth?: number } = {}): Promise<Sprite[]> {
    if (this.destroyed || typeof document === "undefined") return [];
    const data = isStudioTerrainRenderData(map?.terrainRenderData)
      ? map.terrainRenderData
      : createStudioTerrainRenderData(map);
    if (!data.morphologyFeatures.some((feature) => feature.kind === "wall")) return [];
    const sliceWidth = Math.max(12, Math.round(options.sliceWidth ?? data.tileSize / 2));
    const slices = await this.paintWalls(
      data,
      { type: "walls-occlusion", sliceWidth },
      async () => this.paintWallOcclusionSlices(data, data.sourceTexture ? await this.loadImage(data.sourceTexture) : null, sliceWidth)
    );
    return this.createWallSprites(slices, true);
  }

  async createWallShadowSprites(map: any, lighting: LightingState | null | undefined): Promise<Sprite[]> {
    if (this.destroyed || typeof document === "undefined") return [];
    const data = isStudioTerrainRenderData(map?.terrainRenderData)
      ? map.terrainRenderData
      : createStudioTerrainRenderData(map);
    const style = resolveStudioTerrainWallShadowStyle(data, lighting);
    if (!style) return [];
    if (!data.morphologyFeatures.some((feature) => feature.kind === "wall")) return [];

    const slices = await this.paintWalls(
      data,
      { type: "walls-shadow", style },
      async () => {
        const image = getRegisteredTerrainDrawings(data, "walls").length > 0 && data.sourceTexture ? await this.loadImage(data.sourceTexture) : null;
        return this.paintWallShadowSlices(data, style, image);
      }
    );
    return this.createWallSprites(slices, false);
  }

  /** Paints the walls in the worker, or here when there is none. */
  private async paintWalls(
    data: StudioTerrainRenderData,
    request: { type: "walls-occlusion"; sliceWidth: number } | { type: "walls-shadow"; style: StudioTerrainWallShadowStyle },
    paintHere: () => Promise<TerrainWallSlice[]>
  ): Promise<TerrainWallSlice[]> {
    if (!TerrainWorkerClient.isCustom && getRegisteredTerrainDrawings(data, "walls").length > 0) return paintHere();
    for (let worker = this.getWorker(); worker; worker = this.getWorker()) {
      try {
        return await worker.paintWalls(data, request);
      } catch {
        if (this.destroyed) return [];
        // Another request may already have replaced the worker that failed.
        if (this.worker === worker) this.disableWorker();
      }
    }
    return paintHere();
  }

  private createWallSprites(slices: TerrainWallSlice[], occlusion: boolean): Sprite[] {
    return slices.map((slice) => {
      const texture = Texture.from(slice.canvas);
      if (occlusion) setNearestTextureScale(texture);
      const sprite = new Sprite(texture);
      sprite.x = slice.x;
      sprite.y = slice.y;
      sprite.zIndex = slice.zIndex;
      sprite.roundPixels = true;
      if (!occlusion) sprite.eventMode = "none";
      sprite.cullable = true;
      sprite.cullArea = new Rectangle(0, 0, slice.canvas.width, slice.canvas.height);
      sprite.label = slice.label;
      return sprite;
    });
  }

  private renderChunk(
    key: string,
    data: StudioTerrainRenderData,
    bounds: { x: number; y: number; width: number; height: number },
    painted: { canvas: HTMLCanvasElement; water: TerrainWaterOverlayData | null }
  ): void {
    const { canvas } = painted;
    const texture = Texture.from(canvas);
    setNearestTextureScale(texture);
    const sprite = new Sprite(texture);
    sprite.x = Math.round(bounds.x);
    sprite.y = Math.round(bounds.y);
    sprite.zIndex = 0;
    sprite.roundPixels = true;
    sprite.cullable = true;
    sprite.cullArea = new Rectangle(0, 0, bounds.width, bounds.height);
    const waterOverlay = painted.water ? this.createWaterOverlay(painted.water, bounds) : null;

    const previous = this.chunks.get(key);
    if (previous) {
      this.destroyChunk(previous);
      this.world.addChild(sprite);
    } else {
      this.world.addChild(sprite);
    }
    if (waterOverlay) {
      this.world.addChild(waterOverlay.sprite);
    }
    if (!previous && this.shownVersion === this.renderVersion) {
      const nodes = [sprite, ...(waterOverlay ? [waterOverlay.sprite] : [])].map(
        (node): [PixiContainer, number] => [node, node.alpha]
      );
      for (const [node] of nodes) node.alpha = 0;
      this.appearing.add({ nodes, shown: 0 });
    }

    this.chunks.set(key, {
      key,
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      canvas,
      texture,
      sprite,
      ...(waterOverlay ? { waterOverlay } : {}),
    });
  }

  private destroyChunk(chunk: TerrainChunk): void {
    if (!chunk.sprite.destroyed) {
      chunk.sprite.destroy({ texture: true });
    }
    const overlay = chunk.waterOverlay;
    if (overlay && !overlay.sprite.destroyed) {
      overlay.gpu?.dispose();
      overlay.sprite.destroy({ texture: true });
    }
  }

  private createWaterOverlay(
    water: TerrainWaterOverlayData,
    bounds: { x: number; y: number; width: number; height: number }
  ): TerrainWaterOverlay {
    const originX = bounds.x + water.overlayBounds.x;
    const originY = bounds.y + water.overlayBounds.y;
    const place = (node: PixiContainer) => {
      node.x = Math.round(originX);
      node.y = Math.round(originY);
      node.zIndex = 0.15;
      node.cullable = true;
      node.cullArea = new Rectangle(0, 0, water.overlayBounds.width, water.overlayBounds.height);
      node.label = "StudioTerrain:water-animation";
    };

    try {
      const gpu = createTerrainWaterGpuOverlay(water, { x: originX, y: originY });
      place(gpu.container);
      return { sprite: gpu.container, regions: water.regions, gpu };
    } catch {
      // No shader here (no WebGL): the water is drawn with 2D canvases, as it always was.
    }

    const canvas = this.createCanvasBuffer(water.overlayBounds.width, water.overlayBounds.height, true);
    const texture = Texture.from(canvas.canvas);
    setNearestTextureScale(texture);
    const sprite = new Sprite(texture);
    place(sprite);
    sprite.roundPixels = true;

    const cpu: TerrainWaterCpuOverlay = {
      canvas: canvas.canvas,
      ctx: canvas.ctx,
      frame: this.createCanvasBuffer(water.overlayBounds.width, water.overlayBounds.height, true),
      waveMask: this.createCanvasBuffer(water.overlayBounds.width, water.overlayBounds.height, true),
      surface: water.surface,
      texture,
      regions: water.regions,
      originX,
      originY,
    };
    drawWaterAnimationFrame(cpu);
    updateCanvasTexture(texture);
    return { sprite, regions: water.regions, cpu };
  }
}
