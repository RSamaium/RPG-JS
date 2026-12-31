/** A vector with two finite numbers. */
export const isFiniteVector = (value: unknown): value is { x: number; y: number } =>
  typeof value === 'object' && value !== null
  && Number.isFinite((value as { x?: unknown }).x)
  && Number.isFinite((value as { y?: unknown }).y);

const describe = (value: unknown): string => {
  if (typeof value !== 'object' || value === null) return String(value);
  const { x, y } = value as { x?: unknown; y?: unknown };
  return `{ x: ${String(x)}, y: ${String(y)} }`;
};

/**
 * Refuse an argument of a movement that would make the position of the body `NaN`.
 *
 * @throws TypeError that names the movement, the argument and what it expects
 */
export const assertVector = (movement: string, argument: string, value: unknown): void => {
  if (isFiniteVector(value)) return;
  throw new TypeError(`${movement}: ${argument} must be { x, y } with two finite numbers, received ${describe(value)}.`);
};

/** Same as {@link assertVector}, for a number. */
export const assertFiniteNumber = (movement: string, argument: string, value: unknown): void => {
  if (Number.isFinite(value)) return;
  throw new TypeError(`${movement}: ${argument} must be a finite number, received ${describe(value)}.`);
};

/** Same as {@link assertVector}, for a duration in seconds: `Infinity` is allowed. */
export const assertDuration = (movement: string, value: unknown): void => {
  if (typeof value === 'number' && !Number.isNaN(value)) return;
  throw new TypeError(`${movement}: duration must be a number of seconds, received ${describe(value)}.`);
};
