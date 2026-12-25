import { createServer, provideServerModules, RpgPlayer } from "@rpgjs/server";
import { createRpgServerTransport } from "@rpgjs/server/node";
import { provideActionBattle } from "@rpgjs/action-battle";
import { provideStudioGame } from "../src/server-entry";
import { afterEach, expect, test, vi } from "vitest";

/** A record changed and published again acts on the players who are on the map: they stay connected, where they are, as they are. */
const curve = (value: number) => ({ start: value, end: value });
const records = (): any[] => [
  { _id: "hero", type: "actor", name: "Kael", classId: "warrior", parameters: { maxHp: curve(100), str: curve(10) } },
  { _id: "warrior", type: "class", name: "Warrior", skills: [{ skillId: "slash", level: 1 }] },
  { _id: "slash", type: "skill", name: "Slash", description: "A cut", spCost: 5, power: 10 },
  { _id: "bite", type: "skill", name: "Bite", spCost: 1, power: 1 },
  { _id: "potion", type: "item", itemType: "item", name: "Potion", price: 10 },
  { _id: "sword", type: "item", itemType: "weapon", name: "Sword", atk: 5 },
  { _id: "poison", type: "state", name: "Poison", paramsModifier: { str: { rate: 0.5 } } },
];

class Socket {
  readyState = 1;
  readonly sent: any[] = [];
  send(data: string): void { this.sent.push(JSON.parse(data)); }
  close(): void { this.readyState = 3; }
  on(): void {}
  /** The last thing the screen was told about a line of a list of the player. */
  last(list: string, index: number): unknown {
    return this.sent.flatMap((packet) => Object.values(packet.value?.players ?? {})).map((player: any) => player?.[list]?.[index]).findLast(Boolean);
  }
}

async function enter() {
  let player: any;
  let joins = 0;
  vi.stubEnv("RPGSTUDIO_API_KEY", "");
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("{}", { status: 401 }));
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const runtime = createRpgServerTransport(createServer({ providers: [
    provideStudioGame({ resolveStartup: async () => ({ projectId: "project", flow: "direct", mapId: "town" }) }),
    provideActionBattle(),
    provideServerModules([{ player: { onJoinMap(value: RpgPlayer) { player = value; joins++; } } }]),
  ] }), { initializeMaps: false });
  const publish = async (database: any[]) => expect((await runtime.updateMap("town", {
    id: "town", width: 960, height: 960,
    data: { _id: "town", creationDetails: { version: "v2" }, params: { width: 20, height: 20 }, terrain: [], terrainByTileset: [], elementsLow: [], elementsHigh: [], elementsAlwaysLow: [] },
    config: { _id: "project", mainActorId: "hero" },
    database,
  } as never)).status).toBe(200);
  /** Publishes the records with some of them changed. */
  const change = (changes: Record<string, object>) => publish(records().map((record) => ({ ...record, ...changes[record._id] })));
  await publish(records());
  const socket = new Socket();
  await runtime.acceptWebSocket(socket as never, { url: "http://localhost/parties/main/map-town?_pk=someone", method: "GET", headers: { host: "localhost" } });
  await vi.waitFor(() => expect(player?.getSkill("slash")).toBeDefined());
  // The game of the hero has begun: its parameters and its picture are there
  await vi.waitFor(() => expect(player.graphics()).toEqual(["default_character"]));
  await player.teleport({ x: 100, y: 120 });
  return { player, socket, change, joins: () => joins };
}

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

test("a skill the player knows takes its new values", async () => {
  const { player, socket, change, joins } = await enter();
  player.hp = 7;
  socket.sent.length = 0;

  await change({ slash: { name: "Great slash", spCost: 20, power: 90 } });

  expect(player.databaseById("slash")).toMatchObject({ name: "Great slash", spCost: 20, power: 90 });
  expect(player.skills()).toHaveLength(1);
  expect(player.getSkill("slash")).toMatchObject({ name: "Great slash", spCost: 20, power: 90 });
  expect(player.skills()[0]._skillData).toMatchObject({ name: "Great slash", spCost: 20, power: 90 });
  // The screen of the player is told, and nothing else of the player moved
  await vi.waitFor(() => expect(JSON.stringify(socket.sent)).toContain("Great slash"));
  expect([player.x(), player.y(), player.hp, joins(), socket.readyState]).toEqual([100, 120, 7, 1, 1]);
});

