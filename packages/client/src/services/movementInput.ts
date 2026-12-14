import { Direction, type RpgDashInput, type RpgMovementInput } from "@rpgjs/common";

export const DEFAULT_DASH_ADDITIONAL_SPEED = 8;
export const DEFAULT_DASH_DURATION_MS = 180;
export const DEFAULT_DASH_COOLDOWN_MS = 450;

export const isDashInput = (input: RpgMovementInput): input is RpgDashInput =>
  typeof input === "object" && input !== null && input.type === "dash";

export const isMoveInput = (
  input: RpgMovementInput
): input is { type: "move"; direction: Direction } =>
  typeof input === "object" && input !== null && input.type === "move";

export const resolveMoveDirection = (input: RpgMovementInput): Direction | undefined => {
  if (isMoveInput(input)) return input.direction;
  if (typeof input === "string" || typeof input === "number") {
    return input as Direction;
  }
  return undefined;
};

export const directionToVector = (direction: Direction | undefined) => {
  switch (direction) {
    case Direction.Left:
      return { x: -1, y: 0 };
    case Direction.Right:
      return { x: 1, y: 0 };
    case Direction.Up:
      return { x: 0, y: -1 };
    case Direction.Down:
    default:
      return { x: 0, y: 1 };
  }
};

export const vectorToDirection = (direction: { x: number; y: number }): Direction => {
  if (Math.abs(direction.x) > Math.abs(direction.y)) {
    return direction.x < 0 ? Direction.Left : Direction.Right;
  }
  return direction.y < 0 ? Direction.Up : Direction.Down;
};

export const normalizeDashInput = (
  input: Partial<RpgDashInput>,
  fallbackDirection: Direction | undefined
): RpgDashInput | null => {
  const rawDirection = input.direction ?? directionToVector(fallbackDirection);
  const rawX = Number(rawDirection?.x ?? 0);
  const rawY = Number(rawDirection?.y ?? 0);
  const magnitude = Math.hypot(rawX, rawY);
  if (!Number.isFinite(magnitude) || magnitude <= 0) return null;

  const additionalSpeed =
    typeof input.additionalSpeed === "number" && Number.isFinite(input.additionalSpeed)
      ? Math.max(0, Math.min(input.additionalSpeed, 64))
      : DEFAULT_DASH_ADDITIONAL_SPEED;
  const duration =
    typeof input.duration === "number" && Number.isFinite(input.duration)
      ? Math.max(1, Math.min(input.duration, 1000))
      : DEFAULT_DASH_DURATION_MS;
  const cooldown =
    typeof input.cooldown === "number" && Number.isFinite(input.cooldown)
      ? Math.max(0, Math.min(input.cooldown, 5000))
      : DEFAULT_DASH_COOLDOWN_MS;

  return {
    type: "dash",
    direction: {
      x: rawX / magnitude,
      y: rawY / magnitude,
    },
    additionalSpeed,
    duration,
    cooldown,
  };
};

/**
 * The move of the held directions, for the `diagonalMovement` option of the client.
 *
 * Two directions on two axes (such as up and left) make a diagonal: `{ type: "move", direction, vector }`, where the
 * vector is normalized (the same speed as a straight move) and `direction`, where the player faces, is the direction
 * pressed last, so a spritesheet of 4 directions still works. Opposite directions cancel each other. One direction, or
 * none left after cancelling, gives back `pressed`, the plain direction of the key that sends this input.
 *
 * @param held - The directions held, in the order they were pressed (the last one pressed last).
 * @param pressed - The direction of the key that sends this input.
 */
export const combineHeldDirections = (held: Direction[], pressed: Direction): RpgMovementInput => {
  const directions = held.includes(pressed) ? held : [...held, pressed];
  let x = 0;
  let y = 0;
  for (const direction of new Set(directions)) {
    const vector = directionToVector(direction);
    x += vector.x;
    y += vector.y;
  }
  if (x === 0 || y === 0) {
    // one axis: a straight move, toward the axis still held (or the key pressed when all cancel)
    if (x === 0 && y === 0) return pressed;
    return vectorToDirection({ x, y });
  }
  const length = Math.hypot(x, y);
  const facing = directions[directions.length - 1];
  return { type: "move", direction: facing, vector: { x: x / length, y: y / length } };
};
