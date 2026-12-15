/**
 * The mapping between the hooks of RPGJS and the signals of scripts, as data. Each binding says which hook of which module scope it
 * listens to, and turns the arguments of the hook into what a signal carries and the context it happened in. The default bindings
 * are the signals of the game; add your own with the `bindings` option of `provideScripts`, for example to turn a hook of
 * the projectiles or of a plugin into a signal.
 */
import type { RpgEvent, RpgGoldChangePayload, RpgItemChangePayload, RpgMap, RpgMapTickPayload, RpgPlayer, RpgPlayerRoom } from "@rpgjs/server";
import type { SignalDesc } from "../core/filter";
import type { SignalContext } from "./service";
import { describeRoom } from "./world";
import type { RpgShape } from "@rpgjs/common";
import type { HotbarChangePayload, ProjectileDestroyHookContext, ProjectileServerState, ProjectileTargetHitContext } from "@rpgjs/server";

/** Where a hook lives in a server module of RPGJS: `player`, `event`, `map`, `room`, `engine` or `projectiles`. */
export type HookScope = "player" | "event" | "map" | "room" | "engine" | "projectiles" | (string & {});

/** What a hook gives a signal: its payload, and where it happened (the player the scripts act for, the map, the event). */
export interface SignalEmission {
  payload: Record<string, unknown>;
  context: SignalContext;
}

/**
 * What the `emit` of a binding returns: one emission, one per player, or nothing.
 *
 * @example
 * ```ts
 * signalBinding<[RpgMap]>({
 *   signal: "map.dawn", scope: "map", hook: "onDawn",
 *   describe: { doc: "The sun rises on a map.", payload: {} },
 *   // once for each player of the map, since a script acts for a player
 *   emit: (map) => map.getPlayers().map((player) => ({ payload: {}, context: { player, map } })),
 * })
 * ```
 */
export type SignalEmissions = SignalEmission | SignalEmission[] | undefined;

/**
 * A hook of RPGJS turned into a signal. `TArgs` are the arguments of the hook, in the order RPGJS gives them.
 *
 * @example
 * ```ts
 * signalBinding<[RpgPlayer, SkillChangePayload]>({
 *   signal: "player.skillChange",
 *   scope: "player",
 *   hook: "onSkillChange",
 *   describe: { doc: "A skill is learned or forgotten.", payload: { skill: { type: "string" } } },
 *   emit: (player, change) => {
 *     return { payload: { skill: change.skill }, context: { player } };
 *   },
 * })
 * ```
 */
export interface SignalBinding<TArgs extends unknown[] = unknown[]> {
  /** The name scripts listen to: `<what>.<what happened>`. */
  signal: string;
  scope: HookScope;
  /** The name of the hook in that scope: `onLevelUp`. */
  hook: string;
  /** What the signal carries. Needed for a signal that the game does not already have. */
  describe?: SignalDesc;
  /**
   * The hook does not wait for the scripts, and a player whose scripts still run for this signal skips it. For a hook that RPGJS
   * waits for and calls often, such as `onTick` of a map: a script that waits (`wait`, `showText`) would otherwise stop the map.
   */
  background?: boolean;
  /**
   * With `background`: each call of the hook runs the scripts, even when they still run for this signal and this player. For a
   * hook called once per occasion (`onConnected`): a player who connects again while a listener of the last connection still waits
   * gets the listeners of this connection too.
   */
  overlap?: boolean;
  /**
   * The hook asks the scripts before the game acts, and waits for no promise: the signal is emitted with `ScriptService.emitSync`
   * and the hook returns the reply (its `reply` in the catalog), or nothing. `emit` must then answer at once (no promise).
   */
  reply?: boolean;
  /**
   * Gives the payload and the context of the signal, or nothing to emit nothing (a player who is on no map, say). A list emits the
   * signal once per entry: a hook of a map, for each of its players. Not called while no script listens to the signal.
   */
  emit(...args: TArgs): SignalEmissions | Promise<SignalEmissions>;
}

/** Types the arguments of the hook of a binding. */
export function signalBinding<TArgs extends unknown[]>(binding: SignalBinding<TArgs>): SignalBinding {
  return binding as unknown as SignalBinding;
}

