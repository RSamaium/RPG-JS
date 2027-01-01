---
title: "Use a game with Studio"
description: "Connect an RPGJS game to RPGJS Studio data with provideStudioGame."
---

# Use a game with Studio

Use `provideStudioGame` when the current RPGJS game should load its maps, database, media references, and player start configuration from RPGJS Studio data.

## Install the package

```bash
npm install @rpgjs/studio
```

## Studio mode

In Studio mode, the game reads data from RPGJS Studio. Add `provideStudioGame` to both the client and server configurations and pass the Studio project identifier.

Client configuration:

```ts
// src/config/config.client.ts
import { provideStudioGame } from "@rpgjs/studio/client";

export const configClient = {
  providers: [
    provideStudioGame({
      projectId: "your-project-id",
    }),
  ],
};
```

Server configuration:

```ts
// src/config/config.server.ts
import { provideStudioGame } from "@rpgjs/studio/server";

export const configServer = {
  providers: [
    provideStudioGame({
      projectId: "your-project-id",
    }),
  ],
};
```

When `projectId` is set, the runtime uses online Studio data by default.

## Generated characters

A spritesheet media record with `metadata.generationMode: "idle"` uses its
`metadata.columns` and `metadata.rows` (normally 2×2) and
`metadata.idleDirections` (normally down, left, right, up) for stationary poses.
The runtime reads media linked through `metadata.groupId` and uses an animation
named `walk` while the character moves. Other named animations are available as
actions. The idle cell is fitted into a 128-pixel game frame before applying its
saved `metadata.scale`. Each animation uses its own frame grid; the
idle pose remains fixed when the character stops. Online games load these links
from `GET /api/game/media/:mediaId/animations`; offline bundles use their media
index. Existing spritesheets without `generationMode: "idle"` retain their
previous frame layout.

The client awaits the idle and linked animation images before making the
spritesheet available, including when the actor appearance contains a complete
media object. Switching between movement and idle restores each animation's
scale explicitly, so the movement correction does not carry over into idle.
After preloading, the client calibrates each animation direction against the
corresponding idle pose. Its first frame determines the visible height, horizontal
center and ground position (alpha greater than 16). The transform stays fixed for
the entire timeline: later effects and pose changes do not rescale the character.
Transparent padding is removed from the ground anchor without changing the
hitbox. The base character's scale then controls the whole group.
Calibration uses visible artwork, not semantic body detection: effects already
present in the reference frame and differently drawn poses can still affect the
result. Saved animation scales are used as a fallback when browser pixel access
is unavailable.
This also applies when combat plays a linked media as a separate graphic: its
`metadata.groupId` identifies the idle parent whose reference size and global
scale must be used.

## Studio hotbar settings

`createStudioActionBattlePreset()` connects the Action Battle hotbar to the
Studio project and map menu settings:

```ts
import { provideActionBattle } from "@rpgjs/action-battle/server"
import { createStudioActionBattlePreset } from "@rpgjs/studio/server"

provideActionBattle({
  ...createStudioActionBattlePreset(),
})
```

Studio persists the project default under `menus.hotbar`:

```json
{
  "menus": {
    "hotbar": {
      "enabled": true,
      "guiId": null,
      "settings": {
        "content": "mixed",
        "slotCount": 8
      }
    }
  }
}
```

`guiId: null` selects the native RPGJS GUI. Inside `settings`, `content` is
`skills`, `items`, or `mixed`, and `slotCount` is between 1 and 10. A map can
persist the same complete binding to override the project. A map without
`menus.hotbar` inherits the project configuration. The preset opens or closes
the hotbar on map changes, filters its allowed entries, and preserves
temporarily hidden player assignments.

## Visual Effects and projectiles

The Studio database holds Visual Effects (a particle preset with the sounds of
its timeline and the moment it hits) and Projectiles (a path, a range, an
image and a Visual Effect). The game plays them with the effects and the
projectiles of the engine, so nothing more is needed than the preset above:

- the blocks **Play a visual effect** (`play_visual_effect`) and **Launch a
  projectile** (`launch_projectile`) of an event;
- a skill with a Visual Effect (`visualEffect`, or `visualEffectSplit` with
  `casterVisualEffect` and `targetVisualEffect`) plays it from the caster to
  the target, and its damage lands at the `hitAt` of the effect;
- a skill or an item thrown in combat (`throwProjectile`) that points to a
  Projectile flies with its path, its area and its look;
- an item with a use Visual Effect (`useVisualEffect`) plays it on the player;
- an event page **Hit by a projectile** (`onProjectileHit`) runs when a
  projectile hits the event, and says whether the projectile stops, passes
  through or sticks.

A projectile flies with the id of its record as its type. The client registers
one look per Projectile record (`engine.registerProjectileLook`): its image,
and the parts of its Visual Effect that fly with it and play where it hits.
At launch, the part of the effect that starts on the launcher plays with
`map.playVisualEffect`.

## MMORPG mode

Studio MMORPG maps use an authoritative, chunked data path:

- a trusted publisher loads and normalizes the complete Studio map, project,
  database, events, and collisions;
- the Node server or Cloudflare Durable Object stores that authoritative payload,
  runs physics and events, and decides which chunks surround each player;
- the browser receives only the nearby render descriptors and collision barriers
  required for display and client prediction.

Terrain transition control masks follow the same rule: the publisher splits
them into overlapping regions and the server sends only the regions belonging
to disclosed chunks. The client rebuilds the visible transition masks without
receiving the complete control texture or the complete map.

