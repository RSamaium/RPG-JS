import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createServer, provideServerModules } from "../src";
import { createRpgServerTransport, type RpgServerTransport } from "../src/node";

class FakeSocket {
  readyState = 1;
  sent: string[] = [];
  private handlers = new Map<string, ((...args: unknown[]) => void)[]>();
  send(data: string) { this.sent.push(data); }
  close() { this.readyState = 3; this.emit("close"); }
  on(event: string, callback: (...args: unknown[]) => void) { this.handlers.set(event, [...(this.handlers.get(event) ?? []), callback]); }
  emit(event: string, ...args: unknown[]) { for (const callback of this.handlers.get(event) ?? []) callback(...args); }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe.each(["lobby-1", "map-m"])("a client message whose handling fails, in %s", (roomId) => {
  const rejections: unknown[] = [];
  const onRejection = (error: unknown) => rejections.push(error);
  let transport: RpgServerTransport;
  let socket: FakeSocket;
  let logged: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    rejections.length = 0;
    process.on("unhandledRejection", onRejection);
    logged = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    transport = createRpgServerTransport(createServer({ providers: [provideServerModules([{ maps: [{ id: "m", events: [] } as any] }])] }), { initializeMaps: false });
    if (roomId === "map-m") await transport.updateMap("m", { id: "m", width: 500, height: 500, events: [] });
    socket = new FakeSocket();
    await transport.acceptWebSocket(socket as any, { url: `/parties/main/${roomId}?id=a`, method: "GET", headers: { host: "localhost" } } as any);
    await wait(50);
  });

  afterEach(() => {
    socket.close();
    process.off("unhandledRejection", onRejection);
    vi.restoreAllMocks();
  });

  test.each([
    ["gui.interaction without a value", { action: "gui.interaction", value: null }],
    ["gui.exit without a value", { action: "gui.exit", value: null }],
  ])("%s is logged and does not reject", async (_what, message) => {
    socket.emit("message", JSON.stringify(message));
    await wait(50);
    expect(rejections).toEqual([]);
    expect(logged).toHaveBeenCalledWith(expect.stringContaining(roomId), expect.any(TypeError));
  });

  test.each(["__proto__", "constructor", "toString"])("%s is not the id of a GUI", async (guiId) => {
    socket.emit("message", JSON.stringify({ action: "gui.interaction", value: { guiId, name: "x", data: {} } }));
    socket.emit("message", JSON.stringify({ action: "gui.exit", value: { guiId } }));
    await wait(50);
    expect(rejections).toEqual([]);
    expect(logged).not.toHaveBeenCalled();
  });
});

test.each([["a b", "/parties/main/lobby-1"], ["[", "/parties/main/lobby-1"], ["localhost", "//"]])("an upgrade request with the host %j and the path %j is closed", async (host, url) => {
  const transport = createRpgServerTransport(createServer({ providers: [] }), { initializeMaps: false });
  const socket = Object.assign(new EventEmitter(), { destroy: vi.fn() });
  const wsServer = { handleUpgrade: vi.fn() };
  await expect(transport.handleUpgrade(wsServer as any, { url, headers: { host } } as any, socket as any, Buffer.alloc(0))).resolves.toBe(true);
  expect(socket.destroy).toHaveBeenCalledTimes(1);
  expect(wsServer.handleUpgrade).not.toHaveBeenCalled();
});

test("a client that cuts an upgrade to an unknown path does not stop the process", async () => {
  const transport = createRpgServerTransport(createServer({ providers: [] }), { initializeMaps: false });
  const socket = new EventEmitter();
  await expect(transport.handleUpgrade({ handleUpgrade: vi.fn() } as any, { url: "/foo", headers: { host: "localhost" } } as any, socket as any, Buffer.alloc(0))).resolves.toBe(false);
  // An EventEmitter throws when it emits `error` without a listener
  expect(() => socket.emit("error", new Error("read ECONNRESET"))).not.toThrow();
});

describe("a connection", () => {
  const rejections: unknown[] = [];
  const onRejection = (error: unknown) => rejections.push(error);

  beforeEach(() => {
    rejections.length = 0;
    process.on("unhandledRejection", onRejection);
    vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => {
    process.off("unhandledRejection", onRejection);
    vi.restoreAllMocks();
  });

  const request = { url: "/parties/main/lobby-1?id=a", method: "GET", headers: { host: "localhost" } } as any;

  test("with an invalid frame before the player has joined does not stop the process", async () => {
    const transport = createRpgServerTransport(createServer({ providers: [provideServerModules([])] }), { initializeMaps: false });
    const socket = Object.assign(new EventEmitter(), { readyState: 1, send: vi.fn(), close: vi.fn() });
    const accepted = transport.acceptWebSocket(socket as any, request);
    expect(() => socket.emit("error", new RangeError("Invalid WebSocket frame"))).not.toThrow();
    await accepted;
  });

  test("whose closing makes a hook fail is logged and does not reject", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const failure = new Error("hook of the game failed");
    const module = { player: { onDisconnected() { throw failure; } } };
    const transport = createRpgServerTransport(createServer({ providers: [provideServerModules([module as any])] }), { initializeMaps: false });
    const socket = new FakeSocket();
    await transport.acceptWebSocket(socket as any, request);
    socket.close();
    await wait(50);
    expect(rejections).toEqual([]);
    expect(logged).toHaveBeenCalledWith(expect.stringContaining("lobby-1"), failure);
  });
});
