---
title: "Movement System Guide"
description: "Guide for Movement System Guide in RPGJS."
---

# Movement System Guide

The RPGJS movement system provides a flexible and extensible way to handle entity movement in your game. This guide covers how to use the built-in movement strategies and how to create custom ones.

## Overview

The movement system is built around the **Strategy Pattern**, separating movement logic from physics simulation. This allows you to:

- Combine multiple movement strategies on a single entity
- Create complex movement patterns by composing simple ones
- Add custom movement behaviors without modifying existing code
- Handle time-based movements that work regardless of frame rate

## Architecture

```
┌─────────────────┐       ┌───────────────────┐         ┌───────────────┐
│ Game Logic /    │ uses  │ MovementStrategy  │ applies │ @rpgjs/physic │
│ Input / AI      │──────▶│ (sets a velocity) │─────────▶ (velocity)    │
└─────────────────┘       └───────────────────┘         └───────────────┘
```

## Using the Movement System

Call the methods of the player (or of an event) from a hook:

```typescript
import { defineModule } from "@rpgjs/common";
import { type RpgPlayer, type RpgServer } from "@rpgjs/server";

export default defineModule<RpgServer>({
  player: {
    onInput(player: RpgPlayer, { action }) {
      if (action === 'action') {
        // 200 pixels per second, for 300 milliseconds
        player.knockback({ x: -1, y: 0 }, 200, 300);
      }
    }
  }
})
```

### Units

Speeds are in **pixels per second**. With the default `speed` (4), a character walks at 200 pixels per second at most.
A speed under 20 can hardly be seen.

| | Speed | Time |
| --- | --- | --- |
| `new LinearMove(velocity, duration)`, `new Dash(speed, direction, duration)`, `new Knockback(direction, speed, duration)` and the other strategies | pixels per second | **seconds** |
| `player.knockback(direction, force, duration)` | `force`: pixels per second | milliseconds |
| `player.dash(direction, additionalSpeed, duration)` | `additionalSpeed`: pixels per second, added to `player.speed` | milliseconds |
| `player.followPath(waypoints, speedMultiplier)`, `player.applyIceMovement(direction, speedFactor)`, `player.shootProjectile(type, direction, speedFactor)` | multiplied by `player.speed`: 50 is the speed of a walk | |
| `player.oscillate(direction, amplitude, period)` | `amplitude`: pixels | `period`: **seconds** |

The physics limits the speed of a character to 50 times its `speed`, and at least 200 pixels per second. A higher
value has no effect: raise `player.speed` to go faster.

A velocity is always an object: `new LinearMove(5, 0, 1000)` throws an error, because `velocity` must be `{ x, y }`.

### Movements of a player

A movement added to a player owns its position until it finishes or is removed. The client follows the positions of
the server instead of predicting them, and the directions the player presses are ignored. A direction still held at the
end makes the player walk again.

A movement without duration never gives the control back: remove it with `player.removeMovement(strategy)` or
`player.clearMovements()`.

`player.serverMovementActive()` is `true` during this phase. Game code may read it, not write it. `player.moveTo()` is
not concerned: a direction pressed by the player ends it.

### Interrupting client-predicted movement

When client prediction is enabled, movement inputs can already be buffered when
another action starts. For blocking actions such as a Zelda-like sword attack,
stop local movement and discard pending predicted inputs before the action
animation starts:

```ts
import { RpgClient, RpgClientEngine, defineModule } from "@rpgjs/client";

export default defineModule<RpgClient>({
  engine: {
    onInput(engine: RpgClientEngine, { input }) {
      if (input === "action") {
        engine.interruptCurrentPlayerMovement();
      }
    }
  }
});
```

This prevents held directional inputs from being replayed during server
reconciliation. Once movement is allowed again, normal keyboard repeat can send
new movement inputs.

### Core Movement Methods

#### Required Imports

```typescript
import { RpgPlayer } from "@rpgjs/server";
import { 
  LinearMove, 
  Dash, 
  Knockback, 
  PathFollow, 
  Oscillate,
  CompositeMovement,
  SeekAvoid,
  LinearRepulsion,
  IceMovement,
  ProjectileMovement,
  ProjectileType,
  type MovementStrategy 
} from "@rpgjs/common";
```

#### Managing Movement Strategies

```typescript
// Add a movement strategy: 100 pixels per second to the right, for 1 second
player.addMovement(new LinearMove({ x: 100, y: 0 }, 1));

// Remove a specific movement
const dashMove = new Dash(200, { x: 1, y: 0 }, 0.2);
player.addMovement(dashMove);
player.removeMovement(dashMove);

// Clear all movements
player.clearMovements();

// Check if entity has active movements
if (player.hasActiveMovements()) {
  console.log("Player is moving");
}

// Get all active movements
const movements = player.getActiveMovements();
console.log(`Player has ${movements.length} active movements`);
```

## Built-in Movement Strategies

