import { Subject } from "rxjs";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { signal } from "canvasengine";
import {
  applyFramesOnTick,
  appendFramePayload,
  keepResolvedSheets,
  mergeFreshFramePayload,
  MAX_FRAME_BACKLOG,
  multiplyGraphicDisplayScale,
  RpgClientObject,
  withGraphicDisplayScale,
} from "./Object";
import { RpgClientEvent } from "./Event";
import { RpgClientPlayer } from "./Player";

const injected = vi.hoisted(() => ({
  engine: {} as any,
}));

vi.mock("../RpgClientEngine", () => ({
  RpgClientEngine: class RpgClientEngine {},
}));

vi.mock("../core/inject", () => ({
  inject: () => injected.engine,
}));

function createObject(prototype: object = RpgClientObject.prototype) {
  const object = Object.create(prototype) as RpgClientObject;
  object.id = "object-1";
  object.x = signal(10) as any;
  object.y = signal(20) as any;
  object.animationName = signal("stand");
  object.graphics = signal(["hero"]) as any;
  object.animationCurrentIndex = signal(0);
  object.animationIsPlaying = signal(false);
  object.animationPlayback = signal(null);
  object.direction = signal("left") as any;
  object.hitbox = signal({ w: 32, h: 32 }) as any;
  return object;
}

describe("RpgClientObject animations", () => {
  beforeEach(() => {
    injected.engine = {};
  });

  test("accepts a single frame payload without requiring iterable spread", () => {
    expect(
      appendFramePayload({ stale: true }, { x: 10, y: 20, ts: 1 }),
    ).toEqual([{ x: 10, y: 20, ts: 1 }]);
  });

  test("drops stale movement frames that arrive after a newer frame was applied", () => {
    expect(
      mergeFreshFramePayload(
        [],
        [{ x: 733, y: 551, ts: 200 }],
        300,
      ),
    ).toEqual([]);
  });

  test("keeps only the newest position when a paused tab accumulated a stale backlog", () => {
    const backlog = Array.from({ length: MAX_FRAME_BACKLOG + 50 }, (_, index) => ({
      x: index,
      y: 0,
      ts: index + 1,
    }));
    const merged = mergeFreshFramePayload([], backlog);
    expect(merged).toEqual([backlog[backlog.length - 1]]);
    expect(mergeFreshFramePayload(merged, [{ x: 999, y: 0, ts: 9999 }])).toHaveLength(2);
  });

  test("keeps a normal movement backlog frame by frame", () => {
    const frames = Array.from({ length: MAX_FRAME_BACKLOG }, (_, index) => ({ x: index, y: 0, ts: index + 1 }));
    expect(mergeFreshFramePayload([], frames)).toEqual(frames);
  });

  test("keeps instance scale outside the spritesheet transform scale", () => {
    expect(withGraphicDisplayScale({ id: "hero" }, 0.5)).toEqual({
      id: "hero",
      displayScale: [0.5, 0.5],
    });
  });

  test("combines media and instance display scales", () => {
    expect(multiplyGraphicDisplayScale(0.5, 2)).toEqual([1, 1]);
    expect(withGraphicDisplayScale({ id: "hero", displayScale: 0.5 }, { x: 2, y: 3 })).toEqual({
      id: "hero",
      displayScale: [1, 1.5],
    });
  });

  test("updates the client-side hitbox signal", () => {
    const object = createObject();

    object.setHitbox(56, 50);

    expect(object.hitbox()).toEqual({ w: 56, h: 50 });
  });

  test.each([
    ["player", RpgClientPlayer.prototype],
    ["event", RpgClientEvent.prototype],
  ])("updates the client-side %s physics body", (_kind, prototype) => {
    const updateHitbox = vi.fn();
    injected.engine = {
      sceneMap: {
        updateHitbox,
      },
    };
    const object = createObject(prototype);

    object.setHitbox(56, 50);

    expect(object.hitbox()).toEqual({ w: 56, h: 50 });
    expect(updateHitbox).toHaveBeenCalledWith("object-1", 10, 20, 56, 50);
  });

  test("marks temporary animation as finished before restoring locomotion animation", async () => {
    const object = createObject();
    const animationChanges: Array<{ name: string; isPlaying: boolean }> = [];

    (object.animationName as any).observable.subscribe((name) => {
      animationChanges.push({
        name,
        isPlaying: object.animationIsPlaying(),
      });
    });

    const done = object.setAnimation("attack", 1, { timeoutMs: 10000 });
    object.animationCurrentIndex.set(1);

    await done;

    expect(object.animationName()).toBe("stand");
    expect(object.animationIsPlaying()).toBe(false);
    expect(animationChanges).toContainEqual({
      name: "stand",
      isPlaying: false,
    });
  });

  test("keeps a one-shot attack and its direction when locomotion is synchronized", async () => {
    const object = createObject();
    const done = object.setAnimation("attack", 1);
    const playback = object.animationPlayback();
    object.animationName.set("stand");
    object.direction.set("down" as any);
    expect(object.animationPlayback()).toBe(playback);
    expect(object.animationPlayback()).toEqual({ name: "attack", direction: "left" });
    expect(object.animationIsPlaying()).toBe(true);
    object.animationCurrentIndex.set(1);
    await done;
    expect(object.animationPlayback()).toBeNull();
    expect(object.animationName()).toBe("stand");
  });
});

test("retains cycle duration until the complete animation finishes", async () => {
  const object = createObject();
  const done = object.setAnimation("attack", 1, { durationMs: 620 });
  expect(object.animationPlayback()).toEqual({ name: "attack", direction: "left", durationMs: 620 });
  object.animationCurrentIndex.set(1);
  await done;
  expect(object.animationPlayback()).toBeNull();
});

describe("keepResolvedSheets", () => {
  test("drops the graphics that did not resolve to a spritesheet", () => {
    const hero = { id: "hero", textures: {} };
    expect(keepResolvedSheets([undefined, hero, null, "default_character"])).toEqual([hero]);
  });

  test("returns an empty list when there is nothing to draw", () => {
    expect(keepResolvedSheets(undefined)).toEqual([]);
  });
});

describe("RpgClientObject frames", () => {
  const createEngine = () => {
    const tick = new Subject<void>();
    return { tick, scene: { setBodyPosition: vi.fn() } };
  };

  test("moves the body to the next position at each tick of the engine", () => {
    const engine = createEngine();
    const object = createObject();
    object.frames = [{ x: 1, y: 2, ts: 1 }, { x: 3, y: 4, ts: 2 }];
    applyFramesOnTick(engine as any, new WeakRef(object));

    engine.tick.next();
    engine.tick.next();
    engine.tick.next();

    expect(engine.scene.setBodyPosition.mock.calls).toEqual([
      ["object-1", 1, 2, "top-left"],
      ["object-1", 3, 4, "top-left"],
    ]);
  });

  test("leaves the clock of the engine once the object is gone", () => {
    const engine = createEngine();
    let object: RpgClientObject | undefined = createObject();
    object.frames = [];
    applyFramesOnTick(engine as any, { deref: () => object } as any);
    engine.tick.next();
    expect(engine.tick.observed).toBe(true);

    object = undefined;
    engine.tick.next();

    expect(engine.tick.observed).toBe(false);
  });
});
