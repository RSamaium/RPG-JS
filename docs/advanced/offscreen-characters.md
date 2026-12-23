---
title: "Characters out of the Screen"
description: "How the client leaves the characters out of the screen out of the render, and how to turn it off."
---

# Characters out of the Screen

A map can hold many more players and events than the screen shows. The client does not draw those that are out of it, in standalone RPG mode as in MMORPG mode. Nothing to do in your game: it is on by default.

## How it works

- A character is hidden once all of it is out of the screen, with a margin: its graphic, but also its name, its health bar, or a light halo around it.
- Only the drawing stops. The character still exists on the client: it moves, plays its animations, receives its updates and calls its hooks.
- The current player and the target of the camera are always drawn.
- A character that is hidden for another reason, such as an event hidden for this player only, stays hidden when it is on the screen.

## Turn it off

The part of the map on the screen comes from the camera of the scene. If your game draws the map in another way, for example with a projection of its own that shows more of it, draw all the characters with `hideOffscreenCharacters` in the client global config:

```ts
import { provideClientGlobalConfig } from "@rpgjs/client";

provideClientGlobalConfig({
  hideOffscreenCharacters: false,
});
```
