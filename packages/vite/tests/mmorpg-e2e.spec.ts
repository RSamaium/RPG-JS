import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createServer as createHttpServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocket as NodeWebSocket, WebSocketServer } from "ws";
import { createModule, defineModule, Direction, getMapChunkKey, LinearMove, type MapStreamDefinition } from "@rpgjs/common";
import {
  clearInject as clearServerInject,
  createServer,
  provideServerMapStreaming,
  provideServerModules,
  provideServerRooms,
  RpgGameplayRoom,
  RpgRoom,
  type RpgPlayer,
  type RpgServer,
} from "@rpgjs/server";
import { createMemoryNodeRoomStorage, createRpgServerTransport, type RpgServerTransport } from "@rpgjs/server/node";
import {
  clearInject as clearClientInject,
  inject,
  provideClientGlobalConfig,
  provideClientMapStreaming,
  provideClientModules,
  provideClientScenes,
  provideLoadMap,
  provideMmorpg,
  RpgClientEngine,
  RpgGui,
  startGame,
  type RpgClient,
} from "../../client/src";
import { movementPreferences } from "../../client/src/services/movementPreferences";
import { provideTestingLoadMap } from "../../testing/src";
import {
  isInTurnBattle,
  provideTurnBattleServer,
  startTurnBattle,
  turnBattleEnemy,
  turnBattleTroop,
} from "../../turn-battle/src/server";
import { provideTurnBattleClient } from "../../turn-battle/src/client";
import {
  isInTacticalBattle,
  provideTacticalServer,
  startTacticalBattle,
  tacticalEncounter,
  tacticalUnit,
} from "../../tactical-rpg/src/server";
import { provideTacticalClient } from "../../tactical-rpg/src/client";
import { provideScripts, scriptHooks, ScriptService } from "../../script/src/server";

/**
 * End-to-end MMORPG harness: a real Node HTTP/WebSocket server hosting the
 * RPGJS rooms (lobby and maps), and a real client engine connected through
 * `provideMmorpg()`. Room transfers go through actual WebSocket reconnections.
 */
interface RunningServer {
  transport: RpgServerTransport;
  wsServer: WebSocketServer;
  httpServer: Server;
  host: string;
}

let running: RunningServer | undefined;
let client: RpgClientEngine | undefined;

async function startMmorpgServer(server: RpgServer | RpgServer[], providers: unknown[] = []): Promise<RunningServer> {
  const serverClass = createServer({
    providers: [provideServerModules(Array.isArray(server) ? server : [server]), ...providers],
  } as any);
  const transport = createRpgServerTransport(serverClass as any, {
    storage: createMemoryNodeRoomStorage(),
  });
  const wsServer = new WebSocketServer({ noServer: true });
  const httpServer = createHttpServer((req, res) => {
    void transport.handleNodeRequest(req, res, () => {
      res.statusCode = 404;
      res.end();
    }, { mountedPath: "/parties" });
  });
  httpServer.on("upgrade", (request, socket, head) => {
    void transport.handleUpgrade(wsServer as any, request, socket, head);
  });
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  const { port } = httpServer.address() as AddressInfo;
  running = { transport, wsServer, httpServer, host: `127.0.0.1:${port}` };
  return running;
}

async function startClient(
  host: string,
  clientModule: RpgClient = {},
  providers: unknown[] = [provideTestingLoadMap()],
  providersAfterModules: unknown[] = [],
): Promise<RpgClientEngine> {
  await startGame({
    providers: [
      provideClientGlobalConfig({ bootstrapCanvasOptions: { enableLayout: false } }),
      ...providers,
      provideClientModules([clientModule]),
      ...providersAfterModules,
      ...provideMmorpg({
        host,
        connectionIdScope: "ephemeral",
        // jsdom and the Node global WebSocket use incompatible Event classes
        socketOptions: { WebSocket: NodeWebSocket },
      }),
    ],
  } as any);
  client = inject<RpgClientEngine>(RpgClientEngine);
  return client;
}

async function waitFor<T>(
  read: () => T | undefined | null | false,
  label: string,
  timeout = 8000,
): Promise<T> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeout) {
    const value = read();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`waitFor: timeout while waiting for ${label}`);
}

/**
 * The player of a map room once it has joined it. A session transfer creates
 * the player in the target room before the client connects, so the player is
 * only returned when it is bound to that map.
 */
function joinedPlayer(roomId: string): RpgPlayer | undefined {
  const server = (running!.transport as any).servers.get(roomId);
  const players = server?.subRoom?.players?.() ?? {};
  const player = Object.values(players)[0] as RpgPlayer | undefined;
  return player?.getCurrentMap()?.id === roomId.replace(/^map-/, "") ? player : undefined;
}

/** The local player once the client scene shows the given map. */
function localPlayerOn(engine: RpgClientEngine, roomId: string) {
  if ((engine as any).webSocket.getCurrentRoom() !== roomId) return undefined;
  return engine.scene?.getCurrentPlayer?.();
}