### 1. Linear Movement

Constant velocity movement in a specified direction.

```typescript
// Move right at 100 pixels per second, for 1 second
player.addMovement(new LinearMove({ x: 100, y: 0 }, 1));

// Move diagonally, until the movement is removed
player.addMovement(new LinearMove({ x: 60, y: 60 }));
```

### 2. Dash Movement

Quick burst of speed in a direction for a limited time.

```typescript
// Dash right for 200 milliseconds
player.dash({ x: 1, y: 0 });

// Dash diagonally, 200 pixels per second more than `speed`, for 300 milliseconds
player.dash({ x: 0.7, y: 0.7 }, 200, 300);
```

### 3. Knockback Effect

Push effect that gradually decreases over time.

```typescript
// Knockback from explosion
player.knockback({ x: -1, y: 0 }, 200, 400);

// Light knockback from attack
player.knockback(attackDirection, 80, 200);
```

Recoil owns movement for its duration. Directional input received during the
impact is discarded rather than replayed after landing. A held direction resumes
through the normal input loop once recoil ends. `canMove` is not changed by recoil,
so a dialog or attack lock remains owned by the system that created it.

The impulse decays without accumulating velocity each tick. Completion and
cancellation release the recoil phase; overlapping hits keep it active until the
last recoil ends. Collision detection still runs through the physics engine.

This behavior is shared by standalone RPG and MMORPG runtimes. The authoritative
runtime synchronizes the transient `player.knockbackActive()` phase. Game code may
read it, but should start recoil with `player.knockback(...)`, not write the phase.
During this phase the client accepts server positions without replaying predicted
movement or old trajectory frames. Visual position changes ease over 80 ms, with
a short settling window after landing; jumps exceeding 128 pixels on an axis are
applied immediately. Smoothing affects only rendering, never the collision body.
The client does not predict damage or a recoil before the server confirms it.

### 4. Path Following

Follow a sequence of waypoints.

```typescript
// Create a patrol route
const patrolPoints = [
  { x: 100, y: 100 },
  { x: 300, y: 100 },
  { x: 300, y: 300 },
  { x: 100, y: 300 }
];

// Follow path once, at the speed of a walk
event.followPath(patrolPoints, 50);

// Loop patrol indefinitely, slower
event.followPath(patrolPoints, 20, true);
```

### 5. Oscillation

Back-and-forth movement patterns.

```typescript
// Horizontal oscillation: 50 pixels on each side, in 3 seconds
event.oscillate({ x: 1, y: 0 }, 50, 3);

// Vertical oscillation
event.oscillate({ x: 0, y: 1 }, 30, 2);

// Circular oscillation
event.addMovement(new Oscillate({ x: 1, y: 0 }, 50, 4, 'circular'));
```

### 6. AI Target Seeking

Intelligent movement toward targets with local obstacle avoidance. `moveTo`
does not compute a full path; it steers around nearby blocking hitboxes and
events while moving toward the target.

```typescript
// Move toward another player
const targetPlayer = game.getPlayer('player2');
player.moveTo(targetPlayer);

// Move toward a specific position
player.moveTo({ x: 300, y: 200 });

// It stops near its target (48 pixels between the centers). Closer, to touch it: `onPlayerTouch` then runs
event.moveTo(player, { stopDistance: 8 });

// Stop the movement
player.stopMoveTo();
```

### 7. Ice Movement

Slippery surface physics with gradual acceleration and inertia.

```typescript
// Slide to the right, up to the speed of a walk
player.applyIceMovement({ x: 1, y: 0 }, 50);

// Stop the slide
player.clearMovements();
```

#### Example: a slippery floor

The player slides in the direction it had when it stepped on the ice, until it leaves the ice or meets an obstacle.
Here the ice is a rectangle of the map, in pixels:

```typescript
import { defineModule, Direction, type MovementBody, type MovementStrategy } from "@rpgjs/common";
import { type RpgPlayer, type RpgServer } from "@rpgjs/server";

const VECTORS = {
  [Direction.Up]: { x: 0, y: -1 },
  [Direction.Down]: { x: 0, y: 1 },
  [Direction.Left]: { x: -1, y: 0 },
  [Direction.Right]: { x: 1, y: 0 },
};

class Slide implements MovementStrategy {
  private last?: { x: number, y: number };
  private blockedFor = 0;

  // `speed` is in pixels per second
  constructor(private direction: { x: number, y: number }, private speed = 180) {}

  update(body: MovementBody, dt: number): void {
    const { x, y } = body.position;
    const moved = this.last ? Math.hypot(x - this.last.x, y - this.last.y) : Infinity;
    this.blockedFor = moved < 0.1 ? this.blockedFor + dt : 0;
    this.last = { x, y };
    body.setVelocity({ x: this.direction.x * this.speed, y: this.direction.y * this.speed });
  }

  // Against an obstacle, the player takes back the control
  isFinished(): boolean {
    return this.blockedFor > 0.1;
  }
}

const ICE = { x: 380, y: 280, width: 90, height: 90 };

const isOnIce = (player: RpgPlayer) => {
  const { w, h } = player.hitbox();
  const x = player.x() + w / 2;
  const y = player.y() + h / 2;
  return x >= ICE.x && x < ICE.x + ICE.width && y >= ICE.y && y < ICE.y + ICE.height;
};

// The slide of each player on the ice
const slides = new WeakMap<RpgPlayer, Slide>();

export default defineModule<RpgServer>({
  player: {
    onMove(player) {
      const slide = slides.get(player);
      const onIce = isOnIce(player);
      if (onIce && !slide) {
        const next = new Slide(VECTORS[player.direction()]);
        slides.set(player, next);
        player.addMovement(next);
      }
      else if (!onIce && slide) {
        slides.delete(player);
        player.removeMovement(slide);
      }
    }
  }
})
```

