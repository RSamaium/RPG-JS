import type { GameExecutionContext } from '../types';

/**
 * When a block is told to the observers:
 * - `start`: before its executor runs;
 * - `end`: after its executor resolved;
 * - `error`: its executor threw (the error is thrown again, to the workflow);
 * - `missing`: no executor exists for its type, so it is skipped.
 */
export type BlockExecutionPhase = 'start' | 'end' | 'error' | 'missing';

/** What an observer of `observeBlockExecution` receives for a block. */
export interface BlockExecutionRecord {
  phase: BlockExecutionPhase;
  /** The type of the block, such as `show_text` or a custom block of the game. */
  blockType: string;
  /** The id of the block in its workflow, when the block has one. */
  blockId?: string;
  /** The parameters given to the executor (with `children` for a block that has some). */
  params: Record<string, unknown>;
  /**
   * The execution context: `context.player`, `context.event`, and what the block wrote,
   * such as `context.getVariable('lastChoice')` after a `show_choices`, read at `end`.
   */
  context: GameExecutionContext;
  /**
   * The nesting depth of the block: 0 for the blocks of the workflow, one more for the children of a block
   * and for the blocks a block runs itself (the answer of `show_choices`, a branch, the blocks of a Common Event).
   */
  depth: number;
  /** What the executor threw, for `error`. */
  error?: unknown;
}

export type BlockExecutionObserver = (record: BlockExecutionRecord) => void;

// The runtime is bundled in more than one entry point (server, client, runtime): the observers are shared by all its copies.
const OBSERVERS_KEY = Symbol.for('rpgjs.studio.blockExecutionObservers');
const REPORTED_KEY = Symbol.for('rpgjs.studio.blockExecutionReportedErrors');
type SharedStore = Record<symbol, unknown>;

function observers(): Set<BlockExecutionObserver> {
  const store = globalThis as unknown as SharedStore;
  return (store[OBSERVERS_KEY] ??= new Set<BlockExecutionObserver>()) as Set<BlockExecutionObserver>;
}

function reportedErrors(): WeakSet<object> {
  const store = globalThis as unknown as SharedStore;
  return (store[REPORTED_KEY] ??= new WeakSet<object>()) as WeakSet<object>;
}

/**
 * Observes the blocks the Studio runtime runs, in every workflow that goes through `executeBlock`
 * (events, common events, items, skills, maps).
 *
 * The observer is called synchronously; what it returns is ignored. An observer that throws does not stop the game:
 * the error is caught and warned. An error (an object, such as an `Error`) is told once, by the block that threw it, even when a parent block
 * that runs its own children (`show_choices`, `conditional_branch`) throws it again.
 *
 * @param observer - Called with each step of each block.
 * @returns A function that stops the observation.
 *
 * @example
 * ```ts
 * import { observeBlockExecution } from "@rpgjs/studio/server";
 *
 * const stop = observeBlockExecution(({ phase, blockType, blockId, context, error }) => {
 *   if (phase === "error") journal.add(`${blockType} [${blockId}] failed for ${context.player?.id}: ${String(error)}`);
 *   if (phase === "end" && blockType === "show_choices") journal.add(`chose ${context.getVariable?.("lastChoice")}`);
 * });
 * // later
 * stop();
 * ```
 */
export function observeBlockExecution(observer: BlockExecutionObserver): () => void {
  const set = observers();
  // a function observed twice is told twice, and each stop removes its own registration
  const registration: BlockExecutionObserver = (record) => observer(record);
  set.add(registration);
  return () => {
    set.delete(registration);
  };
}

/**
 * Tells a step of a block to the observers. For `error`, tells an error once: a parent block that throws it again is not told.
 * @internal
 */
export function notifyBlockExecution(record: BlockExecutionRecord): void {
  const set = observers();
  if (set.size === 0) return;
  if (record.phase === 'error' && record.error !== null && typeof record.error === 'object') {
    const reported = reportedErrors();
    if (reported.has(record.error)) return;
    reported.add(record.error);
  }
  for (const observer of [...set]) {
    try {
      observer(record);
    } catch (error) {
      console.warn(`[studio] an observer of block execution threw on ${record.phase} of ${record.blockType}:`, error);
    }
  }
}
