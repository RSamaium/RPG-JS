import { Direction } from "@rpgjs/common";

export const DEFAULT_DASH_COOLDOWN_MS = 450;

export const isDashMovementInput = (input: any): input is {
  type: "dash";
  direction: { x: number; y: number };
  additionalSpeed?: number;
  duration?: number;
  cooldown?: number;
} => input && typeof input === "object" && input.type === "dash";

const isMoveMovementInput = (input: any): input is {
  type: "move";
  direction: Direction;
  vector?: { x: number; y: number };
} => input && typeof input === "object" && input.type === "move";

/** A move in a direction that is not one of the 4 (a diagonal): `direction` is where the player faces. */
export interface ServerVectorMoveInput {
  type: "move";
  direction: Direction;
  vector: { x: number; y: number };
}

export const isVectorMoveInput = (input: any): input is ServerVectorMoveInput =>
  isMoveMovementInput(input) && !!input.vector;

export const normalizeServerMovementInput = (input: any): Direction | ServerVectorMoveInput | {
  type: "dash";
  direction: { x: number; y: number };
  additionalSpeed: number;
  duration: number;
  cooldown: number;
} | null => {
  if (isMoveMovementInput(input)) {
    // a vector from the client is only a direction: normalized, so a diagonal is not faster than a straight move
    const x = Number(input.vector?.x ?? 0);
    const y = Number(input.vector?.y ?? 0);
    const length = Math.hypot(x, y);
    if (input.vector && Number.isFinite(length) && length > 0) {
      return { type: "move", direction: input.direction, vector: { x: x / length, y: y / length } };
    }
    return input.direction;
  }
  if (!isDashMovementInput(input)) {
    if (typeof input !== "string" && typeof input !== "number") return null;
    return input as Direction;
  }

  const rawX = Number(input.direction?.x ?? 0);
  const rawY = Number(input.direction?.y ?? 0);
  const magnitude = Math.hypot(rawX, rawY);
  if (!Number.isFinite(magnitude) || magnitude <= 0) return null;

  return {
    type: "dash",
    direction: {
      x: rawX / magnitude,
      y: rawY / magnitude,
    },
    additionalSpeed:
      typeof input.additionalSpeed === "number" && Number.isFinite(input.additionalSpeed)
        ? Math.max(0, Math.min(input.additionalSpeed, 64))
        : 8,
    duration:
      typeof input.duration === "number" && Number.isFinite(input.duration)
        ? Math.max(1, Math.min(input.duration, 1000))
        : 180,
    cooldown:
      typeof input.cooldown === "number" && Number.isFinite(input.cooldown)
        ? Math.max(0, Math.min(input.cooldown, 5000))
        : DEFAULT_DASH_COOLDOWN_MS,
  };
};

export const vectorToDirection = (direction: { x: number; y: number }): Direction => {
  if (Math.abs(direction.x) > Math.abs(direction.y)) {
    return direction.x < 0 ? Direction.Left : Direction.Right;
  }
  return direction.y < 0 ? Direction.Up : Direction.Down;
};
