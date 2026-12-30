import { Rectangle, type Container, type Renderer, type Texture } from "pixi.js";
import { signal } from "canvasengine";
import type { RpgBuiltinTransition, RpgTransition, RpgTransitionOption } from "@rpgjs/common";
import { dismissStartupSplash, hasStartupSplash } from "./splash";

export const SCENE_TRANSITION_GUI = "rpg-scene-transition";
/** Effects that show the previous map until the next one is ready, instead of covering the screen. */
const MIXED = new Set(["crossfade", "dissolve", "scroll"]);
/** Effects that break the previous picture to leave the plain colour. */
const BREAKING = new Set(["shatter", "swirl"]);
const DEFAULT_DURATION = 500;
const LOADER_DELAY = 400;
/** The full bar stays long enough to be seen. */
const LOADED_HOLD = 160;
const GUI_FADE = 220;
const TITLE_MIN_HOLD = 900;
/** Longest time the reveal waits for the images of the scene: a file that never comes must not keep the screen covered. */
const ASSETS_MAX_WAIT = 5000;

const BUILTIN: ReadonlySet<string> = new Set<RpgBuiltinTransition>([
  "none", "fade", "iris", "wipe", "blocks", "title", "crossfade", "dissolve", "scroll", "shatter", "swirl",
]);
export const isBuiltinTransition = (id: string): boolean => BUILTIN.has(id);

/** Second argument of `engine.startTransition()`. */
export interface RpgStartTransitionProps {
  /** Changes the screen, once it is covered. The reveal waits for the promise it returns. */
  onCovered?: () => void | Promise<void>;
  /** Called when the transition is over. */
  onFinish?: (data?: any) => void;
  /** Options of the effect, or props of the component. */
  [prop: string]: any;
}

export type SceneTransitionPhase = "cover" | "hold" | "reveal";

interface Host {
  renderer: Renderer;
  stage(): Container | undefined;
  viewport(): any;
  player(): any;
  exists(id: string): boolean;
  show(id: string, data: unknown): void;
  hide(id: string): void;
  /** Share of the images of the scene that are loaded (0..1). */
  assetsProgress(): number;
  /** The scene is ready: the loading bar is full. */
  loaded(): void;
  /** Opacity of the GUIs. */
  guiAlpha(alpha: number, kept?: readonly string[]): void;
  /** The transfer announced by `prepare` never came: the scene goes on. */
  release(): void;
}

const frame = () => new Promise<void>((resolve) => {
  const timer = setTimeout(resolve, 60);
  requestAnimationFrame(() => { clearTimeout(timer); resolve(); });
});
const ease = (p: number) => (p < 0.5 ? 2 * p * p : 1 - 2 * (1 - p) * (1 - p));

/** Runs one transition at a time: `cover` before the old scene goes, `reveal` once the new one is drawn. */
export class SceneTransitionRunner {
  private run = 0;
  private active?: { gui: string; effect: string; duration: number; coveredAt: number; data: any; timer?: any };
  private snapshots: Texture[] = [];
  /** Opacity of the GUIs. */
  private alpha = 1;
  /** True while the old map is being covered: what its room still sends must not move anything on screen. */
  covering = false;
  private waiting: (() => void)[] = [];

  constructor(private host: Host) {}

  get animatingCover(): boolean {
    return this.covering && this.active !== undefined;
  }

  /** The server is about to transfer the player: hold the picture as it is until `cover`. */
  prepare(): void {
    if (this.active) return;
    const run = this.run;
    this.covering = true;
    // The transfer may still fail on the server.
    setTimeout(() => {
      if (run !== this.run || this.active || !this.covering) return;
      this.covering = false;
      this.host.release();
    }, 2000);
  }

  /** True from the start of the cover to the end of the reveal. */
  get running(): boolean {
    return this.active !== undefined;
  }

  /** Resolves once no transition is on screen. */
  finished(): Promise<void> {
    return this.active ? new Promise((resolve) => this.waiting.push(resolve)) : Promise.resolve();
  }

  /**
   * Hide the screen behind `transition`, run `change`, then show the result. `change` always runs, even when
   * another transition takes over. Resolves once the result is fully shown.
   */
  async play(transition: RpgTransitionOption | undefined, change: () => void | Promise<void>): Promise<void> {
    const covered = await this.cover(transition, true, false);
    const run = this.run;
    try {
      await change();
    } finally {
      if (covered && run === this.run) await this.reveal();
    }
  }

