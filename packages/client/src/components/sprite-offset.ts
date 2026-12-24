import type { RpgClientObject } from "../Game/Object";

/** Point where a character stands, given to `spriteOffsetY`. */
export interface SpriteOffsetContext {
  /** Center of the hitbox on the map, in pixels. */
  x: number;
  y: number;
  /** The player or event being drawn. */
  sprite: RpgClientObject;
}

/**
 * `spriteOffsetY` entry of the client global config. Returns how many pixels lower (positive) or higher (negative) a
 * character is drawn than where it stands. Presentation only: its position and its collisions do not change. It is
 * called at each frame for each character, so it must be cheap.
 *
 * @example
 * ```ts
 * const spriteOffsetY: SpriteOffsetY = ({ x, y }) => (isInHole(x, y) ? 14 : 0);
 *
 * provideClientGlobalConfig({ spriteOffsetY });
 * ```
 */
export type SpriteOffsetY = (context: SpriteOffsetContext) => number | null | undefined;

/** Time constant of the slide between two heights, in milliseconds: 95% of the way in three times this. */
const SLIDE_MS = 40;

/** Reads the `spriteOffsetY` entry of the client global config. No function or no usable number is `0`. */
export function resolveSpriteOffsetY(config: unknown, context: () => SpriteOffsetContext): number {
  if (typeof config !== "function") return 0;
  const offset = (config as SpriteOffsetY)(context());
  return typeof offset === "number" && Number.isFinite(offset) ? offset : 0;
}

/** Slides the drawn height of a character to the one of the ground, at the same speed whatever the frame rate. */
export class SpriteOffset {
  private current?: number;

  /** Offset to draw `deltaMs` later. The first one is immediate: a character that appears in a hole is already down. */
  next(target: number, deltaMs: number): number {
    if (this.current === undefined) return (this.current = target);
    const gap = target - this.current;
    this.current = Math.abs(gap) < 0.25 ? target : target - gap * Math.exp(-Math.max(0, deltaMs) / SLIDE_MS);
    return this.current;
  }
}
