import { describe, expect, test, vi } from "vitest";
import { OffscreenCharacter } from "./offscreenCharacter";

const view = { x: 0, y: 0, width: 800, height: 600 };
const small = () => ({ x: -16, y: -32, width: 32, height: 48 });

describe("OffscreenCharacter", () => {
  test("keeps a character on the screen, or just around it, without measuring it", () => {
    const measure = vi.fn(small);
    const character = new OffscreenCharacter();
    expect(character.update(400, 300, view, measure)).toBe(false);
    expect(character.update(900, 300, view, measure)).toBe(false);
    expect(measure).not.toHaveBeenCalled();
  });

  test("hides a character far away, measured once, and shows it again when it comes back", () => {
    const measure = vi.fn(small);
    const character = new OffscreenCharacter();
    for (let i = 0; i < 10; i++) expect(character.update(2000, 300, view, measure)).toBe(true);
    expect(measure).toHaveBeenCalledTimes(1);
    expect(character.update(920, 300, view, measure)).toBe(false);
  });

  test("follows the camera when the character does not move", () => {
    const character = new OffscreenCharacter();
    expect(character.update(2000, 300, view, small)).toBe(true);
    expect(character.update(2000, 300, { ...view, x: 1500 }, small)).toBe(false);
  });

  test("keeps a character whose halo reaches the screen, without measuring it at each tick", () => {
    const halo = vi.fn(() => ({ x: -500, y: -500, width: 1000, height: 1000 }));
    const character = new OffscreenCharacter();
    for (let i = 0; i < 31; i++) expect(character.update(1200, 300, view, halo)).toBe(false);
    expect(halo).toHaveBeenCalledTimes(1);
    expect(character.update(2000, 300, view, halo)).toBe(true);
    // The halo comes back on the screen before the character
    expect(character.update(1350, 300, view, halo)).toBe(false);
  });

  test("does not blink on the limit", () => {
    const character = new OffscreenCharacter();
    const states = [960, 950, 960, 950, 960].map((x) => character.update(x, 300, view, small));
    expect(new Set(states).size).toBe(1);
  });

  test("measures a hidden character again once its graphics changed", () => {
    const character = new OffscreenCharacter();
    expect(character.update(1200, 300, view, small)).toBe(true);
    character.remeasure();
    const large = vi.fn(() => ({ x: -300, y: -300, width: 600, height: 600 }));
    for (let i = 0; i < 40; i++) expect(character.update(1200, 300, view, large)).toBe(false);
    expect(large).toHaveBeenCalledTimes(1);
  });
});
