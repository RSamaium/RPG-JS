/**
 * A place of a map that leads to another map: an event with `leadsTo`, or a side shared with a neighbour of the same
 * world. The server sends them to the client, which may load the next map in advance.
 */
export interface RpgMapExit {
  /** Id of the map it leads to, without the `map-` prefix. */
  mapId: string;
  /** Area to reach, in pixels of the current map. */
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Sent to a player who enters a map: `RpgMapExit[]`. */
export const MAP_EXITS_EVENT = "map.exits";
/** Sent by `player.preloadMap()`: `{ mapId: string }`. */
export const MAP_PRELOAD_EVENT = "map.preload";
