/** Choose locomotion from current movement, without interrupting a one-shot animation. */
export function resolveCharacterAnimation(
  name: string,
  moving: boolean,
  heldDirection: boolean,
  controlsEnabled: boolean,
  animationFixed: boolean,
  temporaryName?: string,
  locallyControlled = true,
): string {
  if (temporaryName) return temporaryName;
  if (name !== 'stand' && name !== 'walk') return name;
  if (animationFixed || !locallyControlled) return name;
  return moving || (heldDirection && controlsEnabled) ? 'walk' : 'stand';
}

/** One-shot animation played over the locomotion of a character. */
export interface CharacterPlayback {
  name: string;
  direction?: string;
  durationMs?: number;
}

/**
 * Animation a character shows: its one-shot animation if there is one, its locomotion otherwise.
 *
 * It takes values, not signals, so that the caller reads all of them every time. A computed only follows the signals
 * read on its first run: with `playback?.direction ?? direction()`, a sprite created during a one-shot animation
 * (the graphic changes while an arrow is shot) would never turn again.
 */
export function resolveShownAnimation(
  playback: CharacterPlayback | null | undefined,
  name: string,
  direction: string,
): CharacterPlayback & { direction: string } {
  return {
    name: playback?.name ?? name,
    direction: playback?.direction ?? direction,
    durationMs: playback?.durationMs,
  };
}