  /** Returns false when there is nothing to reveal: no effect, or another transition took over. */
  async cover(option: RpgTransitionOption | undefined, hasPrevious: boolean, transfer = true): Promise<boolean> {
    const transition = typeof option === "string" ? { id: option } as RpgTransition : option;
    if (!transition || transition.id === "none") {
      this.cancel();
      return false;
    }
    const run = ++this.run;
    this.clear();
    const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    let effect = reduced ? "fade" : transition.id;
    if ((MIXED.has(effect) || BREAKING.has(effect)) && !hasPrevious) effect = "fade";
    const custom = this.host.exists(effect);
    if (!custom && !isBuiltinTransition(effect)) {
      console.warn(`[RPGJS] Transition ${effect} not found: the screen fades instead.`);
      effect = "fade";
    }
    const gui = custom ? effect : SCENE_TRANSITION_GUI;
    const duration = Math.max(0, reduced ? Math.min(250, transition.duration ?? 250) : transition.duration ?? DEFAULT_DURATION);
    const player = this.host.player();
    const mixed = MIXED.has(effect);
    const data = {
      ...transition,
      effect,
      phase: signal<SceneTransitionPhase>("cover"),
      progress: signal(hasPrevious || mixed ? 0 : 1),
      loading: signal(false),
      direction: transition.direction ?? String(player?.direction?.() ?? "right"),
      /** Screen position of the player, read again on each call: the camera moves with the map. */
      origin: () => this.playerOnScreen(),
      previous: mixed || BREAKING.has(effect) ? this.snapshot() : undefined,
      /** Set by the component: what a picture of the screen must leave out. */
      overlay: undefined as Container | undefined,
      next: undefined as Texture | undefined,
    };
    this.active = { gui, effect, duration, coveredAt: 0, data };
    this.covering = transfer;
    // Its own id too: it is a GUI like the others.
    const hide = this.host.guiAlpha.bind(this.host);
    hide(this.alpha, [gui, ...(transition.keepGuis ?? [])]);
    this.host.show(gui, data);
    await frame();
    const alphaFrom = this.alpha;
    const guisFaded = this.animate(run, hasPrevious ? Math.min(GUI_FADE, duration) : 0, (p) => hide(this.alpha = alphaFrom * (1 - p)));
    if (mixed) await guisFaded;
    if (hasPrevious && !mixed) await this.animate(run, duration, (p) => data.progress.set(ease(p)));
    if (run !== this.run) return false;
    data.phase.set("hold");
    this.covering = false;
    this.active.coveredAt = performance.now();
    const active = this.active;
    const showLoader = () => {
      // The page's startup splash is the loader while it is there.
      if (hasStartupSplash()) active.timer = setTimeout(showLoader, LOADER_DELAY);
      else data.loading.set(true);
    };
    active.timer = setTimeout(showLoader, LOADER_DELAY);
    return true;
  }

  async reveal(): Promise<void> {
    const active = this.active;
    if (!active) return;
    const run = this.run;
    const { data } = active;
    // The camera and the first sprites need a few frames to settle under the cover.
    for (let i = 0; i < 4; i += 1) await frame();
    const waitedFrom = performance.now();
    while (run === this.run && this.host.assetsProgress() < 1 && performance.now() - waitedFrom < ASSETS_MAX_WAIT) await frame();
    if (active.effect === "title") {
      const left = TITLE_MIN_HOLD - (performance.now() - active.coveredAt);
      if (left > 0) await new Promise((resolve) => setTimeout(resolve, left));
    }
    if (run !== this.run) return;
    clearTimeout(active.timer);
    this.host.loaded();
    if (data.loading()) await new Promise((resolve) => setTimeout(resolve, LOADED_HOLD));
    if (run !== this.run) return;
    data.loading.set(false);
    dismissStartupSplash();
    if (active.effect === "scroll") data.next = this.snapshot();
    data.phase.set("reveal");
    const mixed = MIXED.has(active.effect);
    await this.animate(run, active.duration, (p) => {
      data.progress.set(mixed ? ease(p) : 1 - ease(p));
      this.host.guiAlpha(this.alpha = Math.max(this.alpha, p));
    });
    if (run === this.run) {
      this.clear();
      this.host.guiAlpha(this.alpha = 1);
    }
  }

  /**
   * Fade the GUIs out or in, for a module that covers the screen with its own loading screen.
   * `keep`: ids of the GUIs that stay visible, the loading screen among them.
   */
  async showGuis(visible: boolean, keep?: readonly string[]): Promise<void> {
    if (this.active) return;
    const run = this.run;
    const from = this.alpha;
    this.host.guiAlpha(from, keep);
    await this.animate(run, GUI_FADE, (p) => this.host.guiAlpha(this.alpha = from + ((visible ? 1 : 0) - from) * p));
  }

  /** Remove the cover at once: the transfer failed, or another scene takes over. */
  cancel(): void {
    this.run += 1;
    this.clear();
    this.host.guiAlpha(this.alpha = 1);
  }

  private clear(): void {
    this.covering = false;
    const waiting = this.waiting;
    this.waiting = [];
    waiting.forEach((resolve) => resolve());
    if (this.active) {
      clearTimeout(this.active.timer);
      this.host.hide(this.active.gui);
      this.active = undefined;
    }
    const old = this.snapshots;
    this.snapshots = [];
    // The component that draws them is unmounted on a later frame.
    if (old.length) setTimeout(() => old.forEach((texture) => texture.destroy(true)), 500);
  }

  private async animate(run: number, duration: number, update: (progress: number) => void): Promise<void> {
    const start = performance.now();
    for (;;) {
      await frame();
      if (run !== this.run) return;
      const progress = duration ? Math.min(1, (performance.now() - start) / duration) : 1;
      update(progress);
      if (progress >= 1) return;
    }
  }

  private playerOnScreen(): { x: number; y: number } | undefined {
    const player = this.host.player();
    const viewport = this.host.viewport();
    if (!player || typeof viewport?.toScreen !== "function") return undefined;
    const hitbox = player.hitbox?.() ?? { w: 32, h: 32 };
    const point = viewport.toScreen(player.x() + hitbox.w / 2, player.y() + hitbox.h / 2 - 12);
    return { x: point.x, y: point.y };
  }

  /** Image of the scene as it is on screen. The GUIs are left out of a map, and are the picture of anything else. */
  private snapshot(): Texture | undefined {
    const stage = this.host.stage();
    if (!stage) return undefined;
    const { width, height } = this.host.renderer.screen;
    const overlay = this.active?.data.overlay;
    const hidden = overlay?.visible ? [overlay] : [];
    hidden.forEach((child: any) => { child.visible = false; });
    try {
      const texture = this.host.renderer.generateTexture({
        target: stage,
        frame: new Rectangle(0, 0, width, height),
        resolution: this.host.renderer.resolution,
        clearColor: "#000000",
      });
      this.snapshots.push(texture);
      return texture;
    } finally {
      hidden.forEach((child: any) => { child.visible = true; });
    }
  }
}
