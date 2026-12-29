import { Vector2 } from '../../core/math/Vector2';
import { Entity } from '../../physics/Entity';
import { MovementBody } from '../MovementStrategy';
import { isFiniteVector } from '../validate';

/**
 * Wraps a physics entity to expose the generic `MovementBody` interface.
 */
export class EntityMovementBody implements MovementBody {
  private invalidVelocityReported = false;

  constructor(private readonly entity: Entity) {}

  get id(): string {
    return this.entity.uuid;
  }

  get position(): { x: number; y: number } {
    return this.entity.position;
  }

  get velocity(): { x: number; y: number } {
    return this.entity.velocity;
  }

  setVelocity(velocity: { x: number; y: number }): void {
    // A custom strategy can compute anything. Applied, a velocity that is not a number would make the position NaN for
    // good; thrown here, the error would stop the physics step of the whole map.
    if (!isFiniteVector(velocity)) {
      if (!this.invalidVelocityReported) {
        this.invalidVelocityReported = true;
        // The package has no DOM or Node types
        const report = (globalThis as { console?: { error(...data: unknown[]): void } }).console?.error;
        report?.(
          `[RPGJS] A movement strategy gave "${this.entity.uuid}" a velocity that is not { x, y } with two finite numbers. It is ignored.`,
          velocity,
        );
      }
      return;
    }
    this.entity.setVelocity(velocity);
  }

  translate(delta: { x: number; y: number }): void {
    this.entity.position.addInPlace(new Vector2(delta.x, delta.y));
  }

  isStatic(): boolean {
    return this.entity.isStatic();
  }

  /**
   * Returns the underlying entity reference.
   */
  getEntity(): Entity {
    return this.entity;
  }
}

