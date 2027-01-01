import { afterEach, describe, expect, test, vi } from "vitest";
import { createActionBattleClient } from "./client";
import { actionBattleAttackPreviewState } from "./ui/state";

describe("action battle client attack recovery", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test("releases gameplay controls without interrupting a temporary attack animation", () => {
    vi.useFakeTimers();
    const resetAnimationState = vi.fn();
    const setAnimationName = vi.fn();
    const player = {
      animationFixed: false,
      canMove: true,
      directionFixed: false,
      getDirection: () => "down",
      changeDirection: vi.fn(),
      resetAnimationState,
      animationName: {
        set: setAnimationName,
      },
    };
    const engine = {
      scene: {
        getCurrentPlayer: () => player,
      },
      interruptCurrentPlayerMovement: vi.fn(),
    };
    const client = createActionBattleClient({
      attack: {
        lockDurationMs: 350,
      },
      visual: () => {},
      ui: {
        attackPreview: {
          enabled: false,
        },
      },
    });

    (client.engine?.onInput as any)(engine, {
      input: "action",
      data: {
        direction: "down",
      },
    });

    expect(player.animationFixed).toBe(true);

    vi.advanceTimersByTime(350);

    expect(player.animationFixed).toBe(false);
    expect(resetAnimationState).not.toHaveBeenCalled();
    expect(setAnimationName).not.toHaveBeenCalledWith("stand");
  });
});

describe("combo prediction", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const setup = () => {
    vi.useFakeTimers();
    const player = {
      animationFixed: false,
      canMove: true,
      directionFixed: false,
      getDirection: () => "down",
      changeDirection: vi.fn(),
    };
    const engine = {
      scene: { getCurrentPlayer: () => player },
      interruptCurrentPlayerMovement: vi.fn(),
      processAction: vi.fn(),
    };
    const patterns: unknown[] = [];
    const step = (activeMs: number) => ({ startupMs: 50, activeMs, recoveryMs: 100 });
    const client = createActionBattleClient({
      attack: { profile: { control: { movementLock: "active" } } },
      combat: { player: { combo: { enabled: true, bufferMs: 200, resetMs: 700, steps: [step(50), step(150)] }, dodge: { enabled: true } } },
      visual: ({ pattern }: any) => { patterns.push(pattern); },
      ui: { attackPreview: { enabled: false } },
    });
    const send = (input: unknown) => (client.engine?.onInput as any)(engine, { input, data: { direction: "down" } });
    return { player, patterns, send };
  };

  test("locks the player as long as the server does for each blow", () => {
    const { player, patterns, send } = setup();
    send("action");
    vi.advanceTimersByTime(101);
    expect(player.canMove).toBe(true);

    // Pressed during the recovery: the second blow follows the first
    send("action");
    expect(patterns).toEqual(["combo-1"]);
    vi.advanceTimersByTime(100);
    expect(patterns).toEqual(["combo-1", "combo-2"]);
    vi.advanceTimersByTime(150);
    expect(player.canMove).toBe(false);
    vi.advanceTimersByTime(60);
    expect(player.canMove).toBe(true);
  });

  test("gives the waiting blow up when the player rolls", () => {
    const { patterns, send } = setup();
    send("action");
    vi.advanceTimersByTime(110);
    send("action");
    send({ type: "dash", direction: { x: 1, y: 0 } });
    vi.advanceTimersByTime(500);
    expect(patterns).toEqual(["combo-1"]);
  });
});

describe("the reach told to the drawing of a blow", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const strike = (direction: string, attack: Record<string, unknown> = {}, w = 32) => {
    vi.useFakeTimers();
    const player = {
      canMove: true,
      getDirection: () => direction,
      changeDirection: vi.fn(),
      hitbox: () => ({ w, h: 32 }),
    };
    const engine = { scene: { getCurrentPlayer: () => player }, interruptCurrentPlayerMovement: vi.fn() };
    const client = createActionBattleClient({ attack, visual: { preview: ({ entity }: any, fx: any) => fx.preview(entity) } } as any);
    (client.engine?.onInput as any)(engine, { input: "action", data: { direction } });
    return actionBattleAttackPreviewState().reach;
  };

  test("is where the default zone ends, from the middle of the body", () => {
    expect(strike("right")).toBe(48);
    expect(strike("left")).toBe(48);
    // A wider body pushes the zone out
    expect(strike("right", {}, 64)).toBe(64);
    expect(strike("left", {}, 64)).toBe(64);
  });

  test("follows the zones of the game, and those of the attack profile first", () => {
    const zone = (width: number) => ({ right: { offsetX: 16, offsetY: -16, width, height: 32 } });
    expect(strike("right", { hitboxes: zone(60) })).toBe(60);
    expect(strike("right", { hitboxes: zone(60), profile: { hitboxes: zone(20) } })).toBe(20);
  });

  test("is unknown when the server alone resolves the zone, and for the other directions", () => {
    expect(strike("right", { resolveHitboxes: () => [] })).toBeUndefined();
    expect(strike("up")).toBeUndefined();
  });
});
