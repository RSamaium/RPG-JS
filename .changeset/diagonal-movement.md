---
"@rpgjs/common": minor
"@rpgjs/server": minor
"@rpgjs/client": minor
---

Add the `diagonalMovement` option of `provideClientGlobalConfig()`: with two direction keys held (or a diagonal of the joystick or the gamepad), the player moves diagonally, at the speed of a straight move, and faces the direction pressed last, so 4-direction spritesheets work unchanged. A move input can now carry a `vector`; the server normalizes it and applies the same move as the client prediction.

Fix: with two direction keys held on two axes (such as up and left), the player stopped, because the keyboard directive sends no direction for that case. Without the option, the player now moves toward the key pressed last.

In a world of maps, a diagonal move now crosses the edge it reaches (`player.autoChangeMap` follows the move, not only the facing). A direction key released while Shift is held no longer stays held.
