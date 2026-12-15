import { show_cinematic, playCinematicSequence } from './show-cinematic';
import type {
  BlockType,
  BlockParamsMap,
  BlockInstance,
  AnyBlockInstance,
  GameExecutionContext,
  RuntimeBlockExecutorRegistry
} from '../types';
import {
  isLocalhost,
  logBlockExecution,
  logBlockSequenceStart,
  logBlockSequenceEnd,
  formatBlockName
} from './utils';
import { notifyBlockExecution } from './observer';

/**
 * The depth of the blocks an executor runs itself (the answers of `show_choices`, a branch of `conditional_branch`,
 * a Common Event): the depth of that executor's block, plus one. Kept on the context, which those executors pass on.
 */
const CHILD_DEPTH = Symbol.for('rpgjs.studio.childBlockDepth');
type WithChildDepth = { [CHILD_DEPTH]?: number };

/**
 * Thrown by a block to end the event it runs in: the blocks after it, in every enclosing branch, do not run. The runner
 * of the event (`executeBlocksRecursively` of `@rpgjs/studio/runtime`, the block execution service) catches it, and the
 * event ends normally. A game over ends the event so, since the hero left the game.
 */
export class EventEnded extends Error {
  constructor(reason = 'event ended') {
    super(reason);
    this.name = 'EventEnded';
  }
}

/** Whether an error is the end of the event (`EventEnded`), not a failure. */
export const isEventEnded = (error: unknown): error is EventEnded => error instanceof EventEnded;

/**
 * Block types that handle their own children execution
 * These blocks should not have their children executed automatically
 */
const BLOCKS_WITH_SELF_MANAGED_CHILDREN = new Set<BlockType>([
  'conditional_branch',
  'show_choices',
  'query_area',
  // the battle blocks run the branch of their outcome (`choiceChildren`)
  'start_battle',
  'start_turn_battle',
  'start_tactical_battle'
]);

/**
 * Executes a single block with the given context and parameters
 * 
 * This function looks up the executor for the given block type and executes it
 * with the provided context and parameters. If no executor is found, a warning
 * is logged and execution continues.
 *
 * Each step is told to the observers of `observeBlockExecution`: `start`, then `end` or `error`, or `missing`
 * when no executor exists for the type.
 * 
 * @typeParam T - The block type
 * @param blockType - The type of block to execute
 * @param context - The execution context
 * @param params - Block parameters
 * @param executors - Registry of block executors
 * @param block - Optional full block object (used for accessing children)
 * @param depth - Current nesting depth for logging
 * 
 * @example
 * ```typescript
 * // Execute a show_text block
 * await executeBlock('show_text', gameContext, {
 *   text: 'Hello!',
 *   position: 'bottom'
 * }, executors);
 * ```
 */
export async function executeBlock<T extends BlockType>(
  blockType: T,
  context: GameExecutionContext,
  params: BlockParamsMap[T],
  executors: RuntimeBlockExecutorRegistry,
  block?: BlockInstance<T>,
  depth: number = 0
): Promise<void> {
  const executor = executors[blockType];
  // Merge children from block into params if block is provided
  const finalParams = (block?.children
    ? { ...params, children: block.children }
    : params) as Record<string, unknown>;
  const record = { blockType, blockId: block?.id, params: finalParams, context, depth };

  if (!executor) {
    console.warn(`No executor found for block type: ${blockType}`);
    notifyBlockExecution({ ...record, phase: 'missing' });
    return;
  }

  const startTime = isLocalhost() 
    ? (typeof performance !== 'undefined' ? performance.now() : Date.now()) 
    : undefined;

  notifyBlockExecution({ ...record, phase: 'start' });
  const depthHolder = context as GameExecutionContext & WithChildDepth;
  const parentDepth = depthHolder[CHILD_DEPTH];
  depthHolder[CHILD_DEPTH] = depth + 1;
  try {
    try {
      await executor(context, finalParams);
    } finally {
      depthHolder[CHILD_DEPTH] = parentDepth;
    }
    notifyBlockExecution({ ...record, phase: 'end' });

    // Log execution after successful completion
    if (startTime !== undefined) {
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const duration = now - startTime;
      logBlockExecution(blockType, block?.id, finalParams as Record<string, unknown>, depth, duration);
    }
  } catch (error) {
    notifyBlockExecution({ ...record, phase: 'error', error });
    // Log error in development
    if (isLocalhost() && !isEventEnded(error)) {
      console.error(
        `%c❌ Error executing block ${formatBlockName(blockType)} [${block?.id || 'unknown'}]`,
        'color: #F44336; font-weight: bold; font-size: 13px;',
        error
      );
    }
    throw error;
  }
}

