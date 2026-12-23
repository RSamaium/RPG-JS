# @rpgjs/turn-battle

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

- dd4e5a5: Add `@rpgjs/turn-battle`: a turn-based battle system with server-authoritative rules, battle data read from the `turnBattle` field of the RPGJS database records, and a CanvasEngine battle scene, built on `@rpgjs/battle-kit`. Server: `startTurnBattle` (solo, co-op, PvP, spectators), `stopTurnBattle`, `watchTurnBattle`, `isInTurnBattle`, `getTurnBattle`, hooks under the `turnBattle` key. Texts are `turnBattle.*` i18n keys; the keyboard controls of the game and the shared gamepad mapping drive the battle. A spritesheet of the map (`Presets.RMSpritesheet`) can be a battler as is: without an `idle` texture, it stands (`stand`, else `walk`) facing its side.
