# @rpgjs/battle-kit

## 5.2.2

### Patch Changes

- 19f8a68: RPGJS now uses `canvasengine` 2.7.1 and `@canvasengine/presets` 2.6.2:

  - the components of a character or a map that is gone are released. They stayed in memory, and kept running, after each change of map.
  - the map scrolls with less work, as the world of the viewport is a render group.
  - a spritesheet larger than the graphics card accepts (4096 px on some phones) is drawn, instead of black.
  - the joystick follows the finger that holds it, and a touch on a button counts once.

  Update both packages together in your game: with an older `@canvasengine/presets`, the tiles move twice as much as the camera.

## 5.2.1

### Patch Changes

- dd1b57f: Add `@rpgjs/battle-kit`, the foundation shared by the RPGJS battle systems. `@rpgjs/battle-kit/server`: the registry of the running battles (`BattleSessions`: busy players, spectators, disconnections), the checks of who takes part (`battleParticipants`: every fighter connected and on the leader's map), the hooks of the game modules (`BattleServerHooks`), database records and the reading and writing of a player (`readBattlePlayer`, `writeBattlePlayer`). `@rpgjs/battle-kit`: the GUIs of the game hidden during a battle (`hideGuisDuringBattle`, options `hideGuis`, `keepGuis`, `onBattleShown`), the controls of a battle GUI with the keyboard controls of the game and the gamepad mapping of the RPGJS GUIs (`battleControls`), sound cues (`BattleCues`), client hooks, effect presets (`FxPlayer`, aimed by CanvasEngine) and screen impacts. `@rpgjs/battle-kit/pure`: a presentation clock and the playback of Visual Effects, with the vocabulary of `map.playVisualEffect`. The renderer stays inside the kit: battle components drive `BattlerLook`, `ScreenFilters`, `FxPlayer` and `imageSize` and use the font of the ui-css theme (`battleFont`). Hook calls are typed from the hooks interface (`BattleHookArgs`).
