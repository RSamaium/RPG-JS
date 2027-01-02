# @rpgjs/battle-kit

## 5.3.0

### Minor Changes

- c02ebb9: RPGJS now uses `canvasengine` 2.8.0, `@canvasengine/presets` 2.7.1 and `@canvasengine/compiler` 2.6.0. Update the three together in your game.

  - **The weather of existing games looks different**: rain, snow, sand and particles are drawn again, usually with more of them. Give a lower `maxDrops` in `params` to draw fewer.
  - New weather effects `hail`, `aurora`, `underwater`, `heat`, `bubbles` and `clear`, and 11 presets such as `thunderstorm`, `hailstorm`, `northernLights` and `desertHeat`. The params `lightning`, `gusts` and `ambience` work with every effect. A weather component that you registered with the name of a new effect still replaces it.
  - `click` is no longer called by the right and middle buttons of the mouse.
  - `bootstrapCanvasOptions.autoRegister` has no effect anymore.
  - The shadow of a character no longer grows or shrinks for a moment when its animation changes to one with cells of another size.

### Patch Changes

- 19f8a68: RPGJS now uses `canvasengine` 2.7.1 and `@canvasengine/presets` 2.6.2:

  - the components of a character or a map that is gone are released. They stayed in memory, and kept running, after each change of map.
  - the map scrolls with less work, as the world of the viewport is a render group.
  - a spritesheet larger than the graphics card accepts (4096 px on some phones) is drawn, instead of black.
  - the joystick follows the finger that holds it, and a touch on a button counts once.

  Update both packages together in your game: with an older `@canvasengine/presets`, the tiles move twice as much as the camera.

- 53bc2bc: Transitions between maps, gameplay rooms and turn-based battles: `transition` in `provideClientGlobalConfig()`, in the options of a map or a room, or in `player.changeMap()` and `player.changeRoom()`. The HUD and the menus fade out meanwhile. Without a `transition`, the scene changes at once as before.

  A loading bar that follows the real progress replaces the spinner of Studio and of the startup splash. `loading` in `provideClientGlobalConfig()` replaces it with your own component.

  The next map can be loaded in advance, according to `preload` in `provideClientGlobalConfig()`. The exits are the neighbors of the world and the events with `leadsTo`; `player.preloadMap()` asks for another map. The default, `"auto"`, loads the closest exit when the player comes near. Studio and Tiled maps support it in standalone mode.

  In standalone mode, a Tiled map appears with its pictures instead of filling in afterwards. `@rpgjs/tiledmap` now declares `pixi.js` as a peer dependency, as `@canvasengine/presets` already does.

## 5.2.1

### Patch Changes

- dd1b57f: Add `@rpgjs/battle-kit`, the foundation shared by the RPGJS battle systems. `@rpgjs/battle-kit/server`: the registry of the running battles (`BattleSessions`: busy players, spectators, disconnections), the checks of who takes part (`battleParticipants`: every fighter connected and on the leader's map), the hooks of the game modules (`BattleServerHooks`), database records and the reading and writing of a player (`readBattlePlayer`, `writeBattlePlayer`). `@rpgjs/battle-kit`: the GUIs of the game hidden during a battle (`hideGuisDuringBattle`, options `hideGuis`, `keepGuis`, `onBattleShown`), the controls of a battle GUI with the keyboard controls of the game and the gamepad mapping of the RPGJS GUIs (`battleControls`), sound cues (`BattleCues`), client hooks, effect presets (`FxPlayer`, aimed by CanvasEngine) and screen impacts. `@rpgjs/battle-kit/pure`: a presentation clock and the playback of Visual Effects, with the vocabulary of `map.playVisualEffect`. The renderer stays inside the kit: battle components drive `BattlerLook`, `ScreenFilters`, `FxPlayer` and `imageSize` and use the font of the ui-css theme (`battleFont`). Hook calls are typed from the hooks interface (`BattleHookArgs`).
