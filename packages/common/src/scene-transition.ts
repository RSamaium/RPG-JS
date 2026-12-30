/** Effects shipped by `@rpgjs/client`. */
export type RpgBuiltinTransition =
  | "none" | "fade" | "iris" | "wipe" | "blocks" | "title" | "crossfade" | "dissolve" | "scroll"
  | "shatter" | "swirl";

/** Id of a transition: a built-in effect, or one that a client module declares in its `transitions`. */
export type RpgTransitionId = RpgBuiltinTransition | (string & {});

/**
 * How the client goes from one scene to the next: a map, a gameplay room or a battle.
 *
 * The object is plain data, so the server can choose it. Only the client plays it, in standalone and MMORPG modes.
 *
 * @example
 * ```ts
 * const transition: RpgTransition = { id: "iris", duration: 800, color: "#000000" }
 * ```
 */
export interface RpgTransition {
  /** The effect. `"none"` changes the scene at once, even when a default transition is configured. */
  id: RpgTransitionId;
  /** Duration of each phase (cover, then reveal), in milliseconds. Default: 500. */
  duration?: number;
  /** Colour that covers the screen while the next scene loads. */
  color?: string;
  /** Way the `wipe` and `scroll` effects go. Default: the way the player faces. */
  direction?: "up" | "down" | "left" | "right";
  /** Text of the `title` effect. */
  title?: string;
  /**
   * GUIs that stay visible during the transition, a chat for example. The others (HUD, hotbar, menus…) fade out with
   * the scene and come back with the next one. They are not closed.
   */
  keepGuis?: readonly string[];
}

/** A transition id, or its options. Accepted everywhere a transition is configured. */
export type RpgTransitionOption = RpgTransitionId | RpgTransition;

/** Options of a transfer to another scene (`player.changeMap()`, `player.changeRoom()`). */
export interface RpgSceneChangeOptions {
  /** Transition of this transfer. It wins over the one of the destination, then over the default of the client. */
  transition?: RpgTransitionOption;
}
