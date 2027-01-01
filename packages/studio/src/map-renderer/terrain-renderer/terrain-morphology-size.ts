import type { StudioTerrainMorphologyFeature } from "../types";

export function getTerrainMorphologyHeight(feature: StudioTerrainMorphologyFeature): number {
  if (feature.kind === "hole") {
    return clamp(Number(feature.params.depth) || 58, 12, 160);
  }
  return clamp(Number(feature.params.height) || 56, 12, 160);
}

/** Room left around the strokes of a feature in its mask, for its edges and its shadow. */
export function getTerrainMorphologyMaskPadding(feature: StudioTerrainMorphologyFeature): number {
  return Math.max(40, getTerrainMorphologyHeight(feature) + 24);
}

const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));
