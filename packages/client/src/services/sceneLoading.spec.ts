import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SceneLoading } from "./sceneLoading";

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const file = () => {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((ok, ko) => { resolve = ok; reject = ko; });
  return { promise, resolve, reject };
};

describe("SceneLoading", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("follows the files of the map, and is full only once the scene is ready", async () => {
    let characters = 0;
    const loading = new SceneLoading(() => characters);
    loading.start("forest");
    expect(loading.sceneId()).toBe("forest");
    expect(loading.step()).toBe("scene");

    const [first, second] = [file(), file()];
    loading.track(first.promise);
    loading.track(second.promise);
    await wait(500);
    expect(loading.step()).toBe("assets");
    expect(loading.progress()).toBeLessThan(0.45);
    first.resolve();
    await wait(1500);
    expect(loading.progress()).toBeGreaterThan(0.44);
    expect(loading.progress()).toBeLessThan(0.8);
    second.resolve();
    loading.sceneLoaded();
    characters = 1;
    await wait(20000);
    expect(loading.step()).toBe("characters");
    expect(loading.progress()).toBeLessThan(1);
    loading.finish();
    expect(loading.progress()).toBe(1);
    expect(loading.loading).toBe(false);
  });

  it("never goes back, even when files are found late", async () => {
    const loading = new SceneLoading(() => 0);
    loading.start("forest");
    loading.track(Promise.resolve());
    let last = 0;
    for (let i = 0; i < 40; i++) {
      if (i === 15) for (let n = 0; n < 9; n++) loading.track(file().promise);
      await wait(100);
      expect(loading.progress()).toBeGreaterThanOrEqual(last);
      last = loading.progress();
    }
    loading.finish();
  });

  it("counts a missing file, and leaves its error to the loader", async () => {
    const loading = new SceneLoading(() => 0);
    loading.start("forest");
    const broken = file();
    const tracked = loading.track(broken.promise);
    broken.reject(new Error("404"));
    await expect(tracked).rejects.toThrow("404");
    await wait(2000);
    expect(loading.progress()).toBeGreaterThan(0.7);
    loading.finish();
  });

  it("ignores the files of the scene that was left", async () => {
    const loading = new SceneLoading(() => 0);
    loading.start("forest");
    const late = file();
    loading.track(late.promise);
    loading.start("desert");
    loading.track(file().promise);
    late.resolve();
    await wait(300);
    expect(loading.progress()).toBeLessThan(0.3);
    loading.finish();
  });
});
