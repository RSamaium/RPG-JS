import { afterEach, describe, expect, it, vi } from "vitest";
import { createModule, defineModule } from "@rpgjs/common";
import type { RpgPlayer, RpgServer } from "@rpgjs/server";
import { testing, type TestingFixture } from "@rpgjs/testing";
import { ScriptService, provideScripts } from "../src/server";

// Issue #544: the signals a script may listen to change while the game runs (the blocks of the plugins of a Studio project).
let fixture: TestingFixture | undefined;

afterEach(async () => {
  await fixture?.clear();
  fixture = undefined;
  vi.restoreAllMocks();
});

const finish = { doc: "The block « Finish a quest » ran", payload: { questId: { type: "string" as const } } };
const quietErrors = () => vi.spyOn(console, "error").mockImplementation(() => undefined);

describe("ScriptService.setSignals", () => {
  it("lets the scripts installed afterwards listen to a signal added while the game runs", () => {
    quietErrors();
    const scripts = new ScriptService();
    const source = `on("quests.finish", (e) => { log(e.questId); });`;

    expect(scripts.install({ id: "before", source })).toBe(false);
    expect(scripts.errors[0].message).toContain('unknown signal "quests.finish"');

    scripts.setSignals({ "quests.finish": finish });
    expect(scripts.install({ id: "after", source })).toBe(true);
    expect(scripts.description.signals?.["quests.finish"]).toEqual(finish);
  });

  it("replaces the signals of a previous call and keeps the ones of the game and of the constructor", () => {
    quietErrors();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const scripts = new ScriptService({ signals: { "shop.open": { payload: {} } } });

    expect(scripts.setSignals({ "quests.finish": finish })).toEqual(["quests.finish"]);
    // the names it accepted: never a signal of the game
    expect(scripts.setSignals({ "quests.start": { payload: {} }, "player.levelUp": { payload: {} } })).toEqual(["quests.start"]);

    const signals = scripts.description.signals ?? {};
    expect(signals["quests.finish"]).toBeUndefined();
    expect(signals["quests.start"]).toBeDefined();
    expect(signals["shop.open"]).toBeDefined();
    // a signal of the game is not replaced
    expect(signals["player.levelUp"].payload).toHaveProperty("gained");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"player.levelUp"'));
    expect(scripts.install({ id: "gone", source: `on("quests.finish", () => {});` })).toBe(false);
  });

  it("emits a signal added while the game runs to its listeners, for the player of the context", async () => {
    const scripts = new ScriptService();
    fixture = await testing(
      createModule("SetSignals", [{ server: defineModule<RpgServer>({
        maps: [{ id: "signals-map", file: "" }],
        player: { async onConnected(p) { await p.changeMap("signals-map", { x: 100, y: 100 }); } },
      }) }]),
      {},
      { providers: [provideScripts(scripts)] },
    );
    const player: RpgPlayer = await (await fixture.createClient()).waitForMapChange("signals-map");

    scripts.setSignals({ "quests.finish": finish });
    expect(scripts.install({ id: "quests/main", source: `on("quests.finish", (e) => { $player.setVariable("finished", e.questId); });` })).toBe(true);
    const report = await scripts.emit("quests.finish", { questId: "elder" }, { player, map: player.getCurrentMap() });

    expect(report.listeners.map((l) => l.ran)).toEqual([true]);
    expect(player.getVariable("finished")).toBe("elder");
  });
});
