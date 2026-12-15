---
"@rpgjs/common": patch
"@rpgjs/server": patch
"@rpgjs/client": patch
---

Modules made with `createModule()` (such as `provideScripts()`) now reach the hooks of the game wherever they sit in `providers`. Given after `provideServerModules()`, they were left out of the lobby, so `player.connect` scripts never ran in MMORPG mode.
