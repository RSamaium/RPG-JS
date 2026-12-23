/**
 * Lists of synchronized objects, with the fields the server sends when it (re)sends a whole entry.
 * A patch with fewer fields only updates an entry the client already has.
 */
const SYNCED_LISTS: Record<string, readonly string[]> = {
  items: ["name", "icon", "quantity"],
  equipments: ["name", "icon", "quantity"],
  skills: ["name", "icon", "spCost"],
};

type SyncedEntities = Record<string, any>;

const isWholeEntry = (entry: any, fields: readonly string[]): boolean =>
  entry !== null && typeof entry === "object" && fields.every((field) => field in entry);

/**
 * Restore the index patches of synchronized object lists before `load()`.
 *
 * The room builds packets from paths such as `items.1.name`. When a packet holds only such
 * paths, it carries an array whose untouched indexes are `null` (`[null, { name: "Bomb" }]`).
 * `load()` applies an array as a whole value: it would drop the other entries, and the next
 * packet would fail on the `null` ones. An object keyed by index is merged entry by entry.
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
      const list = patch[key];
      if (!Array.isArray(list)) continue;

      // Only whole entries from index 0: the server replaced the list, which may be shorter now.
      const current = currentEntities?.[id]?.[key];
      if (list.every((entry) => isWholeEntry(entry, fields)) && current?.()?.length > list.length) {
        current.set([]);
      }

      nextPatch ??= { ...patch };
      nextPatch![key] = Object.fromEntries(
        list.flatMap((entry, index) => (entry == null ? [] : [[index, entry]])),
      );
    }
    if (nextPatch) {
      normalized ??= { ...(entities as SyncedEntities) };
      normalized![id] = nextPatch;
    }
  }
  return (normalized ?? entities) as T;
};
