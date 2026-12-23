/**
 * Images waiting to be sent to the graphics card, one per tick. A large image takes several milliseconds: sent when
 * they are first drawn, those of the characters that come on the screen together would freeze the game.
 */
const waiting = new Set<any>();

export const warmTexture = (texture: any): void => {
  if (texture?.source) waiting.add(texture.source);
};

export const warmNextTexture = (renderer: any): void => {
  if (waiting.size === 0 || typeof renderer?.texture?.initSource !== "function") return;
  const [source] = waiting;
  waiting.delete(source);
  const { gl, gpu } = renderer;
  const limit = gl?.getParameter(gl.MAX_TEXTURE_SIZE) ?? gpu?.device?.limits?.maxTextureDimension2D ?? Infinity;
  // An image too large for the graphics card is refused
  if (source.destroyed || source.pixelWidth > limit || source.pixelHeight > limit) return;
  renderer.texture.initSource(source);
};