The complete map is never sent to the browser. Studio events, trigger logic,
database records, project configuration, raw terrain structure, and collisions
outside the streamed area remain server-side. Public image and audio assets are
still downloaded by the browser because it needs them for rendering and playback.

Authoritative streaming requires Studio map format v2. A v1 Studio map continues
to work in standalone mode, but publication to an MMORPG map room fails explicitly
instead of silently exposing or approximating its data.

### Share one server between Studio projects

Use a connection-scoped startup resolver when several Studio projects share the
same MMORPG Worker. The browser forwards the requested project and optional map,
while the server makes the authoritative startup decision:

```ts
// src/config/config.client.ts
const params = new URLSearchParams(window.location.search)
const projectId = params.get("game") ?? ""
const mapId = params.get("map")

provideMmorpg({
  room: `lobby-${projectId}`,
  query: {
    game: projectId,
    ...(mapId ? { map: mapId } : {}),
  },
})

provideStudioGame()
```

```ts
// src/config/config.server.ts
provideStudioGame({
  resolveStartup: ({ query, connection }) => {
    // connection.state may contain trusted context attached by auth().
    const projectId = query.game

    return query.map
      ? { projectId, flow: "direct", mapId: query.map }
      : { projectId, flow: "title" }
  },
})
```

`flow: "title"` keeps the Studio-owned title screen, character selection,
actor application, default stats, and start-map transfer. `flow: "new-game"`
keeps the same new-game flow without the title screen: the character selection
first (when the project enabled it), then the actor, default stats, and the
start map (`startMapId`, or the project's start map). Set `displayTitleScreen:
false` in the client options as well, so the client does not draw the title.
`flow: "direct"` skips the interactive screens, character selection included,
and transfers to `mapId` after verifying that the map belongs to `projectId`.

A resolver can pick the flow per player, for example `direct` for a player who
has a save and `new-game` for a player without one.

The resolver receives `{ player, query, headers, connection }`, runs after the
RPGJS `connected` packet, and is evaluated only once for that lobby connection.
Its result is reused when the player presses Start. Missing projects and maps
from another project fail explicitly; they never fall back to global Studio
configuration.

The `game` URL parameter also lets the Studio client load the corresponding
title-screen configuration. When `map` is present, the client does not render
the title screen while the server validates and performs the direct transfer.

Configure the disclosure window on the shared Studio module:

```ts
provideStudioGame({
  projectId: "your-project-id",
  streaming: {
    chunkSize: 16,
    loadRadius: 2,
    retainRadius: 3,
  },
});
```

`chunkSize` is expressed in Studio cells. `loadRadius` controls the chunks sent
around the authoritative player position, while `retainRadius` keeps a slightly
larger client cache to avoid loading churn at chunk boundaries. NPCs, events,
players, and projectiles continue to use the generic RPGJS spatial synchronization
path and are disclosed according to server interest management.

Client prediction remains enabled with Studio. Movement is predicted against
the collision barriers already disclosed for the active chunks, blocked at the
edge of the streamed window, then reconciled with authoritative Node or Durable
Object snapshots. Event behavior, NPC decisions, projectile impacts, and every
collision outside that window remain server-authoritative.

### Live map updates from Studio

Players must never publish map definitions. Studio, Vite, CI, an editor backend,
or another trusted process sends the full payload to the map room:

```http
POST /parties/main/map-<mapId>/map/update
Content-Type: application/json
X-RPGJS-Map-Update-Token: <secret>
```

`Authorization: Bearer <secret>` is also accepted. Configure
`RPGJS_MAP_UPDATE_TOKEN` only on the Node server or Worker. Never put it in browser
code or in a `VITE_` environment variable.

Map content and world topology are separate authoritative updates. After
publishing a prepared map, the trusted publisher sends the current topology to
every map room in that world:

```http
POST /parties/main/map-<eachMapId>/world/<worldId>/update
Content-Type: application/json
X-RPGJS-Map-Update-Token: <secret>

{ "id": "<worldId>", "maps": [/* complete runtime topology */] }
```

This fan-out matters because each map is a separate Node room or Durable Object
with its own world manager. Updating only the room for `marsh`, for example,
does not update a player who is still connected to `port`.

The easiest development publisher is the RPGJS Vite plugin:

```ts
import { createStudioMapUpdatePayload } from "@rpgjs/studio/server";

rpgjs({
  server: ServerModule,
  devServer: {
    target: "http://127.0.0.1:8787",
    mapIds: ["your-map-id"],
    mapUpdateToken: process.env.RPGJS_MAP_UPDATE_TOKEN,
    resolveMapPayload: ({ mapId }) =>
      createStudioMapUpdatePayload(mapId, {
        projectId: "your-project-id",
        startMapId: "your-map-id",
      }),
  },
});
```

Vite republishes the resolved map after relevant development changes. The same
callback works with a local Node room provider or a Wrangler Durable Object.
`createStudioMapUpdatePayload()` supplies `worldUpdates`, and the RPGJS remote
publisher automatically sends them to every referenced map room.

To test the HTTP contract directly, send a previously prepared Studio v2 payload:

```bash
curl --fail-with-body \
  -X POST \
  -H 'content-type: application/json' \
  -H 'x-rpgjs-map-update-token: local-map-update-token' \
  --data-binary @prepared-studio-map.json \
  http://127.0.0.1:8787/parties/main/map-<map-id>/map/update
```

The payload must be complete because `/map/update` replaces the authoritative map
revision. Use `createStudioMapUpdatePayload()` rather than assembling production
payloads by hand. Its result includes the normalized v2 render data, dimensions,
server collisions, events, project configuration, and database records needed by
the room. This direct `curl` updates only one map revision; it does not perform
the world fan-out. Use the RPGJS publisher or the Studio seed command for a full
map-and-world publication.

### Trusted publisher data provider

A trusted backend that already owns the Studio project data can inject a
`GameDataProvider` and avoid calling the public Studio API while preparing an
MMORPG map update:

```ts
import {
  createStudioMapUpdatePayload,
  type GameDataProvider,
} from "@rpgjs/studio/server";

const databaseBackedStudioProvider: GameDataProvider = {
  kind: "online",
  getProject: async ({ projectId, mapId }) => loadProject({ projectId, mapId }),
  getMap: async (mapId) => loadMap(mapId),
  getMedia: async (mediaId) => loadMedia(mediaId),
  getDatabase: async (projectId) => loadDatabase(projectId),
};

await createStudioMapUpdatePayload("your-map-id", {
  projectId: "your-project-id",
  startMapId: "your-map-id",
  dataProvider: databaseBackedStudioProvider,
});
```

The injected provider handles every project, map, event-media, and database
read for that payload. It is server-owned in both standalone and MMORPG
deployments: never expose database adapters, private storage handles, or
credentials to browser code. When `dataProvider` is omitted, the existing
online, offline, and auto runtime modes keep selecting the built-in provider.

### Read the collisions of a map

A tool that works on a map it already holds (placing events on free cells,
checking a path, a test) can read its collisions with `studioMapHitboxes()`,
without loading or publishing anything:

```ts
import { studioMapHitboxes } from "@rpgjs/studio/server";

const hitboxes = studioMapHitboxes(map);
```

It returns the collisions the game gives the map, computed by the same code as
`createStudioMapUpdatePayload()`: the hitboxes and polygons drawn on the map,
the hitboxes of its placed elements, and the collisions of its terrain relief,
walls and holes. Each one is a rectangle (`x`, `y`, `width`, `height`) or a
polygon (`points`), with an `id`.

- **Pure and synchronous:** no data provider, no global state, no network. It
  runs in a server request, a Cloudflare Worker, a test or a script, and does
  not change the map it is given.
- **Coordinates:** pixels of the map (48 per cell), not multiplied by the
  map's `params.scale`, the space of a map streamed to an MMORPG room.
- **Input:** a Studio v2 map, or a payload that holds it in `data`. A map in
  another format throws. A payload already prepared gives back its hitboxes.
- **Not included:** the events, which are placed and moved at run time.

It is also exported from `@rpgjs/studio` for client code.

For a runnable local Worker, deterministic fixture, seed script, and real Studio
API seed command, see the
[Studio playground](https://github.com/RSamaium/RPG-JS/tree/master/playground/games/studio).

## Published snapshot

A Studio project has three states of data: the **draft** (editing, test play, the game inside the Studio iframe), a **published RPG snapshot** (an immutable, versioned bundle served publicly) and, for an MMORPG, a private snapshot read by the rooms. A game that players run reads the published snapshot, never the draft.

The Studio server serves the active revision in the layout of the local bundle (`project.json`, `database.json`, `events.json`, `maps/<id>.json`, `media/media-index.json`, `plugins.json`) at `/api/published/<projectId>/<file>`. Use the `published` runtime mode:

```ts
provideStudioGame({
  runtimeMode: "published",
  projectId: "<projectId>",
  bundleBasePath: "https://studio.example/api/published/<projectId>",
})
```

- The data comes from `bundleBasePath`, a path or the complete URL of the snapshot.
- Unlike `offline`, the project id is kept: accounts, saves and the start need it.
- The events of the maps are resolved from the `events.json` of the bundle, whatever the project id. In `online` mode they are never read from the bundle.

### Draft in the Studio iframe

The data source is chosen without a rebuild. A page opened with `?editor` or `?preview` reads the draft from the API (`online`), every other URL reads the published bundle. When the draft routes of the Studio are private, send a preview token: set `previewToken`, or pass it in the URL (`?preview=<token>`). The token is sent in the `x-studio-preview-token` header, never in the URL of a request; a token found in the address is kept for the tab (`sessionStorage`) and taken off the address bar.

### Plugins

`GameDataProvider.getPlugins(projectId?)` returns the enabled plugins of the project, `[{ pluginId, version, scripts: [{ name, tree }] }]`: from `plugins.json` for a bundle (empty when absent) and from `/game/plugins` for the API.

With [`@rpgjs/script`](../guide/scripts), give `provideStudioGame` the `ScriptService` of the game (the one you pass to `provideScripts`) and the plugins install themselves:

```ts
import { ScriptService, provideScripts } from "@rpgjs/script/server"

const scripts = new ScriptService()

// server
createServer({ providers: [provideScripts(scripts), provideStudioGame({ runtimeMode: "published", projectId, scripts })] })
```

- When the server starts, every script of every enabled plugin is installed under the id `<pluginId>/<scriptName>`, with the version of its plugin.
- The plugins follow the data: when the data of the project is invalidated, they are read again. A script whose plugin version changed is replaced, and the scripts of a plugin that is gone or disabled are uninstalled. A script that `ScriptService` refuses is reported by the service (`scripts.errors`) and tried again at the next synchronisation.
- **In an MMORPG, nothing restarts**: with the versioned Cloudflare publication, put the plugins in `shared.plugins` of the version. Every room that applies the version receives them with its map (`plugins` of the map update, read in `map.onBeforeUpdate`), so the scripts and the maps change together; a room that failed to apply a version goes back to the previous one, scripts included, and a room that restarts or wakes up reads the version it runs. Once a version has carried its plugins to a room, that version is the source of truth and the provider is not read for plugins any more.
- The scripts the game installed itself are never touched.
- A shared runtime (`resolveStartup`) has no single project: its host installs the plugins of each project itself, with `syncStudioPluginsToScripts(scripts, plugins)` or `loadStudioPlugins(install, projectId)`.

`scripts` only needs `install(script)` and `uninstall(id)`, so `@rpgjs/studio` does not depend on `@rpgjs/script`. For another interpreter, `installPlugins(plugins)` receives the same list.

#### Blocks of events of a plugin

A plugin can declare blocks of events as data, in `blocks` (by name): a `label`, a `description`, an `icon` and the `schema` of its form (a JSON Schema object). Placed in an event, the block has the type `<pluginId>_<name>` and emits the signal `<pluginId>.<name>` to the scripts, with the fields of its form:

```json
{ "pluginId": "quests", "version": 3, "scripts": [...],
  "blocks": { "finish": { "label": "Finish a quest", "schema": { "type": "object", "properties": { "questId": { "type": "string" } } } } } }
```

```js
// a script of the plugin: the block « Finish a quest » (quests_finish) placed after the elder says thanks
on("quests.finish", (e) => {
  const quest = $data.get("quests_quest", e.questId);
  $player.gold += quest.reward;
});
```

With `scripts` given to `provideStudioGame`, the runtime links them:

- Before the scripts of the plugins are installed, the signals of their blocks are added to the `ScriptService` (`setSignals`), so a script may listen to the block of its plugin or of another one. The fields of the form describe the payload.
- An event, a map, an item or a skill that runs the block emits the signal once, for the player who plays the workflow, with the fields of the block only, and goes on when the listeners are done.
- A workflow without a player (the start of a map) emits nothing.
- A plugin disabled or removed: its blocks no longer run (no executor) and their signals are gone.
- A block whose signal is already a signal of the game (a plugin `battle` with a block `end` gives `battle.end`) emits nothing, with a warning: a plugin cannot fake a signal of the game.
- A block whose type is a block of Studio (`show_text`...) is ignored, with a warning: a plugin never replaces a block of Studio. Only the game can, with `blockExecutors`.
- An executor of the game (`blockExecutors`) for the same block type wins over the one of the plugin.

- Two blocks with the same type (a plugin `a_b` with a block `c`, a plugin `a` with a block `b_c` both give `a_b_c`): the first one keeps it, the other is ignored with a warning.

A shared runtime (`resolveStartup`) has no single project: `syncStudioPluginsToScripts(scripts, plugins)`, called by its host, sets the signals, but the runtime registers no executor for the blocks of the plugins (an event that runs one logs `No executor found`). Such a game gives them itself in `blockExecutors`, made with `studioPluginBlockExecutors(scripts, plugins)`, knowing that these executors are the same for every project of the process. A host other than `ScriptService` takes them with the optional `setSignals(signals)`, `emit(signal, payload, context)` and `setPlugins(plugins)`.

### Record saved while a player is on the map

A map room reads the database of the project when a player joins the map, and the data provider keeps it in a cache. A record the Studio saves afterwards (a troop created in the editor, for example) is not in `map.database()` until the map is loaded again. A game module that cannot find the record it needs calls `refreshStudioDatabase(map)`, on the server:

```ts
import { refreshStudioDatabase } from "@rpgjs/studio/server"

const map = player.getCurrentMap()
if (!map.database()[troopId]) await refreshStudioDatabase(map)
```

- It drops the cache of the project, reads the database again and registers its records in the room. Each call reads the source again, so call it on a miss rather than on every lookup.
- A published game keeps the database of its snapshot, and the `offline` provider has no source to read again: both are left unchanged.
- The server owns the database of the room: nothing is sent by the client. It works in a standalone RPG and in an MMORPG, where each room is refreshed on its own.

## Offline mode

Offline mode lets the game run from exported Studio data without calling the Studio API. Export the project data from Studio into the game public directory, using the default bundle path:

```text
public/
  game-data/
    project.json
    database.json
    events.json
    maps/
      <map-id>.json
    media/
      media-index.json
```

Then configure `provideStudioGame` without `projectId`, or force `runtimeMode` to `"offline"`:

```ts
provideStudioGame({
  runtimeMode: "offline",
});
```

By default, offline data is loaded from `/game-data`. Use `bundleBasePath` only if the exported folder is served from another path:

```ts
provideStudioGame({
  runtimeMode: "offline",
  bundleBasePath: "/my-game-data",
});
```

Offline database records are normalized before they are registered in RPGJS. Studio skill records are available to RPGJS skills automatically with their `spCost`, `hitRate`, `power`, and `coefficient` fields, and enemies can learn skills referenced by their `skills` array.

The project can define hero skill progression with `skills` or `skillsToLearn`. At runtime, `provideStudioGame()` creates a default RPGJS class containing those entries, then RPGJS learns each skill when the configured level is reached:

```json
{
  "skills": [
    { "level": 1, "skillId": "slash-id" },
    { "level": 5, "skillId": "fire-id" }
  ]
}
```

Studio listens to the RPGJS `player.onSkillChange` hook and displays a notification when the hero learns or forgets a skill.

Enemy records can also drive action-battle AI. Use `behavior` on the enemy to set fields such as `enemyType`, `behaviorKey`, `visionRange`, `attackRange`, `attackCooldown`, `dodgeChance`, `dodgeCooldown`, `fleeThreshold`, `attackPatterns`, `patrolWaypoints`, `groupBehavior`, or the nested behavior gauge options. The older `aiBehavior` field is still accepted as a compatibility alias. Every learned enemy skill is evaluated from its action mode, targeting range, area mask, SP cost, and cooldown. `attackSkillId` gives one skill priority without disabling normal attacks or the other learned skills.

### Skill workflow triggers

Studio skills may declare `workflowTriggers` that reference Studio block
collections:

```json
{
  "workflowTriggers": [
    { "phase": "cast", "blockCollectionId": "cast-workflow" },
    { "phase": "impact", "blockCollectionId": "impact-workflow" },
    { "phase": "defeat", "blockCollectionId": "defeat-workflow" }
  ]
}
```

This is a Studio orchestration feature built on RPGJS's native skill `onUse`
hook. It does not add a second engine hook. Studio preserves the default skill
effect, waits for projectile impact when applicable, then executes the blocks
from the referenced collection. The block context exposes the caster as the
player and the affected map event as the current event when one exists. A skill
workflow can call or spawn Common Events through the corresponding blocks.

### Item workflow triggers

Studio item records expose fields and workflow phases according to their item
type:

- regular items expose `hpValue`, `mpValue`, `hitRate`, `consumable`,
  `onAdd`, `onUse`, `onUseFailed`, and `onRemove`;
- weapons and armors expose their equipment statistics, parameter modifiers,
  `onAdd`, `onRemove`, and `onEquip`;
- weapons and armors do not expose `consumable`, `onUse`, or `onUseFailed`.

`hitRate` is edited as a percentage from 0 to 100 and normalized to the
native RPGJS `hitRate` value from 0 to 1. An equipment `onEquip` workflow can
test `variables.equip`: it is `true` after equipping and `false` after
unequipping.

```json
{
  "itemType": "weapon",
  "atk": 12,
  "workflowTriggers": [
    { "phase": "onAdd", "blockCollectionId": "sword-found" },
    { "phase": "onEquip", "blockCollectionId": "sword-equipped" }
  ]
}
```

The runtime maps these workflows to the native item hooks. Workflow blocks run
in order for each player, can call Common Events, and keep the normal RPGJS item
or equipment behavior.

### Observe the blocks a game runs

`observeBlockExecution` tells which blocks the game runs and which ones fail, in
every workflow: events, Common Events, items, skills and maps. A tool around the
game, such as the journal of a test play, can listen to it:

```ts
import { observeBlockExecution } from "@rpgjs/studio/server"

const stop = observeBlockExecution(({ phase, blockType, blockId, params, context, depth, error }) => {
  if (phase === "missing") console.warn(`No executor for ${blockType} [${blockId}]`)
  if (phase === "error") console.error(`${blockType} [${blockId}] failed for ${context.player?.id}`, error)
  if (phase === "end" && blockType === "show_choices") {
    console.log("chose", context.getVariable?.("lastChoice"))
  }
})

// later
stop()
```

| Phase | When |
| --- | --- |
| `start` | before the executor of the block runs |
| `end` | after it resolved; `context` holds what the block wrote, such as `lastChoice` |
| `error` | the executor threw; the error still stops the workflow |
| `missing` | no executor exists for the type of the block; the block is skipped |

An error is told once in a run, by the block that threw it, even when a parent block
that runs its own children (`show_choices`, `conditional_branch`) throws it again; the
same error thrown in another run is told again. An
observer that throws does not stop the game: its error is caught and logged as a
warning. Adjacent `show_cinematic` blocks play as one sequence, and each block is
still told: when the sequence fails, each of its blocks is told as failed. `depth`
is 0 for the blocks of the workflow, and one more for the children of a block and
for the blocks a block runs itself: the answer chosen in `show_choices`, a branch of
`conditional_branch`, the blocks of a Common Event, or the blocks a custom executor
runs with `executeBlocksRecursively` (from `@rpgjs/studio/runtime`, where
`observeBlockExecution` is exported too).

The same Studio enemy definition can be placed on a map more than once. The
runtime keeps the first placement's legacy id and assigns deterministic ids
such as `enemy-id::2` to later placements, while preserving `sourceEventId` for
database lookups. Each placement therefore gets its own sprite, hitbox, HP,
Battle AI state, and defeat lifecycle.

## Built-in GUI settings

Studio projects can bind the native Title Screen, Hotbar, HUD, and Main Menu
roles. A `null` `guiId` selects the built-in RPGJS component and leaves room
for a future Studio GUI definition:

```json
{
  "menus": {
    "titleScreen": { "enabled": true, "guiId": null },
    "hotbar": {
      "enabled": true,
      "guiId": null,
      "settings": { "content": "mixed", "slotCount": 8 }
    },
    "hud": { "enabled": true, "guiId": null },
    "mainMenu": { "enabled": true, "guiId": null }
  },
  "keyboardControls": {
    "back": "escape"
  }
}
```

The client applies Title Screen and HUD visibility. The server starts directly
when the project disables the Title Screen, controls Main Menu availability,
and remains authoritative for Hotbar state. The configured Back key and the
mobile Back touch button produce the same logical action.

Map settings do not override the Hotbar. Studio workflows and events use the
`set_hotbar` block to display it with `skills`, `items`, or `mixed` content and
1 to 10 slots, or to hide it without clearing persistent assignments.

## Auto mode

Use `"auto"` when the game should try the exported bundle first, then fall back to Studio if local data is missing:

```ts
provideStudioGame({
  projectId: "your-project-id",
  runtimeMode: "auto",
});
```

## Start without a title screen

Set `displayTitleScreen: false` to enter the starting map as soon as the
server accepts the connection, in both standalone RPG and MMORPG modes:

```ts
provideStudioGame({
  projectId: "your-project-id",
  startMapId: "requested-map",
  displayTitleScreen: false,
});
```

The server initializes the built-in default player stats, then transfers the
player to `startMapId` or to the starting map defined by the Studio project.
An explicit `displayTitleScreen: false` enables startup even if the project
metadata cannot be loaded or its title screen is enabled. Provide `startMapId`
when startup must work without project metadata. Character selection is still
honored when project data is available, unless `skipCharacterSelect` is true.
When `displayTitleScreen` is omitted, the project setting controls the title flow.
`autoStart: true` remains an explicit immediate-start override.

## Options

- `projectId`: Studio project identifier. When provided, the default runtime mode is `"online"`.
- `runtimeMode`: data loading strategy. Use `"online"`, `"offline"`, or `"auto"`.
- `bundleBasePath`: public path for exported Studio data. Defaults to `/game-data`.
- `displayTitleScreen`: `false` skips the title screen and starts immediately; `true` retains the title flow unless `autoStart: true` overrides it.
- `autoStart`: initialize the player and enter the starting map immediately on
connection. Defaults to `false`.

Studio projects can instead persist `menus.titleScreen.enabled: false`; the
Studio runtime then enables immediate startup automatically. Explicit
`autoStart` remains useful for non-Studio configuration and overrides.
- `startMapId`: force the map used to start the player.
- `skipCharacterSelect`: skip actor selection during an automatic direct-map startup.
- `resolveStartup`: resolve a player-specific `title`, `new-game` or `direct` startup after
  MMORPG authentication. See [Share one server between Studio projects](#share-one-server-between-studio-projects).
- `streaming`: authoritative Studio v2 chunk settings for MMORPG mode. Set it to
  `false` only when another server map provider replaces the built-in streaming
  adapter. Standalone mode always uses the direct loader. Its options are
  `chunkSize`, `loadRadius`, and `retainRadius`.
- `debugCollisions`: display Studio collision debug overlays. This is a shortcut for the built-in Studio debug plugin.
- `terrainWorker`: start the terrain worker of the game, which has its own drawings. See [Terrain drawings](#terrain-drawings).
- `studioPlugins`: attach Studio client-side map renderer plugins. See [Create a Studio plugin](/studio/plugins).

### Loading screen and next maps

The loading screen shows the [loading bar](/guide/scene-transitions#the-loading-bar), which `provideClientGlobalConfig({ loading })` replaces. With a `transition`, the effect takes its place.

In standalone mode, the pictures of the next map are loaded in advance, according to `preload`. An event of a Studio map announces its destination with a `leadsTo` field that holds the id of the map. In MMORPG mode nothing is loaded in advance. See [Transitions and loading](/guide/scene-transitions#load-the-next-map-in-advance).

### Terrain loading

The terrain of a Studio map is painted chunk by chunk in web workers:

- up to four workers paint at once: half of the processor at most, and two where the device has 4 GB of memory or
  less. The ones added for a large map are closed after 20 seconds without work;
- the map is ready as soon as the chunks in view are painted. What is around the view is painted next, and the chunks
  asked before the camera moved give way to the ones in view;
- when a map opens, the terrain is painted around the hero as soon as their position is received, without waiting for
  the camera to reach them. After one second without a position, what the camera shows is painted. A camera that follows
  another target, or a scaled map, starts from what the camera shows;
- a large hole, such as the streets of a city, is drawn for the chunk being painted and not for the whole map;
- the canvases that only help to paint a river or a wall, which can be as large as the map, are released as soon as they
  are used. The worker that paints the walls is closed after 20 seconds without work;
- while chunks are missing, the whole map lies under them as a sketch in the mean colors of its terrains, and a chunk
  painted after the map is shown fades in. A zoom out during the loading shows no hole.

There is nothing to configure, unless the game has its own [terrain drawings](#terrain-drawings). Where workers are not available, the page paints the terrain itself, without the sketch.

A tool that edits a map can call `setStudioTerrainChunkSize(size)` from `@rpgjs/studio` before the map is loaded: small
chunks make a stroke cheap to draw again, and the whole map is then painted ahead (up to 32 million pixels), since an
edited map is often zoomed out.

### Terrain drawings

A game can draw over its grounds (a strip along the edge of a floor, a pattern, a border), between two grounds (grass over a path)
and its own walls. A drawing receives pixels and returns pixels. It works in standalone RPG and MMORPG modes, on the client only: the data and the collisions of the map do not change.

#### Over a ground

A texture of a terrain asks for a drawing with its render mode:

```json
{ "id": "floor", "index": 2, "defaultRenderMode": { "type": "custom", "shaderKey": "edge-strips", "params": { "size": 6 } } }
```

Register the drawing in its own file:

```ts
// terrain-drawings.ts
import { registerTerrainDrawings } from "@rpgjs/studio/terrain";

registerTerrainDrawings({
  presets: {
    "edge-strips": {
      // how far from a pixel the drawing reads the mask
      margin: (params) => Number(params.size ?? 6),
      draw({ width, height, mask, params }) {
        const size = Number(params.size ?? 6);
        const pixels = new Uint8ClampedArray(width * height * 4);
        const isFloor = (x: number, y: number) =>
          x < 0 || y < 0 || x >= width || y >= height || mask[(y * width + x) * 4 + 3] > 127;
        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            const isInside = isFloor(x - size, y) && isFloor(x + size, y) && isFloor(x, y - size) && isFloor(x, y + size);
            if (isFloor(x, y) && !isInside) pixels.set([90, 60, 40, 255], (y * width + x) * 4);
          }
        }
        return pixels;
      },
    },
  },
});
```

#### The terrain worker

The terrain is painted by a worker, which needs the same file. Make a worker that imports it, and give it to the game:

```ts
// terrain.worker.ts
import "./terrain-drawings";
import "@rpgjs/studio/terrain-worker";
```

```ts
// config.client.ts
import "./terrain-drawings";

