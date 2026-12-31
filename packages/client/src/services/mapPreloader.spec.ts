import { describe, expect, it, vi } from "vitest";
import { MapPreloader, type RpgPreloadNetwork, type RpgPreloadOption } from "./mapPreloader";

const door = (mapId: string, x: number) => ({ mapId, x, y: 0, width: 32, height: 32 });

function create(option?: RpgPreloadOption, network: RpgPreloadNetwork = { saveData: false, mbps: 20 }) {
  const state = { x: 0, busy: false, loaded: [] as string[] };
  let end: Array<() => void> = [];
  const preloader = new MapPreloader({
    strategy: () => option,
    player: () => ({ x: () => state.x, y: () => 0 }),
    busy: () => state.busy,
    network: () => network,
    load: (id) => { state.loaded.push(id); return new Promise<void>((resolve) => end.push(resolve)); },
  });
  const settle = async () => { end.splice(0).forEach((resolve) => resolve()); await new Promise((resolve) => setTimeout(resolve)); };
  preloader.setExits([door("cave", 1000), door("town", 3000)]);
  return { preloader, state, settle };
}

describe("MapPreloader", () => {
  it("loads by default the closest exit, when the player comes near", async () => {
    const { preloader, state, settle } = create();
    preloader.check();
    expect(state.loaded).toEqual([]);
    state.x = 500;
    preloader.check();
    expect(state.loaded).toEqual(["cave"]);
    await settle();
    preloader.check();
    expect(state.loaded).toEqual(["cave"]);
    preloader.stop();
  });

  it("starts from further away on a slow connection, and does nothing on a very slow one", () => {
    const slow = create("auto", { saveData: false, mbps: 4 });
    slow.preloader.check();
    expect(slow.state.loaded).toEqual(["cave"]);
    const slower = create("auto", { saveData: false, mbps: 0.5 });
    slower.state.x = 990;
    slower.preloader.check();
    expect(slower.state.loaded).toEqual([]);
    slow.preloader.stop(); slower.preloader.stop();
  });

  it("loads every exit one at a time with all", async () => {
    const { preloader, state, settle } = create("all");
    preloader.check();
    preloader.check();
    expect(state.loaded).toEqual(["cave"]);
    await settle();
    preloader.check();
    expect(state.loaded).toEqual(["cave", "town"]);
    preloader.stop();
  });

  it("loads nothing for a player who saves data", () => {
    const { preloader, state } = create("all", { saveData: true });
    preloader.ask("castle");
    preloader.check();
    expect(state.loaded).toEqual([]);
    preloader.stop();
  });

  it("waits for the current scene", () => {
    const { preloader, state } = create("all");
    state.busy = true;
    preloader.check();
    expect(state.loaded).toEqual([]);
    preloader.stop();
  });

  it("gives the exits to a strategy of the game", () => {
    const strategy = vi.fn(({ map }) => map.id === "town");
    const { preloader, state } = create(strategy);
    preloader.check();
    expect(strategy).toHaveBeenCalledWith({ map: { id: "cave" }, distance: 1000, nearest: true, network: { saveData: false, mbps: 20 } });
    expect(state.loaded).toEqual(["town"]);
    preloader.stop();
  });

  it("loads the map asked by the server first, even with none", () => {
    const { preloader, state } = create("none");
    preloader.check();
    expect(state.loaded).toEqual([]);
    preloader.ask("castle");
    preloader.check();
    expect(state.loaded).toEqual(["castle"]);
    preloader.stop();
  });

  it("does not load again the map the player has already visited", () => {
    const { preloader, state } = create("all");
    preloader.entered("cave");
    preloader.setExits([door("cave", 0)]);
    preloader.check();
    expect(state.loaded).toEqual([]);
    preloader.stop();
  });
});
