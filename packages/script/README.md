# @rpgjs/script

Sandboxed scripts for RPGJS v5. A script is text in a JavaScript subset; it is run by its own interpreter, never as
JavaScript, so a script can only use what the game exposes. A script does not call the game: it **listens** to the signals of the
game (a player levels up, an event is activated…) and reacts.

This package is under construction. Today it holds the interpreter, the registry of listeners, the API of scripts, which follows the one of RPGJS
(`$player.showText`, `showChoices`, `showNotification`, `changeMap`, `addItem`, `getVariable`…, `$room`, `$event`, `$map` with its events,
zones, variables, weather, lighting, sounds and effects, `$shared`, `$state`, `random`…) and the tools to check, simulate and test a script in an
in-memory world. `provideScripts` connects the registry to the hooks of RPGJS.

| Entry | Role |
| --- | --- |
| `@rpgjs/script/core` | the interpreter and the API of scripts, with no dependency on the engine: runs in Node, a Worker and a browser |
| `@rpgjs/script/parse` | the text of a script to the tree the interpreter walks (`parseScript`) |
| `@rpgjs/script/testing` | check, simulate and test scripts without the game |
| `@rpgjs/script/server` | `provideScripts` plugs scripts into the server of a game and binds the hooks of RPGJS to signals; `ScriptService` installs and emits; `createRpgjsWorld` is the world of a script on a real player, event and map |

```ts
import { parseScript } from "@rpgjs/script/parse";
import { simulate } from "@rpgjs/script/testing";

const source = "export function f() { $player.gold += 5; return $player.gold; }";
const result = await simulate({ source, call: { fn: "f" }, world: { player: { gold: 10 } } });
// result.value === 15, result.effects lists what the script did
```

## Listening to a signal

A script listens with `on(signal, filter?, handler)`. The handler receives the payload of the signal, which it can read and
cannot change: listeners **observe**, they never refuse or modify what happened. They run in the order the scripts were installed.

```js
on("skill.cast", { where: { "skill.tags": { has: "fire" }, power: { gte: 5 } }, when: [{ variable: "tournament", eq: true }] }, (e) => {
  $player.gold += e.power;
});
```

The filter is plain data, never computed, so who listens to what is known before anything runs:

- `where`: conditions on the payload, by dotted path. A value alone means equal; operators are `eq`, `ne`, `gt`, `gte`, `lt`,
  `lte`, `in: [...]`, `has: value` (the field is a list that contains it) and `exists: true | false`. All must hold.
- `when`: conditions on the player, a list that must all hold: `{ variable, <comparison> }`,
  `{ item, <comparison> }` (the player has it, by default) and `{ stat: "gold" | "level", <comparison> }`.

An API that declares its signals (`signals` of the `ApiDescription`) makes the compiler refuse an unknown signal and a path that is
not in its payload, and says what is available. `SignalRegistry` (`@rpgjs/script/core`) installs, uninstalls and emits;
`simulate({ source, emit: { signal, payload } })` (`@rpgjs/script/testing`) says which listeners a signal reached and why the
others did not run.

## The world of a script

A script never calls the engine. What it asks for goes through a port, `ScriptWorld`, that has the shape of the API of RPGJS: change the gold, give
an item, show a text, ask a choice. Each environment says how:

- `createRpgjsWorld({ player, map?, room?, event?, shared?, hook? })` (`@rpgjs/script/server`) does it with the API of RPGJS. Shared
  properties (`shared({ ... })`) live on the map with `map.setSync`, under the prefix `script_`; a player who has none of an item
  loses nothing when a script removes it; the gold never goes below 0.
- `SimWorld` (`@rpgjs/script/testing`) does it in memory and records every effect, so a test can say what a script did.
- A host with its own vocabulary (a block editor, for example) maps each operation to it.

## Plug it into a game

```ts
import { provideScripts } from "@rpgjs/script/server";
import { createServer, provideServerModules } from "@rpgjs/server";

export default createServer({
  providers: [
    provideScripts({
      scripts: [{ id: "chests", source: `on("event.action", { where: { "event.name": "chest" } }, () => { $player.gold += 10; });` }],
    }),
    provideServerModules([]),
  ],
});
```

A script is refused when it does not parse, uses what does not exist, or listens to a signal the game does not have: the reason is
logged (`service.errors` keeps it) and the other scripts run. A script that fails at run time is stopped by its budgets (steps,
loops, call depth, sizes), reported, and the game goes on. Pass a `ScriptService` to `provideScripts` to install and uninstall
scripts while the game runs, and give `signals` to add the signals of a plugin: `service.emit(signal, payload, { player })`.