provideStudioGame({
  terrainWorker: () => new Worker(new URL("./terrain.worker.ts", import.meta.url), { type: "module" }),
});
```

#### What a drawing receives

The `draw` of a preset receives:

- `width` and `height`: the size of the buffers, which cover the chunk being painted and the margin around it;
- `mask`: RGBA pixels, opaque where the ground is;
- `originX` and `originY`: the place of the buffers on the map. Place a pattern from them, so that it continues from one chunk to
  the next;
- `tileSize`, `params` (those of the render mode) and `textureId`;
- `texture(id?)`: the pixels of a texture of the terrain and its `metadata`, or those of the ground itself without an id. The
  fields of a texture that RPGJS does not know are in `metadata.extra`.

It returns `width` x `height` RGBA pixels, which are laid over the ground. What to know:

- a drawing gives the same pixels for the same place of the map: no random number, no clock;
- a `margin` that is too small shows a seam between two chunks. Without `margin`, three tiles are read;
- without `terrainWorker`, the page itself paints the maps that use a registered drawing. `groundEdges` is used by every map with
  several grounds. The result is the same, but the game
  can stutter while a map opens. The page also does it, with a warning, when the worker does not register the drawing;
- an unknown `shaderKey` paints the ground without drawing. A drawing that throws, or returns the wrong size, is skipped. Both
  warn once in the console;
- a drawing with the key of a drawing of RPGJS (`carpet`, `grass-edge`...) replaces it;
- only a terrain painted with a control texture has the `presets`, not a terrain stored as a grid of tiles. Both have the ground
  edges and the walls.

#### Between two grounds

`groundEdges` is drawn once the grounds of a chunk are composed. There is one for the game:

```ts
registerTerrainDrawings({
  groundEdges: {
    margin: () => 10,
    draw({ width, height, grounds, ground, pixels }) {
      const drawn = new Uint8ClampedArray(pixels.length);
      const grass = grounds.indexOf("grass");
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          if (ground[y * width + x] === grass) continue;
          // grass hangs over the ground below it
          for (let distance = 1; distance <= 10 && distance <= y; distance += 1) {
            if (ground[(y - distance) * width + x] !== grass) continue;
            drawn.set([70, 150, 60, 255], (y * width + x) * 4);
            break;
          }
        }
      }
      return drawn;
    },
  },
});
```

`draw` receives `width`, `height`, `originX`, `originY`, `tileSize` and `texture(id)` as above, and:

- `grounds`: the ids of the textures used as grounds;
- `ground`: for each pixel, the index of its ground in `grounds`, or `-1`;
- `pixels`: what is already drawn. Change a copy of it, or return only what goes over it.

`margin` receives the textures used as grounds, to read their `extra`.

#### Walls

A wall whose `params.wallStyle` is the key of a registered wall is drawn by the game, in two parts:

```ts
registerTerrainDrawings({
  walls: {
    plain: {
      // on the floor, always under the characters: the top of the wall
      base({ width, height, mask }) {
        const pixels = new Uint8ClampedArray(width * height * 4);
        for (let offset = 0; offset < mask.length; offset += 4) {
          if (mask[offset + 3] > 127) pixels.set([120, 110, 100, 255], offset);
        }
        return pixels;
      },
      // what stands up and can hide a character: the face
      face({ width, height, mask, faceHeight }) {
        const pixels = new Uint8ClampedArray(width * height * 4);
        for (let y = 1; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            const offset = (y * width + x) * 4;
            if (mask[offset + 3] > 127) continue;
            for (let distance = 1; distance <= faceHeight && distance <= y; distance += 1) {
              if (mask[offset - distance * width * 4 + 3] <= 127) continue;
              pixels.set([170, 155, 140, 255], offset);
              break;
            }
          }
        }
        return pixels;
      },
    },
  },
});
```

Both receive `width`, `height`, `originX`, `originY`, `tileSize`, `texture(id)`, the `params` of the wall, and:

- `mask`: RGBA pixels, opaque where the top of the wall is;
- `faceHeight`: the height of the face, in pixels. The buffers have room for it below the mask.

The buffers cover the whole wall, so a wall has no `margin`. A part that is not given draws nothing. The shadow that the lights of
the map give to the wall starts from the bottom of the `face`. An unknown `wallStyle` draws the default wall, and warns once. A part
that throws is not drawn, but the wall still blocks the characters: its collisions do not depend on its drawing.

### Element motions

A game can move the placed elements of a map: grass in the wind, a bush someone walks through. An element names its motion, in its
element set or in its placement on the map (the placement wins):

```json
{ "id": 3, "tilesetId": "plants", "x": 384, "y": 240, "motion": "wind" }
```

Register the motions once, in a file imported by the page. It can be the file of the terrain drawings: the worker ignores them.

```ts
import { registerElementMotions } from "@rpgjs/studio/terrain";

