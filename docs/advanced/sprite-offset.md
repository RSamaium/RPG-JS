---
title: "Characters in a Hole or on a Step"
description: "How to draw the characters lower or higher than where they stand, for a hole, shallow water, a step or a stage."
---

# Characters in a Hole or on a Step

On a flat map, a character that enters a hole looks like it walks over it. Give the client a function that says how far down the ground is at a point, and the characters are drawn at that height.

## Usage

Set `spriteOffsetY` in the client global config. It returns a number of pixels: positive to draw the character lower, negative to draw it higher, `0` for flat ground.

```ts
import { provideClientGlobalConfig, type SpriteOffsetY } from "@rpgjs/client";

const holes = [{ x: 320, y: 240, radius: 40 }];

const spriteOffsetY: SpriteOffsetY = ({ x, y }) =>
  holes.some((hole) => Math.hypot(hole.x - x, hole.y - y) < hole.radius) ? 14 : 0;

provideClientGlobalConfig({ spriteOffsetY });
```

The function receives:

- `x`, `y`: the center of the hitbox of the character on the map, in pixels
- `sprite`: the player or the event being drawn, for example to leave a flying enemy at its height

## How it works

- The character slides to its new height in about a tenth of a second. One that appears in a hole is drawn at the bottom at once.
- What is attached to the character follows it: its graphics, its name, its health bar.
- The function is called at each frame for every character. Keep it cheap, and read data that can change during the game: a hole dug by a bomb is taken into account at the next frame.

## Only the drawing changes

This runs on the client only, in standalone RPG mode as in MMORPG mode. The position of the character, its collisions, its order of display and the camera stay the same, and nothing is sent over the network. When the holes are created during the game, the server decides where they are and tells the clients, for example with a [client visual](/guide/client-visuals).

To give characters a real height, with collisions that depend on it, use [`player.z`](/tiled/index) instead.
