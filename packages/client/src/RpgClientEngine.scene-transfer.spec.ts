import { signal } from "canvasengine";
import { BehaviorSubject, of } from "rxjs";
import { describe, expect, it, vi } from "vitest";
import { RpgClientEngine } from "./RpgClientEngine";
import { SceneLoading } from "./services/sceneLoading";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function createEngine() {
  const mapLoad = deferred<any>();
  const roomComponent = () => null;
  const streamController = { attach: vi.fn(), detach: vi.fn() };
  const engine = Object.create(RpgClientEngine.prototype) as any;
  Object.assign(engine, {
    sceneTransferGeneration: 0,
    activeSceneKind: signal("map"),
    activeRoomSceneComponent: signal<any>(undefined),
    activeRoom: signal<any>(null),
    mapLoadCompleted$: new BehaviorSubject(false),
    playerIdReceived$: new BehaviorSubject(false),
    playersReceived$: new BehaviorSubject(false),
    eventsReceived$: new BehaviorSubject(false),
    playerIdSignal: signal(""),
    hooks: { callHooks: vi.fn(() => of(undefined)) },
    webSocket: {
      updateProperties: vi.fn(),
      reconnect: vi.fn(async () => {}),
    },
    loadMapService: { load: vi.fn(() => mapLoad.promise) },
    clientSceneRegistry: {
      get: (kind: string) => kind === "arena" ? { component: roomComponent } : undefined,
    },
    sceneMap: {
      data: signal<any>(undefined),
      lightingState: signal<any>(null),
      players: signal<any>({}),
      events: signal<any>(undefined),
      reset: vi.fn(),
      configureClientPrediction: vi.fn(),
      loadPhysic: vi.fn(),
    },
    sceneRoom: { reset: vi.fn() },
    projectiles: { clear: vi.fn() },
    resetSceneForMapTransfer: vi.fn(async () => {}),
    clearMapTransferPredictionStates: vi.fn(),
    clearClientPredictionStates: vi.fn(),
    setupOnAfterLoadingObserver: vi.fn(),
    callConnectError: vi.fn(async () => {}),
  });
  return { engine, mapLoad, roomComponent, streamController };
}

describe("a room change during a streamed map load", () => {
  it("keeps the room scene when the stale map load ends", async () => {
    const { engine, mapLoad, roomComponent, streamController } = createEngine();

    const changeMap = engine.handleChangeMap({ mapId: "map-map1" });
    await vi.waitFor(() => expect(engine.loadMapService.load).toHaveBeenCalledWith("map-map1"));

    await engine.handleChangeRoom({ id: "arena-1", kind: "arena", name: "arena" });
    expect(engine.activeSceneKind()).toBe("arena");

    mapLoad.resolve({ id: "map1", streamController });
    await changeMap;

    expect(engine.activeSceneKind()).toBe("arena");
    expect(engine.activeRoomSceneComponent()).toBe(roomComponent);
    expect(engine.activeRoom()).toEqual({ id: "arena-1", kind: "arena", name: "arena" });
    expect(engine.sceneMap.data()).toBeUndefined();
    expect(streamController.attach).not.toHaveBeenCalled();
    expect(engine.webSocket.updateProperties).toHaveBeenLastCalledWith({ room: "arena-1", query: undefined });
  });

  it("still mounts the map scene when no room change happens during the load", async () => {
    const { engine, mapLoad } = createEngine();

    const changeMap = engine.handleChangeMap({ mapId: "map-map1" });
    mapLoad.resolve({ id: "map1" });
    await changeMap;

    expect(engine.activeSceneKind()).toBe("map");
    expect(engine.sceneMap.data()).toEqual({ id: "map1" });
  });
});

