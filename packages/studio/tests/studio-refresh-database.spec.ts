import { afterEach, describe, expect, it, vi } from "vitest";
import { refreshStudioDatabase } from "../src/server";
import { configureStudioGameRuntime, resetGameDataProvider } from "../src/data-provider";

// A record saved by the Studio after a player joined the map is not in `map.database()`: the room reads the database when the
// player joins, and the data provider caches it.
const hero = { _id: "hero", type: "actor", name: "Kael" };
const troop = { _id: "t1", type: "troop", name: "Slimes" };

const makeMap = (data?: unknown) => {
  const database: Record<string, unknown> = {};
  return {
    globalConfig: { _id: "project-a" },
    data: () => data,
    database: () => database,
    addInDatabase: vi.fn((id: string, value: unknown) => { database[id] = value; }),
  } as any;
};

let source: unknown[] = [];
let fetchMock: ReturnType<typeof vi.spyOn> | undefined;
const databaseReads = () => fetchMock!.mock.calls.filter(([input]) => new URL(String(input)).pathname === "/api/game/database/all").length;

const mockStudio = (runtimeMode: "online" | "offline" = "online") => {
  fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    if (new URL(String(input)).pathname === "/api/game/database/all") return Response.json(source);
    return new Response("Unexpected request", { status: 404 });
  });
  configureStudioGameRuntime({ projectId: "project-a", runtimeMode, apiBaseUrl: "http://studio.test/api" });
};

afterEach(() => {
  fetchMock?.mockRestore();
  configureStudioGameRuntime({ projectId: null });
  resetGameDataProvider();
});

describe("refreshStudioDatabase", () => {
  it("registers a record saved after the player joined the map, and reads the source again on each call", async () => {
    source = [hero];
    mockStudio();
    const map = makeMap();

    await refreshStudioDatabase(map);
    expect(map.database().hero).toBeDefined();
    expect(map.database().t1).toBeUndefined();

    source = [hero, troop];
    await refreshStudioDatabase(map);
    expect(map.database().t1).toBeDefined();
    expect(databaseReads()).toBe(2);

    source = [hero, troop, { _id: "t2", type: "troop", name: "Bats" }];
    await refreshStudioDatabase(map);
    expect(map.database().t2).toBeDefined();
    expect(databaseReads()).toBe(3);
  });

  it("keeps the database of the snapshot of a published game", async () => {
    source = [hero, troop];
    mockStudio();
    const map = makeMap({ database: [hero] });

    await refreshStudioDatabase(map);

    expect(databaseReads()).toBe(0);
    expect(map.addInDatabase).not.toHaveBeenCalled();
  });

  it("leaves the room unchanged with the offline provider", async () => {
    source = [hero, troop];
    mockStudio("offline");
    const map = makeMap();

    await refreshStudioDatabase(map);

    expect(map.addInDatabase).not.toHaveBeenCalled();
  });
});