registerElementMotions({
  wind(element, { seconds, wind, walkers }) {
    const walker = walkers.find(({ x, y }) => Math.abs(x - element.x) < element.width / 2 && Math.abs(y - element.y) < 24);
    // someone is in it: it bends away from them
    if (walker) return { skewX: walker.x > element.x ? 0.5 : -0.5, scaleY: 0.8 };
    const breeze = Math.sin(seconds * 2 + element.x / 40) * 0.05;
    return { skewX: breeze - wind.direction * wind.strength * 0.3 };
  },
});
```

A motion runs on each frame, so keep it light. It receives the element (`id`, `motion`, `x` and `y` of the middle of its foot,
`width`, `height`, and `data`, the element with the fields of the game) and:

- `seconds`: the time since the map is shown, and `elapsed`, the time since the previous frame;
- `wind`: the `direction` (from `-1`, to the left, to `1`, to the right) and the `strength` of the wind of the weather. Both are
  `0` without weather;
- `walkers`: the players and the events in view or close to it, with their `id`, their `type` and the `x` and `y` of their feet.

Every place and size is in map pixels, also on a scaled map. The motion returns what changes, around the foot of the element:

- `skewX`: how much it leans, in radians. A positive value leans the top to the left, as in PixiJS;
- `scaleX` and `scaleY`: its width and its height, `1` at rest.

Keep in mind:

- it is client side only, in standalone RPG and MMORPG modes. Only the picture moves: the collisions, the shadow, the light and
  the depth of the element stay in place;
- only the elements in view are moved, and none when the player asks their system for reduced motion;
- a motion that is not registered, or that throws, leaves the element at rest and warns once in the console;
- Studio has no control for `motion` yet: set it in the data of the map or of the element set.

### Terrain collision contours

In standalone RPG and MMORPG games, Studio hole and water borders are generated
from the final painted surface. Paint strokes are combined and erase operations
are applied in their recorded order. Overlapping strokes do not create internal
walls; erased paths and islands retain their own boundaries. Always-low elements
such as bridges clear only the portion of a border they cover.

Contours are sampled at two-pixel resolution for ordinary maps and simplified
within three pixels. Very large features use a coarser grid to bound temporary
memory. Physics uses small convex pieces along these contours, rather than a
single filled polygon that would block islands or other walkable interiors.
The same geometry generator is used by server-authoritative collisions, client
prediction, and collision debugging; enabling debug collisions does not alter
movement rules.

### Liquid contacts and submerged scenery

Liquid borders derive their dominant, light and dark colors from the opaque
pixels of the selected texture's atlas region. This works with water, lava,
mud and custom materials without classifying their names. Existing `border`
and `foam` settings remain supported: disabling foam keeps a subtle dark contact;
disabling the border removes contact accents. If pixels cannot be read,
`fillColor` provides the palette; without either, no colored accent is added.

Static scenery placements can opt into visual immersion in map data:

```json
{
  "id": 3,
  "tilesetId": "rocks",
  "x": 384,
  "y": 240,
  "submersion": { "depth": 0.2 },
  "extractGroundShadow": true
}
```

`depth` is the proportion of the element's rendered height that may be immersed,
from `0` to `1`. Omit it or use zero to disable the effect. Only pixels that also
intersect liquid are tinted and attenuated. Filled holes use their projected
surface at the current fill level, including erased areas. Terrain layers marked
with the existing `water` render mode also support immersion. Contact follows
sprite alpha, after `extractGroundShadow` separates an embedded shadow when enabled;
transparent corners never acquire rectangular foam. Scaled elements and draw-rule
segments retain their position and display order.

The placement option survives direct map loading and authoritative chunk streaming.
It is a client rendering effect in both standalone RPG and MMORPG games: it changes
neither collisions nor position nor server authority. There is no new external
Studio editor control in this contribution; set the property in map data.

Palettes and liquid masks are cached, and an element's composed pixels are reused
until its artwork, placement, depth or terrain revision changes. Stream updates
invalidate affected rendered state; discarded elements release their cached pixels.
No sprite-pixel reads or contour reconstruction run in the animation tick.

### Enemy attack timing overrides

An enemy's `behavior.attackProfiles` can override `melee`, `combo`,
`charged`, `zone`, and `dashAttack`. Each profile accepts millisecond values:

```json
{
  "behavior": {
    "attackCooldown": 900,
    "attackProfiles": {
      "melee": {
        "startupMs": 250,
        "activeMs": 120,
        "recoveryMs": 350,
        "cooldownMs": 1100
      }
    }
  }
}
```

Leave fields absent to inherit runtime defaults. Preparation, recovery and
cooldown accept zero; active duration must be at least 1 ms. Invalid values are
ignored. The global attack cooldown also applies. The legacy `aiBehavior`
object supports the same fields. Studio exposes these overrides in the enemy AI
settings; the runtime applies them to both standalone RPG and MMORPG enemies.
