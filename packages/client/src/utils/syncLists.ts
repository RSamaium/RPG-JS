import { DELETE_TOKEN } from "@signe/sync";

/**
 * Lists of synchronized objects, with the fields the server sends when it (re)sends a whole entry.
 * A patch with fewer fields only updates an entry the client already has.
 */
const SYNCED_LISTS: Record<string, readonly string[]> = {
  items: ["name", "icon", "quantity"],
  equipments: ["name", "icon", "quantity"],
  skills: ["name", "icon", "spCost"],
};

/** Lists whose entries are free-form data, always sent whole: an entry replaces the previous one. */
const SYNCED_VALUE_LISTS = ["states"] as const;

type SyncedEntities = Record<string, any>;

const isWholeEntry = (entry: any, fields: readonly string[]): boolean =>
  entry !== null && typeof entry === "object" && fields.every((field) => field in entry);

/** An entry removed by the server: it or its fields are deleted, and nothing is left in a full state. */
const isRemovedEntry = (entry: any): boolean =>
  entry === DELETE_TOKEN ||
  (entry !== null && typeof entry === "object" && Object.values(entry).every((value) => value === DELETE_TOKEN));

/** The list comes as an object keyed by index when the server has just created the player. */
const toList = (patch: any): any[] => (Array.isArray(patch) ? patch : Object.assign([], patch));

/** Length of a list patch without the entries removed at its end. */
const lengthWithoutRemoved = (list: any[]): number => {
  let length = list.length;
  // A patch ends with the last index it changes: only a full state can end with `null`, for a deleted entry.
  const isFullState = length > 0 && list[length - 1] === null;
  while (length > 0 && (isRemovedEntry(list[length - 1]) || (isFullState && list[length - 1] === null))) length--;
  return length;
};

/** Apply a patch of a list of whole values to the current list. */
const mergeValueList = (patch: any, current: any[]): any[] => {
  const list = toList(patch);
  const length = lengthWithoutRemoved(list);
  const kept = list.slice(0, length);
  // Every entry from index 0: the server replaced the list.
  if (Array.from(kept).every((entry) => entry != null)) return kept;
  return Array.from(kept, (entry, index) => entry ?? current[index])
    .concat(length < list.length ? [] : current.slice(length));
};

/**
 * Restore the index patches of synchronized object lists before `load()`.
 *
 * The room builds packets from paths such as `items.1.name`. When a packet holds only such
 * paths, it carries an array whose untouched indexes are `null` (`[null, { name: "Bomb" }]`).
 * `load()` applies an array as a whole value: it would drop the other entries, and the next
 * packet would fail on the `null` ones. An object keyed by index is merged entry by entry.
 *
 * The server shifts the entries after a removal, so removed entries are always at the end: the
 * current list is cut there, because deleting an index would leave a hole.
 *
 * @param entities - Players or events of a sync packet; never mutated.
 * @param currentEntities - Entities already known by the client.
 * @returns The entities to give to `load()`.
 */
export const normalizeSyncedLists = <T>(entities: T, currentEntities: SyncedEntities = {}): T => {
  if (!entities || typeof entities !== "object") return entities;

  let normalized: SyncedEntities | undefined;
  for (const [id, patch] of Object.entries(entities as SyncedEntities)) {
    if (!patch || typeof patch !== "object") continue;

    let nextPatch: SyncedEntities | undefined;
    for (const [key, fields] of Object.entries(SYNCED_LISTS)) {
      if (!patch[key] || typeof patch[key] !== "object") continue;
      // An object keyed by index is already merged by entry: only its removed entries need care.
      if (!Array.isArray(patch[key]) && !Object.values(patch[key]).some(isRemovedEntry)) continue;
      const received = toList(patch[key]);
      const length = lengthWithoutRemoved(received);
      const list = received.slice(0, length);

      // Only whole entries from index 0: the server replaced the list, which may be shorter now.
      const current = currentEntities?.[id]?.[key];
      if (list.every((entry) => isWholeEntry(entry, fields)) && current?.()?.length > list.length) {
        current.set([]);
      } else if (length < received.length && current?.()?.length > length) {
        current.set(current().slice(0, length));
      }

      nextPatch ??= { ...patch };
      nextPatch![key] = Object.fromEntries(
        list.flatMap((entry, index) => (entry == null ? [] : [[index, entry]])),
      );
    }
    for (const key of SYNCED_VALUE_LISTS) {
      if (!patch[key] || typeof patch[key] !== "object") continue;
      nextPatch ??= { ...patch };
      nextPatch![key] = mergeValueList(patch[key], currentEntities?.[id]?.[key]?.() ?? []);
    }
    if (nextPatch) {
      normalized ??= { ...(entities as SyncedEntities) };
      normalized![id] = nextPatch;
    }
  }
  return (normalized ?? entities) as T;
};
