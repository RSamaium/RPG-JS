# @rpgjs/server

## 5.6.0

### Minor Changes

- 173afab: The data of a dialog opened with `talkWith` has `speakerId`, the id of the character who speaks: a dialog that replaces `rpg-dialog` can draw a bubble over it.
- 563ca5a: `moveTo(target, { stopDistance })` sets how close it comes: it always stopped 48 pixels away, so an event that charges a player never touched them.
- 53bc2bc: Transitions between maps, gameplay rooms and turn-based battles: `transition` in `provideClientGlobalConfig()`, in the options of a map or a room, or in `player.changeMap()` and `player.changeRoom()`. The HUD and the menus fade out meanwhile. Without a `transition`, the scene changes at once as before.

  A loading bar that follows the real progress replaces the spinner of Studio and of the startup splash. `loading` in `provideClientGlobalConfig()` replaces it with your own component.

  The next map can be loaded in advance, according to `preload` in `provideClientGlobalConfig()`. The exits are the neighbors of the world and the events with `leadsTo`; `player.preloadMap()` asks for another map. The default, `"auto"`, loads the closest exit when the player comes near. Studio and Tiled maps support it in standalone mode.

  In standalone mode, a Tiled map appears with its pictures instead of filling in afterwards. `@rpgjs/tiledmap` now declares `pixi.js` as a peer dependency, as `@canvasengine/presets` already does.

### Patch Changes

- edf3582: Damage: a parameter that only the attacker has, such as an attack value added with `addParameter()`, counts in the damage formulas. It was read as 0 when its opponent did not have it.
- 19f8a68: RPGJS now uses `canvasengine` 2.7.1 and `@canvasengine/presets` 2.6.2:

  - the components of a character or a map that is gone are released. They stayed in memory, and kept running, after each change of map.
  - the map scrolls with less work, as the world of the viewport is a render group.
  - a spritesheet larger than the graphics card accepts (4096 px on some phones) is drawn, instead of black.
  - the joystick follows the finger that holds it, and a touch on a button counts once.

  Update both packages together in your game: with an older `@canvasengine/presets`, the tiles move twice as much as the camera.

- c3cb7c7: Security: a client message whose handling fails no longer stops the Node process. Any client could disconnect every player with one malformed message (`gui.interaction`, `gui.exit` or `action`). The error is logged and the message is dropped. The names of the built-in properties of an object (`__proto__`, `constructor`) are not GUI ids anymore. A WebSocket upgrade request with a malformed `Host` header or path, which stopped the process too, is closed. An invalid WebSocket frame sent before the player has joined, and a connection to an unknown path that the client cuts, no longer stop the process either. A hook that fails when a player leaves is logged.
- 7c01d13: Attacking while walking no longer moves the character back. The client now predicts the blows of a combo with the rule of the server, and the server keeps the moves it receives during a short lock instead of dropping them.

  The character stops walking when the player stops. It could walk on the spot after a blow ended while the stick was released, or after a recoil on a map frozen by a hit-stop, which also left it drawn beside its real position.

- e9d73b1: A player or an event whose `speed` changes really moves at this speed. Above 5, it stayed limited to the speed it had when it appeared on the map: in MMORPG mode the client and the server did not have the same limit, and the player kept jumping back while it walked.
- 81b8951: Keep the client inventory, equipments, skills and states identical to the server after `removeItem()`, `equip(id, false)`, `forgetSkill()` and `removeState()`. A removal left a hole in the client list, and the next addition replaced another entry. A quantity change of an equipped item now updates the client inventory too.

  Fix a client crash when several states are given to a player in `onConnected`, and synchronize the states defined with a class when they are added.

  Keep the id of a state after a map change or a save, so `removeState("poison")` no longer throws `STATE_NOT_APPLIED` for a state defined as plain data without an `id`, or with a class.

  Stop an item from being equipped twice, which counted its parameters twice: `removeItem()` now unequips an equipped item when the last one is removed, and an equipped item is still marked as equipped after a map change or a load.

- c2e2da3: Load the module `database` in the lobby before `onConnected` in MMORPG mode. `player.addItem("bow")` by id no longer throws `The ID=bow data is not found in the database` nor closes the connection: it now works as in standalone mode. A `database` function is now also called with the lobby room, which has no map data.
- 8db0eaa: A new publication reaches the map rooms where players are. The coordinator notified a room under another name than the one the transport opens, so an active room never received the new version.
- 4867d1c: Movements added to a player by the server (`addMovement`, `dash`, `followPath`, `moveRoutes`…):

  - A player that walks when it is pushed no longer jumps between two positions in MMORPG mode: its client follows the server until the end of the movement (`player.serverMovementActive()`). The directions pressed meanwhile are ignored, and releasing a key no longer cancels the movement. A movement without duration must be removed with `removeMovement()` or `clearMovements()`.
  - `new LinearMove(5, 0, 1000)` and other wrong velocities, directions and speeds throw an error that says what is expected. Before, the position of the player became `NaN` on the server.
  - The default values can be seen: `knockback()` pushes at 200 pixels per second (5 before), `dash()` adds 200 (4 before), `followPath()` and `applyIceMovement()` go at the speed of a walk, `oscillate()` takes 2 seconds (2000 before). The values you give keep their meaning.

- f3c683b: `provideClientModules()` and `provideServerModules()` accept the type of the module that `withTimeManager()` returns, as the guide shows.
- 8ee66b6: RPGJS now uses `@signe/room` 3.4.0, `@signe/sync` 3.2.1 and `@signe/reactive` 3.2.1:

  - `npm audit` no longer reports `zod` and `fflate`: they move to patched versions (`zod` 4, `fflate` 0.8.4).
  - `@Action` and `@Request` accept a Zod 3 or a Zod 4 schema, so a game keeps the version it uses.
  - a `@Request` route matches the whole path: `/status` no longer answers `/status/extra`. A game that relied on the start of the path only must declare the full route.

- 1cdd441: Online, a player teleported while it stands still is shown at its new position at once, not after its next step. The server kept acknowledging the position before the teleport, and on a new map the client ignored the corrections of the server until the first movement.
- 460ce6a: The time manager sends only the time at each new minute of the game. It sent the whole map again, which froze a busy map for an instant every second.
- f07c221: The Time Manager goes on calling `onTimeChange`, `onDayChange` and the lighting and weather hooks when the time is resumed, or its scale changed, while one of these hooks runs. Its timer stayed off until the next change, and it now stops at once when a hook pauses the time.
- Updated dependencies [c02ebb9]
- Updated dependencies [e9d73b1]
- Updated dependencies [81b8951]
- Updated dependencies [bfe6a90]
- Updated dependencies [53bc2bc]
- Updated dependencies [4867d1c]
- Updated dependencies [8ee66b6]
- Updated dependencies [1cdd441]
  - @rpgjs/common@5.5.0
  - @rpgjs/physic@5.2.0

## 5.5.0

### Minor Changes

- 05c32c2: Add two hooks for player actions that could not be heard. `onSkillUse(player, { skillId, skill, targets })` of the player is called once per skill used with success, by the native rule or by a battle system (`registerSkillUseHandler`, or `notifySkillUse` for a use outside `player.useSkill`, such as the skill key, hotbar and action bar of Action Battle), and scripts hear it with the `player.skillUse` signal. `targets` lists the targets the battle system aimed at, also when `useSkill` was called without one. Turn-based and tactical battles resolve skills with their own rules and do not call it. `onControlsChange(engine, { action, keys, previous })` of the client is called when the player changes a control in the options menu.
- bdca211: Add the `diagonalMovement` option of `provideClientGlobalConfig()`: with two direction keys held (or a diagonal of the joystick or the gamepad), the player moves diagonally, at the speed of a straight move, and faces the direction pressed last, so 4-direction spritesheets work unchanged. A move input can now carry a `vector`; the server normalizes it and applies the same move as the client prediction.

  Fix: with two direction keys held on two axes (such as up and left), the player stopped, because the keyboard directive sends no direction for that case. Without the option, the player now moves toward the key pressed last.

  In a world of maps, a diagonal move now crosses the edge it reaches (`player.autoChangeMap` follows the move, not only the facing). A direction key released while Shift is held no longer stays held.

### Patch Changes

- 1f537d7: Modules made with `createModule()` (such as `provideScripts()`) now reach the hooks of the game wherever they sit in `providers`. Given after `provideServerModules()`, they were left out of the lobby, so `player.connect` scripts never ran in MMORPG mode.
- cda16cd: Remove dependencies that games installed without using them. `@rpgjs/vite` no longer depends on `@hono/vite-dev-server`, which nothing imported: a game no longer installs `@hono/node-server`, `minimatch`, `hono`, `wrangler`, `miniflare` and `workerd`, and `npm audit` stops reporting them. `@rpgjs/testing` moves to the development dependencies of `@rpgjs/server`, as only its tests use it.
  A game that uses `@rpgjs/testing` without declaring it must now install it: `npm install --save-dev @rpgjs/testing`.
- Updated dependencies [bdca211]
- Updated dependencies [1f537d7]
  - @rpgjs/common@5.4.0

## 5.4.2

### Patch Changes

