---
"@rpgjs/script": minor
---

A listener of `player.connect` no longer keeps the player off the game. The game no longer waits for the listeners of `player.connect`, and a call that waits for the player (`showText`, `showChoices`, `callShop`, `startBattle`…) is refused in the listeners of `player.connect` and `player.disconnect`: `checkScript` names `player.joinMap` instead, and a call made through a function of the script fails at once, reported with the script and the signal. A signal says it with `playerCannotAnswer` in its description, and a method with `waitsForPlayer`. A player who connects again runs the listeners of `player.connect` again, even while a listener of the last connection still waits: a signal binding may now `overlap`.
