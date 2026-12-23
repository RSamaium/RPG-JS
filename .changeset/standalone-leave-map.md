---
"@rpgjs/client": patch
---

In standalone mode, a player who changes map now leaves the previous one: `onLeaveMap`, and the other hooks of a room that is left, are called as they are in an MMORPG.
