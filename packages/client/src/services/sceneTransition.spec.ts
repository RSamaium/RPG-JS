import { describe, expect, it, vi } from "vitest";
import { SCENE_TRANSITION_GUI, SceneTransitionRunner } from "./sceneTransition";

function create(overrides: Record<string, any> = {}) {
  const log: string[] = [];
  const shown: any[] = [];
  const host = {
    renderer: { screen: { width: 10, height: 10 }, resolution: 1, generateTexture: vi.fn(() => ({ destroy: vi.fn() })) },
    stage: () => ({}),
    viewport: () => undefined,
    player: () => undefined,
    exists: () => false,
    show: (id: string, data: any) => { log.push(`show ${id}`); shown.push(data); },
    hide: (id: string) => log.push(`hide ${id}`),
    assetsProgress: () => 1,
    loaded: vi.fn(),
    guiAlpha: vi.fn(),
    release: vi.fn(),
    ...overrides,
  };
  return { runner: new SceneTransitionRunner(host as any), host, log, shown };
}
const quick = (id: string) => ({ id, duration: 20 });

describe("SceneTransitionRunner", () => {
  it("changes the screen once it is covered, and resolves once the result is shown", async () => {
    const { runner, log, shown } = create();
    const finished = vi.fn();
    await runner.play(quick("iris"), () => {
      log.push(`change ${shown[0].phase()} ${shown[0].progress()}`);
      expect(runner.running).toBe(true);
      void runner.finished().then(finished);
    });
    expect(log).toEqual([`show ${SCENE_TRANSITION_GUI}`, "change hold 1", `hide ${SCENE_TRANSITION_GUI}`]);
    expect(shown[0].progress()).toBe(0);
    expect(runner.running).toBe(false);
    await Promise.resolve();
    expect(finished).toHaveBeenCalledOnce();
  });

  it("fades the GUIs out before the change and back in after it, except those that are kept", async () => {
    const { runner, host } = create();
    const alpha = () => host.guiAlpha.mock.lastCall[0];
    await runner.play({ ...quick("iris"), keepGuis: ["chat"] }, () => {
      expect(alpha()).toBe(0);
      expect(host.loaded).not.toHaveBeenCalled();
    });
    expect(host.guiAlpha.mock.calls[0]).toEqual([1, [SCENE_TRANSITION_GUI, "chat"]]);
    expect(host.loaded).toHaveBeenCalledOnce();
    expect(alpha()).toBe(1);
  });

  it("shows the GUIs again when the transfer fails", async () => {
    const { runner, host } = create();
    await runner.cover(quick("fade"), true);
    expect(host.guiAlpha.mock.lastCall[0]).toBe(0);
    runner.cancel();
    expect(host.guiAlpha.mock.lastCall[0]).toBe(1);
  });

  it("runs the change without any effect for none", async () => {
    const { runner, log } = create();
    const change = vi.fn();
    await runner.play("none", change);
    expect(change).toHaveBeenCalledOnce();
    expect(log).toEqual([]);
  });

  it("uncovers the screen when the change fails", async () => {
    const { runner } = create();
    await expect(runner.play(quick("fade"), () => { throw new Error("broken"); })).rejects.toThrow("broken");
    expect(runner.running).toBe(false);
  });

  it("waits for the images of the new scene before the reveal", async () => {
    let progress = 0.5;
    const { runner, shown } = create({ assetsProgress: () => progress });
    await runner.cover(quick("fade"), true);
    const reveal = runner.reveal();
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(shown[0].phase()).toBe("hold");
    expect(shown[0].loading()).toBe(true);
    progress = 1;
    await reveal;
    expect(shown[0].phase()).toBe("reveal");
    expect(shown[0].loading()).toBe(false);
  });

  it("lets a second transition take over, and still runs both changes", async () => {
    const { runner } = create();
    const changes: string[] = [];
    await Promise.all([
      runner.play(quick("fade"), () => { changes.push("first"); }),
      runner.play(quick("iris"), () => { changes.push("second"); }),
    ]);
    expect(changes.sort()).toEqual(["first", "second"]);
    expect(runner.running).toBe(false);
  });

  it("keeps a picture of the previous scene only for the effects that need it", async () => {
    const { runner, shown, host } = create();
    await runner.play(quick("iris"), () => {});
    expect(host.renderer.generateTexture).not.toHaveBeenCalled();
    await runner.play(quick("crossfade"), () => {});
    expect(shown[1].previous).toBeDefined();
    // Nothing on screen yet: there is no previous picture to mix.
    await runner.cover(quick("shatter"), false);
    expect(shown[2].effect).toBe("fade");
    runner.cancel();
  });

  it("uses the component of a module, and fades for an unknown id", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { runner, log, shown } = create({ exists: (id: string) => id === "mine" });
    await runner.play(quick("mine"), () => {});
    expect(log[0]).toBe("show mine");
    expect(warn).not.toHaveBeenCalled();
    await runner.play(quick("missing"), () => {});
    expect(shown[1].effect).toBe("fade");
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it("gives the scene back when the announced transfer never comes", async () => {
    vi.useFakeTimers();
    try {
      const { runner, host } = create();
      runner.prepare();
      expect(runner.covering).toBe(true);
      await vi.advanceTimersByTimeAsync(2100);
      expect(runner.covering).toBe(false);
      expect(host.release).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
});