beforeEach(() => {
  document.body.innerHTML = `<div id="rpg"></div>`;
});

afterEach(async () => {
  if (client) {
    client.clear();
    client.disconnect();
    client = undefined;
  }
  if (running) {
    const { wsServer, httpServer } = running;
    running = undefined;
    for (const socket of wsServer.clients) socket.terminate();
    wsServer.close();
    httpServer.closeAllConnections();
    await new Promise((resolve) => httpServer.close(resolve));
  }
  // Let CanvasEngine callbacks scheduled during teardown flush before removing
  // the DI contexts they may still read.
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearClientInject();
  clearServerInject();
});

describe("MMORPG end-to-end", () => {
  test("connects through the lobby, transfers to the start map and runs server hooks", async () => {
    const calls: string[] = [];
    const server = await startMmorpgServer(defineModule<RpgServer>({
      maps: [{ id: "map1" }],
      player: {
        async onConnected(player) {
          calls.push("onConnected");
          await player.changeMap("map1", { x: 100, y: 100 });
        },
        onJoinMap(_player, map) {
          calls.push(`onJoinMap:${map.id}`);
        },
      },
    }) as RpgServer);

    const engine = await startClient(server.host);
    await waitFor(() => calls.includes("onJoinMap:map1"), "onJoinMap");
    const currentPlayer = await waitFor(() => localPlayerOn(engine, "map-map1"), "the local player");

    expect(calls).toEqual(["onConnected", "onJoinMap:map1"]);
    expect([...(server.transport as any).rooms.keys()]).toEqual(["lobby-1", "map-map1"]);
    expect((engine as any).webSocket.getCurrentRoom()).toBe("map-map1");
    expect(currentPlayer.x()).toBe(100);
    expect(currentPlayer.y()).toBe(100);
  });

  // Issue #589: the body of the server kept the highest velocity it had before the speed was changed
  test("a player made faster when it joins the map walks without being put back", async () => {
    const server = await startMmorpgServer(defineModule<RpgServer>({
      maps: [{ id: "map1" }],
      player: {
        async onConnected(player) {
          await player.changeMap("map1", { x: 100, y: 100 });
        },
        onJoinMap(player) {
          player.speed = 8;
        },
      },
    }) as RpgServer);

    const engine: any = await startClient(server.host);
    const currentPlayer: any = await waitFor(() => localPlayerOn(engine, "map-map1"), "the local player");
    const player = await waitFor(() => joinedPlayer("map-map1"), "the server player");
    await waitFor(() => currentPlayer.speed === 8, "the speed on the client");

    const reconcile = vi.spyOn(engine, "reconcilePrediction");
    const startedAt = Date.now();
    while (Date.now() - startedAt < 1500) {
      void engine.processInput({ input: Direction.Right });
      await new Promise((resolve) => setTimeout(resolve, 16));
    }

    expect(player.x()).toBeGreaterThan(200);
    expect(reconcile).not.toHaveBeenCalled();
    expect(player.getCurrentMap()!.getBody(player.id)!.maxLinearVelocity)
      .toBe(engine.scene.getBody(currentPlayer.id).maxLinearVelocity);
  });

  // Issue #590: the client predicted the walk of a player that the server was pushing
  test("a player pushed while it walks is at the same place on the client and on the server", async () => {
    const server = await startMmorpgServer(defineModule<RpgServer>({
      maps: [{ id: "map1" }],
      player: {
        async onConnected(player) {
          await player.changeMap("map1", { x: 100, y: 100 });
        },
      },
    }) as RpgServer);

    const engine: any = await startClient(server.host);
    const currentPlayer: any = await waitFor(() => localPlayerOn(engine, "map-map1"), "the local player");
    const player = await waitFor(() => joinedPlayer("map-map1"), "the server player");
    const walk = async (ms: number, eachStep?: () => void) => {
      const startedAt = Date.now();
      while (Date.now() - startedAt < ms) {
        void engine.processInput({ input: Direction.Right });
        await new Promise((resolve) => setTimeout(resolve, 16));
        eachStep?.();
      }
    };

    await walk(300);
    const y = player.y();
    void player.addMovement(new LinearMove({ x: 0, y: 150 }, 0.8));
    await waitFor(() => currentPlayer.serverMovementActive(), "the movement on the client");
    let gap = 0;
    await walk(300, () => {
      gap = Math.max(gap, Math.hypot(currentPlayer.x() - player.x(), currentPlayer.y() - player.y()));
    });
    // The key is released: the push goes on until its end
    await waitFor(() => !currentPlayer.serverMovementActive(), "the end of the movement on the client");

    expect(gap).toBeLessThan(8);
    expect(player.y() - y).toBeGreaterThan(90);
    await waitFor(() => Math.abs(currentPlayer.y() - player.y()) < 2, "the same place at the end");

    // The player takes back the control
    const x = player.x();
    await walk(300);
    expect(player.x()).toBeGreaterThan(x + 20);
  });

  test("synchronizes the items, skills and states given in onConnected, then removed and added", async () => {
    let serverPlayer: RpgPlayer | undefined;
    const server = await startMmorpgServer(defineModule<RpgServer>({
      maps: [{ id: "map1" }],
      // The map room restores the items and skills of the transferred player from their ids
      database: {
        bow: { name: "Bow" },
        bomb: { name: "Bomb" },
        fire: { name: "Fire" },
        ice: { name: "Ice" },
        poison: { id: "poison", name: "Poison" },
        rage: { id: "rage", name: "Rage" },
      } as unknown as RpgServer["database"],
      player: {
        async onConnected(player) {
          player.addItem({ id: "bow", name: "Bow" } as any, 1);
          player.addItem({ id: "bomb", name: "Bomb" } as any, 5);
          player.learnSkill({ id: "fire", name: "Fire" } as any);
          player.learnSkill({ id: "ice", name: "Ice" } as any);
          player.addState({ id: "poison", name: "Poison" } as any);
          player.addState({ id: "rage", name: "Rage" } as any);
          await player.changeMap("map1", { x: 100, y: 100 });
        },
        onJoinMap(player) {
          serverPlayer = player;
        },
      },
    }) as RpgServer);

    const engine = await startClient(server.host);
    const currentPlayer: any = await waitFor(() => localPlayerOn(engine, "map-map1"), "the local player");
    const inventory = () => currentPlayer.items().map((item: any) => [item.name(), item.quantity()]);

    await waitFor(() => serverPlayer && currentPlayer.items().length === 2, "the inventory");
    expect(inventory()).toEqual([["Bow", 1], ["Bomb", 5]]);
    expect(currentPlayer.skills().map((skill: any) => skill.name())).toEqual(["Fire", "Ice"]);
    expect(currentPlayer.states().map((state: any) => state.name)).toEqual(["Poison", "Rage"]);

    serverPlayer!.addItem({ id: "bomb", name: "Bomb" } as any, 2);
    await waitFor(() => currentPlayer.items()[1]?.quantity() === 7, "the new quantity");
    expect(inventory()).toEqual([["Bow", 1], ["Bomb", 7]]);

    serverPlayer!.removeItem("bow", 1);
    serverPlayer!.forgetSkill("fire");
    serverPlayer!.removeState("poison");
    await waitFor(() => currentPlayer.items().length === 1, "the removed item");
    serverPlayer!.addItem("bow", 3);
    serverPlayer!.addState("poison");
    await waitFor(() => currentPlayer.items().length === 2, "the item added again");
    expect(inventory()).toEqual([["Bomb", 7], ["Bow", 3]]);
    expect(currentPlayer.skills().map((skill: any) => skill.name())).toEqual(["Ice"]);
    expect(currentPlayer.states().map((state: any) => state.name)).toEqual(["Rage", "Poison"]);
  });

  test("finds the module database by id in onConnected, before any map is joined", async () => {
    let connected: { items: string[]; skills: string[] } | undefined;
    const server = await startMmorpgServer(defineModule<RpgServer>({
      maps: [{ id: "map1" }],
      database: async () => {
        // A database read from a remote source must be waited for
        await new Promise((resolve) => setTimeout(resolve, 20));
        return {
          bow: { id: "bow", name: "Bow", _type: "item" },
          fire: { id: "fire", name: "Fire", spCost: 0, _type: "skill" },
        };
      },
      player: {
        async onConnected(player) {
          player.addItem("bow", 2);
          player.learnSkill("fire");
          connected = {
            items: player.items().map((item) => item.id()),
            skills: player.skills().map((skill: any) => skill.id()),
          };
          await player.changeMap("map1", { x: 100, y: 100 });
        },
      },
    }) as RpgServer);

    const engine = await startClient(server.host);
    const currentPlayer: any = await waitFor(() => localPlayerOn(engine, "map-map1"), "the local player");
    const player = await waitFor(() => joinedPlayer("map-map1"), "the server player");

    expect(connected).toEqual({ items: ["bow"], skills: ["fire"] });
    expect(player.getItem("bow")?.quantity()).toBe(2);
    expect(player.getSkill("fire")).toBeTruthy();
    await waitFor(() => currentPlayer.items().length === 1, "the inventory on the client");
    expect(currentPlayer.items()[0].name()).toBe("Bow");
  });

  test("runs a player.connect script when provideScripts comes after provideServerModules", async () => {
    // The order of docs/guide/scripts.md: the lobby must see the Scripts module even though it is given last.
    const logs: string[] = [];
    const server = await startMmorpgServer(defineModule<RpgServer>({
      maps: [{ id: "map1" }],
      player: {
        async onConnected(player) {
          await player.changeMap("map1", { x: 100, y: 100 });
        },
      },
    }) as RpgServer, [
      provideScripts({
        scripts: [{ id: "welcome", source: `on("player.connect", () => { log("connected"); });` }],
        onLog: (entry) => logs.push(`${entry.script}:${entry.message}`),
      }),
    ]);

    const engine = await startClient(server.host);
    await waitFor(() => localPlayerOn(engine, "map-map1"), "the local player");
    await waitFor(() => logs.includes("welcome:connected"), "the player.connect script");
    expect(logs).toEqual(["welcome:connected"]);
  });

  test("runs the hooks of a client module given after provideClientModules", async () => {
    const clientCalls: string[] = [];
    const server = await startMmorpgServer(defineModule<RpgServer>({
      maps: [{ id: "map1" }],
      player: {
        async onConnected(player) {
          await player.changeMap("map1", { x: 100, y: 100 });
        },
      },
    }) as RpgServer);

    await startClient(server.host, {}, [provideTestingLoadMap()], createModule("LateClient", [{
      client: {
        engine: {
          onConnected() {
            clientCalls.push("late:onConnected");
          },
        },
      },
    }]));

    await waitFor(() => clientCalls.includes("late:onConnected"), "the hook of the late client module");
  });

  test("runs client engine and scene hooks in MMORPG mode", async () => {
    const clientCalls: string[] = [];
    const server = await startMmorpgServer(defineModule<RpgServer>({
      maps: [{ id: "map1" }],
      player: {
        async onConnected(player) {
          await player.changeMap("map1", { x: 100, y: 100 });
        },
      },
    }) as RpgServer);

    await startClient(server.host, {
      engine: {
        onConnected() {
          clientCalls.push("engine:onConnected");
        },
      },
      sceneMap: {
        onAfterLoading() {
          clientCalls.push("sceneMap:onAfterLoading");
        },
      },
    });

    await waitFor(() => clientCalls.includes("sceneMap:onAfterLoading"), "sceneMap onAfterLoading");
    expect(clientCalls).toContain("engine:onConnected");
  });

  test("moves the player on the server from client inputs and dispatches onMove", async () => {
    let moves = 0;
    const server = await startMmorpgServer(defineModule<RpgServer>({
      maps: [{ id: "map1" }],
      player: {
        async onConnected(player) {
          await player.changeMap("map1", { x: 100, y: 100 });
        },
        onMove() {
          moves += 1;
        },
      },
    }) as RpgServer);

    const engine = await startClient(server.host);
    const player = await waitFor(() => joinedPlayer("map-map1"), "the server player");
    await waitFor(() => localPlayerOn(engine, "map-map1"), "the local player");
    const startX = player.x();

    const deadline = Date.now() + 3000;
    while (player.x() <= startX && Date.now() < deadline) {
      await engine.processInput({ input: Direction.Right });
      await new Promise((resolve) => setTimeout(resolve, 20));
    }

    expect(player.x()).toBeGreaterThan(startX);
    expect(player.direction()).toBe(Direction.Right);
    await waitFor(() => moves > 0, "onMove");
  });

  // RSamaium/RPG-JS#542: a skill used from a client action and a control changed on the client are heard once.
  test("runs onSkillUse for a skill used from a client action, and onControlsChange on the client", async () => {
    const skillUses: string[] = [];
    const server = await startMmorpgServer(defineModule<RpgServer>({
      maps: [{ id: "map1" }],
      database: {
        heal: { id: "heal", name: "Heal", spCost: 0, hitRate: 1, _type: "skill" },
      },
      player: {
        async onConnected(player) {
          await player.changeMap("map1", { x: 100, y: 100 });
        },
        onJoinMap(player) {
          player.learnSkill("heal");
        },
        onInput(player, input) {
          if (input.action !== "cast") return;
          try {
            player.useSkill(String((input.data as any)?.id));
          } catch {
            // A refused use (a skill not learned) tells nothing.
          }
        },
        onSkillUse(_player, { skillId, targets }) {
          skillUses.push(`${skillId}:${targets.length}`);
        },
      },
    }) as RpgServer);

    const controls: string[] = [];
    const engine = await startClient(server.host, {
      engine: {
        onControlsChange(_engine, { action, keys, previous }) {
          controls.push(`${action}:${previous.join(",")}->${keys.join(",")}`);
        },
      },
    });
    await waitFor(() => joinedPlayer("map-map1"), "the server player");
    await waitFor(() => localPlayerOn(engine, "map-map1"), "the local player");

    engine.processAction("cast", { id: "unknown" });
    engine.processAction("cast", { id: "heal" });
    await waitFor(() => skillUses.length > 0, "onSkillUse");
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(skillUses).toEqual(["heal:0"]);

    const preferences = movementPreferences(engine as any);
    expect(preferences.assign("left", "q")).toBe(true);
    await waitFor(() => controls.length > 0, "onControlsChange");
    expect(controls).toEqual([expect.stringMatching(/^left:.*->q$/)]);
  });

  test("changes map between two map rooms", async () => {
    const joined: string[] = [];
    const server = await startMmorpgServer(defineModule<RpgServer>({
      maps: [{ id: "map1" }, { id: "map2" }],
      player: {
        async onConnected(player) {
          await player.changeMap("map1", { x: 100, y: 100 });
        },
        onJoinMap(_player, map) {
          joined.push(map.id);
        },
      },
    }) as RpgServer);

    const engine = await startClient(server.host);
    const player = await waitFor(() => joinedPlayer("map-map1"), "the server player on map1");
    await waitFor(() => localPlayerOn(engine, "map-map1"), "the local player on map1");

    await player.changeMap("map2", { x: 200, y: 150 });

    await waitFor(() => (engine as any).webSocket.getCurrentRoom() === "map-map2", "the client transfer to map2");
    const movedPlayer = await waitFor(() => joinedPlayer("map-map2"), "the server player on map2");
    const localPlayer = await waitFor(() => {
      const current = localPlayerOn(engine, "map-map2");
      return current && current.x() === 200 ? current : undefined;
    }, "the local player on map2");

    expect(joined).toEqual(["map1", "map2"]);
    expect(movedPlayer.x()).toBe(200);
    expect(localPlayer.y()).toBe(150);
  });

  test("goes to another map behind a transition, after loading it in advance", async () => {
    const server = await startMmorpgServer(defineModule<RpgServer>({
      maps: [
        { id: "map1", events: [{ id: "door", x: 160, y: 100, event: { name: "door", leadsTo: "map2" } }] },
        { id: "map2", transition: { id: "fade", duration: 60 } },
      ],
      player: {
        async onConnected(player) {
          await player.changeMap("map1", { x: 100, y: 100 });
        },
      },
    } as any) as RpgServer);

    const preload = vi.fn(async (_mapId: string) => {});
    const engine = await startClient(server.host, {}, [
      provideLoadMap(async (id) => ({ id, data: {}, component: (() => null) as any, width: 640, height: 480 }), { preload }),
    ]);
    const player = await waitFor(() => joinedPlayer("map-map1"), "the server player on map1");
    await waitFor(() => localPlayerOn(engine, "map-map1"), "the local player on map1");
    await waitFor(() => preload.mock.calls.length, "the next map loaded in advance");
    expect(preload).toHaveBeenCalledExactlyOnceWith("map2");

    const opacities: number[] = [];
    const subscription = inject<RpgGui>(RpgGui).transitionAlpha.observable.subscribe(() => {
      opacities.push(inject<RpgGui>(RpgGui).transitionAlpha());
    });
    await player.changeMap("map2", { x: 200, y: 150 });
    await waitFor(() => engine.sceneTransitions.running, "the start of the transition");
    await waitFor(() => !engine.sceneTransitions.running && localPlayerOn(engine, "map-map2")?.x() === 200, "the map shown");
    subscription.unsubscribe();

    expect(Math.min(...opacities)).toBe(0);
    expect(opacities.at(-1)).toBe(1);
    expect(engine.sceneLoading.progress()).toBe(1);
  });

  test("draws the picture of a map in a gameplay room from the map room stream", async () => {
    class ArenaRoom extends RpgGameplayRoom {}
    RpgRoom({ kind: "arena", path: "arena-{id}", map: (params) => params.id })(ArenaRoom);

    const compileMap = (mapData: { id: string }): MapStreamDefinition => {
      const mapId = String(mapData.id).replace(/^map-/, "");
      const chunks = Object.fromEntries([0, 1].map((x) => {
        const key = getMapChunkKey(x, 0);
        return [key, {
          key,
          x,
          y: 0,
          bounds: { x: x * 160, y: 0, width: 160, height: 160 },
          renderData: { tile: x },
          hitboxes: [{ x: x * 160, y: 0, width: 16, height: 16 }],
        }];
      }));
      return {
        manifest: {
          protocol: 1, mapId, revision: "one", width: 320, height: 160,
          chunkWidth: 160, chunkHeight: 160, columns: 2, rows: 1, renderData: { name: mapId },
        },
        chunks,
      };
    };
    const server = await startMmorpgServer([
      defineModule<RpgServer>({
        maps: [{ id: "map1" }],
        player: {
          async onConnected(player) {
            await player.changeMap("map1", { x: 100, y: 100 });
          },
        },
      }) as RpgServer,
      provideServerMapStreaming({ compile: compileMap }, { loadRadius: 0, retainRadius: 0 }),
    ], [provideServerRooms([ArenaRoom])]);

    const applied: unknown[] = [];
    let earlyView: Promise<any> | undefined;
    const engine = await startClient(server.host, {}, [
      ...provideClientMapStreaming({
        adapter: {
          component: () => null,
          createState: (manifest) => ({ name: (manifest.renderData as any).name, tiles: [] as number[] }),
          applyChunk: (state: any, chunk) => {
            applied.push(chunk);
            state.tiles.push((chunk.renderData as any).tile);
          },
          removeChunk: () => {},
          getData: (state: any) => ({ ...state, tiles: [...state.tiles].sort() }),
        },
      }),
      provideClientScenes([{
        kind: "arena",
        component: () => null as any,
        // Like <MapView />, ask before the socket has reached the room.
        onBeforeEnter() {
          earlyView = inject<RpgClientEngine>(RpgClientEngine).openMapView();
        },
      }]),
    ]);
    const player = await waitFor(() => joinedPlayer("map-map1"), "the server player on map1");
    await waitFor(() => localPlayerOn(engine, "map-map1"), "the local player on map1");
    // A room change during the streamed map load would be undone when that load ends.
    await waitFor(() => (engine as any).sceneMap.data()?.id === "map1" && !(engine as any).mapTransitionInProgress, "the map1 load");
    await new Promise((resolve) => setTimeout(resolve, 50));

    applied.length = 0;
    await player.changeRoom({ kind: "arena", params: { id: "map1" } });
    await waitFor(() => earlyView, "the map view request");
    const view = await earlyView;
    expect(engine.activeSceneKind()).toBe("arena");
    expect((engine as any).webSocket.getCurrentRoom()).toBe("arena-map1");
    expect(view).toMatchObject({ id: "map1", width: 320, height: 160, data: { name: "map1", tiles: [0, 1] } });
    // The whole map is sent, without the hitboxes the map scene uses for prediction.
    expect(applied).toHaveLength(2);
    expect(applied.every((chunk: any) => chunk.hitboxes.length === 0)).toBe(true);
    expect(view.streamController).toBeUndefined();
  });

  test("dispatches onDisconnected when the client closes its socket", async () => {
    const calls: string[] = [];
    const server = await startMmorpgServer(defineModule<RpgServer>({
      maps: [{ id: "map1" }],
      player: {
        async onConnected(player) {
          await player.changeMap("map1", { x: 100, y: 100 });
        },
        onLeaveMap(_player, map) {
          calls.push(`onLeaveMap:${map.id}`);
        },
        onDisconnected() {
          calls.push("onDisconnected");
        },
      },
    }) as RpgServer);

    const engine = await startClient(server.host);
    await waitFor(() => joinedPlayer("map-map1"), "the server player");
    await waitFor(() => localPlayerOn(engine, "map-map1"), "the local player");

    engine.disconnect();
    client = undefined;

    await waitFor(() => calls.includes("onDisconnected"), "onDisconnected");
    expect(calls).toContain("onLeaveMap:map1");
  });

  // Issue #538: a script listening to player.connect that waited for the player kept the client on a black screen.
  test("does not hold the connection on a script of player.connect that waits or asks the player", async () => {
    const lines: string[] = [];
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const scripts = new ScriptService({
      scripts: [
        // through a function, so that the check of the script lets it in: the call fails when it is made
        { id: "welcome", source: `function greet() { $player.showText("Welcome back"); }\non("player.connect", () => { greet(); });\non("player.joinMap", () => { log("joinMap"); });` },
        { id: "slow", source: `on("player.connect", () => { log("connect"); wait(4); log("connect done"); });` },
      ],
      onLog: (entry) => lines.push(entry.message),
    });
    const errorText = () => errors.mock.calls.map((call) => String(call[0])).join("\n");
    try {
      const game = defineModule<RpgServer>({
        maps: [{ id: "map1" }],
        player: {
          async onConnected(player) {
            await player.changeMap("map1", { x: 100, y: 100 });
          },
        },
      }) as RpgServer;
      // the hooks of the scripts as a module of the game, as `provideScripts` adds them
      const server = await startMmorpgServer([game, scriptHooks(scripts)]);

      const engine = await startClient(server.host);
      await waitFor(() => localPlayerOn(engine, "map-map1"), "the local player on the map");
      await waitFor(() => lines.includes("joinMap"), "the listener of player.joinMap");
      // on the map while the listener that waits still ran: the order of the lines says it, whatever the speed of the machine
      await waitFor(() => lines.includes("connect done"), "the end of the listener that waits");
      expect(lines.indexOf("connect")).toBeLessThan(lines.indexOf("joinMap"));
      expect(lines.indexOf("joinMap")).toBeLessThan(lines.indexOf("connect done"));

      // the failures of a signal are reported once all its listeners are done
      await waitFor(() => /"welcome" failed on "player\.connect"/.test(errorText()), "the report of the refused call");
      expect(errorText()).toMatch(/cannot be called in a listener of player\.connect/);
    } finally {
      errors.mockRestore();
    }
  });

  describe("turn-based battle", () => {
    const TURN_BATTLE_GUI = "turn-battle";
    const battleModule = () =>
      defineModule<RpgServer>({
        maps: [{ id: "map1" }],
        database: {
          slime: turnBattleEnemy({
            name: "Slime",
            turnBattle: { battler: "slime", stats: { maxHp: 500, maxSp: 0, atk: 1, def: 50, mag: 1, mdef: 50, agi: 1, luk: 1 } },
          }),
          slimes: turnBattleTroop({ turnBattle: { enemies: ["slime"] } }),
        },
        player: {
          async onConnected(player) {
            await player.changeMap("map1", { x: 100, y: 100 });
          },
        },
      }) as RpgServer;

    /** The data of the battle GUI as the client received it (the packets of the server). */
    const battleData = () => {
      const gui = inject(RpgGui);
      return gui.isDisplaying(TURN_BATTLE_GUI) ? (gui.get(TURN_BATTLE_GUI)!.data() as any) : undefined;
    };

    test("opens the battle on the client and applies a command sent through the GUI", async () => {
      const server = await startMmorpgServer(battleModule(), [provideTurnBattleServer()]);
      const engine = await startClient(server.host, {}, [provideTestingLoadMap(), provideTurnBattleClient()]);
      const player = await waitFor(() => joinedPlayer("map-map1"), "the server player");
      await waitFor(() => localPlayerOn(engine, "map-map1"), "the local player");

      void startTurnBattle(player, "slimes", { seed: 1 });
      const opening = await waitFor(() => battleData()?.state, "the battle GUI");
      expect(isInTurnBattle(player)).toBe(true);

      // The hero acts first (the slime is slow): guard, through the GUI channel.
      const actor = await waitFor(() => battleData()?.state?.actor, "the hero's turn");
      inject(RpgGui).guiInteraction(TURN_BATTLE_GUI, "command", { revision: battleData().state.revision, actor, command: { type: "guard" } });
      await waitFor(() => battleData()?.state?.revision > opening.revision, "the authoritative state after the command");
      expect(battleData().error).toBeUndefined();
    });

    test("plays to the end through the GUI: the player escapes, closes the result and is free on the map with their HP", async () => {
      const server = await startMmorpgServer(battleModule(), [provideTurnBattleServer()]);
      const engine = await startClient(server.host, {}, [provideTestingLoadMap(), provideTurnBattleClient()]);
      const player = await waitFor(() => joinedPlayer("map-map1"), "the server player");
      await waitFor(() => localPlayerOn(engine, "map-map1"), "the local player");

      const battle = startTurnBattle(player, "slimes", { seed: 1 });
      const actor = await waitFor(() => battleData()?.state?.actor, "the hero's turn");
      inject(RpgGui).guiInteraction(TURN_BATTLE_GUI, "command", { revision: battleData().state.revision, actor, command: { type: "escape" } });
      const end = await waitFor(() => battleData()?.state?.result, "the result on the client");
      expect(end.outcome).toBe("escape");
      const hero = battleData().state.combatants.find((c: any) => c.id === actor);

      // The result screen is closed on the client: the battle resolves and the GUI goes away.
      inject(RpgGui).guiInteraction(TURN_BATTLE_GUI, "close", {});
      await expect(battle).resolves.toMatchObject({ outcome: "escape" });
      await waitFor(() => !inject(RpgGui).isDisplaying(TURN_BATTLE_GUI), "the battle GUI closed");
      expect(isInTurnBattle(player)).toBe(false);
      expect(player.hp).toBe(hero.hp);
    });

    test("frees a player who disconnects during a battle", async () => {
      const server = await startMmorpgServer(battleModule(), [provideTurnBattleServer()]);
      const engine = await startClient(server.host, {}, [provideTestingLoadMap(), provideTurnBattleClient()]);
      const player = await waitFor(() => joinedPlayer("map-map1"), "the server player");
      await waitFor(() => localPlayerOn(engine, "map-map1"), "the local player");

      const battle = startTurnBattle(player, "slimes", { seed: 1 });
      await waitFor(() => battleData()?.state, "the battle GUI");

      engine.disconnect();
      client = undefined;

      // The battle ends without anyone left to fight it, and the player is no longer busy.
      const result = await battle;
      expect(result.outcome).not.toBe("victory");
      expect(isInTurnBattle(player)).toBe(false);
    });
  });

  describe("tactical battle", () => {
    const TACTICAL_GUI = "tactical-hud";
    const battleModule = () =>
      defineModule<RpgServer>({
        // An event of the map, hidden on the fighter's screen during the battle.
        maps: [{ id: "map1", events: [{ id: "guard", x: 300, y: 300, event: { onInit() {} } }] }],
        database: {
          wolf: tacticalUnit({ name: "Wolf", tactical: { role: "warrior", battler: "wolf", stats: { hp: 40, sp: 0, power: 8, range: 1, move: 3 } } }),
          "guard-room": tacticalEncounter({
            name: "Guard room",
            tactical: { allies: [{ hero: true, x: 2, y: 4 }], enemies: [{ unit: "wolf", x: 2, y: 0 }] },
          }),
        },
        player: {
          async onConnected(player) {
            await player.changeMap("map1", { x: 100, y: 100 });
          },
        },
      }) as RpgServer;

    /** The data of the tactical HUD as the client received it (the packets of the server). */
    const hudData = () => {
      const gui = inject(RpgGui);
      return gui.isDisplaying(TACTICAL_GUI) ? (gui.get(TACTICAL_GUI)!.data() as any) : undefined;
    };

    test("opens the HUD on the client and starts the battle from a command of the GUI", async () => {
      const server = await startMmorpgServer(battleModule(), [provideTacticalServer()]);
      const engine = await startClient(server.host, {}, [provideTestingLoadMap(), provideTacticalClient()]);
      const player = await waitFor(() => joinedPlayer("map-map1"), "the server player");
      await waitFor(() => localPlayerOn(engine, "map-map1"), "the local player");

      void startTacticalBattle(player, "guard-room");
      const opening = await waitFor(() => hudData()?.state, "the tactical HUD");
      expect(opening.started).toBe(false);
      expect(isInTacticalBattle(player)).toBe(true);
      // The hero of the player is read on the server and synchronised to the client.
      expect(opening.units.some((u: any) => u.player === player.id)).toBe(true);

      // Sent with the latest revision the client holds, again if the server refused a stale one (as the HUD does).
      let sentAt = 0;
      await waitFor(() => {
        const data = hudData();
        if (data?.state?.started) return true;
        if (data && Date.now() - sentAt > 500) {
          sentAt = Date.now();
          inject(RpgGui).guiInteraction(TACTICAL_GUI, "command", { revision: data.state.revision, command: { type: "start" } });
        }
        return false;
      }, "the battle started by the server");
    });

    /** Sends a command from the HUD until the state shows it, with the latest revision the client holds (again if the server refused a stale one, as the HUD does). */
    const commandFromHud = (command: unknown, done: (state: any) => unknown, label: string) => {
      let sentAt = 0;
      return waitFor(() => {
        const data = hudData();
        if (data?.state && done(data.state)) return true;
        if (data && Date.now() - sentAt > 500) {
          sentAt = Date.now();
          inject(RpgGui).guiInteraction(TACTICAL_GUI, "command", { revision: data.state.revision, command });
        }
        return false;
      }, label);
    };

    test("draws the grid on the tiles of the map and hides the objects of the map until the battle ends", async () => {
      const server = await startMmorpgServer(battleModule(), [provideTacticalServer()]);
      const engine = await startClient(server.host, {}, [provideTestingLoadMap(), provideTacticalClient()]);
      const player = await waitFor(() => joinedPlayer("map-map1"), "the server player");
      await waitFor(() => localPlayerOn(engine, "map-map1"), "the local player");
      await waitFor(() => (engine as any).sceneMap?.events?.()?.guard, "the event of the map on the client");
      expect(engine.isMapObjectHidden("guard")).toBe(false);

      const battle = startTacticalBattle(player, "guard-room");
      const opening = await waitFor(() => hudData()?.state, "the tactical HUD");
      // The cells are the tiles of the map, the player's tile in the grid.
      const tile = Number((player.getCurrentMap() as any).tileWidth);
      expect(tile).toBeGreaterThan(0);
      expect(opening.board.cellSize).toBe(tile);
      expect(Math.abs(opening.board.origin.x % tile)).toBe(0);
      expect(Math.abs(opening.board.origin.y % tile)).toBe(0);
      // The fighter's screen hides the events and the players of the map.
      await waitFor(() => engine.isMapObjectHidden("guard"), "the event hidden");
      expect(engine.isMapObjectHidden(player.id)).toBe(true);

      // The heroes flee, the result screen is closed: the map shows its objects again, the HP is written on the player.
      await commandFromHud({ type: "start" }, (state) => state.started, "the battle started by the server");
      await commandFromHud({ type: "escape" }, (state) => state.winner, "the end of the battle");
      const hero = hudData().state.units.find((u: any) => u.player === player.id);
      inject(RpgGui).guiInteraction(TACTICAL_GUI, "close", {});
      await expect(battle).resolves.toMatchObject({ outcome: "escape" });
      await waitFor(() => !engine.isMapObjectHidden("guard"), "the event shown again");
      expect(engine.isMapObjectHidden(player.id)).toBe(false);
      expect(isInTacticalBattle(player)).toBe(false);
      expect(player.hp).toBe(hero.hp);
    });

    test("frees a player who disconnects during a battle", async () => {
      const server = await startMmorpgServer(battleModule(), [provideTacticalServer()]);
      const engine = await startClient(server.host, {}, [provideTestingLoadMap(), provideTacticalClient()]);
      const player = await waitFor(() => joinedPlayer("map-map1"), "the server player");
      await waitFor(() => localPlayerOn(engine, "map-map1"), "the local player");

      const battle = startTacticalBattle(player, "guard-room");
      await waitFor(() => hudData()?.state, "the tactical HUD");

      engine.disconnect();
      client = undefined;

      // The player left before the end, and is no longer busy.
      const result = await battle;
      expect(result.outcome).toBe("abandon");
      expect(isInTacticalBattle(player)).toBe(false);
    });
  });
});
