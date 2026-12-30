---
title: "Transitions and loading"
description: "Play an effect between two maps, gameplay rooms or battles, customize the loading bar, and load the next map in advance."
---

# Transitions and loading

When the player changes map, enters a gameplay room or starts a turn-based battle, the client can cover the screen with an effect, load the next scene behind it, then reveal it. If the loading lasts, a progress bar appears.

The server may choose the effect, because it decides the trip. Only the client draws it. Everything on this page works in standalone RPG mode and in MMORPG mode, except where it says otherwise.

## Choose a transition

Give a default to the whole game:

```ts
import { provideClientGlobalConfig } from "@rpgjs/client";

provideClientGlobalConfig({
  transition: { id: "iris", duration: 800 },
});
```

Without it, the scene changes at once, as before.

A destination can have its own transition:

```ts
// A map
@MapData({ id: "cave", file: "cave.tmx", transition: { id: "wipe", direction: "down" } })
export class CaveMap extends RpgMap {}

// A gameplay room
@RpgRoom({ path: "arena-{id}", kind: "arena", transition: "shatter" })
export class ArenaRoom extends RpgGameplayRoom {}
```

And so can a single trip:

```ts
await player.changeMap("cave", "entrance", { transition: "crossfade" });
await player.changeRoom({ kind: "arena", params: { id: "42" } }, { transition: "swirl" });
```

The most precise choice wins: the trip, then the destination, then the default of the client. `"none"` changes the scene at once, even when there is a default.

### Effects

| Id | Effect |
|---|---|
| `fade` | Fades to a plain color, then to the next scene. |
| `iris` | A circle closes on the player, then opens. |
| `wipe` | The color slides over the screen. |
| `blocks` | Tiles cover the screen. |
| `title` | A plain screen with the text of `title`. |
| `crossfade`, `dissolve` | The previous scene melts into the next one. |
| `scroll` | The next scene pushes the previous one. |
| `shatter`, `swirl` | The previous scene breaks or spins: made for battles. |
| `none` | No effect. |

### Options

| Option | Meaning |
|---|---|
| `id` | The effect. |
| `duration` | Duration of the cover, then of the reveal, in milliseconds. Default: `500`. |
| `color` | Color that covers the screen. |
| `direction` | `"up"`, `"down"`, `"left"` or `"right"`, for `wipe` and `scroll`. Default: the way the player faces. |
| `title` | Text of the `title` effect. |
| `keepGuis` | Ids of the GUIs that stay visible. |

Every effect becomes a short fade for a player who asks their system for less motion.

### HUD and menus

The GUIs (HUD, hotbar, menus) fade out with the scene and come back with the next one. They are not closed, so they keep their state. This applies to CanvasEngine and Vue GUIs. Keep some of them visible with `keepGuis`:

```ts
provideClientGlobalConfig({
  transition: { id: "fade", keepGuis: ["chat"] },
});
```

### Turn-based battles