- 2cd754e: On a streamed map, the server simulates events according to the interest of players (#517). An event in a chunk that no player retains is paused: its route, its movements and its physics stop, it keeps its state and its hitbox, and it goes on when a player comes near. With 100 wandering events of which 8 are near the player, a step takes about 1.4 ms instead of 10.5 ms.

  **Behavior change:** an event far from every player no longer moves. Set `event.alwaysSimulated = true` for an event that must keep moving everywhere, or `eventSimulation: 'always'` in the options of `provideServerMapStreaming()` (the `streaming` options of `provideTiledMap()` and of the Studio module) to simulate every event as before.

  `MovementManager` has `pause()`, `resume()` and `isPaused()`: the strategies of a paused entity keep their state and are not updated. In a world step, a sleeping entity that did not change is no longer synchronized with the spatial partition and does not start a collision query; its collisions are kept until an entity reaches it, or until it moves or is removed.

- 1135bf1: `ItemObject`, `ItemData` and `ItemHooks` are exported by `@rpgjs/server`, so an item is written as a typed object (data and hooks, no decorator). `ItemData` types the `atk`, `pdef` and `sdef` a weapon or an armor adds while equipped.
- 9d8cbc2: A map room created again from its storage (an evicted Durable Object, a restarted process) rebuilds its map when a player joins, and runs its loop again: it stayed frozen, with events that did not move and no sync, when the client did not ask for the map stream or when a player had already left the new instance (#519)
- caf714d: A map room woken after a restart now rebuilds its map, and so its database, before it restores a player transferred to it. A player owning a skill or an item of the map's database can enter the map again instead of staying on the lobby. A map that is already loaded is not rebuilt when another player arrives.
- b6bfe79: With map streaming, the interest of players in flying projectiles costs less (#520). At every physics step, the position and the chunk of each flying projectile were computed again for every player. They are now computed once per step, and a player whose retained chunks did not change is skipped when no projectile changed chunk. With 100 players who see 55 flying projectiles, the step spends about 0.1 to 0.2 ms on it instead of 1.2 ms. A spawn packet is also filtered for every client from one computation of the chunks of its projectiles.
- 171aecf: Projectile messages follow the sync rate of the map instead of the number of shots (#520). `map.projectiles.emit()` no longer sends a message right away: spawns, impacts, updates and destroys are queued and sent once per sync interval (`throttleSync`, 50 ms by default; every step when the map has no throttle). With 110 shots per second, a map sends about 38 projectile messages per second instead of 193, and half the bytes before compression; most messages now pass the compression threshold.

  - A shot is drawn up to one sync interval later than before.
  - A projectile that stops on its hit sends its impact once, in its destroy entry. The client calls `projectiles.onImpact` from there.
  - A spawn leaves out the values that are the defaults of the client (`delay: 0`, `index: 0`, `count: 1`, a plain linear `trajectory`), and rounds `direction` to 5 decimals and `origin` to 2.

- ec33a62: A character on a route costs less on the server (#516). The movement strategy of `moveRoutes()` was a class declared inside the method: a new class was created at every call, that is at every cycle of an infinite route for every event, and the JavaScript engine could not optimize its `update()`, which runs at every physics step. It is now declared once. With 100 events on `infiniteMoveRoute([Move.tileRandom()])`, a physics step takes about 30 % less time (37 µs per event instead of 53 µs in the bench, half of which is the bench itself).

  The route strategy also stops deleting and creating its clamp at every step, and no longer formats its debug messages when they are not printed.

- 66e6011: Keep `@signe/*` and `rxjs` external in the server build, so that a standalone game shares one copy of the reactive runtime between the client and the server
- 283076c: Hooks fired without being awaited (`onAction`, `onInput`, `onInShape`/`onOutShape`, `onDetectInShape`/`onDetectOutShape`, `onTouch`, `onPlayerTouch`, item, skill, class, gold, hotbar and parameter hooks) no longer stop the server when they throw or reject. The error is logged with the hook name and the player or event id, and the map keeps running. The new `player.runHook()` / `event.runHook()` runs a hook this way.
- 9b587e1: The reactive runtime is updated and shared (#518):

  - `canvasengine` 2.6.0, which is built on `@signe/reactive` 3 (it was on 2.10).
  - `@signe/reactive` 3.2.0, `@signe/sync` 3.2.0, `@signe/room` 3.3.0 and `@signe/di` 3.1.1: `batch()`, faster `load()`, signals that notify without rxjs subjects, less memory per signal, and one sync packet per interval instead of two.
  - `@rpgjs/common` and `@rpgjs/client` no longer bundle `@signe/*` and `rxjs` in their `dist`: they import them, so that an application has one copy shared by RPGJS. The lockfile has a single version of `@signe/reactive`.
  - The Vite plugin dedupes `@signe/reactive` when the application can resolve it from its root.

  canvasengine 2.6.0 still bundles its own copy of `@signe/reactive` 3.2.0, so the client bundle has two copies. They share the dependency tracker and the batch state through the global reactive store, so a `batch()` spans both.

  With `@signe/reactive` 3.2, an effect is run again when one of its dependencies changes while it runs. Three components had an effect that wrote a signal and then depended on what that write read (the typewriter of the dialog box, the position of notifications, the animated HP bar): they ran without end and filled the memory. Their writes are now made in `untracked()`.

  The other component effects that write a signal (menus, shop, title and game over screens, action bar, combat input, Studio shadow and level-up icon, Tiled map) make their write in `untracked()` as well, so that they cannot fall into the same loop.

- ccf59be: With map streaming, the visibility of a sync packet no longer runs a spatial query per client (#515). The players and the events of the map are indexed by chunk once per sync broadcast, and each client reads the index for its retained chunks. Building the sync packets of 80 clients that each see 80 entities takes about 2 ms instead of 21 ms. The visible entities are the same, with one difference: an event without a physics body is now visible when its position is in a retained chunk.
- Updated dependencies [2cd754e]
- Updated dependencies [3d39a17]
- Updated dependencies [9b587e1]
  - @rpgjs/physic@5.1.2
  - @rpgjs/common@5.3.2
  - @rpgjs/testing@5.0.7

## 5.4.1

### Patch Changes

- bf389d4: `map.playVisualEffect(position, effect, options)` takes a `target` (the map pixels the effect aims at: its emitters with `pathSpace: "target"` or `at: "target"` go there), the tuning of the preset (`color`, `intensity`, `sizeScale`, `speedScale`), a `delay` and `sounds` played on its timeline. The projectile looks take a preset of their own: `trailFx` and `impactFx` accept `{ preset, color, ... }` besides a preset name, and `shape: "none"` draws a projectile made only of its particles.
- Updated dependencies [bf389d4]
  - @rpgjs/common@5.3.1
  - @rpgjs/testing@5.0.6

## 5.4.0

### Minor Changes

- 5a21bac: Projectiles can aim at a point or an entity with `target`; an `arc` lands on it and, with `landing: { radius }`, hits what stands there. Types without a registered component are drawn by a standard projectile component whose look (shape or spritesheet, shadow, trail, impact by surface, sound, shake) is declared per type on the client with `projectiles.looks`, so the server only sends the type; `params` can still override single fields of one shot. Impacts carry a `surface` (`target`, `wall` or `ground`), components receive `flightAngle`, and `params.impactDuration` sets how long an impact stays drawn.

  Action Battle weapons whose `action.mode` is `projectile` now turn the basic attack into a shot released at the end of the attack startup, aimed at the soft target found within `action.range`. `action.projectile` accepts `trajectory`, `landing`, `linger`, `pierce`, `wall`, `collide` and `delay`, and an `arc` lands on the target of the action. Action Battle projectiles are stopped by walls and hit non-combat events that declare `onProjectileHit` (a switch, a bush) without damaging them.

  Action Battle no longer ships its own projectile component: its projectiles are drawn by the standard projectile component of `@rpgjs/client`, so `projectile.params` takes the standard look options. Register a component for `action-battle-skill` to keep a custom look.

  A ranged weapon keeps the timing of its own `attackProfile` instead of the melee combo steps, and its soft targeting also aims at scenery that declares `onProjectileHit`. `LPCSpritesheetPreset` gains a `shoot` animation for bows.

  `projectiles.emit()` accepts `delay`, a wind-up in ms before the projectile leaves.

  Fixes enemies driven by a behavior tree or a `simpleBehavior` staying in the alert state after spotting a target, where their attacks were neither shown nor chained. Fixes weapon actions failing after their damage because no skill states could be applied, which left the enemy AI unaware of the hit. The client now predicts the attack lock from the equipped weapon profile, which removes the position corrections after a shot.

- 66d1866: Module hooks `event.onProjectileHit` and `player.onProjectileHit` can reply `"pass"`, `"stick"` or `"stop"` (returned at once, not from a promise) to decide what the projectile does; the first module that replies wins and the event's own `onProjectileHit` has the last word.

  Scripts: `event.projectileHit` and `player.projectileHit` take the same replies. Only a listener that answers at once can reply: it reads the payload and the handles and calls only the methods that read, now marked `sync` in the API description (`getVariable`, `hasItem`, `getEvent`...). A listener that waits still runs as an observer. Script core: `SignalDesc.reply`, `MethodDesc.sync`, `SignalRegistry.emitSync`, `Program.runSync` and `ScriptService.emitSync`; a binding declares `reply: true` for a hook that asks before acting.

- c7cde92: The `onDestroy` hook of the projectiles receives `x`, `y` (where the projectile ended: the impact, where it landed, or the end of its range) and `surface` (`target`, `wall` or `ground`).

  Scripts: `projectile.end` gives that point instead of the origin of the projectile, which it gave for a bomb that landed or a shot that reached its range, and adds `surface`. `$map.launchProjectile` takes `arc` (lob it onto `toward`), `landingRadius` (hit what stands where it lands) and `delay` (a wind-up in ms).

- 98d480d: Scripts can react to kinds of things, marked by tags, rather than to names. An event has `tags` (`event.tags`, empty by default), taken from the `tags` of its definition (`createDynamicEvent({ event: { name, tags } })`) or of `@EventData({ tags })`. The signals about a thing of the game give its tags as a list, empty when it has none: `event.action` and `event.touch` give `event.tags`, `player.joinMap`, `player.leaveMap`, `player.joinRoom` and `player.leaveRoom` give `mapTags` (the `tags` of the map data), the item signals give `itemTags` and `player.skillChange` gives `skillTags` (the `tags` of the record in the database). Filter with `where: { "event.tags": { has: "help" } }`; the descriptions of the signals name the new fields. A Studio game gives an event the tags of its Studio event (a new optional `tags` field) and a map the tags of its Studio map.
- f2a2530: `registerSkillUseHandler(handler)` lets a battle system run `player.useSkill`. Action Battle uses it: on a map where it is enabled, `player.useSkill(id, target?)` runs a skill that has an `action` with the battle rules (projectile, damage formula, factions, states, SP cost, cooldown, soft targeting without a target). Hotbar skills, server code and scripts now hit the same way.

  Scripts: `$player.useSkill(skillId, { target? })` uses a skill (target: id of an event or a player of the map) and gives `false` when it cannot be used now. The `damage` of `$map.launchProjectile` is now really removed from what the projectile hits (it was only stored in the payload); it is fixed damage, without the battle rules. The script docs no longer say `projectile` can be a Studio projectile record: it is the type the clients draw.

- a8ea400: `map.playVisualEffect(position, effect, options?)` plays a one-shot particle effect for the players of the map: a built-in preset by name, or a resolved particle preset (the payload of a Studio Visual Effect) with `options.preset`. The client registers the `rpg:visual-effect` component animation (the CanvasEngine `Fx` preset) by default.

  Scripts: `$map.playVisualEffect({ effect, at, preset?, duration?, scale? })`, and `$map.launchProjectile` takes `owner: "player"` so the player of the script launches the projectile: it flies through them, and `projectile.end` and `event.projectileHit` fire for them.

### Patch Changes

- f0ee243: Damage formulas no longer turn HP into `NaN`: a parameter that is not set (such as an `ATK` lost by `changeMap()`) counts as 0, the default skill formula takes a skill without `power` or `coefficient`, and a custom formula that gives no number deals no damage and logs a warning.
- 561e68c: The published type declarations resolve under `moduleResolution: "node16"` and `"nodenext"`. Their relative imports now name the file (`./core/math/Vector2.js` instead of `./core/math/Vector2`), as TypeScript requires for the declarations of a `"type": "module"` package. Before, a project compiled with `tsc` in that mode (a standalone Node server, for example) lost the names re-exported with `export *` (such as `clamp` from `@rpgjs/physic` or `RpgPlayer` from `@rpgjs/server`) and got `any` for the others. Projects that resolve with `"bundler"` (Vite) see no change. `rpgjsModuleViteConfig` from `@rpgjs/vite` applies the same fix to the modules it builds.
- e05bfa1: Hotbar: an item received after the hotbar was seeded takes the first free accessible slot (`player.configureHotbar({ autoAssignItems: false })` turns it off).
- 4a3affe: A state of the database given as plain data (a Studio record, `{ name, effects, _type: "state" }`) can be added, found and removed: `player.addState("poison")` failed with `stateClass is not a constructor`. The state is a copy of the record, with its id.
- e3bbe79: Projectiles: the hooks of a projectile launched by an event (`onHit`, `onEnd`, `onLand`, `canHit`, `onProjectileHit`, `projectiles.onImpact`) receive that event as `owner`, typed `ProjectileOwner`.
- 5f6665a: `player.useSkill` refuses a silenced player (`CAN_NOT_SKILL`) before any skill use handler runs, and a skill given as a class or an object reaches the handlers by its id. With Action Battle, a target given to `useSkill` must be allowed by the action and within its reach, and the player turns toward the target only once the skill is used. A ranged weapon releases no projectile when the player is defeated, changes map or cancels the attack during the startup. The client weapon profile is kept per connection. Projectile targets are synchronized after a hit only when a hook ran.
- Updated dependencies [561e68c]
- Updated dependencies [a8ea400]
  - @rpgjs/common@5.3.0
  - @rpgjs/physic@5.1.1
  - @rpgjs/testing@5.0.5

## 5.3.0

### Minor Changes

- 7125c23: Add emotion bubbles: `player.showEmotionBubble("like")` (also on events) shows an icon above the character that follows it, with a bounce pop-in and pop-out. The icon sheet is sent as animation params and defaults to a sheet bundled with the client.
- f217a6e: Draw the picture of a map in a custom gameplay room. `@RpgRoom({ map: (params) => mapId })` makes the room serve the visual stream of that map (terrain and static decor, without events, players, hitboxes, or physics), which the scene renders with `<MapView />` or `engine.openMapView()`. In MMORPG mode the room asks the map room for its compiled stream through the new `GET /map/view` route; in standalone mode the client loads the map itself. The Studio map renderer gets a `viewOnly` mode that leaves the map scene untouched.
- e46ac2d: New module hooks, called in addition to the hooks of the items and without changing their behavior: `player.onItemAdd`, `onItemRemove`, `onItemUse`, `onItemEquip` (`player`, `{ itemId, quantity }`, plus `equipped` for `onItemEquip`) and `player.onGoldChange` (`player`, `{ gold, delta }`, also called by `buyItem()` and `sellItem()`), and `map.onTick` (`map`, `{ deltaMs, tick }`), called after each server tick of a map that has players.
- 5e1b68c: Add generic projectile trajectories and behaviors. `trajectory.type` now accepts `arc` (a lob with a height) and `return` (out and back to the launcher), and `defineTrajectory()` registers custom paths shared by the server simulation and the client renderer. Projectiles can fly through targets (`pierce`), bounce, return or stick on walls (`wall`), collide only with walls or nothing (`collide`), and stay visible where they end (`linger`), with per-projectile `onHit`, `onWall`, `onLand` and `onEnd` hooks. Components receive `z` and `phase`. Any event can react to a hit with `onProjectileHit` and reply `stop`, `pass` or `stick`; players and modules get the same hook. Projectiles fly over loot pickups.

  Fixes a physics raycast that returned `NaN` points for rays parallel to a box edge.

- 11bb345: Map events can be suspended and restored: `map.suspendEvents(filter?)` hides the events of a map (no sprite, no hitbox, no touch or action, no route) and keeps them, `map.resumeEvents(filter?)` puts them back where they were with their state (position, graphics, variables, self switches). Also `map.suspendEvent(id)`, `map.resumeEvent(id)`, `map.isEventSuspended(id)`, `map.getSuspendedEvents()` and, on an event, `event.suspend()`, `event.resume()` and `event.suspended`. A scenario event is suspended for its owner only, as only its owner sees it.
- d6040a3: Add world loot. `event.dropLoot()` and `map.dropLoot()` pop gold (split into coins) and items as pickups that arc out, bounce, and are collected by magnet, by touch or with the action key. Options cover owned loot (scenario events), magnet radius per player, lifetime, `canCollect` and `onCollect`. Items can declare a `loot` config (`visual`, `color`, `sound`, `rarity`, `use`), and the `loot` client hook registers custom pickup components, default sounds and a collect text.

  Action Battle enemies pop their rewards as loot with `rewards.drop`, after the impact freeze. `defineActionBattleEnemy()` now accepts `graphic` and declarative `stats`, applied by `createActionEnemy()`.

### Patch Changes

- 2c342f6: Fix `player.changeRoom()` into a custom gameplay room (`RpgGameplayRoom`) in MMORPG mode for a player who has items, equipment, skills, states or a class: the room now loads the module `database` before it restores the player, instead of failing with `The ID=... data is not found in the database`. A `database` function receives the gameplay room as well as maps; the Studio database loader reads the project database from its data provider there.
- 4dd0a89: `player.useItem()` now applies `hpValue` and `mpValue` of the item: `hpValue` is added to `hp` and `mpValue` to `sp`, limited to the maximum (and `sp` never goes under `0`). The effect runs before `onUse` and is skipped when the `hitRate` roll fails. A class-based item that already adds `hpValue` in `onUse` must drop that line, or it heals twice. Adds `player.applyEffect(item)`.
- Updated dependencies [10e24d8]
- Updated dependencies [7125c23]
- Updated dependencies [f217a6e]
- Updated dependencies [5e1b68c]
- Updated dependencies [d6040a3]
  - @rpgjs/testing@5.0.4
  - @rpgjs/common@5.2.0
  - @rpgjs/physic@5.1.0

## 5.2.0

### Minor Changes

- f0c26af: A game or a Studio plugin can add entries with a data panel to the main menu: `player.callMainMenu({ entries: [{ id: "quests", label: "Quests", panel: { list: [...] } }], onEntryAction })`. The entries come after the built-in ones by default (`before`, `after` or `index` on an entry put it elsewhere), a built-in id cannot be redefined, and `entries` can be a function read again at each refresh so the panel follows the state of the player. A panel is plain data (rows with a title, subtitle, text, badge, progress bar and actions) that the built-in menu draws in the right column with the pointer, the keyboard and the gamepad. The actions are validated by the server against what the panel offers before `onEntryAction` runs; an entry without a panel calls `onEntryAction` with the action `open`. New types `MenuCustomEntry`, `MenuPanel`, `MenuPanelItem`, `MenuPanelAction` and `MenuEntryActionContext`.
- 50ffe5a: A versioned publication can carry the plugins of the project: `prepareRpgPublication(bucket, { shared: { config, database, plugins } })`. A room receives them with its map, in the `plugins` field of the map payload (accepted by the map update schema), so a module can read them in `map.onBeforeUpdate` and the scripts of a version change together with its maps, in every room that applies it, without restarting the server. A change of the plugins alone changes the shared part of the version, so the rooms apply it. A map still cannot store `plugins` itself, and a version without plugins keeps its previous hash.
- 374516d: Scripts open the GUIs of the client: `$player.openGui(id, data?, { blockPlayerInput? })`, `$player.updateGui(id, data)` and `$player.closeGui(id, data?)`, named after `player.gui(id).open/update` and `player.removeGui` of RPGJS. A GUI of the game (`rpg-…`) is refused. The new signal `gui.action` carries what a component sends (`gui`, `event`, `data`). It comes from a new server hook, `player.onGuiInteraction(player, { guiId, name, data })`, called for every GUI interaction.

### Patch Changes

- 3c819b4: The enemies of `@rpgjs/action-battle` stand still while their map is paused with `map.setAutoTick(false)`: their AI has its own timer, so it went on fighting. `RpgMap.isAutoTickEnabled()` tells whether the map runs its loop.
- 90d44b6: A map room has the default damage formulas from its construction, not only after a `/map/update` request. A room restored from storage (a `wrangler dev` reload, a room eviction) never received that request, so `damageFormulas` stayed empty and any hit on a player threw `Physic Formulas not exists`. The formulas published with a map still override the defaults.
- f15d95a: The `engine.onStart` hook of the server modules is now called when the server of a room starts, with the engine, once the providers are injected and before the room starts. It was documented but never dispatched, so the modules that rely on it (such as the installation of the plugins of a Studio project by `provideStudioGame({ scripts })`) did nothing. The hook is awaited, and a hook that throws is logged without stopping the server.
- aa0fa28: Order the collisions of a step much faster, with the same order. The world sorted its collisions on every resolver pass by building the pair key again for each comparison and comparing with `localeCompare`; with about 30 players overlapping on a map it was more than 40 % of the CPU time of a server. The key is now built once per sort, and the ids made of ASCII letters, digits and `-` (those of RPGJS) are compared with plain string comparisons that give the order of the root collation (letters without their case, then lowercase before uppercase). Any other key goes through a shared `Intl.Collator`, and the plain comparison is only used after a check, once, that it matches the collation of the runtime. The order of the collisions, and so the simulation, is unchanged.
- f63bddb: The Node transport no longer logs the values of the WebSocket query. The query carries application bearer tokens, the `transferToken` of a map change and the private session key (`_pk`) of the connection, and the `Room: …, Query params:` line wrote them in plain text at every join, reconnection and map transfer. It now logs only the names of the parameters.
- 88fd2e7: Players of connections that were open when a Node.js server stopped (a deploy, a crash, a restart) are no longer restored for ever. Their session stayed marked as connected in the room storage, so it never got a `disconnectedAt` and the garbage collector of sessions never expired it: each restart added more players to the map, each with a physics body that was sent to every client, and the tick of the map slowed down. When a room starts from its storage, the Node transport now marks those sessions as disconnected as of now, so that they follow the usual rule: the player can reconnect within the reconnect window and is the same player, and after it the session and the player are removed, even if nobody connects in the meantime. A player that has no session at all is discarded when the room is restored, before it takes part in the physics or in the first synchronization.
- 3dba915: The collisions of a Studio map can follow its placed elements while it runs. `@rpgjs/common` gets `map.replaceStaticHitboxes(match, hitboxes)`, which replaces the static hitboxes whose id matches, whether they came with the map data or from a streamed chunk. `@rpgjs/studio` gets `rebuildElementCollisions({ low })` in the context of a map extension, which rebuilds the hitboxes of the placed elements on the client map and tells the server, and `createStudioElementCollisionsServer({ authorize })` (from `@rpgjs/studio/server`), the server module that applies it for the players it allows, on a standalone or an online (MMORPG) server.
- Updated dependencies [aa0fa28]
- Updated dependencies [3dba915]
  - @rpgjs/physic@5.0.4
  - @rpgjs/common@5.1.1
  - @rpgjs/testing@5.0.3

## 5.1.1

### Patch Changes

- cd51839: Update CanvasEngine to 2.4.1.
- 2fbd534: Route the remaining player-facing texts through the i18n service: stat labels and close buttons of the menu, the action-battle menu button, level-up, skill and reward notifications, and item error notifications. The server now ships default `en`/`fr` messages (`rpg.notification.*`, `rpg.error.*`) that games can override with `provideI18n()`.
- dcd5a2d: Fix: a player who has just joined a map no longer triggers `onTouch` / `onPlayerTouch` of the events under or placed on the arrival point, so paired doors no longer bounce the player back (#400). The contact stays silent until the player leaves the event (or sends an input, or the 1 s arrival window ends) and fires again on the next contact.
- Updated dependencies [cd51839]
  - @rpgjs/testing@5.0.2

## 5.1.0

### Minor Changes

- fcf625e: Weather supports every CanvasEngine effect and preset, and custom weather components.

  - `WeatherState.preset` is forwarded to CanvasEngine's `<Weather>`, `effect` is optional when a preset gives it, and every param is forwarded as it is. `map.setWeather()` and `patchWeather()` accept a preset without an effect, and a patch with a new preset or effect replaces the previous one.
  - `WeatherEffect` accepts the CanvasEngine effects (`rays`, `embers`, `ash`, `leaves`, `petals`, `fireflies`, `spores`, `sand`) and custom ids; `WeatherParams` is open. `@rpgjs/common` exports the catalog (`WEATHER_EFFECTS`, `WEATHER_PRESET_EFFECTS`, `WEATHER_PRESET_NAMES`, `getWeatherPresetEffect()`, `resolveWeatherEffect()`) without importing the renderer.
  - New `weathers: [{ id, component }]` client module option: when `effect` is a registered id, the scene renders that component in the weather layer, and a registered id replaces a built-in effect of the same name. An unknown effect or preset is reported once and renders nothing.

### Patch Changes

- 3d240d7: Add a day night cycle based on the `DayNightCycle` preset of CanvasEngine. Maps enable it with `lighting.dayNight`, and light spots get `halo` and `schedule` (hours they are on). With the Time Manager, `lighting: { dayNight: true }` drives the scene from the synchronized server hour; `state.hourFloat` and `state.phase` expose the hour with decimals and the phase of the day.

  Time Manager fixes: the lighting phases are now merged into the lighting of the map instead of replacing it (light spots were lost), and the client projects the time from the clock of the server so a client clock that is off no longer shifts the displayed hour.

  The Time Manager lighting accepts per map overrides (`lighting.maps`, `false` to leave a map untouched) and a map can opt out with `lighting.dayNight.enabled: false`. A new `onPhaseChange` hook fires with `onLightingPhaseChange`, the client warns when the server drives the cycle with the Time Manager and the client module is missing, and the docs state the unit of `scale` (game minutes per real minute).

- 9f92e2d: Fix the walk / stand flicker of a character that is not really moving (an NPC pushing against an obstacle): the movement animation now follows a movement only once it lasts 120 ms.
- 8abce20: An event set to `through` and placed on a collision (a seller behind a counter) stays where it was placed and no longer jumps. The collision filter only let `through` events cross other characters: walls and map hitboxes still pushed the event out (5 px at a time) before its position was put back, at every physics step. A `through` event now ignores them too (players are unchanged), and the Studio init applies `through` before it teleports the event to its position.
- 6a924a3: Add a shared `withTimeManager()` module that synchronizes authoritative map time snapshots, exposes server and client time managers, supports calendars and pause/scale controls, and can optionally drive map lighting and weighted weather ambiences without adding new public methods to `RpgMap`.

  The time manager now also exposes map-aware environment hooks for plugin-level rules and event-level reactions when time, day, lighting phase, or weather ambience changes.

- acf93b3: With Action Battle, the action key talks to an NPC (or uses a chest) instead of attacking. Events with an `onAction` hook are now synchronized as `interactive` (enemies with a `BattleAi` are not), `map.getInteractableObjectIds()` lists what is in front of a character, and the `onInput` hooks receive the action with `interactedWithEvent` when an interactive event handled it. The client no longer plays its predicted attack when it faces an interactive event.
- 9f92e2d: Studio events with a generated character: the hitbox saved in the map (in pixels of the source image) now follows the scale the character is displayed at, instead of staying as big as its cell.

  Studio random movement waits for the frequency of the event between two moves, at map load as well as after an interaction: the `frequencyRatio: 1` override is removed, and `replayRoutes()` keeps the options (`onStuck`, `frequencyRatio`) of the infinite route it replays. The event now starts its route from its final position, after the teleport of its initialization.

- Updated dependencies [3d240d7]
- Updated dependencies [9f92e2d]
- Updated dependencies [8abce20]
- Updated dependencies [6a924a3]
- Updated dependencies [acf93b3]
- Updated dependencies [7b2e8d6]
- Updated dependencies [831d23a]
- Updated dependencies [fcf625e]
  - @rpgjs/common@5.1.0
  - @rpgjs/testing@5.0.1

## 5.0.0

### Minor Changes

- decf73e: Add a server-authoritative Actor selection API, runtime Actor switching that preserves acquired progression, a responsive cinematic CanvasEngine character selector, resolved Actor and Class object inputs, class skill progression for CMS-backed data, RPGJS Studio new-game Actor selection settings, character-select/change-class event blocks, and a native query-area block with per-target child execution.
- b74236b: Add server-authoritative custom gameplay rooms with registered room paths,
  session-preserving player transfers, synchronized client room state, and
  CanvasEngine scene adapters that run independently of maps and map physics.
  Room providers also accept concrete `RpgGameplayRoom` subclasses with their
  typed constructor context, so strict TypeScript applications can register them.
  Returning from a custom room now waits for a fresh map-stream packet before
  remounting the map component and keeps the room scene visible until that data
  is ready. Map components are also gated on non-null render data, preventing
  stale or incomplete values from reaching CanvasEngine presets.
- 041d5ee: Add a persistent server-authoritative, type-extensible hotbar for skills, items, and custom gameplay entries. The hotbar now supports a dynamic 1–10 slot capacity, retained locked-slot assignments, unlock hints, a persistent active slot, automatic refresh after level/class/inventory/map changes, direct keyboard shortcuts, a radial gamepad selector, LT/RT slot cycling with X activation, mobile centering, cooldown/cost/quantity presentation, and serialized `instant`, `select`, or `target` activation handlers.

  Replace Action Battle's dedicated `ui.actionBar` and component with the generic `ui.hotbar`. Action Battle skills enrich generic entries with targeting, cooldown, projectile, sound, animation, and visual metadata while their authoritative execution continues through native skill and item hooks. This is an intentional breaking configuration and export cleanup.

  Keep direct 1–0 Zelda-style menu assignment, display unavailable slots with their unlock condition in the root-level assignment picker, execute Studio skill workflows through the native `onUse` hook, make instant skills soft-target without a confirmation step, preserve skill impact media through AI damage feedback, and add translated Studio presentation fields, visual area targeting, phase-specific CanvasEngine cast/trail/impact presets, a default projectile renderer compatible with Studio skill records, and robust object-signal hydration for class and hotbar sync payloads. Upgrade to `@signe/sync` 3.1.1 so object-signal hydration uses the upstream fix without a local package patch.

  Expose a complete set of `--rpg-hotbar-*` CSS variables, bridge them through
  `@rpgjs/ui-css`, document the public client and server APIs with generated
  JSDoc references, and add a farm-themed playground showing mixed item and skill
  slots, menu assignment, and the persistent hotbar show/hide lifecycle.

- f624302: Add a pre-connection MMORPG account GUI, deferred client connections, rich
  server authentication results, and player-aware authentication lifecycle hooks.
  Registration uses distinct username and email fields with password confirmation,
  and restored sessions no longer flash the account GUI before the title screen.
  Add branded account screens with configurable imagery, music and UI sounds,
  reusable form feedback primitives, and optional password recovery/reset adapters.
- c849207: Add a post-acceptance player lifecycle context and a connection-scoped Studio MMORPG startup resolver with discriminated title/direct flows, single evaluation, URL project loading, and authoritative project/map validation.
- 83fc2b7: Add production Signe room adapters for persistent Node servers and Cloudflare Durable Objects, plus remote Vite map publication for trusted editor workflows with transient-only retries. Resolve local TMX files and their external tilesets when publishing maps, recreate configured events safely during live map updates, and restore player and event graphics after clients reload the Tiled scene.

  Add provider-neutral authoritative map streaming with progressive render/physics chunks, client prediction barriers, and spatial interest management for players, NPCs, events, and projectiles. Keep complete Tiled TMX/TSX sources server-side in MMORPG mode while sharing the same game module between Node.js, local Wrangler, and Cloudflare Durable Object hosts.

  Use the physics broad-phase index when resolving synchronized entities in each player's retained chunks, avoiding full-room player and event scans on every sync packet.

  Assign Tiled collision geometry to every streamed chunk it intersects, and preserve the generated client reference for action, dash, pointer, and interaction APIs with a dedicated interactions guide.

  Preserve initial room synchronization on older local Workerd runtimes that expose an accepted Durable Object WebSocket with a transient `CONNECTING` ready state.

  Prevent CanvasEngine rain layers from retaining tick subscriptions when an asynchronous mount overlaps destruction or another mount.

  Keep component-ready standalone Studio maps intact when sharing the in-memory server, and select the Cloudflare publisher independently from the generic MMORPG entry so local Node.js development does not require a Worker secret.

  Add Studio v2 authoritative map preparation and progressive chunk streaming, including server physics, nearby rendering data, and provider-neutral entity synchronization. Trusted Vite publishers can now resolve a complete Studio payload before sending it to Node or Cloudflare map rooms, while raw Studio map structure, events, database records, and global collision data stay server-side.

  Make initial map streaming explicit and hibernation-safe: clients request a fresh manifest after joining, trusted map updates are durably stored before acknowledgement, and recreated Durable Object room instances rebuild their transient streaming runtime. Stream Studio terrain control masks per chunk so transition rendering and prediction physics work without disclosing the complete map, and reset spatial visibility on reconnect so existing clients receive newly joined players.

  Preserve custom streaming providers when Studio's built-in streaming is disabled, refresh cached client controllers after Durable Object hibernation, and key terrain-control buffers by their complete streamed region content to prevent stale masks.

  Suppress projectile lifecycle packets that fall outside a player's disclosed interest window, clear client prediction barriers after the final streamed chunk is evicted, and coalesce concurrent requests for the same map stream. Exercise these paths with server, client, and real Workerd WebSocket tests, and run the Cloudflare MMORPG and Studio runtime suites in CI.

  Avoid dereferencing an empty Studio weather state while switching maps.

  Publish authenticated world topology updates to every map room, persist them across Durable Object hibernation, and refresh automatic world-map transitions without restarting the MMORPG server.

  Document the Durable Object room model, map-and-world publication flow, hibernation recovery, production deployment, and common Cloudflare diagnostics.

  Correct the documented default runtime to standalone RPG and add a beginner deployment path that takes the v5 starter through explicit MMORPG development, private map bundling, authenticated map publication, a persistent Node Docker deployment, or a Cloudflare Durable Object deployment. Include an executable production map publisher in the Cloudflare sample and make the production pages discoverable from both documentation navigations.

  Declare the RPGJS Durable Object binding explicitly in Wrangler staging and production environments so isolated deployments keep their room namespace.

  Cover the previous Studio scene before unmounting it during World transfers, preserve recent directional movement into the destination room, then reveal the new map through a full-screen dark transition with a centered, delayed localized loader and a bounded asset wait so stale or white frames cannot flash while fast local transitions stay unobtrusive.

- ef47908: Add opt-in Cloudflare project publication with content-addressed private R2
  artifacts, transactional revision activation, lazy map hydration, active-room
  notifications and durable propagation retries. Preserve legacy publication for
  unclaimed maps and store compact references instead of full sources in rooms.
- 0512640: Add reusable typed input and textarea controls for standalone forms and dialog boxes, with shared server-side validation and an RPGJS Studio block that stores the submitted value.

### Patch Changes

- 37a4fb0: Call the documented server `onStep` hook after each queued map tick with typed
  duration, backlog, fixed-step, and pending-input metrics.
- 8ef3f4a: Add type-aware Studio item fields and lifecycle workflows. Regular items expose
  consumable use hooks, while weapons and armors expose equipment modifiers and
  the native equip hook. Regular items can also display a configured spritesheet
  animation, play a personal sound, and display a built-in particle effect after
  successful use. The editor groups Item fields into dedicated layouts. Because
  the Item schema is conditional, it resolves the selected Item, Weapon, or Armor
  branch before distributing fields across editor tabs, avoiding duplicate
  generic property sections. Online Studio games refresh database records when a
  player joins a map, and item use resolves lifecycle hooks from the current map
  database so a removed use animation no longer survives in an inventory
  snapshot.

  Clarify the built-in hotbar model: it accepts learned skills and usable regular
  items, while weapons and armors remain browseable in Items and are managed from
  Equip. Studio now labels these choices as usable items, filters starting
  equipment selectors by slot type, and ignores invalid saved equipment without
  adding it to the player's inventory.

  The Studio Item editor now derives its tabs from the selected item type.
  Regular items expose Usage and Presentation, while weapons and armors expose
  Equipment, so conditional schemas no longer leave empty tabs visible.
  Custom fields now leave their schema description to the shared CMS field
  wrapper, preventing duplicate help text, and Item and Skill lifecycle actions
  are consistently presented as triggers in the editor.

  Creating a trigger now persists its parent Item or Skill first, keeps the
  editor on the newly created record, and immediately saves the trigger
  attachment. Failed attachments restore the previous form state instead of
  leaving an untracked trigger.

  The Studio Skill editor now presents its schema layouts as translated tabs,
  matching the Item editor while keeping Action Battle and its triggers together.
  Area size, presets, and individual area-mask edits now notify the Skill form,
  so the updated targeting area is saved and restored after reloading the editor.
  Translated Skill and Item media fields now render the same native media preview
  as icon fields, including image, spritesheet, and audio previews.
  The Studio sidebar now uses a supported panel icon for the GUI editor entry.

- b6ab003: Establish `defineModule()` as the canonical runtime module authoring API, export it from the client and server packages, keep `createModule()` for advanced provider composition, and align runtime-specific module installation documentation and examples.
- 973878b: Update CanvasEngine to 2.3.0. The 2.3 compiler no longer injects `computed`, `h`, `cond` and `loop` into every component, so components now import the helpers their script uses. `rpgjs()` declares its `Plugin[]` return type.
- 1cae469: Update CanvasEngine to 2.4.0. Templates now read computed signals explicitly (`position().x` in the HP bar, light halo and dynamic bar components) and the action-battle projectile trail passes `loop={true}` to its `Fx`.
- ccb9495: Fix TypeScript declaration errors across the package build, align multi-target declaration exports, complete movement API overloads, and make package and root builds fail when declaration generation reports a type error.
- e7d8d13: Hydrate Studio event hitboxes from the API initially, apply synchronized hitbox object payloads to client physics bodies, publish runtime Studio hitbox changes through the synced event collection instead of a separate setHitbox websocket path, and keep standalone map transfers on the restored room so transferred player positions and hitboxes are preserved in sample-dev.
- 777541a: Clarify the beginner MMORPG documentation for authenticated player ids, persistent save storage, HTTP-backed strategies, and explicit save loading after reconnecting.
- 94cbdac: Move equipment details into a compact inspector beside the list, add a Status menu entry returning to the hero overview, and extend local key preferences to Action and Back with immediate menu/game updates and preserved action payloads.
- c69f516: Add `map.findSpawnPosition()` (#367): a deterministic search for the closest collision-free position of a character hitbox near a preferred point. It honors map bounds, map hitboxes and their `z` range, static shapes and blocking events, requires room to move by default, and returns `null` instead of placing a character inside a collider.
- 48fcd25: Make local Tiled map fixtures resolve consistently regardless of the test runner working directory.
- e892732: Keep the camera attached when MMORPG streaming refreshes Tiled layers and synchronize instant following with the rendered character position so the viewport cannot trail by one frame. Stabilize predicted movement by publishing finalized input batches only after their client physics step, applying every input from the same client tick in one authoritative server step, capturing the matching acknowledged position, ignoring delayed acknowledgements whose prediction history expired, routing local-player snapshots through prediction instead of applying them directly, and sharing the same movement idle window on both peers.
- 00ac672: Prevent npm releases from containing unresolved `workspace:` dependency protocols, and publish release candidates directly under the npm `latest` tag.
- dc6aed5: Initialize recursively nested RPGJS provider lists in client and server setup so
  sample and consumer configurations register every provider at runtime.
- 0909491: Preserve weather WebSocket payloads through server reconciliation and render
  them as authoritative so runtime updates and `clearWeather()` replace weather
  initially configured in Studio map data.
- 50611c7: Keep combat recoil authoritative across RPG and MMORPG runtimes. Prevent velocity accumulation, premature cancellation by idle or locked input, and replay of pre-impact positions. Synchronize the transient recoil phase, smooth its presentation, and release completed attack locks without restarting locomotion during an impact.
- 995277f: Upgrade the RPGJS workspace and published package compatibility ranges to
  CanvasEngine 2.1, including its compiler, presets, testing, and Tiled
  integrations. Keep PixiJS on the CanvasEngine-supported 8.19 line and verify the
  existing client, server, sample, and playground builds against the new runtime.
- 94cbdac: Repair Studio hero initialization when a class skill is already learned, prefer canonical media references, and guard missing spritesheet identifiers. Refine the integrated status, inventory, equipment, skills, save and shop interfaces with theme-driven layouts, localized empty/unavailable states, safe icon fallbacks and window-local close buttons. Make the mobile hotbar scrollable instead of clipping its slots.
- 7846969: Tighten public map API types: `map.processInput()` returns `RpgMovementInput[]`, `map.setSync()` takes a typed `RpgMapSyncSchema` (`$initial`, `$syncWithClient`, `$permanent`), and `addInDatabase()` / `showComponentAnimation()` accept `unknown` payloads instead of `any`. `pnpm test:types` now really type-checks the public API type tests.
- 6b8d872: Preserve switched actors, chosen classes and progression when restoring Studio players. Persist parameter curve bounds and Studio initialization state, rebuild derived parameters instead of loading over their runtime signal, restore actor presentation without granting starting inventory again, and normalize Studio media and hitbox records for character selection. Apply combat animation bindings in changeActor.
- 15ae51e: Publish release candidates under the npm `latest` tag so fresh RPGJS projects install the current release.
- 98a30f0: Publish release candidates under npm's `latest` tag while retaining the repository's prerelease mode.
- 335b768: Preserve trusted Studio databases through map update validation and durable room
  restoration so player inventory and equipment initialization do not require an
  HTTP database fallback.
- e0bba29: Fix Studio world-map transitions and preserve the reactive HUD state during
  map transfers.

  - Normalize scaled Studio world coordinates to integer pixels and resolve
    automatic transitions from exact directional neighbors.
  - Keep explicit border-entry coordinates through map-room transfers instead of
    falling back to the destination map's `start` position.
  - Restore Studio's generated class from every destination map database so a
    standalone session transfer keeps the player snapshot, including HP and SP,
    while deferring a runtime class until the destination database has loaded.
  - Apply synchronized player parameters through their signal and keep the Studio
    HUD mounted so the avatar, HP, and SP remain reactive across map changes.

- 85aea0c: Restore authoritative player onMove hooks and dispatch onDisconnected from lobby, map, and gameplay rooms. Do not report successful room transfers as disconnections or dispatch duplicate disconnection hooks for the same connection.
- f6aa046: Align player, event, and map hooks with their runtime arguments, add the missing player load/save hooks, and expose stricter types for snapshots, save/load results, variables, GUI results, skills, states, classes, combat, and custom server events. Preserve public `@rpgjs/*` imports in generated declarations.
- 14f7cf9: Update `@signe/room` to 3.2.1, which types node connection state like a party connection and includes Cloudflare WebSocket hibernation support from 3.2.0.
- fc86ec2: Split large server modules into focused files. The map room now delegates to map types, input processing (`MapInputProcessor`), update request helpers, event definition helpers, weather/lighting interpolation and touch collision tracking (`MapTouchCollisions`). Player snapshot helpers move to `Player/snapshot`. Public exports and behavior are unchanged.
- 66c0d77: Add game-catalogue language selection with browser negotiation, project-scoped persistence, reactive client labels and validated per-player connection/action synchronization. Preserve the current language when loading saves.

  Stabilize dialogue heights across desktop, portrait and landscape layouts. Measure rich-text pagination against available space, retain reading progress on resize, reserve scrollable choice/input space and add a touch-friendly continuation triangle with reduced-motion support.

- e5ad24a: Establish the stable RPGJS-owned boundary for reactive gameplay properties,
  dependency-injection providers, Node room storage, and Cloudflare room hosting.
  Remove accidental Signe re-exports from the client and server roots, keep
  direct Signe imports as an explicitly advanced plugin path, and protect every
  published TypeScript entry with declaration reachability snapshots in CI.
  Keep provider creation strategies mutually exclusive, support asynchronous
  provider factories, and preserve strict member checking on the server engine.
  Enforce these public contracts in CI, test the RPGJS-owned Node storage
  lifecycle, and document complete stable migration examples.
- a7f44ba: Fix `onInShape` / `onOutShape` never firing for static shapes created with `map.createShape()`: shapes have no owner and no `z`, so the height filter for touch collisions discarded them before the shape hooks ran.
- 8ef3f4a: Allow hotbars to filter entry types dynamically, let Action Battle resolve
  visibility per player, apply RPGJS Studio project hotbar settings, expose a
  Studio event block for displaying or hiding the Hotbar, and honor the Studio
  Title Screen, HUD, and Main Menu bindings. The main menu now hides disallowed
  item or skill assignment actions, displays the item slot picker correctly, and
  clears the native assignment when the last consumable is used.
- be412cf: Let Studio event-touch pressure plates overlap pushed events without physical separation, wait until ground sensors are mostly covered before firing, clean up touch tracking when collisions exit after z changes, and clamp route overshoot frames that could make pushed events jitter.
- 114469c: Type connection state as deeply immutable data with the new `RpgConnectionState<TState>` type, used by `RpgRoomConnection` and `RpgHostedRoomConnection`. Node rooms from `@signe/room` are now assignable to `RpgHostedRoom` without casts (requires `@signe/room` 3.2.1).
- Updated dependencies [decf73e]
- Updated dependencies [b74236b]
- Updated dependencies [b6ab003]
- Updated dependencies [973878b]
- Updated dependencies [1cae469]
- Updated dependencies [ccb9495]
- Updated dependencies [e7d8d13]
- Updated dependencies [c69f516]
- Updated dependencies [e892732]
- Updated dependencies [00ac672]
- Updated dependencies [50611c7]
- Updated dependencies [995277f]
- Updated dependencies [041d5ee]
- Updated dependencies [15ae51e]
- Updated dependencies [98a30f0]
- Updated dependencies [e0bba29]
- Updated dependencies [85aea0c]
- Updated dependencies [66c0d77]
- Updated dependencies [e5ad24a]
- Updated dependencies [83fc2b7]
- Updated dependencies [be412cf]
- Updated dependencies [0dbe078]
- Updated dependencies [0512640]
  - @rpgjs/common@5.0.0
  - @rpgjs/testing@5.0.0
  - @rpgjs/physic@5.0.3

## 5.0.0-rc.9

### Patch Changes

- 1cae469: Update CanvasEngine to 2.4.0. Templates now read computed signals explicitly (`position().x` in the HP bar, light halo and dynamic bar components) and the action-battle projectile trail passes `loop={true}` to its `Fx`.
- 14f7cf9: Update `@signe/room` to 3.2.1, which types node connection state like a party connection and includes Cloudflare WebSocket hibernation support from 3.2.0.
- 114469c: Type connection state as deeply immutable data with the new `RpgConnectionState<TState>` type, used by `RpgRoomConnection` and `RpgHostedRoomConnection`. Node rooms from `@signe/room` are now assignable to `RpgHostedRoom` without casts (requires `@signe/room` 3.2.1).
- Updated dependencies [1cae469]
  - @rpgjs/testing@5.0.0-rc.9

## 5.0.0-rc.8

### Patch Changes

- 973878b: Update CanvasEngine to 2.3.0. The 2.3 compiler no longer injects `computed`, `h`, `cond` and `loop` into every component, so components now import the helpers their script uses. `rpgjs()` declares its `Plugin[]` return type.
- c69f516: Add `map.findSpawnPosition()` (#367): a deterministic search for the closest collision-free position of a character hitbox near a preferred point. It honors map bounds, map hitboxes and their `z` range, static shapes and blocking events, requires room to move by default, and returns `null` instead of placing a character inside a collider.
- 7846969: Tighten public map API types: `map.processInput()` returns `RpgMovementInput[]`, `map.setSync()` takes a typed `RpgMapSyncSchema` (`$initial`, `$syncWithClient`, `$permanent`), and `addInDatabase()` / `showComponentAnimation()` accept `unknown` payloads instead of `any`. `pnpm test:types` now really type-checks the public API type tests.
- fc86ec2: Split large server modules into focused files. The map room now delegates to map types, input processing (`MapInputProcessor`), update request helpers, event definition helpers, weather/lighting interpolation and touch collision tracking (`MapTouchCollisions`). Player snapshot helpers move to `Player/snapshot`. Public exports and behavior are unchanged.
- a7f44ba: Fix `onInShape` / `onOutShape` never firing for static shapes created with `map.createShape()`: shapes have no owner and no `z`, so the height filter for touch collisions discarded them before the shape hooks ran.
- Updated dependencies [973878b]
- Updated dependencies [c69f516]
- Updated dependencies [0dbe078]
  - @rpgjs/testing@5.0.0-rc.8
  - @rpgjs/common@5.0.0-rc.6

## 5.0.0-rc.7

### Minor Changes

- ef47908: Add opt-in Cloudflare project publication with content-addressed private R2
  artifacts, transactional revision activation, lazy map hydration, active-room
  notifications and durable propagation retries. Preserve legacy publication for
  unclaimed maps and store compact references instead of full sources in rooms.

### Patch Changes

- @rpgjs/testing@5.0.0-rc.7

## 5.0.0-rc.6

### Patch Changes

- d88267a: Keep combat recoil authoritative across RPG and MMORPG runtimes. Prevent velocity accumulation, premature cancellation by idle or locked input, and replay of pre-impact positions. Synchronize the transient recoil phase, smooth its presentation, and release completed attack locks without restarting locomotion during an impact.
- Updated dependencies [d88267a]
  - @rpgjs/common@5.0.0-rc.5
  - @rpgjs/testing@5.0.0-rc.6

## 5.0.0-rc.5

### Patch Changes

- @rpgjs/testing@5.0.0-rc.5

## 5.0.0-rc.4

### Patch Changes

- Publish release candidates under npm's `latest` tag while retaining the repository's prerelease mode.
- Updated dependencies
  - @rpgjs/common@5.0.0-rc.4
  - @rpgjs/testing@5.0.0-rc.4

## 5.0.0-rc.3

### Patch Changes

- Publish release candidates under the npm `latest` tag so fresh RPGJS projects install the current release.
- Updated dependencies
  - @rpgjs/common@5.0.0-rc.3
  - @rpgjs/testing@5.0.0-rc.3

## 5.0.0-rc.2

### Patch Changes

- Prevent npm releases from containing unresolved `workspace:` dependency protocols.
- Updated dependencies
  - @rpgjs/common@5.0.0-rc.2
  - @rpgjs/testing@5.0.0-rc.2

## 5.0.0-rc.36

### Minor Changes

- f624302: Add a pre-connection MMORPG account GUI, deferred client connections, rich
  server authentication results, and player-aware authentication lifecycle hooks.
  Registration uses distinct username and email fields with password confirmation,
  and restored sessions no longer flash the account GUI before the title screen.
  Add branded account screens with configurable imagery, music and UI sounds,
  reusable form feedback primitives, and optional password recovery/reset adapters.

### Patch Changes

- 94cbdac: Move equipment details into a compact inspector beside the list, add a Status menu entry returning to the hero overview, and extend local key preferences to Action and Back with immediate menu/game updates and preserved action payloads.
- 94cbdac: Repair Studio hero initialization when a class skill is already learned, prefer canonical media references, and guard missing spritesheet identifiers. Refine the integrated status, inventory, equipment, skills, save and shop interfaces with theme-driven layouts, localized empty/unavailable states, safe icon fallbacks and window-local close buttons. Make the mobile hotbar scrollable instead of clipping its slots.
- 66c0d77: Add game-catalogue language selection with browser negotiation, project-scoped persistence, reactive client labels and validated per-player connection/action synchronization. Preserve the current language when loading saves.

  Stabilize dialogue heights across desktop, portrait and landscape layouts. Measure rich-text pagination against available space, retain reading progress on resize, reserve scrollable choice/input space and add a touch-friendly continuation triangle with reduced-motion support.

- Updated dependencies [66c0d77]
  - @rpgjs/common@5.0.0-rc.32
  - @rpgjs/testing@5.0.0-rc.36

## 5.0.0-beta.35

### Patch Changes

- @rpgjs/testing@5.0.0-beta.35

## 5.0.0-beta.34

### Minor Changes

- b74236b: Add server-authoritative custom gameplay rooms with registered room paths,
  session-preserving player transfers, synchronized client room state, and
  CanvasEngine scene adapters that run independently of maps and map physics.
  Room providers also accept concrete `RpgGameplayRoom` subclasses with their
  typed constructor context, so strict TypeScript applications can register them.
  Returning from a custom room now waits for a fresh map-stream packet before
  remounting the map component and keeps the room scene visible until that data
  is ready. Map components are also gated on non-null render data, preventing
  stale or incomplete values from reaching CanvasEngine presets.

### Patch Changes

- 6b8d872: Preserve switched actors, chosen classes and progression when restoring Studio players. Persist parameter curve bounds and Studio initialization state, rebuild derived parameters instead of loading over their runtime signal, restore actor presentation without granting starting inventory again, and normalize Studio media and hitbox records for character selection. Apply combat animation bindings in changeActor.
- 85aea0c: Restore authoritative player onMove hooks and dispatch onDisconnected from lobby, map, and gameplay rooms. Do not report successful room transfers as disconnections or dispatch duplicate disconnection hooks for the same connection.
- Updated dependencies [b74236b]
- Updated dependencies [85aea0c]
  - @rpgjs/common@5.0.0-beta.31
  - @rpgjs/testing@5.0.0-beta.34

## 5.0.0-beta.33

### Minor Changes

- c849207: Add a post-acceptance player lifecycle context and a connection-scoped Studio MMORPG startup resolver with discriminated title/direct flows, single evaluation, URL project loading, and authoritative project/map validation.

### Patch Changes

- 0909491: Preserve weather WebSocket payloads through server reconciliation and render
  them as authoritative so runtime updates and `clearWeather()` replace weather
  initially configured in Studio map data.
  - @rpgjs/testing@5.0.0-beta.33

## 5.0.0-beta.32

### Minor Changes

- decf73e: Add a server-authoritative Actor selection API, runtime Actor switching that preserves acquired progression, a responsive cinematic CanvasEngine character selector, resolved Actor and Class object inputs, class skill progression for CMS-backed data, RPGJS Studio new-game Actor selection settings, character-select/change-class event blocks, and a native query-area block with per-target child execution.

### Patch Changes

- Updated dependencies [decf73e]
  - @rpgjs/common@5.0.0-beta.30
  - @rpgjs/testing@5.0.0-beta.32

## 5.0.0-beta.31

### Patch Changes

- e892732: Keep the camera attached when MMORPG streaming refreshes Tiled layers and synchronize instant following with the rendered character position so the viewport cannot trail by one frame. Stabilize predicted movement by publishing finalized input batches only after their client physics step, applying every input from the same client tick in one authoritative server step, capturing the matching acknowledged position, ignoring delayed acknowledgements whose prediction history expired, routing local-player snapshots through prediction instead of applying them directly, and sharing the same movement idle window on both peers.
- Updated dependencies [e892732]
  - @rpgjs/common@5.0.0-beta.29
  - @rpgjs/testing@5.0.0-beta.31

## 5.0.0-beta.30

### Patch Changes

- e0bba29: Fix Studio world-map transitions and preserve the reactive HUD state during
  map transfers.

  - Normalize scaled Studio world coordinates to integer pixels and resolve
    automatic transitions from exact directional neighbors.
  - Keep explicit border-entry coordinates through map-room transfers instead of
    falling back to the destination map's `start` position.
  - Restore Studio's generated class from every destination map database so a
    standalone session transfer keeps the player snapshot, including HP and SP,
    while deferring a runtime class until the destination database has loaded.
  - Apply synchronized player parameters through their signal and keep the Studio
    HUD mounted so the avatar, HP, and SP remain reactive across map changes.

- Updated dependencies [e0bba29]
  - @rpgjs/common@5.0.0-beta.28
  - @rpgjs/testing@5.0.0-beta.30

## 5.0.0-beta.29

### Minor Changes

- 4cc3086: Add a persistent server-authoritative, type-extensible hotbar for skills, items, and custom gameplay entries. The hotbar now supports a dynamic 1–10 slot capacity, retained locked-slot assignments, unlock hints, a persistent active slot, automatic refresh after level/class/inventory/map changes, direct keyboard shortcuts, a radial gamepad selector, LT/RT slot cycling with X activation, mobile centering, cooldown/cost/quantity presentation, and serialized `instant`, `select`, or `target` activation handlers.

  Replace Action Battle's dedicated `ui.actionBar` and component with the generic `ui.hotbar`. Action Battle skills enrich generic entries with targeting, cooldown, projectile, sound, animation, and visual metadata while their authoritative execution continues through native skill and item hooks. This is an intentional breaking configuration and export cleanup.

  Keep direct 1–0 Zelda-style menu assignment, display unavailable slots with their unlock condition in the root-level assignment picker, execute Studio skill workflows through the native `onUse` hook, make instant skills soft-target without a confirmation step, preserve skill impact media through AI damage feedback, and add translated Studio presentation fields, visual area targeting, phase-specific CanvasEngine cast/trail/impact presets, a default projectile renderer compatible with Studio skill records, and robust object-signal hydration for class and hotbar sync payloads. Upgrade to `@signe/sync` 3.1.1 so object-signal hydration uses the upstream fix without a local package patch.

  Expose a complete set of `--rpg-hotbar-*` CSS variables, bridge them through
  `@rpgjs/ui-css`, document the public client and server APIs with generated
  JSDoc references, and add a farm-themed playground showing mixed item and skill
  slots, menu assignment, and the persistent hotbar show/hide lifecycle.

### Patch Changes

- 512e637: Add type-aware Studio item fields and lifecycle workflows. Regular items expose
  consumable use hooks, while weapons and armors expose equipment modifiers and
  the native equip hook. Regular items can also display a configured spritesheet
  animation, play a personal sound, and display a built-in particle effect after
  successful use. The editor groups Item fields into dedicated layouts. Because
  the Item schema is conditional, it resolves the selected Item, Weapon, or Armor
  branch before distributing fields across editor tabs, avoiding duplicate
  generic property sections. Online Studio games refresh database records when a
  player joins a map, and item use resolves lifecycle hooks from the current map
  database so a removed use animation no longer survives in an inventory
  snapshot.

  Clarify the built-in hotbar model: it accepts learned skills and usable regular
  items, while weapons and armors remain browseable in Items and are managed from
  Equip. Studio now labels these choices as usable items, filters starting
  equipment selectors by slot type, and ignores invalid saved equipment without
  adding it to the player's inventory.

  The Studio Item editor now derives its tabs from the selected item type.
  Regular items expose Usage and Presentation, while weapons and armors expose
  Equipment, so conditional schemas no longer leave empty tabs visible.
  Custom fields now leave their schema description to the shared CMS field
  wrapper, preventing duplicate help text, and Item and Skill lifecycle actions
  are consistently presented as triggers in the editor.

  Creating a trigger now persists its parent Item or Skill first, keeps the
  editor on the newly created record, and immediately saves the trigger
  attachment. Failed attachments restore the previous form state instead of
  leaving an untracked trigger.

  The Studio Skill editor now presents its schema layouts as translated tabs,
  matching the Item editor while keeping Action Battle and its triggers together.
  Area size, presets, and individual area-mask edits now notify the Skill form,
  so the updated targeting area is saved and restored after reloading the editor.
  Translated Skill and Item media fields now render the same native media preview
  as icon fields, including image, spritesheet, and audio previews.
  The Studio sidebar now uses a supported panel icon for the GUI editor entry.

- 512e637: Allow hotbars to filter entry types dynamically, let Action Battle resolve
  visibility per player, apply RPGJS Studio project hotbar settings, expose a
  Studio event block for displaying or hiding the Hotbar, and honor the Studio
  Title Screen, HUD, and Main Menu bindings. The main menu now hides disallowed
  item or skill assignment actions, displays the item slot picker correctly, and
  clears the native assignment when the last consumable is used.
- Updated dependencies [4cc3086]
  - @rpgjs/common@5.0.0-beta.27
  - @rpgjs/testing@5.0.0-beta.29

## 5.0.0-beta.28

### Patch Changes

- 37a4fb0: Call the documented server `onStep` hook after each queued map tick with typed
  duration, backlog, fixed-step, and pending-input metrics.
- 995277f: Upgrade the RPGJS workspace and published package compatibility ranges to
  CanvasEngine 2.1, including its compiler, presets, testing, and Tiled
  integrations. Keep PixiJS on the CanvasEngine-supported 8.19 line and verify the
  existing client, server, sample, and playground builds against the new runtime.
- 335b768: Preserve trusted Studio databases through map update validation and durable room
  restoration so player inventory and equipment initialization do not require an
  HTTP database fallback.
- Updated dependencies [995277f]
  - @rpgjs/testing@5.0.0-beta.28

## 5.0.0-beta.27

### Patch Changes

- dc6aed5: Initialize recursively nested RPGJS provider lists in client and server setup so
  sample and consumer configurations register every provider at runtime.
- e5ad24a: Establish the stable RPGJS-owned boundary for reactive gameplay properties,
  dependency-injection providers, Node room storage, and Cloudflare room hosting.
  Remove accidental Signe re-exports from the client and server roots, keep
  direct Signe imports as an explicitly advanced plugin path, and protect every
  published TypeScript entry with declaration reachability snapshots in CI.
  Keep provider creation strategies mutually exclusive, support asynchronous
  provider factories, and preserve strict member checking on the server engine.
  Enforce these public contracts in CI, test the RPGJS-owned Node storage
  lifecycle, and document complete stable migration examples.
- Updated dependencies [e5ad24a]
  - @rpgjs/common@5.0.0-beta.26
  - @rpgjs/testing@5.0.0-beta.27

## 5.0.0-beta.26

### Minor Changes

- 83fc2b7: Add production Signe room adapters for persistent Node servers and Cloudflare Durable Objects, plus remote Vite map publication for trusted editor workflows with transient-only retries. Resolve local TMX files and their external tilesets when publishing maps, recreate configured events safely during live map updates, and restore player and event graphics after clients reload the Tiled scene.

  Add provider-neutral authoritative map streaming with progressive render/physics chunks, client prediction barriers, and spatial interest management for players, NPCs, events, and projectiles. Keep complete Tiled TMX/TSX sources server-side in MMORPG mode while sharing the same game module between Node.js, local Wrangler, and Cloudflare Durable Object hosts.

  Use the physics broad-phase index when resolving synchronized entities in each player's retained chunks, avoiding full-room player and event scans on every sync packet.

  Assign Tiled collision geometry to every streamed chunk it intersects, and preserve the generated client reference for action, dash, pointer, and interaction APIs with a dedicated interactions guide.

  Preserve initial room synchronization on older local Workerd runtimes that expose an accepted Durable Object WebSocket with a transient `CONNECTING` ready state.

  Prevent CanvasEngine rain layers from retaining tick subscriptions when an asynchronous mount overlaps destruction or another mount.

  Keep component-ready standalone Studio maps intact when sharing the in-memory server, and select the Cloudflare publisher independently from the generic MMORPG entry so local Node.js development does not require a Worker secret.

  Add Studio v2 authoritative map preparation and progressive chunk streaming, including server physics, nearby rendering data, and provider-neutral entity synchronization. Trusted Vite publishers can now resolve a complete Studio payload before sending it to Node or Cloudflare map rooms, while raw Studio map structure, events, database records, and global collision data stay server-side.

  Make initial map streaming explicit and hibernation-safe: clients request a fresh manifest after joining, trusted map updates are durably stored before acknowledgement, and recreated Durable Object room instances rebuild their transient streaming runtime. Stream Studio terrain control masks per chunk so transition rendering and prediction physics work without disclosing the complete map, and reset spatial visibility on reconnect so existing clients receive newly joined players.

  Preserve custom streaming providers when Studio's built-in streaming is disabled, refresh cached client controllers after Durable Object hibernation, and key terrain-control buffers by their complete streamed region content to prevent stale masks.

  Suppress projectile lifecycle packets that fall outside a player's disclosed interest window, clear client prediction barriers after the final streamed chunk is evicted, and coalesce concurrent requests for the same map stream. Exercise these paths with server, client, and real Workerd WebSocket tests, and run the Cloudflare MMORPG and Studio runtime suites in CI.

  Avoid dereferencing an empty Studio weather state while switching maps.

  Publish authenticated world topology updates to every map room, persist them across Durable Object hibernation, and refresh automatic world-map transitions without restarting the MMORPG server.

  Document the Durable Object room model, map-and-world publication flow, hibernation recovery, production deployment, and common Cloudflare diagnostics.

  Correct the documented default runtime to standalone RPG and add a beginner deployment path that takes the v5 starter through explicit MMORPG development, private map bundling, authenticated map publication, a persistent Node Docker deployment, or a Cloudflare Durable Object deployment. Include an executable production map publisher in the Cloudflare sample and make the production pages discoverable from both documentation navigations.

  Declare the RPGJS Durable Object binding explicitly in Wrangler staging and production environments so isolated deployments keep their room namespace.

  Cover the previous Studio scene before unmounting it during World transfers, preserve recent directional movement into the destination room, then reveal the new map through a full-screen dark transition with a centered, delayed localized loader and a bounded asset wait so stale or white frames cannot flash while fast local transitions stay unobtrusive.

### Patch Changes

- b6ab003: Establish `defineModule()` as the canonical runtime module authoring API, export it from the client and server packages, keep `createModule()` for advanced provider composition, and align runtime-specific module installation documentation and examples.
- 777541a: Clarify the beginner MMORPG documentation for authenticated player ids, persistent save storage, HTTP-backed strategies, and explicit save loading after reconnecting.
- 48fcd25: Make local Tiled map fixtures resolve consistently regardless of the test runner working directory.
- Updated dependencies [b6ab003]
- Updated dependencies [83fc2b7]
  - @rpgjs/common@5.0.0-beta.25
  - @rpgjs/testing@5.0.0-beta.26

## 5.0.0-beta.25

### Minor Changes

- 0512640: Add reusable typed input and textarea controls for standalone forms and dialog boxes, with shared server-side validation and an RPGJS Studio block that stores the submitted value.

### Patch Changes

- ccb9495: Fix TypeScript declaration errors across the package build, align multi-target declaration exports, complete movement API overloads, and make package and root builds fail when declaration generation reports a type error.
- f6aa046: Align player, event, and map hooks with their runtime arguments, add the missing player load/save hooks, and expose stricter types for snapshots, save/load results, variables, GUI results, skills, states, classes, combat, and custom server events. Preserve public `@rpgjs/*` imports in generated declarations.
- Updated dependencies [ccb9495]
- Updated dependencies [0512640]
  - @rpgjs/common@5.0.0-beta.24
  - @rpgjs/physic@5.0.2-beta.0
  - @rpgjs/testing@5.0.0-beta.25

## 5.0.0-beta.24

### Patch Changes

- be412cf: Let Studio event-touch pressure plates overlap pushed events without physical separation, wait until ground sensors are mostly covered before firing, clean up touch tracking when collisions exit after z changes, and clamp route overshoot frames that could make pushed events jitter.
- Updated dependencies [be412cf]
  - @rpgjs/common@5.0.0-beta.23
  - @rpgjs/testing@5.0.0-beta.24

## 5.0.0-beta.23

### Patch Changes

- e7d8d13: Hydrate Studio event hitboxes from the API initially, apply synchronized hitbox object payloads to client physics bodies, publish runtime Studio hitbox changes through the synced event collection instead of a separate setHitbox websocket path, and keep standalone map transfers on the restored room so transferred player positions and hitboxes are preserved in sample-dev.
- Updated dependencies [e7d8d13]
  - @rpgjs/common@5.0.0-beta.22
  - @rpgjs/testing@5.0.0-beta.23

## 5.0.0-beta.22

### Patch Changes

- @rpgjs/testing@5.0.0-beta.22

## 5.0.0-beta.20

### Patch Changes

- Release the next RPGJS beta while keeping the physics package unchanged.
- Updated dependencies
  - @rpgjs/common@5.0.0-beta.20
  - @rpgjs/testing@5.0.0-beta.20

## 5.0.0-beta.19

### Patch Changes

- Release the next RPGJS beta while keeping the physics package unchanged.
- Updated dependencies
  - @rpgjs/common@5.0.0-beta.19
  - @rpgjs/testing@5.0.0-beta.19

## 5.0.0-beta.17

### Patch Changes

- Release the next RPGJS beta while keeping the physics package on its stable release line.
- Updated dependencies
  - @rpgjs/common@5.0.0-beta.16
  - @rpgjs/testing@5.0.0-beta.17

## 5.0.0-beta.16

### Patch Changes

- Release the next RPGJS beta with terrain rendering performance improvements and a unified server tick loop.
- Updated dependencies
  - @rpgjs/common@5.0.0-beta.15
  - @rpgjs/testing@5.0.0-beta.16

## 5.0.0-beta.15

### Patch Changes

- @rpgjs/testing@5.0.0-beta.15

## 5.0.0-beta.14

### Patch Changes

- c96b31a: Add generic event touch hooks, shared map variables, and automatic variable change synchronization.
- Updated dependencies [c96b31a]
  - @rpgjs/common@5.0.0-beta.14
  - @rpgjs/testing@5.0.0-beta.14

## 5.0.0-beta.13

### Patch Changes

- Release the next RPGJS beta with client interactions, i18n support, movement and physics improvements, Studio fixes, action battle updates, playground migration, and related runtime documentation.
- Updated dependencies
  - @rpgjs/common@5.0.0-beta.13
  - @rpgjs/physic@5.0.1-beta.0
  - @rpgjs/testing@5.0.0-beta.13

## 5.0.0-beta.12

### Patch Changes

- Prepare beta.12 with action battle AI, area queries, client visuals, event component resolvers, projectile handling, and related Vite/runtime updates.
- Updated dependencies
  - @rpgjs/common@5.0.0-beta.12
  - @rpgjs/testing@5.0.0-beta.12

## 5.0.0-beta.11

### Patch Changes

- Add server-authoritative projectile helpers, action input handling, MMORPG lobby authentication, node transport coverage, and related map room integration updates.

  - @rpgjs/common@5.0.0-beta.11
  - @rpgjs/physic@5.0.0
  - @rpgjs/testing@5.0.0-beta.11

## 5.0.0-beta.10

### Patch Changes

- @rpgjs/testing@5.0.0-beta.10

## 5.0.0-beta.9

### Major Changes

- c456d25: beta.9

### Patch Changes

- Updated dependencies [c456d25]
  - @rpgjs/common@5.0.0-beta.9
  - @rpgjs/testing@5.0.0-beta.9

## 5.0.0-beta.8

### Major Changes

- 35e7fa4: beta.8

### Patch Changes

- Updated dependencies [35e7fa4]
  - @rpgjs/common@5.0.0-beta.8
  - @rpgjs/testing@5.0.0-beta.8
