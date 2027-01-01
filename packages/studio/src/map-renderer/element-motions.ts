import type { StudioViewportBounds } from "./viewport-culling";

/** An element of the map that moves. Its sizes and its place are in map pixels, and do not change with its motion. */
export interface MovingElement {
  /** Id of the element in its element set. */
  id: string;
  /** The name of its motion. */
  motion: string;
  /** Middle of the foot of the element, which the motion keeps in place. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** The element as the map gives it, with the fields of the game. */
  data: Readonly<Record<string, any>>;
}

/** A player or an event, where its feet are, in map pixels. */
export interface ElementMotionWalker {
  id: string;
  type: "player" | "event";
  x: number;
  y: number;
}

/** What a motion knows of the moment it draws. */
export interface ElementMotionContext {
  /** Time since the map is shown, in seconds. */
  seconds: number;
  /** Time since the previous frame, in seconds. */
  elapsed: number;
  /**
   * The wind of the weather: its `windDirection`, from `-1` (to the left) to `1` (to the right), and its `windStrength`, from
   * `0` to `1`. Both are `0` without weather.
   */
  wind: { direction: number; strength: number };
  /** The players and the events in view, or close to it. */
  walkers: readonly ElementMotionWalker[];
}

/** How an element is drawn on a frame. What is not given is at rest. */
export interface ElementMotionPose {
  /** Lean around the foot, in radians, as in PixiJS: a positive value leans the top to the left. Defaults to `0`. */
  skewX?: number;
  /** Width, from the middle of the foot. Defaults to `1`. */
  scaleX?: number;
  /** Height, from the foot. Defaults to `1`. */
  scaleY?: number;
}

/**
 * Gives the pose of an element, on each frame it is in view.
 *
 * @param element - The element to move.
 * @param context - The time, the wind and who walks near.
 * @returns Its pose, or nothing to leave it at rest.
 */
export type ElementMotion = (element: Readonly<MovingElement>, context: Readonly<ElementMotionContext>) => ElementMotionPose | void;

/** How far around the view a walker is still given to the motions, in map pixels. */
const WALKER_MARGIN = 96;

const motions = new Map<string, ElementMotion>();
const warned = new Set<string>();

/**
 * @title Register element motions
 *
 * Adds motions to the elements of Studio maps: grass in the wind, a bush someone walks through. An element takes the motion
 * named by its `motion` field. Only its picture moves: its collisions, its shadow, its light and its depth stay in place.
 *
 * It is client side only, and works in standalone RPG and MMORPG modes. Only the elements in view are moved, and none when the
 * player asks their system for reduced motion. A worker that imports the same file ignores the motions.
 *
 * @param entries - The motions to add, by name. A name registered twice keeps the last motion.
 *
 * @example
 * ```ts
 * import { registerElementMotions } from "@rpgjs/studio/terrain";
 *
 * registerElementMotions({
 *   // the elements with `"motion": "wind"`
 *   wind: (element, { seconds, wind }) => ({
 *     skewX: Math.sin(seconds * 2 + element.x / 40) * (0.03 + wind.strength * 0.1),
 *   }),
 * });
 * ```
 */
export function registerElementMotions(entries: Record<string, ElementMotion>): void {
  for (const [name, motion] of Object.entries(entries)) {
    if (typeof motion !== "function") throw new TypeError(`[studio] the element motion "${name}" is not a function`);
    motions.set(name, motion);
  }
}

/** @internal For the tests. */
export function resetElementMotions(): void {
  motions.clear();
  warned.clear();
}

function warnOnce(key: string, message: string, ...details: unknown[]): void {
  if (warned.has(key)) return;
  warned.add(key);
  console.warn(`[studio] ${message}`, ...details);
}