/**
 * The zone of an `onInShape` / `onOutShape` hook. The map sends `execMethod("onInShape", [player, shape])`, which gives a module
 * hook `(player, player, shape)`, so the zone is the argument that is one rather than the second one.
 */
const zoneOf = (args: unknown[]): RpgShape | undefined =>
  args.find((a): a is RpgShape => !!a && typeof (a as { playerIsIn?: unknown }).playerIsIn === "function");
const shapePayload = (shape: RpgShape, eventId = "") => ({
  shape: { name: String(shape.name), x: Number(shape.x), y: Number(shape.y), width: Number(shape.width), height: Number(shape.height), eventId },
});
/** The player of an `onDetectInShape` / `onDetectOutShape` hook of an event: the argument that is a player, not the event or the zone. */
const detectedPlayer = (event: RpgEvent, args: unknown[]): RpgPlayer | undefined =>
  args.find((a): a is RpgPlayer => !!a && a !== event && typeof (a as { playerIsIn?: unknown }).playerIsIn !== "function"
    && typeof (a as { isEvent?: unknown }).isEvent === "function" && !(a as { isEvent(): boolean }).isEvent());
/** A zone attached to an event: players entering and leaving it fire the signals of the zones, with the id of the event. */
const attachedZone = (signal: "player.inShape" | "player.outShape", hook: "onDetectInShape" | "onDetectOutShape") =>
  signalBinding<[RpgEvent, ...unknown[]]>({
    signal, scope: "event", hook,
    emit: (event, ...args) => {
      const shape = zoneOf(args), player = detectedPlayer(event, args);
      return shape && player ? { payload: shapePayload(shape, String(event.id)), context: { player, event } } : undefined;
    },
  });

/** A tile the player stands on or walks against, whose properties have `interactive: true`, by player: it fires once per tile. */
const touchedTiles = new WeakMap<object, string>();
const FACING_STEP: Record<string, [number, number]> = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
/** The tiles a player touches: the one under its center and the one just ahead of it, where it faces. */
function touchedTile(player: RpgPlayer): { x: number; y: number; properties: Record<string, unknown> } | undefined {
  const map = player.getCurrentMap?.() as any;
  const tiled = map?.tiled;
  if (!tiled || typeof tiled.getTileByPosition !== "function") return undefined;
  const tileWidth = Number(tiled.tilewidth), tileHeight = Number(tiled.tileheight);
  if (!(tileWidth > 0 && tileHeight > 0)) return undefined;
  const p = player as any, box = typeof p.hitbox === "function" ? p.hitbox() : { w: 0, h: 0 };
  const read = (v: unknown) => Number(typeof v === "function" ? (v as () => unknown)() : v) || 0;
  const cx = read(p.x) + (Number(box?.w) || 0) / 2, cy = read(p.y) + (Number(box?.h) || 0) / 2;
  const [fx, fy] = FACING_STEP[String(typeof p.direction === "function" ? p.direction() : p.direction)] ?? [0, 0];
  const ahead = { x: cx + fx * ((Number(box?.w) || 0) / 2 + 2), y: cy + fy * ((Number(box?.h) || 0) / 2 + 2) };
  for (const point of [{ x: cx, y: cy }, ahead]) {
    const x = Math.floor(point.x / tileWidth), y = Math.floor(point.y / tileHeight);
    if (x < 0 || y < 0 || x >= Number(tiled.width) || y >= Number(tiled.height)) continue;
    const info = tiled.getTileByPosition(point.x, point.y, [0, 0], { populateTiles: true });
    const properties = Object.assign({}, ...((info?.tiles ?? []) as any[]).map((tile) => tile?.properties ?? {})) as Record<string, unknown>;
    if (properties["interactive"] === true) return { x, y, properties: JSON.parse(JSON.stringify(properties)) };
  }
  return undefined;
}
/** The tags of a thing of the game as a signal gives them: a list of strings, each once, empty when it has none. */
const tagList = (value: unknown): string[] =>
  Array.isArray(value) ? [...new Set(value.filter((tag): tag is string => typeof tag === "string" && tag.length > 0))] : [];
