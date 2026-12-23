import { afterEach, beforeEach, expect, test } from "vitest";
import { testing, type TestingFixture } from "@rpgjs/testing";
import { createModule, defineModule } from "@rpgjs/common";
import type { RpgPlayer, RpgServer } from "../src";

let fixture: TestingFixture;
let player: RpgPlayer;
let clientInventory: () => unknown[];
let clientPlayer: () => any;
let clientOnMap2: () => RpgPlayer;

// Array.from() turns holes into undefined entries, so a hole fails instead of being skipped.
// The client equipments are plain objects, the other entries hold signals.
const read = (value: any) => (typeof value === "function" ? value() : value);
const itemsOf = (list: any[]) => Array.from(list, (item) => [read(item?.name), read(item?.quantity)]);
const skillsOf = (list: any[]) => Array.from(list, (skill) => [read(skill?.name), read(skill?.spCost)]);

const statesOf = (list: any[]) => Array.from(list, (state) => state?.name);

class Sleep {
  id = "sleep";
  name = "Sleep";
  effects = ["CAN_NOT_SKILL"];
}

class Haste {
  id = "haste";
  name = "Haste";
}

/** Sync, then check that the client lists are the server lists, and return the inventory. */
const syncAndCompare = async () => {
  await fixture.applySyncToClient();
  const current = clientPlayer();
  expect(clientInventory()).toEqual(itemsOf(player.items()));
  expect(itemsOf(current.equipments())).toEqual(itemsOf(player.equipments()));
  expect(skillsOf(current.skills())).toEqual(skillsOf(player.skills()));
  expect(statesOf(current.states())).toEqual(statesOf(player.states()));
  return clientInventory();
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 30));