test("an item and a weapon in hand take their new values, with their number", async () => {
  const { player, socket, change } = await enter();
  player.addItem("potion", 3);
  // The items given at the start of a game come as records, not as ids
  player.addItem(player.databaseById("sword"), 1);
  player.equip("sword", true);
  expect(player.atk).toBe(5);

  await change({ potion: { name: "Big potion", price: 50 }, sword: { name: "Long sword", atk: 30, attackProfile: { totalMs: 900 } } });

  const potion = player.getItem("potion");
  expect([potion.name(), potion.price(), potion.quantity()]).toEqual(["Big potion", 50, 3]);
  expect(player.equipments().map((item: any) => [item.name(), item.atk(), item.equipped])).toEqual([["Long sword", 30, true]]);
  expect(player.equipments()[0]).toBe(player.getItem("sword"));
  expect(player.getItem("sword")._itemInstance).toMatchObject({ atk: 30 });
  expect(player.atk).toBe(30);
  await vi.waitFor(() => {
    expect(socket.last("items", 1)).toMatchObject({ name: "Long sword" });
    expect(socket.last("equipments", 0)).toMatchObject({ name: "Long sword" });
    expect(socket.sent.findLast((packet) => packet.type === "action-battle:weapon-profile")?.value.profile).toMatchObject({ totalMs: 900 });
  });
  // Their number still goes to the inventory
  player.addItem("potion", 1);
  player.addItem("sword", 1);
  await vi.waitFor(() => {
    expect(socket.last("items", 0)).toMatchObject({ quantity: 4 });
    expect(socket.last("items", 1)).toMatchObject({ quantity: 2 });
  });
});

test("a state the player is under takes its new effect", async () => {
  const { player, change } = await enter();
  player.addState("poison");
  expect(player.param.str).toBe(5);

  await change({ poison: { paramsModifier: { str: { rate: 0.1 } } } });

  expect(player.states()).toHaveLength(1);
  expect(player.param.str).toBe(1);
});

test("the hero takes the new values of its record and of its class, and keeps its life", async () => {
  const { player, change } = await enter();
  player.hp = 40;

  await change({
    hero: { parameters: { maxHp: curve(500), str: curve(25) } },
    warrior: { name: "Knight", skills: [{ skillId: "slash", level: 1 }, { skillId: "bite", level: 2 }] },
  });

  expect([player.param.maxHp, player.param.str, player.hp]).toEqual([500, 25, 40]);
  expect(player._class().name).toBe("Knight");
  // The next level brings what the class says now
  player.level = 2;
  expect(player.getSkill("bite")).toBeTruthy();
});

test("a player the room found in its storage takes them too", async () => {
  const { player, change } = await enter();
  const found: any = new RpgPlayer();
  const map = player.getCurrentMap();
  found.map = map;
  // What the storage of a room gives back is plain
  found.skills.set([{ id: "slash", name: "Slash", spCost: 5 }]);
  found.items.set([{ id: "potion", name: "Potion", quantity: 3 }, { id: "sword", name: "Sword", quantity: 1 }]);
  found.equipments.set([{ id: "sword", name: "Sword", quantity: 1 }]);
  vi.spyOn(map, "getPlayers").mockReturnValue([player, found]);

  await change({ slash: { spCost: 20 }, potion: { name: "Big potion" }, sword: { atk: 30 } });

  expect(found.getSkill("slash")).toMatchObject({ name: "Slash", spCost: 20, power: 10 });
  expect([found.getItem("potion").name(), found.getItem("potion").quantity()]).toEqual(["Big potion", 3]);
  expect(found.equipments()[0]).toBe(found.getItem("sword"));
  expect(found.atk).toBe(30);
});

test("a publication that changes no record leaves the player alone", async () => {
  const { player, change } = await enter();
  player.setParameter("str", curve(77));
  player.setGraphic("disguise");

  await change({});

  expect(player.param.str).toBe(77);
  expect(player.graphics()).toEqual(["disguise"]);
});
