---
"@rpgjs/server": patch
---

Load the module `database` in the lobby before `onConnected` in MMORPG mode. `player.addItem("bow")` by id no longer throws `The ID=bow data is not found in the database` nor closes the connection: it now works as in standalone mode. A `database` function is now also called with the lobby room, which has no map data.