beforeEach(async () => {
  const server = defineModule<RpgServer>({
    maps: [
      { id: "map1", file: "" },
      {
        id: "map2",
        file: "",
        onJoin(player: RpgPlayer) {
          player.removeItem("potion", 2);
          player.removeState("blind");
        },
      },
    ],
    database: {
      bow: { name: "Bow" },
      bomb: { name: "Bomb" },
      potion: { name: "Potion" },
      elixir: { name: "Elixir" },
      sword: { name: "Sword", _type: "weapon" },
      shield: { name: "Shield", _type: "armor" },
      fire: { name: "Fire", spCost: 1, _type: "skill" },
      ice: { name: "Ice", spCost: 2, _type: "skill" },
      wind: { name: "Wind", spCost: 3, _type: "skill" },
      earth: { name: "Earth", spCost: 4, _type: "skill" },
      poison: { id: "poison", name: "Poison", _type: "state" },
      rage: { id: "rage", name: "Rage", _type: "state" },
      blind: { id: "blind", name: "Blind", _type: "state" },
      slow: { id: "slow", name: "Slow", _type: "state" },
      sleep: Sleep,
      haste: Haste,
    } as RpgServer["database"],
    player: {
      async onConnected(player: RpgPlayer) {
        // The fixture turns auto sync off; a real lobby sends each change as it happens.
        (player.map as any).$autoSync = true;
        player.addItem("bow", 1);
        player.addState("poison");
        await flush();
        player.addItem("bomb", 5);
        player.addItem("potion", 2);
        player.addState("rage");
        player.addState("blind");
        await flush();
        await player.changeMap("map1", { x: 100, y: 100 });
      },
    },
  });
  fixture = await testing(createModule("InventorySync", [{ server, client: defineModule({}) }]));
  const client = await fixture.createClient();
  player = await client.waitForMapChange("map1");
  await fixture.applySyncToClient();
  clientPlayer = () => client.client.sceneMap.getCurrentPlayer();
  clientOnMap2 = () => client.player;
  clientInventory = () => itemsOf(clientPlayer().items());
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

test("add, remove and add keep the client inventory identical", async () => {
  player.removeItem("bow", 1);
  expect(await syncAndCompare()).toEqual([["Bomb", 5], ["Potion", 2]]);

  player.addItem("elixir", 3);
  expect(await syncAndCompare()).toEqual([["Bomb", 5], ["Potion", 2], ["Elixir", 3]]);

  player.addItem("potion", 1);
  player.removeItem("bomb", 2);
  expect(await syncAndCompare()).toEqual([["Bomb", 3], ["Potion", 3], ["Elixir", 3]]);
});

test("several changes in one sync packet keep the last state", async () => {
  player.addItem("elixir", 1);
  player.removeItem("bow", 1);
  player.addItem("sword", 1);
  player.addItem("sword", 1);
  expect(await syncAndCompare()).toEqual([["Bomb", 5], ["Potion", 2], ["Elixir", 1], ["Sword", 2]]);

  player.removeItem("sword", 2);
  player.addItem("shield", 1);
  player.removeItem("shield", 1);
  expect(await syncAndCompare()).toEqual([["Bomb", 5], ["Potion", 2], ["Elixir", 1]]);
});

test("the inventory can be emptied and filled again", async () => {
  player.removeItem("potion", 2);
  expect(await syncAndCompare()).toEqual([["Bow", 1], ["Bomb", 5]]);

  player.removeItem("bow", 1);
  player.removeItem("bomb", 5);
  expect(await syncAndCompare()).toEqual([]);

  player.addItem("elixir", 1);
  expect(await syncAndCompare()).toEqual([["Elixir", 1]]);
});

test("a removed item no longer changes the client inventory", async () => {
  const bow = player.getItem("bow")!;
  player.removeItem("bow", 1);
  bow.quantity.set(9);
  expect(await syncAndCompare()).toEqual([["Bomb", 5], ["Potion", 2]]);
});

test("a full sync after a removal does not bring the item back", async () => {
  player.removeItem("bow", 1);
  await syncAndCompare();
  // Nothing is pending: the server sends its whole state, as for a player who joins.
  expect(await syncAndCompare()).toEqual([["Bomb", 5], ["Potion", 2]]);
});

test("equipments stay identical when equipping, unequipping and changing quantities", async () => {
  for (const id of ["sword", "shield"]) {
    player.addItem(id, 1);
    player.equip(id);
  }
  await syncAndCompare();

  player.addItem("sword", 1);
  await syncAndCompare();

  player.equip("sword", false);
  await syncAndCompare();
  expect(itemsOf(clientPlayer().equipments())).toEqual([["Shield", 1]]);

  player.addItem("sword", 1);
  player.addItem("shield", 1);
  await syncAndCompare();

  player.equip("sword");
  player.removeItem("bow", 1);
  await syncAndCompare();
  expect(itemsOf(clientPlayer().equipments())).toEqual([["Shield", 2], ["Sword", 3]]);
});

test("skills stay identical after learn, forget and learn", async () => {
  for (const id of ["fire", "ice", "wind"]) player.learnSkill(id);
  await syncAndCompare();

  player.forgetSkill("fire");
  await syncAndCompare();

  player.learnSkill("earth");
  await syncAndCompare();
  expect(skillsOf(clientPlayer().skills())).toEqual([["Ice", 2], ["Wind", 3], ["Earth", 4]]);
});

test("the client has every state given in onConnected", () => {
  expect(statesOf(clientPlayer().states())).toEqual(["Poison", "Rage", "Blind"]);
});

test("states stay identical after add, remove and add", async () => {
  player.removeState("poison");
  await syncAndCompare();

  player.addState("slow");
  await syncAndCompare();
  expect(statesOf(clientPlayer().states())).toEqual(["Rage", "Blind", "Slow"]);

  // The last one, then all of them.
  player.removeState("slow");
  await syncAndCompare();
  player.removeState("rage");
  player.removeState("blind");
  await syncAndCompare();
  expect(clientPlayer().states().length).toBe(0);

  player.addState("poison");
  await syncAndCompare();
});

test("several state changes in one sync packet keep the last state", async () => {
  player.addState("slow");
  player.removeState("poison");
  player.addState("poison");
  await syncAndCompare();

  player.removeState("poison");
  player.addState("poison");
  player.removeState("poison");
  await syncAndCompare();
  expect(statesOf(clientPlayer().states())).toEqual(["Rage", "Blind", "Slow"]);
  // Nothing is pending: the server sends its whole state, as for a player who joins.
  await syncAndCompare();
});

test("states of a class are synchronized like plain ones", async () => {
  player.addState("sleep");
  player.addState("haste");
  await syncAndCompare();

  player.removeState("rage");
  await syncAndCompare();

  player.removeState("sleep");
  player.addState("slow");
  await syncAndCompare();
  expect(statesOf(clientPlayer().states())).toEqual(["Poison", "Blind", "Haste", "Slow"]);
});

test("entries removed while the player joins the map leave nothing on the client", async () => {
  await player.changeMap("map2", { x: 100, y: 100 });
  await flush();
  await fixture.applySyncToClient();
  player = clientOnMap2();

  await syncAndCompare();
  expect(clientInventory()).toEqual([["Bow", 1], ["Bomb", 5]]);
  expect(statesOf(clientPlayer().states())).toEqual(["Poison", "Rage"]);
});
