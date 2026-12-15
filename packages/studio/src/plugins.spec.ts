import { describe, expect, it, vi } from "vitest";
import {
  studioPluginBlockExecutors,
  studioPluginBlockSignals,
  studioPluginBlockType,
  studioPluginScriptId,
  syncStudioPluginsToScripts,
  type StudioScriptHost,
} from "./plugins";

const plugin = (pluginId: string, version: number, ...names: string[]) => ({
  pluginId,
  version,
  scripts: names.map((name) => ({ name, tree: { type: "Program", name } })),
});

const createHost = (refuse: string[] = []) => {
  const host = {
    install: vi.fn((script: { id: string }) => !refuse.includes(script.id)),
    uninstall: vi.fn(),
  };
  return host satisfies StudioScriptHost;
};

describe("plugins installed in the script host", () => {
  it("installs every script under <pluginId>/<scriptName>, with the version and the tree", () => {
    const host = createHost();
    const report = syncStudioPluginsToScripts(host, [plugin("quests", 2, "main", "rewards"), plugin("shop", 1, "stock")]);

    expect(report.installed).toEqual(["quests/main", "quests/rewards", "shop/stock"]);
    expect(host.install).toHaveBeenCalledWith({ id: "quests/main", version: 2, tree: { type: "Program", name: "main" } });
    expect(studioPluginScriptId("quests", "main")).toBe("quests/main");
  });

  it("leaves a script alone when the plugin version did not change, and replaces it when it did", () => {
    const host = createHost();
    syncStudioPluginsToScripts(host, [plugin("quests", 1, "main")]);
    host.install.mockClear();

    expect(syncStudioPluginsToScripts(host, [plugin("quests", 1, "main")]).installed).toEqual([]);
    expect(host.install).not.toHaveBeenCalled();

    expect(syncStudioPluginsToScripts(host, [plugin("quests", 2, "main")]).installed).toEqual(["quests/main"]);
    expect(host.install).toHaveBeenCalledWith(expect.objectContaining({ id: "quests/main", version: 2 }));
    expect(host.uninstall).not.toHaveBeenCalled();
  });

  it("uninstalls the scripts of a plugin that is gone or disabled, and a script a plugin dropped", () => {
    const host = createHost();
    syncStudioPluginsToScripts(host, [plugin("quests", 1, "main", "old"), plugin("shop", 1, "stock")]);

    const report = syncStudioPluginsToScripts(host, [plugin("quests", 2, "main")]);

    expect(report.removed.sort()).toEqual(["quests/old", "shop/stock"]);
    expect(host.uninstall).toHaveBeenCalledWith("quests/old");
    expect(host.uninstall).toHaveBeenCalledWith("shop/stock");
  });

  it("never touches a script the game installed itself", () => {
    const host = createHost();
    syncStudioPluginsToScripts(host, [plugin("quests", 1, "main")]);
    syncStudioPluginsToScripts(host, []);
    expect(host.uninstall).toHaveBeenCalledTimes(1);
    expect(host.uninstall).toHaveBeenCalledWith("quests/main");
  });

  it("reports a refused script, leaves it out, and tries it again next time", () => {
    const host = createHost(["quests/main"]);
    const first = syncStudioPluginsToScripts(host, [plugin("quests", 1, "main", "other")]);
    expect(first).toEqual({ installed: ["quests/other"], removed: [], refused: ["quests/main"] });

    host.install.mockClear();
    syncStudioPluginsToScripts(host, [plugin("quests", 1, "main", "other")]);
    expect(host.install).toHaveBeenCalledTimes(1);
    expect(host.install).toHaveBeenCalledWith(expect.objectContaining({ id: "quests/main" }));
  });

  it("treats a host that returns nothing as having accepted the script", () => {
    const host = { install: vi.fn(), uninstall: vi.fn() };
    expect(syncStudioPluginsToScripts(host, [plugin("quests", 1, "main")]).installed).toEqual(["quests/main"]);
  });

  it("keeps one history per host", () => {
    const a = createHost();
    const b = createHost();
    syncStudioPluginsToScripts(a, [plugin("quests", 1, "main")]);
    expect(syncStudioPluginsToScripts(b, [plugin("quests", 1, "main")]).installed).toEqual(["quests/main"]);
  });
});