/** The tags of a map: the `tags` of its data (a Studio game puts the tags of the map there). */
const mapTagsOf = (map: RpgMap | RpgPlayerRoom | null | undefined): string[] => {
  const data = (map as { data?: unknown } | null | undefined)?.data;
  return tagList(((typeof data === "function" ? (data as () => unknown).call(map) : data) as { tags?: unknown } | undefined)?.tags);
};
/** The tags of a record of the database (an item, a skill...) the player can reach: plain data or a class of the game with `tags`. */
const recordTagsOf = (player: RpgPlayer, id: string): string[] => {
  const map = player.getCurrentMap?.() as { database?: unknown } | null | undefined;
  const database = map?.database;
  const records = (typeof database === "function" ? (database as () => unknown).call(map) : database) as Record<string, unknown> | undefined;
  return tagList((records?.[id] as { tags?: unknown } | undefined)?.tags);
};
const eventPayload = (event: RpgEvent) => ({
  event: {
    id: String(event.id ?? ""),
    name: String(typeof event.name === "function" ? (event.name as () => unknown)() : event.name ?? ""),
    tags: tagList((event as { tags?: unknown }).tags),
  },
});
/** A signal of an event: events exist in maps only, so the map is the one of the player. */
const ofEvent = (event: RpgEvent, player: RpgPlayer): SignalEmission => ({ payload: eventPayload(event), context: { player, event } });
const itemPayload = (player: RpgPlayer, change: RpgItemChangePayload) => ({
  item: String(change.itemId),
  quantity: Number(change.quantity),
  itemTags: recordTagsOf(player, String(change.itemId)),
});

const projectilePayload = (projectile: ProjectileServerState) => ({
  id: String(projectile.id),
  type: String(projectile.type),
  ...(typeof projectile.params?.projectileId === "string" ? { projectileId: projectile.params.projectileId } : {}),
});
/** A script acts for a player: a projectile launched by an event has no player to act for. */
const playerOwner = (owner: unknown): RpgPlayer | undefined =>
  owner && !(typeof (owner as { isEvent?: unknown }).isEvent === "function" && (owner as { isEvent(): boolean }).isEvent())
    ? (owner as RpgPlayer)
    : undefined;

/**
 * What the hooks of a turn-based battle give (scope `battle`, hooks `onStart`, `onCommand`, `onEnd`): the hero the script acts for
 * and the tags of what is in the battle. A battle module calls them with this context.
 */
export interface BattleHookContext {
  player: RpgPlayer;
  map?: RpgMap | null;
  /** How the battle ended, for `onEnd`. */
  result?: string;
  troop?: string[];
  enemies?: string[];
  skill?: string[];
  hero?: string[];
  target?: string[];
}
const tags = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);

/**
 * The signals of the game: the hooks `onJoinRoom`, `onLeaveRoom`, `onJoinMap`, `onLeaveMap`, `onInShape`, `onOutShape`, `onLevelUp`, `onDead`,
 * `onItemAdd`, `onItemRemove`, `onItemUse`, `onItemEquip`, `onGoldChange`, `onSkillChange`, `onSkillUse`, `onConnected`, `onDisconnected`, `onHotbarChange`, `onMove` and `onProjectileHit` of the player,
 * `onDetectInShape` and `onDetectOutShape` of the events (the zones scripts attach to them), `onStart`, `onCommand` and `onEnd` of a turn-based battle (scope `battle`), `onProjectileHit` of the events, `onDestroy` of the projectiles, `onAction` and `onPlayerTouch` of the events,
 * and `onTick` of the maps. The ones of the player fire in every kind of room, a map or not.
 */
