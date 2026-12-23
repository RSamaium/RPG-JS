import { connectionRoom } from "@signe/sync/client";
import { RpgGui } from "../Gui/Gui";
import { RpgClientEngine } from "../RpgClientEngine";
import { AbstractWebsocket, ConnectionClosedInfo, SocketQuery, SocketUpdateProperties, WebSocketToken } from "./AbstractSocket";
import { UpdateMapService, UpdateMapToken, type RpgContext, type RpgProvider } from "@rpgjs/common";
import { provideKeyboardControls } from "./keyboardControls";
import { provideSaveClient } from "./save";
import { isNativeSocketEvent, waitForRpgjsConnected } from "./mmorpg-connection";

export interface MmorpgOptions {
    host?: string;
    /** Initial lobby room used before the first map transfer. */
    room?: string;
    connectionId?: string;
    connectionIdScope?: "local" | "session" | "ephemeral";
    query?: SocketQuery | (() => SocketQuery | undefined);
    socketOptions?: Record<string, any>;
    /**
     * Time allowed for a room to restore and send the RPGJS acceptance packet.
     * Increase this for cold edge rooms or local Durable Object startup.
     * Defaults to 10 seconds.
     */
    connectionAcceptanceTimeoutMs?: number;
    /** Render the client and its GUIs before opening the initial WebSocket. */
    deferConnection?: boolean;
    /**
     * Called for every connection that ends, including after the player moved from the lobby to a map room, except
     * a clean close (code 1000) and the closes of a room change or of `disconnect()`. A server that ends a session
     * on purpose closes with a 4xxx code, for example `conn.close(4401, "Authentication required")`.
     */
    onConnectionClosed?: (info: ConnectionClosedInfo) => void;
}

/**
 * `crypto.randomUUID` only exists over HTTPS or on localhost: without this, a phone could not join a development
 * server by its network address. The identifier recognizes the player, so it stays cryptographically random.
 */
function createConnectionId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

export class BridgeWebsocket extends AbstractWebsocket {
  readonly mode = "mmorpg" as const;
  readonly deferConnection: boolean;

  private socket: any;
  private privateId: string;
  private pendingOn: Array<{ event: string; callback: (data: any) => void }> = [];
  private acceptedOpenListeners = new Set<(data: any) => void>();
  private targetRoom: string;
  private transferQuery?: SocketQuery;
  private targetHost?: string;
  private deliberateClose = false;
  private closeWatcherSocket?: any;

  constructor(protected context: RpgContext, private options: MmorpgOptions = {}) {
    super(context);
    this.deferConnection = options.deferConnection === true;
    this.targetRoom = options.room ?? "lobby-1";
    this.privateId = this.resolveConnectionId();
  }

  private resolveConnectionId(): string {
    if (this.options.connectionId) {
      return this.options.connectionId;
    }

    const scope = this.options.connectionIdScope ?? "local";
    const key = "rpgjs-user-id";

    if (scope === "ephemeral") {
      return createConnectionId();
    }

    const storage =
      scope === "session"
        ? window.sessionStorage
        : window.localStorage;

    const existing = storage.getItem(key);
    if (existing) {
      return existing;
    }

    const id = createConnectionId();
    storage.setItem(key, id);
    return id;
  }

  private resolveQuery(): SocketQuery {
    const query = typeof this.options.query === "function"
      ? this.options.query()
      : this.options.query;

    return query ?? {};
  }

  async connection(listeners?: (data: any) => void) {
    // tmp
    class Room {
        
    }
    const instance = new Room()
    const host = this.options.host || window.location.host;
    this.socket = await connectionRoom({
        maxRetries: 0,
        ...this.options.socketOptions,
        host,
        room: this.targetRoom,
        id: this.privateId,
        query: {
          ...this.resolveQuery(),
          locale: this.locale?.(),
          id: this.privateId,
        },
    }, instance)

    this.watchConnectionClose();
    const pendingOn = this.pendingOn;
    this.pendingOn = [];
    pendingOn
      .filter(({ event }) => !this.isNativeSocketEvent(event))
      .forEach(({ event, callback }) => this.attachEvent(event, callback));
    await waitForRpgjsConnected(
      this.socket.conn,
      this.options.connectionAcceptanceTimeoutMs ?? 10_000,
    );
    pendingOn
      .filter(({ event }) => this.isNativeSocketEvent(event))
      .forEach(({ event, callback }) => this.attachEvent(event, callback));
    this.emitAcceptedOpen();
    listeners?.(this.socket)
  }