/**
 * Gets executors from context with error handling
 * 
 * @param context - The execution context
 * @returns The executors registry
 * @throws Error if executors are not available in context
 */
export function getExecutorsFromContext(context: GameExecutionContext): RuntimeBlockExecutorRegistry {
  if (!context.executors) {
    throw new Error('Executors not available in execution context. Make sure to set context.executors when creating the context.');
  }
  return context.executors;
}

/**
 * Executes a sequence of blocks recursively, including their children
 * 
 * This function executes blocks in sequence and recursively processes any child blocks
 * that may be attached to them. It handles nested block structures including blocks
 * with children arrays and choice-specific children for show_choices blocks.
 * 
 * @param blocks - Array of blocks to execute
 * @param context - The execution context
 * @param executors - Registry of block executors
 * @param depth - Nesting depth for logging and observers. Left out: 0 for a workflow, or one more than the block whose executor calls it.
 * 
 * @example
 * ```typescript
 * const blocks: AnyBlockInstance[] = [
 *   {
 *     id: '1',
 *     type: 'show_text',
 *     data: { text: 'Hello!' }
 *   },
 *   {
 *     id: '2',
 *     type: 'wait',
 *     data: { duration: 2 }
 *   }
 * ];
 * await executeBlocksRecursively(blocks, gameContext, executors);
 * ```
 */
export async function executeBlocksRecursively(
  blocks: AnyBlockInstance[],
  context: GameExecutionContext,
  executors: RuntimeBlockExecutorRegistry,
  // blocks run by an executor (the answers of show_choices…) are one level below its block
  depth: number = (context as GameExecutionContext & WithChildDepth)[CHILD_DEPTH] ?? 0
): Promise<void> {
  if (!Array.isArray(blocks) || blocks.length === 0) {
    return;
  }

  // Log sequence start (only at root level)
  const isRootLevel = depth === 0;
  const startTime = isRootLevel && isLocalhost() 
    ? (typeof performance !== 'undefined' ? performance.now() : Date.now())
    : undefined;
  
  if (isRootLevel) {
    logBlockSequenceStart(blocks.length);
  }

  for (let index = 0; index < blocks.length; index++) {
    const block = blocks[index];
    if (!block || !block.type) {
      continue;
    }

    try {
      // Only batch adjacent standard cinematic blocks without children. Custom
      // executors and control-flow boundaries keep their existing semantics.
      if (block.type === 'show_cinematic' && !block.children?.length && executors['show_cinematic'] === (show_cinematic as unknown)) {
        const batch = [block];
        while (blocks[index + 1]?.type === 'show_cinematic' && !blocks[index + 1]?.children?.length) {
          batch.push(blocks[++index]);
        }
        const records = batch.map((cinematic) => ({
          blockType: cinematic.type, blockId: cinematic.id, params: cinematic.data as Record<string, unknown>, context, depth,
        }));
        // the videos of adjacent cinematic blocks play as one sequence: each block is told as it would run alone
        for (const record of records) notifyBlockExecution({ ...record, phase: 'start' });
        try {
          await playCinematicSequence(context, batch.map((cinematic) => cinematic.data as BlockParamsMap['show_cinematic']));
        } catch (error) {
          // one sequence failed: every block of it, each told as started, is told as failed
          records.forEach((record, i) => notifyBlockExecution({ ...record, phase: 'error', error }, { sameError: i > 0 }));
          throw error;
        }
        for (const record of records) notifyBlockExecution({ ...record, phase: 'end' });
        continue;
      }
      // Execute the block itself, passing the full block so children are available in params
      await executeBlock(
        block.type,
        context,
        block.data,
        executors,
        block,
        depth
      );

      // Execute children blocks recursively only if the block doesn't manage its own children
      // Blocks like conditional_branch and show_choices handle their children internally
      if (
        !BLOCKS_WITH_SELF_MANAGED_CHILDREN.has(block.type) &&
        Array.isArray(block.children) &&
        block.children.length > 0
      ) {
        await executeBlocksRecursively(block.children, context, executors, depth + 1);
      }
    } catch (error) {
      if (isLocalhost() && !isEventEnded(error)) {
        console.error(
          `%c❌ Error executing block ${formatBlockName(block.type)} [${block.id || 'unknown'}]`,
          'color: #F44336; font-weight: bold; font-size: 13px;',
          error
        );
      }
      throw error;
    }
  }

  // Log sequence end (only at root level)
  if (isRootLevel && startTime !== undefined) {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const totalDuration = now - startTime;
    logBlockSequenceEnd(blocks.length, totalDuration);
  }
}
