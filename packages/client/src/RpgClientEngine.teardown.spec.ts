import { Application, Container, Graphics } from "pixi.js";
import { afterEach, expect, test } from "vitest";
import { clear, testing } from "@rpgjs/testing";

let other: Application | undefined;

afterEach(async () => {
  other?.destroy();
  other = undefined;
  await clear();
});

/** A picture that takes several batches: each mask breaks the current one. */
const picture = () => {
  const stage = new Container();
  for (let index = 0; index < 4; index++) {
    const mask = new Graphics().rect(0, 0, 10, 10).fill("white");
    const drawing = new Container({ children: [new Graphics().rect(0, 0, 20, 20).fill("red"), mask] });
    drawing.mask = mask;
    stage.addChild(drawing);
  }
  return stage;
};

test("a game that stops leaves the other Pixi applications of the page able to draw", async () => {
  const fixture = await testing([]);
  const game = await fixture.createClient();
  other = new Application();
  await other.init({ width: 100, height: 100, autoStart: false, preference: "webgl" });
  other.stage.addChild(picture());
  other.render();
  other.stage.addChild(picture());
  other.render();

  game.client.clear();

  for (let frame = 0; frame < 3; frame++) {
    other.stage.addChild(picture());
    expect(() => other!.render()).not.toThrow();
  }
});