export const DEFAULT_SIGNAL_BINDINGS: SignalBinding[] = [
  signalBinding<[RpgPlayer, RpgPlayerRoom]>({
    signal: "player.joinRoom", scope: "player", hook: "onJoinRoom",
    emit: (player, room) => ({ payload: { ...describeRoom(room), mapTags: mapTagsOf(room) }, context: { player, room } }),
  }),
  signalBinding<[RpgPlayer, RpgPlayerRoom]>({
    signal: "player.leaveRoom", scope: "player", hook: "onLeaveRoom",
    emit: (player, room) => ({ payload: { ...describeRoom(room), mapTags: mapTagsOf(room) }, context: { player, room } }),
  }),
  signalBinding<[RpgPlayer, RpgMap]>({
    signal: "player.joinMap", scope: "player", hook: "onJoinMap",
    emit: (player, map) => ({ payload: { map: String(map.id), mapTags: mapTagsOf(map) }, context: { player, map } }),
  }),
  signalBinding<[RpgPlayer, RpgMap]>({
    signal: "player.leaveMap", scope: "player", hook: "onLeaveMap",
    emit: (player, map) => ({ payload: { map: String(map.id), mapTags: mapTagsOf(map) }, context: { player, map } }),
  }),
  signalBinding<[RpgPlayer, { guiId: string; name: string; data?: unknown }]>({
    signal: "gui.action", scope: "player", hook: "onGuiInteraction",
    emit: (player, interaction) => ({ payload: { gui: String(interaction.guiId), event: String(interaction.name), data: interaction.data ?? {} }, context: { player } }),
  }),
  signalBinding<[RpgPlayer, number]>({
    signal: "player.levelUp", scope: "player", hook: "onLevelUp",
    emit: async (player, gained) => {
      // RPGJS sends this hook, then sets the level in the same step: one turn later the player has the new level, whatever the order
      await Promise.resolve();
      return { payload: { gained, level: player.level }, context: { player } };
    },
  }),
  signalBinding<[RpgPlayer, ...unknown[]]>({
    signal: "player.inShape", scope: "player", hook: "onInShape",
    emit: (player, ...args) => { const shape = zoneOf(args); return shape ? { payload: shapePayload(shape), context: { player } } : undefined; },
  }),
  signalBinding<[RpgPlayer, ...unknown[]]>({
    signal: "player.outShape", scope: "player", hook: "onOutShape",
    emit: (player, ...args) => { const shape = zoneOf(args); return shape ? { payload: shapePayload(shape), context: { player } } : undefined; },
  }),
  attachedZone("player.inShape", "onDetectInShape"),
  attachedZone("player.outShape", "onDetectOutShape"),
  signalBinding<[RpgPlayer]>({
    signal: "player.touchTile", scope: "player", hook: "onMove",
    emit: (player) => {
      const tile = touchedTile(player);
      const key = tile ? `${tile.x},${tile.y}` : "";
      if (touchedTiles.get(player) === key) return undefined;
      touchedTiles.set(player, key);
      return tile ? { payload: tile, context: { player } } : undefined;
    },
  }),
  signalBinding<[RpgPlayer]>({
    signal: "player.dead", scope: "player", hook: "onDead",
    emit: (player) => ({ payload: {}, context: { player } }),
  }),
  signalBinding<[RpgPlayer, RpgItemChangePayload]>({
    signal: "player.itemAdd", scope: "player", hook: "onItemAdd",
    emit: (player, change) => ({ payload: itemPayload(player, change), context: { player } }),
  }),
  signalBinding<[RpgPlayer, RpgItemChangePayload]>({
    signal: "player.itemRemove", scope: "player", hook: "onItemRemove",
    emit: (player, change) => ({ payload: itemPayload(player, change), context: { player } }),
  }),
  signalBinding<[RpgPlayer, RpgItemChangePayload]>({
    signal: "player.itemUse", scope: "player", hook: "onItemUse",
    emit: (player, change) => ({ payload: itemPayload(player, change), context: { player } }),
  }),
  signalBinding<[RpgPlayer, RpgItemChangePayload & { equipped: boolean }]>({
    signal: "player.itemEquip", scope: "player", hook: "onItemEquip",
    emit: (player, change) => ({ payload: { ...itemPayload(player, change), equipped: !!change.equipped }, context: { player } }),
  }),
  signalBinding<[RpgPlayer, RpgGoldChangePayload]>({
    signal: "player.goldChange", scope: "player", hook: "onGoldChange",
    emit: (player, change) => ({ payload: { gold: Number(change.gold), delta: Number(change.delta) }, context: { player } }),
  }),
  signalBinding<[RpgPlayer, { action: string; skillId: string }]>({
    signal: "player.skillChange", scope: "player", hook: "onSkillChange",
    emit: (player, change) => ({
      payload: { action: String(change.action), skill: String(change.skillId), skillTags: recordTagsOf(player, String(change.skillId)) },
      context: { player },
    }),
  }),
  signalBinding<[RpgPlayer, { skillId: string; targets?: unknown[] }]>({
    signal: "player.skillUse", scope: "player", hook: "onSkillUse",
    emit: (player, use) => ({
      payload: { skill: String(use.skillId), skillTags: recordTagsOf(player, String(use.skillId)), targets: Array.isArray(use.targets) ? use.targets.length : 0 },
      context: { player },
    }),
  }),
  signalBinding<[RpgPlayer]>({
    // the game goes on without the scripts: a listener that waits would otherwise hold the connection of the player
    // overlap: a player who connects again runs it again, even when a listener of the last connection still waits
    signal: "player.connect", scope: "player", hook: "onConnected", background: true, overlap: true,
    emit: (player) => ({ payload: {}, context: { player } }),
  }),
  signalBinding<[RpgPlayer]>({
    // waited for, so that what the scripts write is kept with the player; what waits for the player is refused (playerCannotAnswer)
    signal: "player.disconnect", scope: "player", hook: "onDisconnected",
    emit: (player) => ({ payload: {}, context: { player } }),
  }),
  signalBinding<[BattleHookContext]>({
    signal: "battle.start", scope: "battle", hook: "onStart",
    emit: (battle) => ({ payload: { troop: tags(battle.troop), enemies: tags(battle.enemies) }, context: { player: battle.player, map: battle.map } }),
  }),
  signalBinding<[BattleHookContext]>({
    signal: "battle.command", scope: "battle", hook: "onCommand",
    // a script observes the command: it never refuses it, whatever the script does
    emit: (battle) => ({ payload: { skill: tags(battle.skill), hero: tags(battle.hero), target: tags(battle.target) }, context: { player: battle.player, map: battle.map } }),
  }),
  signalBinding<[BattleHookContext]>({
    signal: "battle.end", scope: "battle", hook: "onEnd",
    emit: (battle) => ({ payload: { result: String(battle.result ?? ""), troop: tags(battle.troop), enemies: tags(battle.enemies) }, context: { player: battle.player, map: battle.map } }),
  }),
  signalBinding<[RpgPlayer, HotbarChangePayload]>({
    signal: "player.hotbarChange", scope: "player", hook: "onHotbarChange",
    emit: (player, change) => ({ payload: { action: String(change.action), slots: change.state.slots.map((slot) => (slot ? { type: slot.type, id: slot.id } : null)) }, context: { player } }),
  }),
  signalBinding<[RpgPlayer, ProjectileServerState, ProjectileTargetHitContext]>({
    signal: "player.projectileHit", scope: "player", hook: "onProjectileHit", reply: true,
    emit: (player, projectile, hit) => ({
      payload: { projectile: projectilePayload(projectile), x: Number(hit.x), y: Number(hit.y) },
      context: { player, map: hit.map },
    }),
  }),
  signalBinding<[RpgEvent, ProjectileServerState, ProjectileTargetHitContext]>({
    signal: "event.projectileHit", scope: "event", hook: "onProjectileHit", reply: true,
    emit: (event, projectile, hit) => {
      const owner = playerOwner(hit.owner);
      return owner ? { payload: { projectile: projectilePayload(projectile), x: Number(hit.x), y: Number(hit.y) }, context: { player: owner, map: hit.map, event } } : undefined;
    },
  }),
  signalBinding<[ProjectileDestroyHookContext]>({
    signal: "projectile.end", scope: "projectiles", hook: "onDestroy",
    emit: (end) => {
      const owner = playerOwner(end.owner);
      if (!owner) return undefined;
      return {
        payload: { projectile: projectilePayload(end.projectile), reason: String(end.reason), x: Number(end.x), y: Number(end.y), surface: String(end.surface ?? "") },
        context: { player: owner, map: end.map },
      };
    },
  }),
  signalBinding<[RpgMap, RpgMapTickPayload]>({
    signal: "map.tick", scope: "map", hook: "onTick", background: true,
    // A script acts for a player: the tick runs once for each player of the map
    emit: (map, tick) => map.getPlayers().map((player) => ({
      payload: { map: String(map.id), deltaMs: Number(tick.deltaMs), tick: Number(tick.tick) },
      context: { player, map },
    })),
  }),
  signalBinding<[RpgEvent, RpgPlayer]>({
    signal: "event.action", scope: "event", hook: "onAction",
    emit: (event, player) => ofEvent(event, player),
  }),
  signalBinding<[RpgEvent, RpgPlayer]>({
    signal: "event.touch", scope: "event", hook: "onPlayerTouch",
    emit: (event, player) => ofEvent(event, player),
  }),
];
