import { afterEach, describe, expect, it, vi } from "vitest";
import { Container, h, signal } from "canvasengine";
import { TestBed } from "canvasengine/testing";

const drawn = vi.hoisted(() => [] as string[]);

vi.mock("@canvasengine/presets", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@canvasengine/presets")>()),
  Weather: (props: { effect: string }) => {
    drawn.push(String(typeof props.effect === "function" ? (props.effect as () => string)() : props.effect));
    return h(Container);
  },
}));
vi.mock("../src/map-renderer/components/studio-terrain-map.ce", () => ({ default: () => h(Container) }));
vi.mock("../src/components/studio-event-layer.ce", () => ({ default: () => h(Container) }));

const fallback = vi.fn();
const engine = {
  globalConfig: {},
  sceneMap: {
    data: signal(null),
    weather: signal<unknown>({ effect: "fog" }),
    lighting: signal(null),
    players: signal({}),
    events: signal({}),
    setMapWeatherFallback: fallback,
  },
};
vi.mock("@rpgjs/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@rpgjs/client")>()),
  inject: () => engine,
}));

const DrawMap = (await import("../src/components/draw-map-v2.ce")).default;

const mapData = { width: 96, height: 96, params: {}, data: [], weather: { effect: "snow" } };

async function mountMap(props: Record<string, unknown>) {
  document.body.innerHTML = '<div id="root"></div>';
  await TestBed.createComponent(() => h(Container, {}, h(DrawMap, { data: signal(mapData), ...props })));
  // The @if blocks of the map mount on the next ticks
  await new Promise((resolve) => setTimeout(resolve, 50));
}

afterEach(() => {
  drawn.length = 0;
  fallback.mockClear();
  document.body.replaceChildren();
});

describe("the weather of a Studio map", () => {
  it("is left to the map scene, which draws it", async () => {
    await mountMap({});
    expect(fallback).toHaveBeenCalledWith({ effect: "snow" });
    expect(drawn).toEqual([]);
  });

  it("is drawn by the map alone in a view without a scene", async () => {
    await mountMap({ viewOnly: true });
    expect(fallback).not.toHaveBeenCalled();
    expect(drawn).toEqual(["snow"]);
  });
});
