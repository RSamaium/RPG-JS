import { describe, expect, test } from 'vitest';
import { computed, signal } from 'canvasengine';
import { resolveCharacterAnimation, resolveShownAnimation, type CharacterPlayback } from './character-animation';

describe('character animation reconciliation', () => {
  test.each(['stand', 'walk'])('keeps the full attack despite a synchronized %s update', (name) => {
    expect(resolveCharacterAnimation(name, false, false, false, true, 'attack')).toBe('attack');
  });

  test('returns to idle when the attack restores an old walk state after stopping', () => {
    expect(resolveCharacterAnimation('walk', false, false, true, false)).toBe('stand');
  });

  test('resumes walking when movement is still held after the attack', () => {
    expect(resolveCharacterAnimation('stand', false, true, true, false)).toBe('walk');
  });

  test('does not resume walking while controls remain locked', () => {
    expect(resolveCharacterAnimation('walk', false, true, false, false)).toBe('stand');
  });
});

test('remote locomotion follows the authoritative animation', () => {
  expect(resolveCharacterAnimation('walk', false, false, false, false, undefined, false)).toBe('walk');
  expect(resolveCharacterAnimation('stand', true, false, false, false, undefined, false)).toBe('stand');
});

test('a sprite created during a one-shot animation turns and walks again once it is over', () => {
  const playback = signal<CharacterPlayback | null>(null);
  playback.set({ name: 'shoot', direction: 'down' });
  const name = signal('stand');
  const direction = signal('down');
  const shown = computed(() => resolveShownAnimation(playback(), name(), direction()));
  const seen: string[] = [];
  const subscription = shown.observable.subscribe((value: any) => seen.push(`${value.name} ${value.direction}`));

  direction.set('left');
  expect(seen.at(-1)).toBe('shoot down');
  playback.set(null);
  name.set('walk');
  direction.set('right');

  expect(seen.at(-1)).toBe('walk right');
  subscription.unsubscribe();
});
