import type { Control, Direction } from "./Player";

export type RpgActionName = string | number | Control;

export interface RpgActionInput<TData = any> {
  action: RpgActionName;
  data?: TData;
}

export interface RpgMoveInput {
  type: "move";
  /** The direction the player faces (4 directions). Without `vector`, also the direction of the move. */
  direction: Direction;
  /**
   * The direction of the move when it is not one of the 4 directions: the held directions combined, such as
   * `{ x: -1, y: -1 }` for up and left (the `diagonalMovement` option of the client). It is normalized, so a diagonal
   * move has the same speed as a straight one.
   */
  vector?: { x: number; y: number };
}

export interface RpgDashInput {
  type: "dash";
  direction: { x: number; y: number };
  additionalSpeed?: number;
  duration?: number;
  cooldown?: number;
}

export type RpgMovementInput = Direction | RpgMoveInput | RpgDashInput;
