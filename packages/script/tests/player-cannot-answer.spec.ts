import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createModule, defineModule } from "@rpgjs/common";
import type { RpgClient } from "@rpgjs/client";
import type { RpgPlayer, RpgServer } from "@rpgjs/server";
import { testing, type TestingFixture } from "@rpgjs/testing";
import { checkScript, simulate } from "../src/testing/tools";
import { scriptHooks, ScriptService } from "../src/server";

// Issue #538: a listener of player.connect that waits for the player (showText) held the connection forever.

describe("a call that waits for the player, in a listener of a signal where the player cannot answer", () => {
  it("is refused when the script is checked, with where to put it", () => {
    const check = checkScript(`on("player.connect", () => { $player.showText("Welcome back"); });`);
    expect(check.ok).toBe(false);
    expect(check.diagnostics[0]).toMatchObject({ line: 1 });
    expect(check.diagnostics[0].message).toMatch(/"\$player\.showText" cannot be called in a listener of player\.connect/);
    expect(check.diagnostics[0].message).toMatch(/player\.joinMap/);
  });

  it("is refused for every call that waits for the player, and for player.disconnect too", () => {
    for (const call of [`$player.showChoices("?", [{ text: "a", value: 1 }, { text: "b", value: 2 }])`, `$player.callShop(["potion"])`, `$player.startBattle("slimes")`, `$player.showInput("Name?")`]) {
      expect(checkScript(`on("player.connect", () => { ${call}; });`).ok, call).toBe(false);
    }
    expect(checkScript(`on("player.disconnect", () => { $player.showText("Bye"); });`).diagnostics[0].message).toMatch(/the player has left the game/);
  });

  it("is accepted where the player can answer, and what does not wait is accepted in player.connect", () => {
    expect(checkScript(`on("player.joinMap", () => { $player.showText("Welcome back"); });`).ok).toBe(true);
    expect(checkScript(`on("player.connect", () => { $player.setVariable("visits", ($player.getVariable("visits") ?? 0) + 1); $player.showNotification("Hello"); });`).ok).toBe(true);
  });

  it("fails at once when it is made through a function of the script, in a simulation as in the game", async () => {
    const source = `function greet() { $player.showText("Welcome back"); }\non("player.connect", () => { greet(); });`;
    expect(checkScript(source).ok).toBe(true);
    const emitted = await simulate({ source, emit: { signal: "player.connect" } });
    expect(emitted.listeners?.[0].error).toMatch(/cannot be called in a listener of player\.connect/);
    expect(emitted.effects.some((e) => e.name === "showText")).toBe(false);
    const fired = await simulate({ source, fire: "player.connect" });
    expect(fired.ok).toBe(false);
    expect(fired.error).toMatch(/player\.joinMap/);
    // the same function called from a signal where the player can answer shows the text
    const joined = await simulate({ source: source.replace("player.connect", "player.joinMap"), emit: { signal: "player.joinMap", payload: { map: "town", mapTags: [] } } });
    expect(joined.effects.filter((e) => e.name === "showText")).toHaveLength(1);
  });
});

