// @vitest-environment jsdom

import { describe, expect, test, vi } from "vitest";
import { Context } from "@signe/di";
import { WebSocketToken } from "./AbstractSocket";
import { provideMmorpg } from "./mmorpg";
import { provideRpg } from "./standalone";
import { normalizeStandaloneMessage } from "./standalone-message";

describe("standalone websocket bridge", () => {
  test("dispatches mock room object broadcasts to named listeners", () => {
    const onSpawn = vi.fn();
    const object = normalizeStandaloneMessage({
      type: "projectile:spawnBatch",
      value: {
        projectiles: [{ id: "p1", type: "bolt" }],
      },
    });

    if (object.type === "projectile:spawnBatch") {
      onSpawn(object.value);
    }

    expect(onSpawn).toHaveBeenCalledWith({
      projectiles: [{ id: "p1", type: "bolt" }],
    });
  });

  test("still accepts browser-style string messages", () => {
    expect(normalizeStandaloneMessage({
      data: JSON.stringify({
        type: "projectile:spawnBatch",
        value: { projectiles: [] },
      }),
    })).toEqual({
      type: "projectile:spawnBatch",
      value: { projectiles: [] },
    });
  });

  test("marks standalone and MMORPG websocket providers with their runtime mode", () => {
    class Server {}
    const context = new Context();
    const standaloneProvider = provideRpg(Server).find(
      (provider: any) => provider.provide === WebSocketToken,
    ) as any;
    const mmorpgProvider = provideMmorpg({ connectionId: "test-client" }).find(
      (provider: any) => provider.provide === WebSocketToken,
    ) as any;

    expect(standaloneProvider.useFactory(context).mode).toBe("standalone");
    expect(mmorpgProvider.useFactory(context).mode).toBe("mmorpg");
  });

  test("uses the configured initial MMORPG lobby", () => {
    const context = new Context();
    const mmorpgProvider = provideMmorpg({
      connectionId: "test-client",
      room: "lobby-project-1",
    }).find((provider: any) => provider.provide === WebSocketToken) as any;

    expect(mmorpgProvider.useFactory(context).getCurrentRoom()).toBe("lobby-project-1");
  });

  test("exposes deferred MMORPG connection mode on the websocket provider", () => {
    const context = new Context();
    const provider = provideMmorpg({
      connectionId: "test-client",
      deferConnection: true,
    }).find((entry: any) => entry.provide === WebSocketToken) as any;

    expect(provider.useFactory(context).deferConnection).toBe(true);
  });

  test("closes the connection of the room that the player leaves", async () => {
    const calls: string[] = [];
    class Server {
      subRoom = { onStart: vi.fn() };
      constructor(public room: any) {}
      async onStart() {}
      async onConnect() {
        calls.push(`connect ${this.room.id}`);
      }
      async onClose(conn: any) {
        calls.push(`close ${this.room.id} ${conn.sessionId} ${this.room.clients.size}`);
      }
    }
    const provider = provideRpg(Server).find((entry: any) => entry.provide === WebSocketToken) as any;
    const socket = provider.useFactory(new Context());

    await socket.connection();
    socket.updateProperties({ room: "map-village" });
    await socket.reconnect();

    expect(calls).toEqual(["connect lobby-1", "close lobby-1 player-client-id 0", "connect map-village"]);
  });

  test("reconnects standalone rooms with updated room and query", async () => {
    const connects: Array<{ roomId: string; url: string; sessionId: string }> = [];
    class Server {
      subRoom = {
        onStart: vi.fn(),
      };

      constructor(public room: any) {}

      async onStart() {}

      async onConnect(conn: any, ctx: any) {
        connects.push({
          roomId: this.room.id,
          url: ctx.request.url,
          sessionId: conn.sessionId,
        });
      }
    }

    const context = new Context();
    const standaloneProvider = provideRpg(Server).find(
      (provider: any) => provider.provide === WebSocketToken,
    ) as any;
    const socket = standaloneProvider.useFactory(context);
    let locale = "fr";
    socket.locale = () => locale;

    await socket.connection();
    locale = "en";
    socket.updateProperties({
      room: "map-center-map",
      query: { transferToken: "token-1" },
    });
    await socket.reconnect();

    expect(connects).toEqual([
      expect.objectContaining({
        roomId: "lobby-1",
        sessionId: "player-client-id",
      }),
      expect.objectContaining({
        roomId: "map-center-map",
        sessionId: "player-client-id",
      }),
    ]);
    expect(connects[1].url).toContain("transferToken=token-1");
    expect(connects[0].url).toContain("locale=fr");
    expect(connects[1].url).toContain("locale=en");
    expect(socket.getServer().room.id).toBe("map-center-map");
  });
});
