import { afterEach, describe, expect, it, vi } from "vitest";
import { Container, h, mount, signal, trigger } from "canvasengine";
import { TestBed } from "canvasengine/testing";
import { RpgClientEngine } from "../../RpgClientEngine";

/** What the map reads of the engine, with the real registration of the component animations. */
const engine = Object.assign(Object.create(RpgClientEngine.prototype) as RpgClientEngine, {
  componentAnimations: [],
  componentAnimationList: signal<any[]>([]),
  projectiles: { renderList: signal([]) },
  sceneMap: { data: signal(null), weather: signal<any>(null) },
  weatherComponents: new Map(),
  gamePause: signal(false),
  visualPause: signal(false),
  music: { setMap: () => {} },
  getSoundVolume: () => 1,
  mapShakeTrigger: trigger(),
});

vi.mock("../../core/inject", () => ({ inject: () => engine }));

const DrawMap = (await import("./draw-map.ce")).default;
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

/** An animation which counts how many times it is drawn. */
const animation = () => {
  const drawn = vi.fn();
  const component = () => {
    mount(() => drawn());
    return h(Container, {});
  };
  return { component, drawn };
};

afterEach(() => {
  document.body.replaceChildren();
});

describe("the component animations of a map already on screen", () => {
  it("shows the animation of a module registered after the map was drawn, and keeps the one being played", async () => {
    document.body.innerHTML = '<div id="root"></div>';
    const early = animation();
    const late = animation();
    engine.addComponentAnimation({ id: "early", component: early.component });
    await TestBed.createComponent(() => h(DrawMap, {}));
    await settle();
    void engine.getComponentAnimation("early").displayEffect({}, { x: 0, y: 0 });
    await settle();
    expect(early.drawn).toHaveBeenCalledTimes(1);

    engine.addComponentAnimation({ id: "late", component: late.component });
    void engine.getComponentAnimation("late").displayEffect({}, { x: 0, y: 0 });
    await settle();

    expect(late.drawn).toHaveBeenCalledTimes(1);
    expect(early.drawn).toHaveBeenCalledTimes(1);
  });
});
