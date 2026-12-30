import type { RpgMapExit } from "@rpgjs/common";

/** What the client knows of the connection. */
export interface RpgPreloadNetwork {
  /** The player asked the browser to save data. False when the browser does not tell. */
  saveData: boolean;
  /** Measured on the pictures already loaded, in megabits per second. Undefined until it is known. */
  mbps?: number;
}

/** A map that could be loaded in advance. */
export interface RpgPreloadCandidate {
  map: { id: string };
  /** From the player to the exit, in pixels. 0 for a map asked by `player.preloadMap()`. */
  distance: number;
  /** It is the closest exit among those not loaded yet. */
  nearest: boolean;
  network: RpgPreloadNetwork;
}

/**
 * Says whether a map must be loaded in advance. Asked about twice per second, while nothing else loads: it must be quick.
 */
export type RpgPreloadStrategy = (candidate: RpgPreloadCandidate) => boolean;

/** - `"none"`: only what `player.preloadMap()` asks. - `"all"`: every exit of the map, the closest first. - `"auto"`: the exit the player comes near, when the connection allows it. */
export type RpgPreloadOption = "none" | "all" | "auto" | RpgPreloadStrategy;

const CHECK_EVERY = 500;
/** Below this speed (Mbit/s), a map loaded for nothing costs the player too much. */
const AUTO_MIN_MBPS = 1;
const AUTO_SLOW_MBPS = 8;
/** A slow connection needs more time, so it starts from further away. */
const AUTO_DISTANCE = 600;
const AUTO_SLOW_DISTANCE = 1200;

const STRATEGIES: Record<"none" | "all" | "auto", RpgPreloadStrategy> = {
  none: () => false,
  all: ({ network }) => !network.saveData,
  auto: ({ distance, nearest, network: { saveData, mbps } }) =>
    nearest && !saveData && (mbps === undefined || mbps >= AUTO_MIN_MBPS)
      && distance <= (mbps !== undefined && mbps < AUTO_SLOW_MBPS ? AUTO_SLOW_DISTANCE : AUTO_DISTANCE),
};

/** Speed of the connection, from the largest files the page downloaded lately. */
export function measureNetwork(): RpgPreloadNetwork {
  const connection = typeof navigator === "undefined" ? undefined : (navigator as any).connection;
  const entries = typeof performance === "undefined" || !performance.getEntriesByType
    ? []
    : performance.getEntriesByType("resource") as PerformanceResourceTiming[];
  const speeds = entries
    // Nothing is transferred for a file of the cache, and another domain may hide its size.
    .filter((entry) => entry.transferSize > 50_000 && entry.responseEnd > entry.requestStart && entry.requestStart > 0)
    .slice(-10)
    .map((entry) => (entry.transferSize * 8) / 1000 / (entry.responseEnd - entry.requestStart))
    .sort((a, b) => a - b);
  return { saveData: connection?.saveData === true, mbps: speeds[Math.floor(speeds.length / 2)] ?? connection?.downlink };
}

interface Host {
  strategy(): RpgPreloadOption | undefined;
  player(): { x(): number; y(): number } | undefined;
  /** A scene loads or changes: it goes first. */
  busy(): boolean;
  /** Undefined when the map loader cannot load in advance. */
  load(mapId: string): Promise<void> | undefined;
  network?(): RpgPreloadNetwork;
}

/** Loads the maps the player may go to, one at a time, and only while the current scene is complete. */
export class MapPreloader {
  private exits: RpgMapExit[] = [];
  private asked: string[] = [];
  private known = new Set<string>();
  private loading = false;
  private timer?: ReturnType<typeof setInterval>;

  constructor(private host: Host) {}

  setExits(exits: RpgMapExit[]): void {
    this.exits = exits;
    this.watch();
  }

  /** `player.preloadMap()`: the game knows better than the strategy. */
  ask(mapId: string): void {
    if (this.known.has(mapId) || this.asked.includes(mapId)) return;
    this.asked.push(mapId);
    this.watch();
  }

  /** The player is on this map: it is loaded. */
  entered(mapId: string): void {
    this.known.add(mapId);
    this.exits = [];
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  private watch(): void {
    this.timer ??= setInterval(() => this.check(), CHECK_EVERY);
  }

  check(): void {
    if (this.loading || this.host.busy()) return;
    const network = this.host.network?.() ?? measureNetwork();
    const next = this.next(network);
    if (!next) {
      if (!this.asked.length && !this.exits.some((exit) => !this.known.has(exit.mapId))) this.stop();
      return;
    }
    this.known.add(next);
    this.asked = this.asked.filter((id) => id !== next);
    const load = this.host.load(next);
    if (!load) return;
    this.loading = true;
    // It is only an advance: the map loads again, with its errors, when the player goes there.
    load.catch(() => this.known.delete(next)).finally(() => { this.loading = false; });
  }

  private next(network: RpgPreloadNetwork): string | undefined {
    if (this.asked.length) return network.saveData ? undefined : this.asked[0];
    const option = this.host.strategy() ?? "auto";
    const strategy = typeof option === "function" ? option : STRATEGIES[option];
    const player = this.host.player();
    if (!strategy || !player) return undefined;
    const x = player.x();
    const y = player.y();
    const closest = new Map<string, number>();
    for (const exit of this.exits) {
      if (this.known.has(exit.mapId)) continue;
      const distance = Math.hypot(Math.max(exit.x - x, 0, x - exit.x - exit.width), Math.max(exit.y - y, 0, y - exit.y - exit.height));
      closest.set(exit.mapId, Math.min(distance, closest.get(exit.mapId) ?? Infinity));
    }
    return [...closest]
      .sort((a, b) => a[1] - b[1])
      .find(([id, distance], index) => strategy({ map: { id }, distance, nearest: index === 0, network }))?.[0];
  }
}
