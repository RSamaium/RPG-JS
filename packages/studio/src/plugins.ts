import type { CustomBlockExecutors } from "@common/blocks";
import type { StudioPlugin, StudioPluginBlock } from "./data-provider/types";

/** A script as `ScriptService.install` of `@rpgjs/script` takes it: an id, a version and the tree Studio parsed. */
export interface StudioScriptInstall {
  id: string;
  version?: number;
  tree: any;
}

/**
 * What the plugins of a project are installed in: the `ScriptService` of `@rpgjs/script` (or anything with the same
 * two methods). `install` replaces the script with the same id and says whether it was accepted.
 */
export interface StudioScriptHost {
  install(script: StudioScriptInstall): boolean | void;
  uninstall(id: string): void;
  /**
   * Sets the signals added while the game runs: the ones of the blocks of the plugins, given before their scripts are installed.
   * Returns the names it accepted: a name that is already a signal of the game (`battle.end`...) is refused, and the block that
   * would emit it emits nothing.
   */
  setSignals?(signals: Record<string, StudioPluginSignal>): string[] | void;
  /** Emits a signal to the scripts: what a block of a plugin does when an event runs it. */
  emit?(signal: string, payload: Record<string, unknown>, context: { player: any; event?: any; map?: any }): unknown;
  /** Given the enabled plugins of the project before their scripts are installed. */
  setPlugins?(plugins: readonly StudioPlugin[]): void;
}

/** A signal of a block of a plugin, as `ScriptService.setSignals` of `@rpgjs/script` takes it. */
export interface StudioPluginSignal {
  doc?: string;
  payload: Record<string, { type: "string" | "number" | "boolean" | "string[]" | "number[]" | "object"; doc?: string }>;
}

/** What a synchronisation did, by script id. */
export interface StudioPluginSyncReport {
  installed: string[];
  removed: string[];
  /** Scripts the host refused (it reports why itself). */
  refused: string[];
}

/** The type of a block of a plugin, in the blocks of an event: `<pluginId>_<name>`. */
export const studioPluginBlockType = (pluginId: string, blockName: string): string => `${pluginId}_${blockName}`;

/** The signal a block of a plugin emits to the scripts: `<pluginId>.<name>`. */
export const studioPluginBlockSignal = (pluginId: string, blockName: string): string => `${pluginId}.${blockName}`;

const payloadType = (field: { type?: string | string[]; items?: { type?: string } }): StudioPluginSignal["payload"][string]["type"] | undefined => {
  const type = Array.isArray(field?.type) ? field.type.find((t) => t !== "null") : field?.type;
  switch (type) {
    case "string": return "string";
    case "number":
    case "integer": return "number";
    case "boolean": return "boolean";
    case "object": return "object";
    case "array": {
      const item = field.items?.type;
      return item === "number" || item === "integer" ? "number[]" : item === "string" ? "string[]" : undefined;
    }
    default: return undefined;
  }
};

const blockFields = (block: StudioPluginBlock): string[] => Object.keys(block.schema?.properties ?? {});

/**
 * The signals of the blocks of `plugins`, by name (`<pluginId>.<name>`), with the fields of their form as payload. A field of a type
 * a signal cannot describe (an array of objects, `null`) is still given to the listeners, only not described.
 */
export const studioPluginBlockSignals = (plugins: readonly StudioPlugin[]): Record<string, StudioPluginSignal> => {
  const signals: Record<string, StudioPluginSignal> = {};
  for (const plugin of plugins) {
    for (const [name, block] of Object.entries(plugin.blocks ?? {})) {
      const payload: StudioPluginSignal["payload"] = {};
      for (const [field, schema] of Object.entries(block.schema?.properties ?? {})) {
        const type = payloadType(schema);
        if (type) payload[field] = { type, ...(schema.description || schema.title ? { doc: schema.description ?? schema.title } : {}) };
      }
      signals[studioPluginBlockSignal(plugin.pluginId, name)] = { doc: block.description ?? `The block « ${block.label} » ran`, payload };
    }
  }
  return signals;
};

/**
 * The executors of the blocks of `plugins`, by block type (`<pluginId>_<name>`): each one emits the signal of its block to the
 * scripts of `host`, once, for the player who plays the workflow, with the fields of its form only. A workflow without a player
 * (the start of a map) emits nothing. The workflow goes on when the listeners are done. Two blocks with the same type (a plugin
 * `a_b` with a block `c`, a plugin `a` with a block `b_c`): the first one keeps it, the other is ignored with a warning.
 */
