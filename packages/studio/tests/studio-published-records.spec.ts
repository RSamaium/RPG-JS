import { afterEach, expect, it, vi } from "vitest";
import studioServer from "../src/server";
import { configureStudioGameRuntime, resetGameDataProvider } from "../src/data-provider";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  configureStudioGameRuntime({ projectId: null });
  resetGameDataProvider();
});

const records = [
  { _id: "hero", type: "actor", name: "Kael", classId: "warrior" },
  { _id: "warrior", type: "class", name: "Warrior", skills: [{ skillId: "strike", level: 1 }] },
  { _id: "strike", type: "skill", name: "Bestial Strike", spCost: 5 },
];

// An online server cannot read the draft of a project (401). A published map brings its records, and the hero was left without its
// class and the skills of that class.
it.each([
  ["a list", records],
  ["records by id", Object.fromEntries(records.map((record) => [record._id, record]))],
])("gives the main actor its class from the published map (%s)", async (_form, database) => {
  vi.stubEnv("RPGSTUDIO_API_KEY", "");
  const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("{}", { status: 401 }));
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  configureStudioGameRuntime({ projectId: null, runtimeMode: "online", apiBaseUrl: "http://studio.test/api" });
  const map = {
    id: "town",
    globalConfig: { _id: "project-a", mainActorId: "hero" },
    data: () => ({ database }),
    database: () => ({}),
    addInDatabase: vi.fn(),
  };
  const player: any = {
    id: "player-1", x: () => 10, y: () => 10, map, getCurrentMap: () => map, level: 1,
    setClass: vi.fn(), allRecovery: vi.fn(), getSkill: vi.fn(), learnSkill: vi.fn(), setGraphic: vi.fn(), setParameter: vi.fn(),
    setHitbox: vi.fn(), gui: vi.fn(() => ({ open: vi.fn(), close: vi.fn() })), on: vi.fn(), emit: vi.fn(), t: (key: string) => key,
  };

  await (studioServer({}) as any).player.onJoinMap(player, map);

  expect(player.setClass).toHaveBeenCalledWith(expect.objectContaining({
    id: "warrior",
    skillsToLearn: [expect.objectContaining({ skill: "strike" })],
  }));
  expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("/game/database"))).toEqual([]);
  expect(warn).not.toHaveBeenCalledWith(expect.stringContaining("preload failed"), expect.anything());
});
