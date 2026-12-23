import { Direction } from "@rpgjs/common";

/** How far the stick must be pushed to start a movement, and may come back before it ends. */
const START_THRESHOLD = 0.4;
const STOP_THRESHOLD = 0.3;
/** Smaller axis / larger axis from which both count: the middle of a sector of 45 degrees is 0.41. */
const JOIN_RATIO = 0.48;
const LEAVE_RATIO = 0.35;

/**
 * Directions given by the left stick of a gamepad: none, one, or two with `diagonal`.
 *
 * joypad.js reports each axis alone, and only above 0.8: a stick pushed in a corner (0.7, 0.7) gives nothing. The two
 * axes are read together here. A direction already held is kept a little longer than it takes to start it, so a stick
 * that trembles at a limit does not switch at every frame.
 *
 * @param x - Horizontal axis, from -1 (left) to 1 (right).
 * @param y - Vertical axis, from -1 (up) to 1 (down).
 * @param diagonal - Whether two directions can be held together.
 * @param held - Directions of the previous reading.
 */
export const resolveStickDirections = (
  x: number,
  y: number,
  diagonal: boolean,
  held: readonly Direction[] = []
): Direction[] => {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return [];
  if (Math.hypot(x, y) < (held.length ? STOP_THRESHOLD : START_THRESHOLD)) return [];
  const horizontal = x < 0 ? Direction.Left : Direction.Right;
  const vertical = y < 0 ? Direction.Up : Direction.Down;
  const width = Math.abs(x);
  const height = Math.abs(y);

  if (!diagonal) {
    if (held.includes(horizontal)) return width >= height * 0.8 ? [horizontal] : [vertical];
    if (held.includes(vertical)) return height >= width * 0.8 ? [vertical] : [horizontal];
    return width > height ? [horizontal] : [vertical];
  }

  const [main, other] = width > height ? [horizontal, vertical] : [vertical, horizontal];
  const ratio = Math.min(width, height) / Math.max(width, height);
  return ratio >= (held.includes(other) ? LEAVE_RATIO : JOIN_RATIO) ? [main, other] : [main];
};
