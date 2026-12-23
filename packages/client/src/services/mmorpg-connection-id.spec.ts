import { afterEach, expect, it, vi } from "vitest";
import { Context } from "@signe/di";
import { BridgeWebsocket } from "./mmorpg";

const realCrypto = globalThis.crypto;
afterEach(() => vi.unstubAllGlobals());

const connectionId = () =>
  (new BridgeWebsocket(new Context(), { connectionIdScope: "ephemeral" }) as unknown as { privateId: string }).privateId;

it("creates a random connection id without HTTPS, where crypto.randomUUID does not exist", () => {
  vi.stubGlobal("crypto", { getRandomValues: realCrypto.getRandomValues.bind(realCrypto) });

  const first = connectionId();

  expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(connectionId()).not.toBe(first);
});
