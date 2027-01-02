# @rpgjs/tactical-rpg

## 5.4.0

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

## 5.3.0

### Minor Changes

- a930919: The battle blocks set the scenery of their battle: `start_battle` and `start_turn_battle` get the optional `background` (a `battle-background` media id) and `bgm`, and `start_tactical_battle` the optional `bgm`. The block gives them to the hook of the battle system after the troop, `{ background?, bgm? }`, only when it sets one. `startTacticalBattle(player, encounter, { bgm })` plays a music over the map music for the length of the battle (`state.meta.bgm`), as the turn-based battle does.

## 5.2.1

### Patch Changes

- 8157893: Add `@rpgjs/tactical-rpg`: grid-based tactical battles (rules, AI, objectives, skills with areas, HUD and battlefield, server and client hooks), independent of the turn-based battle and built on `@rpgjs/battle-kit`. Server: `startTacticalBattle` (solo, co-op, PvP, spectators), `stopTacticalBattle`, `watchTacticalBattle`, `isInTacticalBattle`, `getTacticalBattle`, hooks under the `tactical` key. Data in the `tactical` field of the database records, with the native `spCost`, `power`, `hpValue` and `spValue`. A `hero: true` placement is the hero of a player, read from the `RpgPlayer` (HP, SP, parameters, skills, items) and written back at the end. Texts are `tactical.*` i18n keys; the keyboard controls of the game and the shared gamepad mapping drive the HUD. The battle is drawn at the scale of the map: the cells are its tiles, the characters keep their map size, the camera keeps the map's zoom, and `engine.hideMapObjects` hides the events and players of the map on the fighters' screens.
