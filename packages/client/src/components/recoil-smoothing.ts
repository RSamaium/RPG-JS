/** Presentation only: physics keeps the authoritative position during recoil. */
export class RecoilSmoothing {
  private settleUntil = 0;

  duration(active: boolean, current: number, target: number, now: number): number {
    if (active) this.settleUntil = now + 100;
    // Map transfers and large authoritative jumps must not slide across the map.
    if (Math.abs(target - current) > 128) return 0;
    return active || now < this.settleUntil ? 80 : 0;
  }
}

/** The part of an animated signal of CanvasEngine that `resumePosition` needs. */
interface AnimatedPosition {
  animatedState(): { current: number; end: number };
  set(value: number, options: { duration: number }): unknown;
}

/**
 * Bring a character drawn aside back to its real position when the map is no longer frozen (hit-stop, pause).
 *
 * CanvasEngine pauses the position of a character that moves on a frozen map, and does not resume it afterwards. The
 * character would stay drawn aside, and walk on the spot because its position never arrives.
 */
export const resumePosition = (position: AnimatedPosition): void => {
  const { current, end } = position.animatedState();
  if (current === end) return;
  position.set(end, { duration: Math.abs(end - current) > 128 ? 0 : 80 });
};