// Issue #544: the blocks of events a plugin declares emit a signal to the scripts.
describe("blocks of the plugins", () => {
  const quests = {
    pluginId: "quests",
    version: 1,
    scripts: [{ name: "main", tree: { type: "Program" } }],
    blocks: {
      finish: {
        label: "Finish a quest",
        schema: { type: "object", properties: { questId: { type: "string", description: "The quest" }, reward: { type: "integer" }, tags: { type: "array", items: { type: "string" } }, extra: { type: "null" } } },
      },
    },
  };

  it("describes the signal of each block with the fields of its form", () => {
    expect(studioPluginBlockType("quests", "finish")).toBe("quests_finish");
    expect(studioPluginBlockSignals([quests])).toEqual({
      "quests.finish": {
        doc: "The block « Finish a quest » ran",
        payload: { questId: { type: "string", doc: "The quest" }, reward: { type: "number" }, tags: { type: "string[]" } },
      },
    });
  });

  it("gives the host the plugins and the signals before it installs their scripts", () => {
    const calls: string[] = [];
    const host = {
      install: vi.fn(() => { calls.push("install"); return true; }),
      uninstall: vi.fn(),
      setPlugins: vi.fn(() => { calls.push("setPlugins"); }),
      setSignals: vi.fn(() => { calls.push("setSignals"); }),
    };
    syncStudioPluginsToScripts(host, [quests]);
    expect(calls).toEqual(["setPlugins", "setSignals", "install"]);
    expect(host.setSignals).toHaveBeenCalledWith(expect.objectContaining({ "quests.finish": expect.any(Object) }));

    // the plugin disabled: its signal is gone
    syncStudioPluginsToScripts(host, []);
    expect(host.setSignals).toHaveBeenLastCalledWith({});
  });

  it("emits the signal once, for the player of the workflow, with the fields of the block only", async () => {
    const host = { install: vi.fn(), uninstall: vi.fn(), emit: vi.fn(async () => undefined) };
    const executors = studioPluginBlockExecutors(host, [quests]);
    const player = { id: "p1", getCurrentMap: () => "the map" };
    const event = { id: "elder" };

    await executors.quests_finish({ player, event } as any, { questId: "elder-help", reward: 5, id: "block-1", type: "quests_finish" });
    expect(host.emit).toHaveBeenCalledTimes(1);
    expect(host.emit).toHaveBeenCalledWith("quests.finish", { questId: "elder-help", reward: 5 }, { player, event, map: "the map" });

    // the start of a map: no player, nothing is emitted
    await executors.quests_finish({ player: null, event: null, map: {} } as any, { questId: "x" });
    expect(host.emit).toHaveBeenCalledTimes(1);
  });

  it("never emits a signal the host refused, such as a signal of the game", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    // a plugin `battle` with a block `end`: its signal would be `battle.end`, a signal of the game
    const battle = { pluginId: "battle", version: 1, blocks: { end: { label: "End", schema: { properties: {} } }, cheer: { label: "Cheer", schema: { properties: {} } } } };
    const host = {
      install: vi.fn(),
      uninstall: vi.fn(),
      setSignals: vi.fn((signals: Record<string, unknown>) => Object.keys(signals).filter((name) => name !== "battle.end")),
      emit: vi.fn(async () => undefined),
    };
    const executors = studioPluginBlockExecutors(host, [battle as any]);
    const player = { id: "p1", getCurrentMap: () => null };

    // before the synchronisation, nothing is known to be accepted
    await executors.battle_cheer({ player } as any, {});
    expect(host.emit).not.toHaveBeenCalled();

    syncStudioPluginsToScripts(host, [battle as any]);
    await executors.battle_end({ player } as any, {});
    await executors.battle_end({ player } as any, {});
    await executors.battle_cheer({ player } as any, {});
    expect(host.emit).toHaveBeenCalledTimes(1);
    expect(host.emit).toHaveBeenCalledWith("battle.cheer", {}, expect.anything());
    // told once per signal
    expect(warn.mock.calls.filter(([message]) => String(message).includes('"battle.end"'))).toHaveLength(1);
    warn.mockRestore();
  });

  it("emits every signal when the host's setSignals says nothing", async () => {
    const host = { install: vi.fn(), uninstall: vi.fn(), setSignals: vi.fn(), emit: vi.fn(async () => undefined) };
    const executors = studioPluginBlockExecutors(host, [quests]);
    syncStudioPluginsToScripts(host, [quests]);
    await executors.quests_finish({ player: { id: "p1", getCurrentMap: () => null } } as any, { questId: "q" });
    expect(host.emit).toHaveBeenCalledTimes(1);
  });

  it("keeps the first of two blocks with the same type, with a warning", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    // `a_b` + `c` and `a` + `b_c` both give the block type `a_b_c`
    const first = { pluginId: "a_b", version: 1, scripts: [], blocks: { c: { label: "C", schema: { properties: {} } } } };
    const second = { pluginId: "a", version: 1, scripts: [], blocks: { b_c: { label: "BC", schema: { properties: {} } } } };
    const host = { install: vi.fn(), uninstall: vi.fn(), emit: vi.fn(async () => undefined) };
    const executors = studioPluginBlockExecutors(host, [first, second] as any);

    await executors.a_b_c({ player: { id: "p1", getCurrentMap: () => null } } as any, {});
    expect(host.emit).toHaveBeenCalledWith("a_b.c", {}, expect.anything());
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"a_b_c"'));
    warn.mockRestore();
  });
});