A battle has two transitions, `enter` and `exit`. See [Turn-based battle customization](/combat/turn-based/customization#client-options-turnbattleclientoptions).

```ts
provideTurnBattleClient({
  transition: { enter: { id: "shatter", duration: 1000 }, exit: "fade" },
});
```

### Behind your own screen

On the client, `engine.startTransition()` covers the screen, runs `onCovered`, then reveals the result:

```ts
await engine.startTransition(
  { id: "swirl", duration: 900, keepGuis: ["my-mini-game"] },
  { onCovered: () => gui.display("my-mini-game") },
);
```

When `onCovered` returns a promise, the reveal waits for it.

### Your own effect

Declare a CanvasEngine component in the `transitions` of a client module, and use its id like a built-in one:

```ts
import { defineModule, type RpgClient } from "@rpgjs/client";
import Curtain from "./curtain.ce";

export default defineModule<RpgClient>({
  transitions: [{ id: "curtain", component: Curtain }],
});
```

The engine moves the effect, and the component only draws it:

```html
<Graphics draw={draw} />

<script>
  import { inject, RpgClientEngine } from "@rpgjs/client";

  const { data } = defineProps();
  const { progress, color } = data();
  const engine = inject(RpgClientEngine);

  const draw = (g) => {
    g.rect(0, 0, engine.width(), engine.height() * progress()).fill(color ?? "#000000");
  };
</script>
```

`data()` holds the options of the transition and these signals:

| Signal | Meaning |
|---|---|
| `phase` | `"cover"`, then `"hold"` while the scene loads, then `"reveal"`. |
| `progress` | `0` when the scene is visible, `1` when the screen must be covered. |
| `loading` | True once the loading lasts: draw your own progress here if you want one. |

## The loading bar

A bar appears in the middle of the screen when a transition waits for the next scene for more than 0.4 seconds. It follows what is really loaded: the map, its pictures, then the characters. The time left is unknown, so the bar moves on slowly while it waits. It never goes back, and it is full only when the scene is ready.

Change its colors in CSS:

```css
:root {
  --rpg-ui-loading-color: #82d7ff;
  --rpg-ui-loading-frame: #456;
  --rpg-ui-loading-shine: #ffffff;
}
```

Or replace it with your own component. The engine still decides when to show it:

```ts
import MyLoading from "./my-loading.ce";

provideClientGlobalConfig({ transition: "fade", loading: MyLoading });
```

```html
<Text text={label} x={x} y={y} anchor={[0.5, 0.5]} color="#ffffff" />

<script>
  import { computed } from "canvasengine";

  const { progress, width, height } = defineProps();
  const label = computed(() => `${Math.round(progress() * 100)} %`);
  const x = computed(() => width() / 2);
  const y = computed(() => height() / 2);
</script>
```

| Prop | Meaning |
|---|---|
| `progress` | From `0` to `1`. |
| `step` | `"scene"`, `"assets"` or `"characters"`. |
| `sceneId` | Id of the map or gameplay room. |
| `width`, `height` | Size of the screen. |

Studio uses the same component for its own loading screen, also without a transition.

With your own map loader, count each picture with `sceneLoading.track()`. See [provideLoadMap](/advanced/provide-load-map#show-the-progress).

### When the page opens

The page can show the bar before the game code is loaded. Load `@rpgjs/ui-css` in the page and write this in `index.html`:

```html
<body class="rpg-ui-app">
  <div id="rpg-splash" class="rpg-ui-splash" role="status" aria-label="Loading">
    <div class="rpg-ui-splash__bar" aria-hidden="true"><i></i></div>
  </div>
  <div id="rpg"></div>
</body>
```

The engine fills it while the first map loads. The former `rpg-ui-splash__spinner` still works.

## Load the next map in advance

While the player walks, the client can download the files of the map they are about to enter. The trip is then much shorter. The strategy is set with `preload`:

```ts
provideClientGlobalConfig({ preload: "auto" });
```

| Value | What is loaded in advance |
|---|---|
| `"auto"` (default) | The closest exit, when the player comes near: 600 pixels, or 1200 on a connection under 8 Mbit/s. Nothing under 1 Mbit/s. |
| `"all"` | Every exit of the map, the closest first. |
| `"none"` | Only the maps asked by `player.preloadMap()`. |
| A function | What you decide. |

One map loads at a time, with a low priority, and never while a scene loads. When the browser says that the player saves data, only your own function can load something. A map loaded in advance is a download for nothing if the player turns back: `"auto"` limits that, `"all"` does not.

Your own strategy receives each exit that is not loaded yet, about twice per second:

```ts
provideClientGlobalConfig({
  preload: ({ map, distance, nearest, network }) =>
    !network.saveData && (map.id === "castle" || (nearest && distance < 300)),
});
```

`network.mbps` is the measured speed, or `undefined` while it is unknown.

### Tell where the exits are

The neighbors in a [world](/guide/create-world) are known. For a door, a stairway or a teleporter, add `leadsTo` to the event:

```ts
@EventData({ name: "cave-door", leadsTo: "cave" })
export class CaveDoor extends RpgEvent {
  onPlayerTouch(player: RpgPlayer) {
    player.changeMap("cave", "entrance");
  }
}
```

`leadsTo` moves nobody: it only announces the trip. An event written as an object takes the same field. The server sends the exits when the player enters the map, and again when such an event is added or removed.

<Warning>
In MMORPG mode, the client receives the place of every event with `leadsTo` that the player may see, even far away. Leave `leadsTo` out of a door that must stay secret.
</Warning>

For a trip that no event announces, ask from the server:

```ts
player.preloadMap("castle");
await player.showText("Hold on, the carriage leaves...");
await player.changeMap("castle", "gate");
```

### Which maps can be loaded in advance

It depends on the map loader:

| Loader | Loaded in advance |
|---|---|
| Studio, standalone | Yes. |
| Tiled, standalone | Yes: the TMX and TSX files and the pictures of the tilesets. |
| Studio and Tiled, MMORPG | No: the client never reads a map it is not on. |
| `provideLoadMap()` | Yes, when you give it a `preload` function. See [provideLoadMap](/advanced/provide-load-map#load-a-map-in-advance). |

The files are kept by the HTTP cache of the browser, so the server of the pictures must allow it (`Cache-Control`).
