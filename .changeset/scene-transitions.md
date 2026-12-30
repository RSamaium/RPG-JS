---
"@rpgjs/common": minor
"@rpgjs/client": minor
"@rpgjs/server": minor
"@rpgjs/studio": minor
"@rpgjs/turn-battle": minor
"@rpgjs/ui-css": minor
"@rpgjs/battle-kit": patch
"@rpgjs/vue": patch
---

Transitions between maps, gameplay rooms and turn-based battles: `transition` in `provideClientGlobalConfig()`, in the options of a map or a room, or in `player.changeMap()` and `player.changeRoom()`. The HUD and the menus fade out meanwhile. Without a `transition`, the scene changes at once as before.

A loading bar that follows the real progress replaces the spinner of Studio and of the startup splash. `loading` in `provideClientGlobalConfig()` replaces it with your own component.

The next map can be loaded in advance, according to `preload` in `provideClientGlobalConfig()`. The exits are the neighbors of the world and the events with `leadsTo`; `player.preloadMap()` asks for another map. The default, `"auto"`, loads the closest exit when the player comes near.