/** @internal The name of the motion of an element, if it has one. */
export function readElementMotion(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/** What is moved on screen: the container of the picture, whose pivot is the foot of the element. */
interface MovingPart {
  skew: { x: number };
  scale: { set(x: number, y: number): void };
}

/** @internal An element and the parts of its picture. */
export interface MovingElementView {
  element: MovingElement;
  parts: MovingPart[];
  moved?: boolean;
}

function readPose(name: string, pose: ElementMotionPose | void): Required<ElementMotionPose> {
  const { skewX = 0, scaleX = 1, scaleY = 1 } = pose ?? {};
  if ([skewX, scaleX, scaleY].every(Number.isFinite)) return { skewX, scaleX, scaleY };
  warnOnce(`pose:${name}`, `the element motion "${name}" gives a value that is not a number: the element stays at rest`);
  return { skewX: 0, scaleX: 1, scaleY: 1 };
}

function runMotion(element: MovingElement, context: ElementMotionContext): Required<ElementMotionPose> {
  const name = element.motion;
  const motion = motions.get(name);
  if (!motion) {
    warnOnce(`unknown:${name}`, `no element motion is registered for "${name}": the element stays at rest`);
    return readPose(name);
  }
  try {
    return readPose(name, motion(element, context));
  } catch (error) {
    warnOnce(`run:${name}`, `the element motion "${name}" failed: the element stays at rest`, error);
    return readPose(name);
  }
}

function setPose(view: MovingElementView, { skewX, scaleX, scaleY }: Required<ElementMotionPose>): void {
  for (const part of view.parts) {
    part.skew.x = skewX;
    part.scale.set(scaleX, scaleY);
  }
  view.moved = skewX !== 0 || scaleX !== 1 || scaleY !== 1;
}

/** @internal Moves the elements in view. With no context, puts back at rest the ones that were moved. */
export function moveElements(
  views: readonly MovingElementView[],
  bounds: StudioViewportBounds | null,
  context: ElementMotionContext | null
): void {
  for (const view of views) {
    if (!context) {
      if (view.moved) setPose(view, { skewX: 0, scaleX: 1, scaleY: 1 });
      continue;
    }
    // The height is the room a leaning element takes on its sides
    const { x, y, width, height } = view.element;
    const reach = width / 2 + height;
    if (!bounds || x + reach < bounds.x || x - reach > bounds.x + bounds.width) continue;
    if (y < bounds.y || y - height * 2 > bounds.y + bounds.height) continue;
    setPose(view, runMotion(view.element, context));
  }
}

/** @internal Whether the player asks their system for reduced motion. */
export function prefersReducedMotion(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** @internal The wind and the walkers of a map. The characters are placed in scaled pixels, the elements in map pixels. */
export function readElementMotionScene(
  sceneMap: any,
  bounds: StudioViewportBounds | null,
  scale: number,
  hideEvents: boolean,
  presetOf: (name: string) => Record<string, any> | undefined
): Pick<ElementMotionContext, "wind" | "walkers"> {
  const weather = sceneMap?.weather?.();
  // A weather chosen by its preset carries only what it changes
  const params = { ...(weather?.preset ? presetOf(weather.preset) : undefined), ...weather?.params };
  const walkers: ElementMotionWalker[] = [];
  const add = (type: ElementMotionWalker["type"], characters: Record<string, any> | undefined) => {
    for (const [id, character] of Object.entries(characters ?? {})) {
      const hitbox = character?.hitbox?.();
      const x = (Number(character?.x?.()) + (Number(hitbox?.w) || 0) / 2) / scale;
      const y = (Number(character?.y?.()) + (Number(hitbox?.h) || 0)) / scale;
      if (!bounds || !Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (x < bounds.x - WALKER_MARGIN || x > bounds.x + bounds.width + WALKER_MARGIN) continue;
      if (y < bounds.y - WALKER_MARGIN || y > bounds.y + bounds.height + WALKER_MARGIN) continue;
      walkers.push({ id, type, x, y });
    }
  };
  add("player", sceneMap?.players?.());
  if (!hideEvents) add("event", sceneMap?.events?.());
  return {
    wind: { direction: Number(params.windDirection) || 0, strength: Number(params.windStrength) || 0 },
    walkers,
  };
}
