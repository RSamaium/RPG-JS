import { signal, type WritableSignal } from "canvasengine";
import { setStartupSplashProgress } from "./splash";

/** What is loading: the description of the scene, its pictures, then its characters. */
export type RpgLoadingStep = "scene" | "assets" | "characters";

/**
 * Props of the component given to `loading` in `provideClientGlobalConfig()`. Each one is a signal: call it to read it.
 *
 * Client only.
 */
export interface RpgLoadingProps {
  /** From 0 to 1. It never goes back, and is 1 only once the scene is ready. */
  progress: () => number;
  step: () => RpgLoadingStep;
  /** Id of the map or gameplay room that loads. */
  sceneId: () => string;
  /** Size of the screen, in pixels. */
  width: () => number;
  height: () => number;
}

const SHARES: Record<RpgLoadingStep, number> = { scene: 0.1, assets: 0.7, characters: 0.2 };
/** The bar goes on slowly inside the file it waits for, up to this part of it: its size is not known. */
const CREEP = 0.8;
const CREEP_TIME = 3000;

const frame = (callback: () => void): (() => void) => {
  let done = false;
  const run = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    callback();
  };
  // A page in the background has no animation frame.
  const timer = setTimeout(run, 60);
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
  return () => { done = true; clearTimeout(timer); };
};

/**
 * Progress of the scene that loads. The time left is unknown, and the characters are only found when the server sends
 * them: it counts what is done, step by step.
 *
 * Client only, in standalone and MMORPG modes.
 */
export class SceneLoading {
  readonly progress: WritableSignal<number> = signal(0);
  readonly step: WritableSignal<RpgLoadingStep> = signal<RpgLoadingStep>("scene");
  readonly sceneId: WritableSignal<string> = signal("");
  /** Component that draws the progress. */
  readonly component: WritableSignal<any> = signal<any>(undefined);

  private running = false;
  private described = false;
  private loaded = false;
  private total = 0;
  private done = 0;
  private cycle = 0;
  private last = 0;
  private cancelFrame?: () => void;

  constructor(private charactersProgress: () => number = () => 1) {}

  /** True from the start of a load to the moment its scene is ready. */
  get loading(): boolean {
    return this.running;
  }

  /** A scene starts to load. */
  start(sceneId: string): void {
    this.cycle += 1;
    this.running = true;
    this.described = this.loaded = false;
    this.total = this.done = 0;
    this.sceneId.set(sceneId);
    this.step.set("scene");
    this.progress.set(0);
    this.last = performance.now();
    this.cancelFrame?.();
    this.next();
  }

  /**
   * Count a file of the scene that loads. A custom map loader calls it for each of its pictures.
   *
   * @title Loading progress
   * @method engine.sceneLoading.track(file, weight?)
   * @param file - Promise of the file; it counts as done when it fails too
   * @param weight - Share of this file among the others, its size for example. Default: 1
   * @returns The same promise
   *
   * @example
   * ```ts
   * provideLoadMap(async (id) => {
   *   const { sceneLoading } = inject(RpgClientEngine)
   *   await Promise.all(images.map((url) => sceneLoading.track(Assets.load(url))))
   *   return { id, data, component }
   * })
   * ```
   */
  track<T>(file: Promise<T>, weight = 1): Promise<T> {
    if (!this.running) return file;
    const cycle = this.cycle;
    this.described = true;
    this.total += weight;
    const complete = () => { if (cycle === this.cycle) this.done += weight; };
    file.then(complete, complete);
    return file;
  }

  /** The map and its pictures are there: only its characters are missing. */
  sceneLoaded(): void {
    this.described = this.loaded = true;
  }

  /** The scene is ready to be shown. */
  finish(): void {
    if (!this.running) return;
    this.running = false;
    this.cancelFrame?.();
    this.progress.set(1);
    setStartupSplashProgress(1);
  }

  /** The part that is done for sure, and the part being waited for. */
  private measure(): { sure: number; pending: number } {
    if (!this.described) return { sure: 0, pending: SHARES.scene };
    if (!this.loaded) {
      const ratio = this.total ? this.done / this.total : 0;
      return { sure: SHARES.scene + SHARES.assets * ratio, pending: SHARES.assets * (this.total ? Math.min(1 - ratio, 1 / this.total) : 1) };
    }
    const ratio = Math.max(0, Math.min(1, this.charactersProgress()));
    // Everything known is there, but the scene still has to be drawn: only `finish()` fills the bar.
    const sure = SHARES.scene + SHARES.assets + SHARES.characters * (ratio < 1 ? ratio * 0.8 : 0);
    return { sure, pending: 1 - sure };
  }

  private next(): void {
    this.cancelFrame = frame(() => {
      const now = performance.now();
      const elapsed = Math.min(200, now - this.last);
      this.last = now;
      const { sure, pending } = this.measure();
      const shown = this.progress();
      const creeping = shown >= sure;
      const target = creeping ? Math.max(shown, sure + pending * CREEP) : sure;
      const value = shown + (target - shown) * (1 - Math.exp(-elapsed / (creeping ? CREEP_TIME : 140)));
      this.progress.set(Math.min(0.99, creeping || sure - value > 0.002 ? value : sure));
      this.step.set(!this.described ? "scene" : this.loaded ? "characters" : "assets");
      setStartupSplashProgress(this.progress());
      if (this.running) this.next();
    });
  }
}