| Signal | Emitted by | Payload |
| --- | --- | --- |
| `player.joinRoom` / `player.leaveRoom` | `onJoinRoom` / `onLeaveRoom` of the player, in every kind of room | `kind` (`"map"` or the kind of the gameplay room), `id`, `mapTags` |
| `player.joinMap` / `player.leaveMap` | `onJoinMap` / `onLeaveMap` of the player, in a map | `map`, `mapTags` |
| `player.inShape` / `player.outShape` | `onInShape` / `onOutShape` of the player | `shape` (`name`, `x`, `y`, `width`, `height`) |
| `player.levelUp` | `onLevelUp` | `gained`. While it runs, `$player.level` is still the level before the gain |
| `player.dead` | `onDead` | |
| `player.itemAdd` / `player.itemRemove` / `player.itemUse` | `onItemAdd` / `onItemRemove` / `onItemUse` | `item`, `quantity`, `itemTags` |
| `player.itemEquip` | `onItemEquip` | `item`, `quantity`, `itemTags`, `equipped` |
| `player.goldChange` | `onGoldChange` | `gold`, `delta` |
| `player.skillChange` | `onSkillChange` of the player | `action` (`learn`, `forget`), `skill`, `skillTags` |
| `player.skillUse` | `onSkillUse` of the player: a skill used with success, on the map or with Action Battle (not in turn-based or tactical battles) | `skill`, `skillTags`, `targets` (how many) |
| `player.connect` | `onConnected` of the player, before its first map. The game does not wait for it; a call that waits for the player (`showText`, `showChoices`…) is refused: greet in `player.joinMap` | |
| `player.disconnect` | `onDisconnected` of the player. The game waits for it (what it writes is kept); a call that waits for the player is refused | |
| `battle.start` | `onStart` of the `battle` scope (a turn-based battle) | `troop`, `enemies` (tags) |
| `battle.command` | `onCommand` of the `battle` scope; a script observes it and never refuses it | `skill`, `hero`, `target` (tags) |
| `battle.end` | `onEnd` of the `battle` scope | `result`, `troop`, `enemies` |
| `combat.hit` | `combat.hooks.afterHit` of Action Battle, through `actionBattleHooks(scripts)`: for the attacker when it is a player, otherwise the target; nothing for a hit between two events | `damage`, `defeated`, `attacker`, `target` (`id`, `name`, `kind`) |
| `player.hotbarChange` | `onHotbarChange` | `action`, `slots` |
| `player.projectileHit` | `onProjectileHit` of the player hit | `projectile` (`id`, `type`, `projectileId`), `x`, `y`; may reply `"pass"`, `"stick"` or `"stop"` |
| `event.projectileHit` | `onProjectileHit` of an event; the script acts for the owner of the projectile (nothing fires when an event launched it) | `projectile`, `x`, `y`; may reply `"pass"`, `"stick"` or `"stop"` |
| `projectile.end` | `onDestroy` of the projectiles; the script acts for the owner (nothing fires when an event launched it) | `projectile`, `reason`, `x`, `y` (where it ended: the impact, where it landed, or the end of its range), `surface` (`"target"`, `"wall"`, `"ground"`, or `""` when it flew out of range) |
| `map.tick` | `onTick` of a map with players, once for each of its players. The map does not wait for it: a player whose listeners still run (`wait`, `showText`) skips the next ticks | `map`, `deltaMs`, `tick` |
| `event.action` / `event.touch` | `onAction` / `onPlayerTouch` of every event | `event.id`, `event.name`, `event.tags` |

The fields named `tags`, `mapTags`, `itemTags` and `skillTags` list the tags of the event, the map or the record, empty when
it has none: filter on a kind of thing rather than on a name with `where: { "event.tags": { has: "help" } }`.

### Signals added while the game runs

The signals given to the constructor (`new ScriptService({ signals })`) are fixed. Signals that come later, such as the blocks of the plugins of a Studio project, are set with `setSignals`: each call replaces the signals the previous one added, and the signals of the game and of the constructor stay (a name among them is ignored, with a warning). It returns the names it accepted. Scripts installed from then on may listen to them, and `emit` sends them.

```ts
scripts.setSignals({
  "quests.finish": { doc: "The block « Finish a quest » ran", payload: { questId: { type: "string" } } },
});
scripts.install({ id: "quests/main", source: `on("quests.finish", (e) => { log(e.questId) })` });
await scripts.emit("quests.finish", { questId: "elder" }, { player, map: player.getCurrentMap() });
```

### Signals of a module and of Action Battle

A module binds its own hooks with a scope of its own (`scope: "tactical"`), and the tools take the signals it adds:

```ts
checkScript(source, catalog, { signals });                              // a signal of a module is accepted only when given
simulate({ source, signals, emit: { signal: "tactical.defeat", payload } });
runTests(source, tests, catalog, signals);
describeGameApi(signals);
```

`combat.hit` comes from Action Battle:

```ts
import { ScriptService, provideScripts, actionBattleHooks } from "@rpgjs/script/server";

const scripts = new ScriptService();
provideScripts(scripts);
provideActionBattle({ combat: { hooks: actionBattleHooks(scripts) } });
```
