import { afterEach, beforeEach, expect, test } from "vitest";
import { testing, type TestingFixture } from "@rpgjs/testing";
import { createModule, defineModule } from "@rpgjs/common";
import type { RpgPlayer, RpgServer } from "../src";

let fixture: TestingFixture;
let player: RpgPlayer;
let clientInventory: () => unknown[];

const flush = () => new Promise((resolve) => setTimeout(resolve, 30));

beforeEach(async () => {
  const server = defineModule<RpgServer>({
    maps: [{ id: "map1", file: "" }],
    database: {
      bow: { name: "Bow" },
      bomb: { name: "Bomb" },
      potion: { name: "Potion" },
    } as RpgServer["database"],
    player: {
      async onConnected(player: RpgPlayer) {
        // The fixture turns auto sync off; a real lobby sends each change as it happens.
        (player.map as any).$autoSync = true;
        player.addItem("bow", 1);
        await flush();
        player.addItem("bomb", 5);
        player.addItem("potion", 2);
        await flush();
        await player.changeMap("map1", { x: 100, y: 100 });
      },
    },
  });
  fixture = await testing(createModule("InventorySync", [{ server, client: defineModule({}) }]));
  const client = await fixture.createClient();
  player = await client.waitForMapChange("map1");
  await fixture.applySyncToClient();
  clientInventory = () => (client.client.sceneMap.getCurrentPlayer() as any)
    .items()
    .map((item: any) => [item.name(), item.quantity()]);
});

afterEach(async () => {
  await fixture.clear();
});

test("the client has every item given in onConnected", () => {
  expect(clientInventory()).toEqual([["Bow", 1], ["Bomb", 5], ["Potion", 2]]);
});

test("a quantity change keeps the other items on the client", async () => {
  player.addItem("bomb", 1);
  await fixture.applySyncToClient();

  expect(clientInventory()).toEqual([["Bow", 1], ["Bomb", 6], ["Potion", 2]]);
});
