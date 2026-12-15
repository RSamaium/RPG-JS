/**
 * Binds the hooks of RPGJS to the signals of the game: each binding of the service (`bindings`) listens to its hook and emits its
 * signal. This is a module like any other (`player`, `event`… hooks), so it sees every player and every event without changing
 * any of them. Several bindings may listen to the same hook.
 */
import type { RpgPlayer, RpgServer } from "@rpgjs/server";
import type { HookScope, SignalBinding, SignalEmissions } from "./bindings";
import type { ScriptService } from "./service";

/**
 * The hooks of RPGJS that emit the signals of a `ScriptService`, one per binding. `provideScripts` adds it as a module; use it
 * directly only to build your own provider.
 *
 * @param service - The service that receives the signals, and whose `bindings` say which hooks to listen to.
 * @returns A server module.
 */
export function scriptHooks(service: ScriptService): RpgServer {
  const module: Partial<Record<HookScope, Record<string, (...args: unknown[]) => unknown>>> = {};
  const byHook = new Map<string, SignalBinding[]>();
  // The signals of `background` bindings whose scripts still run, per player (not the ones that `overlap`)
  const running = new Set<string>();
  for (const binding of service.bindings) {
    const id = `${binding.scope}.${binding.hook}`;
    byHook.set(id, [...(byHook.get(id) ?? []), binding]);
  }
  for (const [id, bindings] of byHook) {
    const [scope, hook] = id.split(".") as [HookScope, string];
    if (bindings.some((binding) => binding.reply)) {
      // The game asks before acting and waits for no promise: reply at once, from the listeners that do not wait.
      (module[scope] ??= {})[hook] = (...args: unknown[]) => {
        let reply: string | undefined;
        for (const binding of bindings) {
          if (service.listeners(binding.signal).length === 0) continue;
          const emissions = binding.emit(...args);
          if (emissions && typeof (emissions as Promise<unknown>).then === "function") {
            void (emissions as Promise<SignalEmissions>).then((later) => {
              for (const emission of [later ?? []].flat()) void service.emit(binding.signal, emission.payload, emission.context);
            });
            continue;
          }
          for (const emission of [(emissions as SignalEmissions) ?? []].flat()) {
            const answer = service.emitSync(binding.signal, emission.payload, emission.context);
            reply ??= answer;
          }
        }
        return reply;
      };
      continue;
    }
    (module[scope] ??= {})[hook] = async (...args: unknown[]) => {
      for (const binding of bindings) {
        // `map.tick` runs on every tick: nothing to compute when no script listens
        if (service.listeners(binding.signal).length === 0) continue;
        const emissions = await binding.emit(...args);
        for (const emission of [emissions ?? []].flat()) {
          if (!binding.background) {
            await service.emit(binding.signal, emission.payload, emission.context);
            continue;
          }
          if (binding.overlap) {
            void service.emit(binding.signal, emission.payload, emission.context);
            continue;
          }
          const key = `${binding.signal}\0${emission.context.player.id}`;
          if (running.has(key)) continue;
          running.add(key);
          void service.emit(binding.signal, emission.payload, emission.context).finally(() => running.delete(key));
        }
      }
    };
  }
  // The properties of each player declared by the scripts are on the player from its arrival, before the signals of these hooks
  const players = (module.player ??= {});
  for (const hook of ["onConnected", "onJoinMap"]) {
    const signals = players[hook];
    players[hook] = (player: unknown, ...rest: unknown[]) => {
      service.preparePlayer(player as RpgPlayer);
      return signals?.(player, ...rest);
    };
  }
  return module as unknown as RpgServer;
}
