# @rpgjs/tactical-rpg

## 5.3.1

### Patch Changes

- 19f8a68: RPGJS now uses `canvasengine` 2.7.1 and `@canvasengine/presets` 2.6.2:

  - the components of a character or a map that is gone are released. They stayed in memory, and kept running, after each change of map.
  - the map scrolls with less work, as the world of the viewport is a render group.
  - a spritesheet larger than the graphics card accepts (4096 px on some phones) is drawn, instead of black.
  - the joystick follows the finger that holds it, and a touch on a button counts once.

  Update both packages together in your game: with an older `@canvasengine/presets`, the tiles move twice as much as the camera.

## 5.3.0

### Minor Changes

- a930919: The battle blocks set the scenery of their battle: `start_battle` and `start_turn_battle` get the optional `background` (a `battle-background` media id) and `bgm`, and `start_tactical_battle` the optional `bgm`. The block gives them to the hook of the battle system after the troop, `{ background?, bgm? }`, only when it sets one. `startTacticalBattle(player, encounter, { bgm })` plays a music over the map music for the length of the battle (`state.meta.bgm`), as the turn-based battle does.

## 5.2.1

### Patch Changes

- 8157893: Add `@rpgjs/tactical-rpg`: grid-based tactical battles (rules, AI, objectives, skills with areas, HUD and battlefield, server and client hooks), independent of the turn-based battle and built on `@rpgjs/battle-kit`. Server: `startTacticalBattle` (solo, co-op, PvP, spectators), `stopTacticalBattle`, `watchTacticalBattle`, `isInTacticalBattle`, `getTacticalBattle`, hooks under the `tactical` key. Data in the `tactical` field of the database records, with the native `spCost`, `power`, `hpValue` and `spValue`. A `hero: true` placement is the hero of a player, read from the `RpgPlayer` (HP, SP, parameters, skills, items) and written back at the end. Texts are `tactical.*` i18n keys; the keyboard controls of the game and the shared gamepad mapping drive the HUD. The battle is drawn at the scale of the map: the cells are its tiles, the characters keep their map size, the camera keeps the map's zoom, and `engine.hideMapObjects` hides the events and players of the map on the fighters' screens.
