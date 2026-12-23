import type { StudioCollisionPolygon, StudioTerrainRenderBounds, StudioTerrainRenderData } from "../types";
import type { TerrainWorkerClient } from "./terrain-worker-client";

/** What paints chunks one after the other. */
export type TerrainLane = Pick<TerrainWorkerClient, "setData" | "paint" | "paintWalls" | "sketch" | "dispose">;

type LaneState = [data: StudioTerrainRenderData, collisions: StudioCollisionPolygon[], splitWallForeground: boolean];
type LaneEntry = { lane: TerrainLane; waiting: number; state: number };

/** Workers that paint at once: half of the processor at most, and fewer where memory is short (each one holds the textures). */
export function getMaxTerrainLanes(
  device: { hardwareConcurrency?: number; deviceMemory?: number } | undefined = globalThis.navigator
): number {
  const most = device?.deviceMemory !== undefined && device.deviceMemory <= 4 ? 2 : 4;
  return Math.max(1, Math.min(most, Math.floor((device?.hardwareConcurrency ?? 2) / 2)));
}

/** Chunks waiting in a lane before another lane is opened: a stroke of a map editor stays in the one that is warm. */
const CHUNKS_PER_LANE = 2;

/**
 * Several terrain workers seen as one. A lane is opened when the others are busy, receives the terrain data only
 * when it paints with it, and the lanes that were added are closed after a while without work. Lanes that only paint
 * walls are all closed: that is done once for a map, and a worker holds the textures and the masks of the whole map.
 */
export class TerrainWorkerLanes {
  private readonly lanes: LaneEntry[] = [];
  private state: LaneState | null = null;
  private stateNumber = 0;
  private onlyWalls = true;
  private closing: ReturnType<typeof setTimeout> | undefined;

  private constructor(
    private readonly open: () => TerrainLane | null,
    private readonly most: number,
    private readonly idleMs: number
  ) {}

  /** Returns `null` where no worker can be opened. */
  static create(open: () => TerrainLane | null, most = getMaxTerrainLanes(), idleMs = 20_000): TerrainWorkerLanes | null {
    const lanes = new TerrainWorkerLanes(open, most, idleMs);
    return lanes.add() ? lanes : null;
  }

  /** Chunks to ask for while one is awaited, for every lane to have work. */
  get ahead(): number {
    return this.most * CHUNKS_PER_LANE - 1;
  }

  setData(...state: LaneState): void {
    this.state = state;
    this.stateNumber += 1;
    // A lane with work is told at once: what it has not painted yet is painted from the new data.
    for (const entry of this.lanes) if (entry.waiting > 0) this.tell(entry);
  }

  paint(bounds: StudioTerrainRenderBounds): ReturnType<TerrainLane["paint"]> {
    this.onlyWalls = false;
    if (this.lanes.length === 0 && !this.add()) return Promise.reject(new Error("terrain worker unavailable"));
    let entry = this.lanes.reduce((best, other) => (other.waiting < best.waiting ? other : best));
    if (entry.waiting >= CHUNKS_PER_LANE && this.lanes.length < this.most) entry = this.add() ?? entry;
    return this.work(entry, (lane) => lane.paint(bounds));
  }

  sketch(): ReturnType<TerrainLane["sketch"]> {
    this.onlyWalls = false;
    return this.workFirst((lane) => lane.sketch());
  }

  paintWalls(...request: Parameters<TerrainLane["paintWalls"]>): ReturnType<TerrainLane["paintWalls"]> {
    return this.workFirst((lane) => lane.paintWalls(...request));
  }

  dispose(): void {
    clearTimeout(this.closing);
    for (const { lane } of this.lanes) lane.dispose();
  }

  private add(): LaneEntry | null {
    const lane = this.open();
    if (!lane) return null;
    const entry = { lane, waiting: 0, state: 0 };
    this.lanes.push(entry);
    return entry;
  }

  private tell(entry: LaneEntry): void {
    if (!this.state || entry.state === this.stateNumber) return;
    entry.state = this.stateNumber;
    entry.lane.setData(...this.state);
  }

  private workFirst<T>(ask: (lane: TerrainLane) => Promise<T>): Promise<T> {
    const entry = this.lanes[0] ?? this.add();
    return entry ? this.work(entry, ask) : Promise.reject(new Error("terrain worker unavailable"));
  }

  private work<T>(entry: LaneEntry, ask: (lane: TerrainLane) => Promise<T>): Promise<T> {
    clearTimeout(this.closing);
    this.tell(entry);
    entry.waiting += 1;
    const done = () => {
      entry.waiting -= 1;
      const kept = this.onlyWalls ? 0 : 1;
      if (this.lanes.length <= kept || this.lanes.some(({ waiting }) => waiting > 0)) return;
      clearTimeout(this.closing);
      this.closing = setTimeout(() => this.lanes.splice(kept).forEach(({ lane }) => lane.dispose()), this.idleMs);
    };
    const work = ask(entry.lane);
    work.then(done, done);
    return work;
  }
}

/** World pixels painted around the view of a played map. */
const PLAY_MARGIN = 768;
const MOST_EDITED_PIXELS = 32_000_000;

/** What to paint once the view is: the whole map while it is edited (it is zoomed out) unless it is huge, what is near while it is played. */
export function resolveTerrainAround(
  view: StudioTerrainRenderBounds,
  map: { width: number; height: number },
  edited: boolean
): StudioTerrainRenderBounds {
  if (edited && map.width * map.height <= MOST_EDITED_PIXELS) return { x: 0, y: 0, width: map.width, height: map.height };
  const margin = edited ? Math.max(view.width, view.height) : PLAY_MARGIN;
  return { x: view.x - margin, y: view.y - margin, width: view.width + margin * 2, height: view.height + margin * 2 };
}
