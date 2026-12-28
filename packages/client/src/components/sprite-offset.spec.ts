import { describe, expect, it, vi } from "vitest";
import { resolveSpriteOffsetY, SpriteOffset, type SpriteOffsetContext } from "./sprite-offset";

const context = () => ({ x: 10, y: 20, sprite: {} }) as SpriteOffsetContext;

describe("spriteOffsetY option of the client config", () => {
  it("gives the function the point where the character stands", () => {
    const spriteOffsetY = vi.fn(() => 14);
    expect(resolveSpriteOffsetY(spriteOffsetY, context)).toBe(14);
    expect(spriteOffsetY).toHaveBeenCalledWith({ x: 10, y: 20, sprite: {} });
  });

  it("draws the character where it stands without a function or a usable number", () => {
    const neverRead = vi.fn(context);
    expect(resolveSpriteOffsetY(undefined, neverRead)).toBe(0);
    expect(neverRead).not.toHaveBeenCalled();
    expect(resolveSpriteOffsetY(() => undefined, context)).toBe(0);
    expect(resolveSpriteOffsetY(() => Number.NaN, context)).toBe(0);
  });
});

describe("slide between two heights", () => {
  it("starts at the height of the ground, then slides to the next one and stops on it", () => {
    const offset = new SpriteOffset();
    expect(offset.next(14, 16)).toBe(14);

    const first = offset.next(0, 16);
    expect(first).toBeLessThan(14);
    expect(first).toBeGreaterThan(0);
    for (let i = 0; i < 20; i++) offset.next(0, 16);
    expect(offset.next(0, 16)).toBe(0);
  });

  it("slides as fast at 30 as at 120 frames per second", () => {
    const after100ms = (frames: number) => {
      const offset = new SpriteOffset();
      offset.next(0, 0);
      let value = 0;
      for (let i = 0; i < frames; i++) value = offset.next(100, 100 / frames);
      return value;
    };
    expect(after100ms(3)).toBeCloseTo(after100ms(12), 5);
  });
});
