export interface OffscreenRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Distance (px) around the screen in which a character stays drawn. */
export const OFFSCREEN_MARGIN = 128;
/** A character whose origin left the screen while a part of it still shows is measured again after this many ticks. */
const MEASURE_INTERVAL = 30;

const overlaps = (a: OffscreenRect, b: OffscreenRect, margin: number) =>
  a.x <= b.x + b.width + margin &&
  a.x + a.width >= b.x - margin &&
  a.y <= b.y + b.height + margin &&
  a.y + a.height >= b.y - margin;

/**
 * Tells whether a character is out of the screen, so that it can be left out of the render.
 *
 * Its real size (graphic, name, light halo...) is measured only when its origin leaves the screen: measuring
 * visits all its display objects, which would cost as much as drawing it.
 */
export class OffscreenCharacter {
  private extent: OffscreenRect | null = null;
  private offscreen = false;
  private ticksBeforeMeasure = 0;

  /**
   * @param x - Drawn position of the character in the world
   * @param y - Drawn position of the character in the world
   * @param view - Part of the world on the screen
   * @param measure - Bounds of the character, relative to its position
   */
  update(x: number, y: number, view: OffscreenRect, measure: () => OffscreenRect): boolean {
    const shows = (rect: OffscreenRect, margin: number) =>
      overlaps({ x: x + rect.x, y: y + rect.y, width: rect.width, height: rect.height }, view, margin);

    if (shows({ x: 0, y: 0, width: 0, height: 0 }, OFFSCREEN_MARGIN)) return this.show();
    if (this.offscreen && this.extent) {
      return shows(this.extent, OFFSCREEN_MARGIN) ? this.show() : true;
    }
    if (this.ticksBeforeMeasure > 0) {
      this.ticksBeforeMeasure--;
      return false;
    }
    const { x: left, y: top, width, height } = measure();
    this.extent = { x: left, y: top, width, height };
    // Hidden further than it is shown again: a character on the limit does not blink
    if (shows(this.extent, OFFSCREEN_MARGIN * 1.5)) {
      this.ticksBeforeMeasure = MEASURE_INTERVAL;
      return false;
    }
    this.offscreen = true;
    return true;
  }

  /** Forgets the size of the character, drawn for a moment before it is measured again. */
  remeasure(): void {
    this.show();
    this.extent = null;
    this.ticksBeforeMeasure = MEASURE_INTERVAL;
  }

  show(): false {
    this.offscreen = false;
    this.ticksBeforeMeasure = 0;
    return false;
  }
}
