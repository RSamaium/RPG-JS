---
"@rpgjs/account": patch
"@rpgjs/action-battle": patch
"@rpgjs/battle-kit": patch
"@rpgjs/calendar": patch
"@rpgjs/chat": patch
"@rpgjs/client": patch
"@rpgjs/map-builder": patch
"@rpgjs/server": patch
"@rpgjs/studio": patch
"@rpgjs/tactical-rpg": patch
"@rpgjs/testing": patch
"@rpgjs/tiledmap": patch
"@rpgjs/turn-battle": patch
"@rpgjs/vite": patch
"@rpgjs/vue": patch
---

RPGJS now uses `canvasengine` 2.7.1 and `@canvasengine/presets` 2.6.2:

- the components of a character or a map that is gone are released. They stayed in memory, and kept running, after each change of map.
- the map scrolls with less work, as the world of the viewport is a render group.
- a spritesheet larger than the graphics card accepts (4096 px on some phones) is drawn, instead of black.
- the joystick follows the finger that holds it, and a touch on a button counts once.

Update both packages together in your game: with an older `@canvasengine/presets`, the tiles move twice as much as the camera.