  /**
   * The physical socket is the same object across room changes, so one listener sees every close, wherever the
   * engine's own listeners were attached.
   */
  private watchConnectionClose() {
    const conn = this.socket?.conn;
    if (!conn || this.closeWatcherSocket === conn) return;
    this.closeWatcherSocket = conn;
    conn.addEventListener("close", (event: CloseEvent) => {
      if (this.deliberateClose || event.code === 1000) return;
      const rawReason: unknown = (event as any).reason;
      const code = typeof event.code === "number" ? event.code : 0;
      const info: ConnectionClosedInfo = {
        code,
        reason: typeof rawReason === "string" ? rawReason : "",
        willReconnect: !(code >= 4000 && code < 5000) && Number(this.options.socketOptions?.maxRetries ?? 0) > 0,
      };
      this.options.onConnectionClosed?.(info);
      this.connectionClosedHandler?.(info);
    });
  }

  on(key: string, callback: (data: any) => void) {
    if (!this.socket) {
      this.pendingOn.push({ event: key, callback });
      return;
    }
    this.attachEvent(key, callback);
  }

  off(event: string, callback: (data: any) => void) {
    if (!this.socket) return;
    if (event === "open") {
      this.acceptedOpenListeners.delete(callback);
      return;
    }
    if (this.isNativeSocketEvent(event)) {
      this.socket.conn.removeEventListener(event, callback);
      return;
    }
    this.socket.off(event, callback);
  }

  emit(event: string, data: any) {
    this.socket.emit(event, data);
  }

  private attachEvent(event: string, callback: (data: any) => void) {
    if (event === "open") {
      this.acceptedOpenListeners.add(callback);
      return;
    }
    if (this.isNativeSocketEvent(event)) {
      this.socket.conn.addEventListener(event, callback);
      return;
    }
    this.socket.on(event, callback);
  }

  private emitAcceptedOpen() {
    const event = new Event("open");
    this.acceptedOpenListeners.forEach((callback) => callback(event));
  }

  updateProperties({ room, host, query }: SocketUpdateProperties) {
    if (!this.socket?.conn) return;
    this.targetRoom = room;
    this.transferQuery = query;
    this.targetHost = host || this.targetHost || this.options.host || window.location.host;
    this.socket.conn.updateProperties({
      room,
      id: this.privateId,
      host: this.targetHost,
      query: {
        ...this.resolveQuery(),
        ...query,
        locale: this.locale?.(),
        id: this.privateId,
      },
    })
  }

  private isNativeSocketEvent(event: string) {
    return isNativeSocketEvent(event);
  }

  async reconnect(_listeners?: (data: any) => void): Promise<void> {
    if (!this.socket?.conn) return;
    const conn = this.socket.conn;
    this.updateProperties({ room: this.targetRoom, query: this.transferQuery });
    const connected = waitForRpgjsConnected(
      conn,
      this.options.connectionAcceptanceTimeoutMs ?? 10_000,
      { ignoreCleanClose: true },
    );
    this.deliberateClose = true;
    try {
      conn.reconnect();
      await connected;
    } finally {
      this.deliberateClose = false;
    }
    this.emitAcceptedOpen();
  }

  disconnect(): void {
    this.deliberateClose = true;
    this.socket?.conn?.close?.();
    this.socket = undefined;
  }

  getCurrentRoom(): string {
    return this.targetRoom || this.socket?.conn?.room || "lobby-1";
  }
}

class UpdateMapStandaloneService extends UpdateMapService {
  constructor(protected context: RpgContext, private _options: MmorpgOptions) {
    super(context);
  }

  async update(_map: any) {
    // In MMORPG mode, clients are untrusted and must not push map definitions.
    // Map bootstrap/update is handled server-side by @rpgjs/vite.
    return;
  }
}

export function provideMmorpg(options: MmorpgOptions): RpgProvider[] {
  return [
    {
      provide: WebSocketToken,
      useFactory: (context: RpgContext) => new BridgeWebsocket(context, options),
    },
    {
      provide: UpdateMapToken,
      useFactory: (context: RpgContext) => new UpdateMapStandaloneService(context, options),
    },
    provideKeyboardControls(),
    provideSaveClient(),
    RpgGui,
    RpgClientEngine,
  ];
}
