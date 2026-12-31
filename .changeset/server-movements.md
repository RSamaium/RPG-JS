---
"@rpgjs/physic": patch
"@rpgjs/common": patch
"@rpgjs/server": patch
"@rpgjs/client": patch
"@rpgjs/script": patch
---

Movements added to a player by the server (`addMovement`, `dash`, `followPath`, `moveRoutes`…):

- A player that walks when it is pushed no longer jumps between two positions in MMORPG mode: its client follows the server until the end of the movement (`player.serverMovementActive()`). The directions pressed meanwhile are ignored, and releasing a key no longer cancels the movement. A movement without duration must be removed with `removeMovement()` or `clearMovements()`.
- `new LinearMove(5, 0, 1000)` and other wrong velocities, directions and speeds throw an error that says what is expected. Before, the position of the player became `NaN` on the server.
- The default values can be seen: `knockback()` pushes at 200 pixels per second (5 before), `dash()` adds 200 (4 before), `followPath()` and `applyIceMovement()` go at the speed of a walk, `oscillate()` takes 2 seconds (2000 before). The values you give keep their meaning.
