import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { testing } from "@rpgjs/testing";
import { createModule, defineModule } from "@rpgjs/common";
import { EventData, RpgEvent, RpgPlayer, RpgServer } from "../src";
import { RpgClient } from "../../client/src";

@EventData({ name: "cave-door", leadsTo: "cave" })
class CaveDoor extends RpgEvent {}

const server = defineModule<RpgServer>({
  maps: [
    { id: "town", file: "", events: [
      { id: "door", x: 200, y: 100, event: CaveDoor },
      { id: "villager", x: 50, y: 50, event: { name: "villager" } },
    ] } as any,
    { id: "cave", file: "" },
  ],
  player: { async onConnected(player) { await player.changeMap("town", { x: 10, y: 10 }); } },
});

describe("the exits of a map", () => {
  let fixture: any;
  let client: any;
  let player: RpgPlayer;
  beforeEach(async () => {
    fixture = await testing(createModule("Exits", [{ server, client: defineModule<RpgClient>({}) }]));
    client = await fixture.createClient();

    player = await client.waitForMapChange("town");
  });
  afterEach(() => fixture.clear());
  const exits = () => (player.getCurrentMap() as any).exitsFor(player);
  /** What the client is told, from now on. */
  const record = () => {
    const sent: any[] = [];
    const emit = player.emit.bind(player);
    player.emit = ((type: string, value: any) => { sent.push([type, value]); return emit(type, value); }) as any;
    return sent;
  };

  test("are the events that lead to another map", () => {
    expect(exits()).toEqual([expect.objectContaining({ mapId: "cave", x: 200, y: 100 })]);
  });

  test("follow the doors that appear and go", async () => {
    const map = player.getCurrentMap()!;
    const sent = record();
    const id = await map.createDynamicEvent({ x: 5, y: 6, event: { name: "trapdoor", leadsTo: "cellar" } });
    expect(sent.filter(([type]) => type === "map.exits").at(-1)[1].map((exit: any) => exit.mapId)).toEqual(["cave", "cellar"]);
    map.removeEvent(id!);
    expect(sent.filter(([type]) => type === "map.exits").at(-1)[1].map((exit: any) => exit.mapId)).toEqual(["cave"]);
    await map.createDynamicEvent({ x: 5, y: 6, event: { name: "cat" } });
    expect(sent.filter(([type]) => type === "map.exits")).toHaveLength(2);
  });

  test("include the sides shared with the next maps of the world", async () => {
    const map = player.getCurrentMap() as any;
    const { widthPx, heightPx } = map;
    map.getInWorldMaps = () => ({
      getMapInfo: () => ({ worldX: 0, worldY: 0 }),
      getAdjacentMaps: (_map: any, side: any) => side === "right" ? [{ id: "beach", worldX: widthPx, worldY: 0, widthPx: 500, heightPx }] : [],
    });
    expect(exits().at(-1)).toEqual({ mapId: "beach", x: widthPx, y: 0, width: 0, height: heightPx });
  });

  test("a script asks for a map in advance", () => {
    const sent = record();
    player.preloadMap("castle");
    expect(sent).toEqual([["map.preload", { mapId: "castle" }]]);
  });
});