export const studioPluginBlockExecutors = (host: StudioScriptHost, plugins: readonly StudioPlugin[]): CustomBlockExecutors => {
  const executors: CustomBlockExecutors = {};
  for (const plugin of plugins) {
    for (const [name, block] of Object.entries(plugin.blocks ?? {})) {
      const signal = studioPluginBlockSignal(plugin.pluginId, name);
      const fields = blockFields(block);
      const type = studioPluginBlockType(plugin.pluginId, name);
      // `a_b` + `c` and `a` + `b_c` give the same type `a_b_c`: the first block keeps it
      if (Object.prototype.hasOwnProperty.call(executors, type)) {
        console.warn(`[studio] the block "${name}" of the plugin "${plugin.pluginId}" is ignored: the block type "${type}" is already the one of another block of a plugin`);
        continue;
      }
      executors[type] = async (context, params) => {
        const player = context.player;
        if (!player || !host.emit) return;
        // a signal the host refused (a signal of the game, such as `battle.end`) is never emitted by a block of a plugin
        if (!isSignalAccepted(host, signal)) return;
        const payload = Object.fromEntries(fields.filter((field) => params?.[field] !== undefined).map((field) => [field, params[field]]));
        const map = context.map ?? (typeof player.getCurrentMap === "function" ? player.getCurrentMap() : null) ?? null;
        await host.emit(signal, payload, { player, event: context.event ?? null, map });
      };
    }
  }
  return executors;
};

const acceptedSignalsByHost = new WeakMap<StudioScriptHost, Set<string>>();
const warnedRefusedSignals = new WeakMap<StudioScriptHost, Set<string>>();

// Until `setSignals` said which names it accepted, no signal of a block is accepted: a block runs after the synchronisation.
// A host whose `setSignals` returns nothing accepted them all.
const isSignalAccepted = (host: StudioScriptHost, signal: string): boolean => {
  if (!host.setSignals) return true;
  const accepted = acceptedSignalsByHost.get(host);
  if (accepted?.has(signal)) return true;
  const warned = warnedRefusedSignals.get(host) ?? new Set<string>();
  warnedRefusedSignals.set(host, warned);
  if (!warned.has(signal)) {
    warned.add(signal);
    console.warn(`[studio] the block of a plugin emitting "${signal}" emits nothing: the scripts refused this signal`);
  }
  return false;
};

/** The id a script of a plugin is installed under: the plugin id prefixes it, a script name is unique in its plugin. */
export const studioPluginScriptId = (pluginId: string, scriptName: string): string => `${pluginId}/${scriptName}`;

const installedByHost = new WeakMap<StudioScriptHost, Map<string, number | undefined>>();

/**
 * Makes the scripts of a host the ones of `plugins`: installs the scripts that are new or whose plugin version changed,
 * and uninstalls the ones of a plugin that is gone, disabled or no longer has the script. Before that, gives the host the plugins
 * (`setPlugins`) and the signals of their blocks (`setSignals`), so their scripts may listen to them. A script the host refused is
 * left out and tried again at the next synchronisation. The scripts the host got from elsewhere are not touched.
 */
export const syncStudioPluginsToScripts = (host: StudioScriptHost, plugins: readonly StudioPlugin[]): StudioPluginSyncReport => {
  const installed = installedByHost.get(host) ?? new Map<string, number | undefined>();
  installedByHost.set(host, installed);
  const report: StudioPluginSyncReport = { installed: [], removed: [], refused: [] };
  const wanted = new Set<string>();
  // before the scripts: a script of a plugin may listen to the signal of a block, of its plugin or of another one
  host.setPlugins?.(plugins);
  if (host.setSignals) {
    const signals = studioPluginBlockSignals(plugins);
    const accepted = host.setSignals(signals);
    acceptedSignalsByHost.set(host, new Set(Array.isArray(accepted) ? accepted : Object.keys(signals)));
  }

  for (const plugin of plugins) {
    for (const script of plugin.scripts ?? []) {
      const id = studioPluginScriptId(plugin.pluginId, script.name);
      wanted.add(id);
      if (installed.has(id) && installed.get(id) === plugin.version) continue;
      if (host.install({ id, version: plugin.version, tree: script.tree }) === false) {
        report.refused.push(id);
        continue;
      }
      installed.set(id, plugin.version);
      report.installed.push(id);
    }
  }

  for (const id of [...installed.keys()]) {
    if (wanted.has(id)) continue;
    host.uninstall(id);
    installed.delete(id);
    report.removed.push(id);
  }
  return report;
};
