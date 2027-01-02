---
"@rpgjs/account": minor
"@rpgjs/action-battle": minor
"@rpgjs/battle-kit": minor
"@rpgjs/calendar": minor
"@rpgjs/chat": minor
"@rpgjs/client": minor
"@rpgjs/common": minor
"@rpgjs/map-builder": minor
"@rpgjs/studio": minor
"@rpgjs/tactical-rpg": minor
"@rpgjs/testing": minor
"@rpgjs/tiledmap": minor
"@rpgjs/turn-battle": minor
"@rpgjs/vite": minor
"@rpgjs/vue": minor
---

RPGJS now uses `canvasengine` 2.8.0, `@canvasengine/presets` 2.7.1 and `@canvasengine/compiler` 2.6.0. Update the three together in your game.

- **The weather of existing games looks different**: rain, snow, sand and particles are drawn again, usually with more of them. Give a lower `maxDrops` in `params` to draw fewer.
- New weather effects `hail`, `aurora`, `underwater`, `heat`, `bubbles` and `clear`, and 11 presets such as `thunderstorm`, `hailstorm`, `northernLights` and `desertHeat`. The params `lightning`, `gusts` and `ambience` work with every effect. A weather component that you registered with the name of a new effect still replaces it.
- `click` is no longer called by the right and middle buttons of the mouse.
- `bootstrapCanvasOptions.autoRegister` has no effect anymore.
- The shadow of a character no longer grows or shrinks for a moment when its animation changes to one with cells of another size.