Use `new IceMovement(direction, 200, 0.9)` instead of `Slide` for a gradual start. It does not stop against an obstacle.

### 8. Projectile Movement

Ballistic trajectories for projectiles.

```typescript
// Shoot arrow (straight line)
player.shootProjectile(ProjectileType.Straight, { x: 1, y: 0 }, 50);

// Throw grenade (arc trajectory)
player.shootProjectile(ProjectileType.Arc, { x: 0.7, y: 0.7 }, 40);

// Bouncing projectile
player.shootProjectile(ProjectileType.Bounce, { x: 1, y: 0 }, 30);
```

## Combining Movements

### Parallel Movements

Several movements can be active at the same time, but their velocities are not added: each built-in strategy replaces
the velocity of the body, and the first one added wins. To mix two movements, write a
[custom strategy](#creating-custom-movement-strategies) that sets the sum.

### Sequential Movements

Chain movements using `CompositeMovement`:

```typescript
import { CompositeMovement, Dash, Knockback } from "@rpgjs/common";

// Create a sequence: dash forward, then knockback
const sequence = new CompositeMovement('sequence', [
  new Dash(200, { x: 1, y: 0 }, 0.2),
  new Knockback({ x: -1, y: 0 }, 100, 0.3)
]);

player.addMovement(sequence);
```

## Creating Custom Movement Strategies

### Basic Custom Movement

Implement the `MovementStrategy` interface:

```typescript
import { type MovementBody, type MovementStrategy } from "@rpgjs/common";

class CircularMovement implements MovementStrategy {
  private elapsed = 0;

  constructor(
    private center: { x: number, y: number },
    private radius = 50,      // pixels
    private period = 4,       // seconds for a full circle
    private duration?: number // seconds
  ) {}

  // `dt` is in seconds
  update(body: MovementBody, dt: number): void {
    this.elapsed += dt;
    const angle = (this.elapsed / this.period) * Math.PI * 2;
    const x = this.center.x + Math.cos(angle) * this.radius;
    const y = this.center.y + Math.sin(angle) * this.radius;

    // The velocity, in pixels per second, that reaches this point at the end of the step
    body.setVelocity({ x: (x - body.position.x) / dt, y: (y - body.position.y) / dt });
  }

  isFinished(): boolean {
    return this.duration !== undefined && this.elapsed >= this.duration;
  }

  onFinished(): void {
    console.log("Circular movement completed");
  }
}

// Usage: `center` is a position of the center of the character
event.addMovement(new CircularMovement({ x: 200, y: 200 }, 75, 4, 12));
```

A velocity that is not `{ x, y }` with two finite numbers is ignored, and reported once in the console.

## Best Practices

### Performance Considerations

1. **Limit Active Movements**: Too many simultaneous movements can impact performance
```typescript
// Check movement count before adding new ones
if (player.getActiveMovements().length < 3) {
  player.addMovement(newMovement);
}
```

2. **Clean Up Finished Movements**: The system automatically removes finished movements, but you can manually clean up if needed
```typescript
// Clear movements when changing states
player.clearMovements();
```

### Movement Coordination

1. **Check Before Adding**: Prevent conflicting movements
```typescript
if (!player.hasActiveMovements()) {
  player.dash(direction);
}
```

2. **State-Based Movement**: Use different movements for different game states
```typescript
switch (gameState) {
  case 'normal':
    player.addMovement(new LinearMove({ x: vx, y: vy }, 0.5));
    break;
  case 'combat':
    player.dash(direction, 200, 200);
    break;
  case 'ice':
    player.applyIceMovement(direction, 50);
    break;
}
```

### Debugging Movements

```typescript
// Log active movements for debugging
const movements = player.getActiveMovements();
console.log('Active movements:', movements.map(m => m.constructor.name));

// Check specific movement types
const hasDash = movements.some(m => m instanceof Dash);
const hasKnockback = movements.some(m => m instanceof Knockback);
```
