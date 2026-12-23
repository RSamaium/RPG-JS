---
"@rpgjs/action-battle": patch
"@rpgjs/client": patch
"@rpgjs/server": patch
---

Attacking while walking no longer moves the character back. The client now predicts the blows of a combo with the rule of the server, and the server keeps the moves it receives during a short lock instead of dropping them.

The character stops walking when the player stops. It could walk on the spot after a blow ended while the stick was released, or after a recoil on a map frozen by a hit-stop, which also left it drawn beside its real position.
