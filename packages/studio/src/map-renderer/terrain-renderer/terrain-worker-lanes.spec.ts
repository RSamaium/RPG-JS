import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StudioTerrainRenderData } from "../types";
import { getMaxTerrainLanes, resolveTerrainAround, TerrainWorkerLanes, type TerrainLane } from "./terrain-worker-lanes";

const BOUNDS = { x: 0, y: 0, width: 10, height: 10 };

const state = (version: string): Parameters<TerrainLane["setData"]> => [{ version } as StudioTerrainRenderData, [], false];

/** A worker that answers when the test says so. */
function fakeWorkers() {
  const opened: { states: unknown[]; asked: number; answers: (() => void)[]; closed: boolean }[] = [];
  const open = (): TerrainLane => {
    const seen = { states: [] as unknown[], asked: 0, answers: [] as (() => void)[], closed: false };
    opened.push(seen);
    const answer = () => new Promise<never>((resolve) => seen.answers.push(() => resolve(undefined as never)));
    return {
      setData: (...state) => void seen.states.push(state[0].version),
      paint: () => { seen.asked += 1; return answer(); },
      paintWalls: answer,
      sketch: answer,
      dispose: () => { seen.closed = true; },
    };
  };
  return { opened, open };
}

describe("TerrainWorkerLanes", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("shares the chunks between as many workers as allowed, two chunks in each", () => {
    const { opened, open } = fakeWorkers();
    const lanes = TerrainWorkerLanes.create(open, 3)!;
    lanes.setData(...state("city"));
    for (let index = 0; index <= lanes.ahead; index += 1) void lanes.paint(BOUNDS);
    expect(opened.map(({ asked }) => asked)).toEqual([2, 2, 2]);
    expect(opened.map(({ states }) => states)).toEqual([["city"], ["city"], ["city"]]);
  });

  it("keeps a small stroke in the worker that is warm", () => {
    const { opened, open } = fakeWorkers();
    const lanes = TerrainWorkerLanes.create(open, 4)!;
    lanes.setData(...state("before"));
    void lanes.paint(BOUNDS);
    void lanes.paint(BOUNDS);
    expect(opened).toHaveLength(1);
  });

  it("tells the new state at once to the workers with work, and to the others when they paint", async () => {
    const { opened, open } = fakeWorkers();
    const lanes = TerrainWorkerLanes.create(open, 2)!;
    lanes.setData(...state("one"));
    const work = [0, 1, 2].map(() => lanes.paint(BOUNDS));
    opened[0]!.answers.forEach((answer) => answer());
    await Promise.all([work[0], work[1]]);
    lanes.setData(...state("two"));
    expect(opened.map(({ states }) => states)).toEqual([["one"], ["one", "two"]]);
    void lanes.paint(BOUNDS);
    expect(opened[0]!.states).toEqual(["one", "two"]);
  });

  it("closes the workers it added after a while without work, and opens them again", async () => {
    const { opened, open } = fakeWorkers();
    const lanes = TerrainWorkerLanes.create(open, 2, 1000)!;
    const work = [0, 1, 2].map(() => lanes.paint(BOUNDS));
    opened.forEach(({ answers }) => answers.forEach((answer) => answer()));
    await Promise.all(work);
    await vi.advanceTimersByTimeAsync(999);
    expect(opened.map(({ closed }) => closed)).toEqual([false, false]);
    await vi.advanceTimersByTimeAsync(2);
    expect(opened.map(({ closed }) => closed)).toEqual([false, true]);
    for (let index = 0; index < 3; index += 1) void lanes.paint(BOUNDS);
    expect(opened).toHaveLength(3);
  });

  it("closes a worker that only paints walls too, and opens it again for the next ones", async () => {
    const { opened, open } = fakeWorkers();
    const lanes = TerrainWorkerLanes.create(open, 2, 1000)!;
    const request = [{} as StudioTerrainRenderData, { type: "walls-occlusion", sliceWidth: 24 }] as const;
    const walls = lanes.paintWalls(...request);
    await vi.advanceTimersByTimeAsync(5000);
    expect(opened[0]!.closed).toBe(false);
    opened[0]!.answers[0]!();
    await walls;
    await vi.advanceTimersByTimeAsync(1001);
    expect(opened[0]!.closed).toBe(true);
    void lanes.paintWalls(...request);
    expect(opened[1]!.answers).toHaveLength(1);
  });

  it("rejects the walls when their worker cannot be opened again: the page paints them", async () => {
    const { opened, open } = fakeWorkers();
    const lanes = TerrainWorkerLanes.create(() => (opened.length ? null : open()), 2, 1000)!;
    const request = [{} as StudioTerrainRenderData, { type: "walls-occlusion", sliceWidth: 24 }] as const;
    const walls = lanes.paintWalls(...request);
    opened[0]!.answers[0]!();
    await walls;
    await vi.advanceTimersByTimeAsync(1001);
    await expect(lanes.paintWalls(...request)).rejects.toThrow("terrain worker unavailable");
  });

  it("does without the workers that cannot be opened", () => {
    expect(TerrainWorkerLanes.create(() => null, 4)).toBeNull();
    const { opened, open } = fakeWorkers();
    const lanes = TerrainWorkerLanes.create(() => (opened.length ? null : open()), 4)!;
    for (let index = 0; index < 5; index += 1) void lanes.paint(BOUNDS);
    expect(opened[0]!.asked).toBe(5);
  });

  it("uses half of the processor, and two workers at most where memory is short", () => {
    expect(getMaxTerrainLanes({ hardwareConcurrency: 16 })).toBe(4);
    expect(getMaxTerrainLanes({ hardwareConcurrency: 4 })).toBe(2);
    expect(getMaxTerrainLanes({ hardwareConcurrency: 1 })).toBe(1);
    expect(getMaxTerrainLanes({ hardwareConcurrency: 8, deviceMemory: 4 })).toBe(2);
    expect(getMaxTerrainLanes({})).toBe(1);
  });
});

describe("resolveTerrainAround", () => {
  const view = { x: 1000, y: 1000, width: 800, height: 600 };
  it("is the whole map while it is edited, unless it is huge", () => {
    expect(resolveTerrainAround(view, { width: 4032, height: 3360 }, true)).toEqual({ x: 0, y: 0, width: 4032, height: 3360 });
    expect(resolveTerrainAround(view, { width: 20_000, height: 20_000 }, true)).toEqual({ x: 200, y: 200, width: 2400, height: 2200 });
  });
  it("is what is near while it is played", () => {
    expect(resolveTerrainAround(view, { width: 4032, height: 3360 }, false)).toEqual({ x: 232, y: 232, width: 2336, height: 2136 });
  });
});
