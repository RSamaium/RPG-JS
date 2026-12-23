import { describe, expect, test } from "vitest";
import { signal } from "canvasengine";
import { load, users } from "@signe/sync";
import { RpgCommonPlayer } from "@rpgjs/common";
import { normalizeSyncedLists } from "./syncLists";

const entry = (name: string, quantity: number) => ({ name, icon: "", quantity });

class Room {
  @users(RpgCommonPlayer) players = signal<Record<string, RpgCommonPlayer>>({});

  receive(players: Record<string, unknown>) {
    load(this, { players: normalizeSyncedLists(players, this.players()) }, true);
  }
}

const inventory = (room: Room) =>
  room.players().hero.items().map((item) => [item.name(), item.quantity()]);

describe("normalizeSyncedLists", () => {
  test("keys an array patch by index, without its null entries and without mutating it", () => {
    const players = { hero: { x: 1, items: [null, { quantity: 6 }] } };

    expect(normalizeSyncedLists(players)).toEqual({ hero: { x: 1, items: { 1: { quantity: 6 } } } });
    expect(players.hero.items).toEqual([null, { quantity: 6 }]);
  });

  test("returns other payloads as they are", () => {
    const players = { gone: "$delete", hero: { items: { 0: entry("Bow", 1) }, graphics: ["hero", "hat"] } };

    expect(normalizeSyncedLists(players)).toBe(players);
    expect(normalizeSyncedLists("$delete")).toBe("$delete");
  });

  test("minimal reproduction: load() alone replaces the list and fails on the next packet", () => {
    const state: any = { items: [entry("Bow", 1)] };
    load(state, { items: [null, entry("Bomb", 5)] }, true);

    expect(state.items[0]).toBeNull();
    expect(() => load(state, { items: { 0: { name: "Bow" } } }, true)).toThrow("reading 'name'");
  });
});

describe("synchronized inventory", () => {
  test("merges the entries added and updated by separate packets", () => {
    const room = new Room();
    room.receive({ hero: { items: [entry("Bow", 1)] } });
    room.receive({ hero: { items: [null, entry("Bomb", 5)] } });
    room.receive({ hero: { items: [{ name: "Bow", quantity: 2 }] } });
    room.receive({ hero: { items: [null, { quantity: 6 }] } });

    expect(inventory(room)).toEqual([["Bow", 2], ["Bomb", 6]]);
  });

  test("shortens the list when the server replaces it", () => {
    const room = new Room();
    room.receive({ hero: { items: [entry("Bow", 1), entry("Bomb", 5)] } });
    room.receive({ hero: { items: [entry("Potion", 3)] } });

    expect(inventory(room)).toEqual([["Potion", 3]]);
  });

  test("cuts the entries removed at the end of the list", () => {
    const removed = { name: "$delete", icon: "$delete", quantity: "$delete" };
    const room = new Room();
    room.receive({ hero: { items: [entry("Bow", 1), entry("Bomb", 5), entry("Potion", 3)] } });
    room.receive({ hero: { items: [entry("Bomb", 5), entry("Potion", 3), removed] } });

    expect(room.players().hero.items().length).toBe(2);
    expect(inventory(room)).toEqual([["Bomb", 5], ["Potion", 3]]);

    room.receive({ hero: { items: [null, removed] } });
    expect(room.players().hero.items().length).toBe(1);

    // A full state keeps an empty entry where the last one was removed.
    room.receive({ hero: { items: [entry("Bomb", 5), {}] } });
    expect(room.players().hero.items().length).toBe(1);
    expect(inventory(room)).toEqual([["Bomb", 5]]);
  });
});