describe("the hooks of the connection, with a real player of RPGJS", () => {
  let fixture: TestingFixture | undefined;
  // The timers of the `wait(30)` still pending at the end of a test: cleared with the fixture, so that no listener resumes later
  const pendingWaits: ReturnType<typeof setTimeout>[] = [];
  beforeEach(() => {
    const realSetTimeout = globalThis.setTimeout;
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((handler: () => void, ms?: number, ...args: unknown[]) => {
      const timer = realSetTimeout(handler, ms, ...args);
      if ((ms ?? 0) >= 30_000) pendingWaits.push(timer);
      return timer;
    }) as typeof setTimeout);
  });
  afterEach(async () => {
    for (const timer of pendingWaits.splice(0)) clearTimeout(timer);
    await fixture?.clear();
    fixture = undefined;
    vi.restoreAllMocks();
  });

  const serverModule = defineModule<RpgServer>({
    maps: [{ id: "connect-map", file: "" }],
    player: {
      async onConnected(p) {
        await p.changeMap("connect-map", { x: 100, y: 100 });
      },
    },
  });

  /** A real player, and the hooks the lobby of RPGJS calls when a player connects and leaves (`server-player-onConnected`…). */
  async function start(service: ScriptService) {
    fixture = await testing(createModule("ScriptConnectTest", [{ server: serverModule, client: defineModule<RpgClient>({}) }]));
    const client = await fixture.createClient();
    const player: RpgPlayer = await client.waitForMapChange("connect-map");
    const hooks = scriptHooks(service).player as Record<string, (player: RpgPlayer) => Promise<void>>;
    return { player, hooks };
  }
  /** Whether a promise is done within a few turns: the hook of the connection must not wait for the scripts. */
  const settlesSoon = (promise: Promise<unknown>) => Promise.race([promise.then(() => true), new Promise((r) => setTimeout(() => r(false), 200))]);

  it("does not wait for a listener of player.connect that waits", async () => {
    const lines: string[] = [];
    const service = new ScriptService({
      scripts: [{ id: "slow", source: `on("player.connect", () => { log("connect"); wait(30); log("connect done"); });` }],
      onLog: (entry) => lines.push(entry.message),
    });
    const { player, hooks } = await start(service);

    expect(await settlesSoon(hooks.onConnected(player))).toBe(true);
    await vi.waitFor(() => expect(lines).toEqual(["connect"]), { timeout: 2000, interval: 10 });
  });

  it("runs the listeners of player.connect again for a new connection, while a listener of the last one still waits", async () => {
    const lines: string[] = [];
    const service = new ScriptService({
      scripts: [{ id: "slow", source: `on("player.connect", () => { log("connect"); wait(30); log("connect done"); });` }],
      onLog: (entry) => lines.push(entry.message),
    });
    const { player, hooks } = await start(service);

    await hooks.onConnected(player);
    await vi.waitFor(() => expect(lines).toEqual(["connect"]), { timeout: 2000, interval: 10 });
    // the player leaves and comes back: the first listener still waits
    await hooks.onDisconnected(player);
    await hooks.onConnected(player);
    await vi.waitFor(() => expect(lines).toEqual(["connect", "connect"]), { timeout: 2000, interval: 10 });
  });

  it("still skips the ticks of a player whose map.tick listener waits", async () => {
    const lines: string[] = [];
    const service = new ScriptService({
      scripts: [{ id: "slow-clock", source: `on("map.tick", () => { log("tick"); wait(30); });` }],
      onLog: (entry) => lines.push(entry.message),
    });
    const { player } = await start(service);
    const map = player.getCurrentMap()!;
    const onTick = (scriptHooks(service).map as Record<string, (...args: unknown[]) => Promise<void>>).onTick;

    await onTick(map, { deltaMs: 16, tick: 1 });
    await onTick(map, { deltaMs: 16, tick: 2 });
    await vi.waitFor(() => expect(lines).toEqual(["tick"]), { timeout: 2000, interval: 10 });
    await new Promise((r) => setTimeout(r, 50));
    expect(lines).toEqual(["tick"]);
  });

  it("waits for the listeners of player.disconnect, so that what they write is kept with the player", async () => {
    const service = new ScriptService({ scripts: [{ id: "bye", source: `on("player.disconnect", () => { $player.setVariable("left", true); });` }] });
    const { player, hooks } = await start(service);

    await hooks.onDisconnected(player);
    expect(player.getVariable("left")).toBe(true);
  });

  it("reports a dialogue asked through a function in player.connect, with the script and the signal, instead of waiting", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const service = new ScriptService({ scripts: [{ id: "welcome", source: `function greet() { $player.showText("Welcome back"); }\non("player.connect", () => { greet(); });` }] });
    const { player, hooks } = await start(service);
    const showText = vi.spyOn(player, "showText");

    expect(await settlesSoon(hooks.onConnected(player))).toBe(true);
    await vi.waitFor(() => expect(errors.mock.calls.map((c) => String(c[0])).join("\n")).toMatch(/"welcome" failed on "player\.connect": .*cannot be called in a listener of player\.connect/), { timeout: 2000, interval: 10 });
    expect(showText).not.toHaveBeenCalled();
  });
});