describe("the transition between two scenes", () => {
  function withTransitions(globalConfig: any = {}) {
    const setup = createEngine();
    const cover = vi.fn(async () => true);
    const runner = { running: true, cover, reveal: vi.fn(async () => {}), cancel: vi.fn(), covering: false, animatingCover: false };
    Object.assign(setup.engine, { globalConfig, visualPause: signal(false), heldSyncPackets: [], sceneTransitions: runner });
    return { ...setup, runner, cover };
  }
  const arena = { id: "arena-1", kind: "arena", name: "arena" };

  it("uses the default of the client for rooms and maps, unless the server chose one", async () => {
    const { engine, mapLoad, cover, runner } = withTransitions({ transition: "iris" });
    mapLoad.resolve({ id: "map1" });

    await engine.handleChangeRoom(arena);
    expect(cover).toHaveBeenLastCalledWith("iris", false);
    expect(runner.reveal).toHaveBeenCalledOnce();
    await engine.handleChangeRoom({ ...arena, transition: "shatter" });
    expect(cover).toHaveBeenLastCalledWith("shatter", true);
    await engine.handleChangeMap({ mapId: "map-map1" });
    expect(cover).toHaveBeenLastCalledWith("iris", true);
    await engine.handleChangeMap({ mapId: "map-map1", transition: "none" });
    expect(cover).toHaveBeenLastCalledWith("none", true);
  });

  it("keeps the scene that is left until the screen is covered", async () => {
    const { engine, cover } = withTransitions();
    const covered = deferred<boolean>();
    cover.mockImplementation(() => covered.promise);
    const change = engine.handleChangeRoom(arena);
    await Promise.resolve();
    expect(engine.activeSceneKind()).toBe("map");
    expect(engine.visualPause()).toBe(true);
    covered.resolve(true);
    await change;
    expect(engine.activeSceneKind()).toBe("arena");
    expect(engine.visualPause()).toBe(false);
  });

  it("removes the cover when the room cannot be reached", async () => {
    const { engine, runner } = withTransitions();
    engine.webSocket.reconnect.mockRejectedValue(new Error("offline"));
    await expect(engine.handleChangeRoom(arena)).rejects.toThrow("offline");
    expect(runner.cancel).toHaveBeenCalledOnce();
    expect(runner.reveal).not.toHaveBeenCalled();
  });

  it("holds what the room left still sends while it is covered", () => {
    const { engine, runner } = withTransitions();
    runner.covering = true;
    engine.applySyncPacket({ pId: "me" });
    expect(engine.playerIdSignal()).toBe("");
    expect(engine.heldSyncPackets).toEqual([{ pId: "me" }]);
  });
});

describe("startTransition", () => {
  function create(known: string[] = []) {
    const engine = Object.create(RpgClientEngine.prototype) as any;
    engine.guiService = { exists: (id: string) => known.includes(id), display: vi.fn(), hide: vi.fn() };
    engine.sceneLoading = new SceneLoading();
    engine.sceneTransitions = { play: vi.fn(async (_option: any, change: () => any) => change()) };
    return engine;
  }

  it("plays a built-in effect around the change of screen", async () => {
    const engine = create();
    const onCovered = vi.fn();
    const onFinish = vi.fn();
    await engine.startTransition({ id: "swirl", duration: 900 }, { onCovered, onFinish });
    expect(engine.sceneTransitions.play).toHaveBeenCalledWith({ id: "swirl", duration: 900 }, expect.any(Function));
    expect(onCovered).toHaveBeenCalledOnce();
    expect(onFinish).toHaveBeenCalledOnce();
  });

  it("shows the progress of a screen that takes time to open", async () => {
    const engine = create();
    let open!: () => void;
    const done = engine.startTransition("swirl", { onCovered: () => new Promise<void>((resolve) => { open = resolve; }) });
    expect(engine.sceneLoading.loading).toBe(true);
    expect(engine.sceneLoading.sceneId()).toBe("swirl");
    open();
    await done;
    engine.sceneLoading.finish();
  });

  it("still changes the screen when the effect does not exist", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const engine = create();
    const onCovered = vi.fn();
    await engine.startTransition("missing", { onCovered });
    expect(onCovered).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
    await expect(engine.startTransition("missing")).rejects.toThrow(/not found/);
  });

  it("displays the component of a module until it calls onFinish", async () => {
    const engine = create(["mine"]);
    const over = vi.fn();
    const done = engine.startTransition("mine", { speed: 2 }).then(over);
    await Promise.resolve();
    const [id, props] = engine.guiService.display.mock.calls[0];
    expect([id, props.speed]).toEqual(["mine", 2]);
    expect(over).not.toHaveBeenCalled();
    props.onFinish();
    await done;
    expect(over).toHaveBeenCalledOnce();
  });
});
