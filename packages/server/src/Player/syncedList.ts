import { DELETE_TOKEN } from "@signe/sync";

type SyncedListKey = "items" | "equipments" | "skills" | "states";

/** Fields that `@signe/sync` puts on the synchronized instances of a room. */
interface SyncNode {
  $path?: string;
  $snapshot?: Map<string, { options?: { syncToClient?: boolean } }>;
  $valuesChanges?: {
    set(path: string, value: unknown): void;
    setPersist(path: string, value: unknown): void;
  };
}

const syncPath = ({ $path }: SyncNode, key: SyncedListKey, index: number): string =>
  `${$path ? `${$path}.` : ""}${key}.${index}`;

/**
 * Sync the entries that have no synchronized field, such as states, as whole values.
 *
 * `@signe/sync` sends the plain ones itself, but nothing for the instances of a class.
 */
const syncWholeEntries = (player: any, key: SyncedListKey, from = 0): void => {
  const { $path, $valuesChanges } = player as SyncNode;
  if ($path === undefined || !$valuesChanges) return;

  const list = player[key];
  const transform = list.options?.transform ?? ((value: unknown) => value);
  [...list()].forEach((entry: SyncNode, index) => {
    if (index < from || entry?.$snapshot) return;
    const path = syncPath(player, key, index);
    const value = transform(entry);
    $valuesChanges.set(path, value);
    $valuesChanges.setPersist(path, value);
  });
};

/**
 * Add an entry at the end of a synchronized list, whether it is plain data or a class instance.
 *
 * @internal
 */
export function addToSyncedList(player: any, key: SyncedListKey, entry: unknown): void {
  const index = player[key]().length;
  player[key]().push(entry);
  syncWholeEntries(player, key, index);
}

/**
 * Remove an entry of a synchronized list and keep the client list identical.
 *
 * `splice()` only syncs a `$delete` for the removed index: the next entries move on the server but
 * keep their old sync path. Here the list is replaced, so every remaining entry gets the path of its
 * new index, and the index that no longer exists is deleted.
 *
 * That index is deleted field by field (`items.2.name`), not as a whole (`items.2`). Changes waiting
 * for a sync are stored by path, in the order of their first write: with the same paths for an
 * addition and a removal, the last one always wins. An entry sent as a whole value (a state) is also
 * deleted as a whole.
 *
 * @internal
 */
export function removeFromSyncedList(player: any, key: SyncedListKey, index: number): void {
  const list = player[key];
  const entries: SyncNode[] = [...list()];
  const last = entries.length - 1;
  const fields = [...(entries[last]?.$snapshot ?? [])]
    .filter(([, signal]) => signal.options?.syncToClient ?? true)
    .map(([field]) => field);
  const [removed] = entries.splice(index, 1);

  // The removed entry must not write to an index that now belongs to another one.
  if (removed?.$path !== undefined) removed.$path = undefined;
  list.set(entries);
  syncWholeEntries(player, key);

  const { $path, $valuesChanges } = player as SyncNode;
  if ($path === undefined || !$valuesChanges) return;
  const lastPath = syncPath(player, key, last);
  if (fields.length === 0) $valuesChanges.set(lastPath, DELETE_TOKEN);
  for (const field of fields) $valuesChanges.set(`${lastPath}.${field}`, DELETE_TOKEN);
  $valuesChanges.setPersist(lastPath, DELETE_TOKEN);
}

/**
 * Make the changes of an item go to its inventory entry.
 *
 * An equipped item is the same instance in `items` and `equipments`, but an instance has a single
 * sync path: the one of the list that received it last.
 *
 * @internal
 */
export function setInventoryPath(player: any, item: any): void {
  const index = player.items().indexOf(item);
  if (index !== -1 && player.$path !== undefined) item.$path = syncPath(player, "items", index);
}

/**
 * Change the name or quantity of an inventory item, for the client inventory and equipments.
 *
 * Only these fields are sent for the equipments: the client reads whole entries that start at
 * index 0 as a replacement of the list.
 *
 * @internal
 */
export function updateInventoryItem(player: any, item: any, update: () => void): void {
  setInventoryPath(player, item);
  update();

  const { $path, $valuesChanges } = player as SyncNode;
  if ($path === undefined || !$valuesChanges) return;
  [...player.equipments()].forEach((equipped, index) => {
    if (equipped !== item) return;
    const path = syncPath(player, "equipments", index);
    $valuesChanges.set(`${path}.name`, item.name());
    $valuesChanges.set(`${path}.quantity`, item.quantity());
    $valuesChanges.setPersist(path, item);
  });
}
