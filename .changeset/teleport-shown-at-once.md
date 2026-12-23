---
"@rpgjs/server": patch
"@rpgjs/client": patch
"@rpgjs/physic": patch
---

Online, a player teleported while it stands still is shown at its new position at once, not after its next step. The server kept acknowledging the position before the teleport, and on a new map the client ignored the corrections of the server until the first movement.
