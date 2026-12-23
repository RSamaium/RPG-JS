import { createCanvasElement } from "../canvas-env";
import type { StudioTerrainRenderBounds, StudioTerrainRenderData } from "../types";
import { findTerrainTexture, resolveTerrainTextureSourceRect } from "./terrain-texture";

type Pixels = { width: number; height: number; data: Uint8ClampedArray };
type Rgb = [number, number, number];

/** World pixels for one pixel of the sketch. */
const SKETCH_SCALE = 16;
const COLOR_SAMPLES = 24;

function meanColor(atlas: Pixels, rect: StudioTerrainRenderBounds): Rgb | null {
  const sum: Rgb = [0, 0, 0];
  let count = 0;
  for (let row = 0; row < COLOR_SAMPLES; row += 1) {
    for (let column = 0; column < COLOR_SAMPLES; column += 1) {
      const x = Math.min(atlas.width - 1, Math.floor(rect.x + ((column + 0.5) / COLOR_SAMPLES) * rect.width));
      const y = Math.min(atlas.height - 1, Math.floor(rect.y + ((row + 0.5) / COLOR_SAMPLES) * rect.height));
      const offset = (y * atlas.width + x) * 4;
      if (atlas.data[offset + 3]! < 128) continue;
      for (let channel = 0; channel < 3; channel += 1) sum[channel]! += atlas.data[offset + channel]!;
      count += 1;
    }
  }
  return count > 0 ? (sum.map((value) => Math.round(value / count)) as Rgb) : null;
}

/**
 * Paints the whole map, small, in the mean colours of its terrains and of what fills its holes. It is what is seen,
 * for an instant, where a chunk is not painted yet.
 *
 * @param data - Terrain to paint
 * @param atlas - Pixels of the terrain atlas
 * @param control - Pixels of the control texture, when the terrain has one
 */
export function paintTerrainSketch(
  data: StudioTerrainRenderData,
  atlas: Pixels,
  control: Pixels | null
): HTMLCanvasElement | null {
  const asset = data.asset;
  if (!asset) return null;
  const colors = new Map<string, Rgb | null>();
  const colorOf = (id: unknown): Rgb | null => {
    if (typeof id !== "string" || !id) return null;
    if (!colors.has(id)) {
      const texture = findTerrainTexture(asset, id);
      colors.set(id, texture ? meanColor(atlas, resolveTerrainTextureSourceRect(asset, texture, atlas.width, atlas.height)) : null);
    }
    return colors.get(id)!;
  };
  const terrainAt = (x: number, y: number): string | undefined => {
    const layer = data.terrainControl;
    if (!layer || !control) {
      return data.terrainGrid[Math.floor(y / data.tileSize)]?.[Math.floor(x / data.tileSize)]?.terrainTextureId ?? undefined;
    }
    const column = Math.min(control.width - 1, Math.floor((x / layer.width) * control.width));
    const row = Math.min(control.height - 1, Math.floor((y / layer.height) * control.height));
    const offset = (row * control.width + column) * 4;
    if (control.data[offset + 3] === 0) return undefined;
    return layer.palette[control.data[offset]! + control.data[offset + 1]! * 256];
  };

  const createLayer = () => {
    const canvas = createCanvasElement();
    canvas.width = Math.max(1, Math.ceil(data.width / SKETCH_SCALE));
    canvas.height = Math.max(1, Math.ceil(data.height / SKETCH_SCALE));
    return { canvas, ctx: canvas.getContext("2d") };
  };
  const { canvas, ctx } = createLayer();
  if (!ctx) return null;
  const image = ctx.createImageData(canvas.width, canvas.height);
  for (let y = 0; y < canvas.height; y += 1) {
    for (let x = 0; x < canvas.width; x += 1) {
      const color = colorOf(terrainAt((x + 0.5) * SKETCH_SCALE, (y + 0.5) * SKETCH_SCALE));
      if (color) image.data.set([...color, 255], (y * canvas.width + x) * 4);
    }
  }
  ctx.putImageData(image, 0, 0);

  for (const feature of data.morphologyFeatures) {
    if (feature.kind !== "hole") continue;
    const color = colorOf(feature.params.fillTextureId) ?? colorOf(feature.params.textureId);
    const layer = color && createLayer();
    if (!layer || !layer.ctx) continue;
    layer.ctx.scale(1 / SKETCH_SCALE, 1 / SKETCH_SCALE);
    layer.ctx.lineCap = "round";
    layer.ctx.lineJoin = "round";
    layer.ctx.strokeStyle = `rgb(${color.join(",")})`;
    const operations = feature.operations?.length
      ? feature.operations
      : feature.strokes.map((stroke) => ({ mode: "paint", stroke }));
    for (const { mode, stroke } of operations) {
      const [first, ...others] = stroke.points;
      if (!first) continue;
      layer.ctx.globalCompositeOperation = mode === "paint" ? "source-over" : "destination-out";
      layer.ctx.lineWidth = Math.max(1, Number(stroke.radius) || 0) * 2;
      layer.ctx.beginPath();
      layer.ctx.moveTo(first.x, first.y);
      for (const point of others.length > 0 ? others : [first]) layer.ctx.lineTo(point.x, point.y);
      layer.ctx.stroke();
    }
    ctx.drawImage(layer.canvas, 0, 0);
  }
  return canvas;
}
