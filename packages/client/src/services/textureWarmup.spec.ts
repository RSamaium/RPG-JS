import { expect, test, vi } from "vitest";
import { warmNextTexture, warmTexture } from "./textureWarmup";

const texture = (size = 512, destroyed = false) => ({ source: { pixelWidth: size, pixelHeight: size, destroyed } });
const createRenderer = () => ({
  texture: { initSource: vi.fn() },
  gl: { MAX_TEXTURE_SIZE: 1, getParameter: () => 4096 },
});

test("sends one image per tick, once each", () => {
  const renderer = createRenderer();
  const [a, b] = [texture(), texture()];
  [a, b, a].forEach(warmTexture);
  warmNextTexture(undefined);
  warmNextTexture(renderer);
  expect(renderer.texture.initSource.mock.calls).toEqual([[a.source]]);
  for (let i = 0; i < 3; i++) warmNextTexture(renderer);
  expect(renderer.texture.initSource).toHaveBeenCalledTimes(2);
});

test("leaves out destroyed images and those the graphics card refuses", () => {
  const renderer = createRenderer();
  [texture(512, true), texture(8192), undefined].forEach(warmTexture);
  for (let i = 0; i < 3; i++) warmNextTexture(renderer);
  expect(renderer.texture.initSource).not.toHaveBeenCalled();
});
