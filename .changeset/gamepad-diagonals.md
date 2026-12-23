---
"@rpgjs/client": patch
---

The left stick of a gamepad moves the character at any angle. Pushed in a corner it did nothing, because each axis was ignored below 0.8. With `diagonalMovement` it now gives eight directions, and without it the closest of the four. The right stick no longer moves the character.
