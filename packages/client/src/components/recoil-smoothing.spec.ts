import { animatedSignal } from 'canvasengine';
import { describe, expect, it } from 'vitest';
import { RecoilSmoothing, resumePosition } from './recoil-smoothing';

describe('recoil presentation', () => {
  it('smooths server recoil and its final landing, but never delays ordinary controls', () => {
    const smoothing = new RecoilSmoothing();
    expect(smoothing.duration(false, 0, 4, 100)).toBe(0);
    expect(smoothing.duration(true, 0, 4, 200)).toBe(80);
    expect(smoothing.duration(false, 4, 5, 220)).toBe(80);
    expect(smoothing.duration(false, 5, 9, 310)).toBe(0);
  });
  it('snaps teleports instead of drawing a recoil across the map', () => {
    expect(new RecoilSmoothing().duration(true, 0, 500, 200)).toBe(0);
  });
});

describe('position after a frozen map', () => {
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  it('joins the real position when CanvasEngine left the character aside', async () => {
    const x = animatedSignal(961, { duration: 0 });
    void x.set(958, { duration: 80 });
    x.pause(); // what CanvasEngine does to a position that changes on a frozen map
    await wait(150);
    expect(x()).not.toBe(958);

    resumePosition(x);
    await wait(250);
    expect(x()).toBe(958);
    expect(x.animatedState().current).toBe(x.animatedState().end);
  });

  it('leaves a character that is in place alone, and does not slide it across the map', () => {
    const calls: unknown[] = [];
    const at = (current: number, end: number) => ({
      animatedState: () => ({ current, end }),
      set: (value: number, options: { duration: number }) => calls.push([value, options.duration]),
    });
    resumePosition(at(10, 10));
    resumePosition(at(10, 14));
    resumePosition(at(10, 900));
    expect(calls).toEqual([[14, 80], [900, 0]]);
  });
});
