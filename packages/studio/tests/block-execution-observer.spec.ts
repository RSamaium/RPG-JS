import { afterEach, describe, expect, test, vi } from 'vitest';
import { executeBlocksRecursively } from '../runtime/blocks/executors/execution';
import { show_choices } from '../runtime/blocks/executors/show-choices';
import { observeBlockExecution, type BlockExecutionRecord } from '../runtime/blocks/executors/observer';
import { observeBlockExecution as observeFromServer } from '../src';
import { observeBlockExecution as observeFromRuntime, executeBlocksRecursively as publicExecuteBlocks } from '../runtime';
import { show_cinematic } from '../runtime/blocks/executors/show-cinematic';

// Issue #540: a tool around a Studio game (the journal of a test play) needs to know which blocks run and which fail.

const stops: Array<() => void> = [];
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  vi.restoreAllMocks();
});

function record() {
  const records: BlockExecutionRecord[] = [];
  stops.push(observeBlockExecution((entry) => records.push(entry)));
  const steps = () => records.map((entry) => `${entry.phase}:${entry.blockType}${entry.blockId ? `#${entry.blockId}` : ''}`);
  return { records, steps };
}

function contextWith(executors: Record<string, unknown>, player: Record<string, unknown> = {}) {
  const variables = new Map<string, unknown>();
  const context: any = {
    player: { id: 'hero', ...player },
    event: { id: 'elder' },
    executors,
    setVariable: (key: string, value: unknown) => variables.set(key, value),
    getVariable: (key: string) => variables.get(key),
  };
  return context;
}

describe('observeBlockExecution', () => {
  test('tells the start and the end of each block, in order, with its params, context and depth', async () => {
    const { records, steps } = record();
    const executors = { set_switch: vi.fn(async () => {}), wait: vi.fn(async () => {}) };
    const context = contextWith(executors);

    await executeBlocksRecursively([
      { id: 'a', type: 'set_switch', data: { switchId: 'door', value: true }, children: [{ id: 'b', type: 'wait', data: { duration: 0 } }] },
    ] as any, context, executors as any);

    expect(steps()).toEqual(['start:set_switch#a', 'end:set_switch#a', 'start:wait#b', 'end:wait#b']);
    expect(records[0]).toMatchObject({ params: { switchId: 'door', value: true }, context, depth: 0 });
    expect(records[2].depth).toBe(1);
  });

  test('tells a block with no executor as missing, and goes on with the workflow', async () => {
    const { steps } = record();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const executors = { wait: vi.fn(async () => {}) };

    await executeBlocksRecursively([
      { id: 'a', type: 'removed_block', data: {} },
      { id: 'b', type: 'wait', data: { duration: 0 } },
    ] as any, contextWith(executors), executors as any);

    expect(steps()).toEqual(['missing:removed_block#a', 'start:wait#b', 'end:wait#b']);
  });

  test('tells an error once, by the block that threw it, and the workflow still fails with it', async () => {
    const { records, steps } = record();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const failure = new Error('item "potion" is not in the database');
    const executors = {
      show_choices,
      change_item: vi.fn(async () => { throw failure; }),
      wait: vi.fn(async () => {}),
    };
    const context = contextWith(executors, { showChoices: vi.fn(async () => ({ text: 'Yes', value: 0 })) });

    await expect(executeBlocksRecursively([
      {
        id: 'ask', type: 'show_choices',
        data: { question: 'Take it?', choices: [{ text: 'Yes' }, { text: 'No' }], choiceChildren: [[{ id: 'give', type: 'change_item', data: { itemId: 'potion' } }], []] },
      },
      { id: 'after', type: 'wait', data: { duration: 0 } },
    ] as any, context, executors as any)).rejects.toBe(failure);

    expect(steps()).toEqual(['start:show_choices#ask', 'start:change_item#give', 'error:change_item#give']);
    expect(records.find((entry) => entry.phase === 'error')?.error).toBe(failure);
    expect(executors.wait).not.toHaveBeenCalled();
  });

  test('counts the blocks a block runs itself (the answers of show_choices) one level below it', async () => {
    const { records } = record();
    const executors = { show_choices, wait: vi.fn(async () => {}) };
    const context = contextWith(executors, { showChoices: vi.fn(async () => ({ text: 'Yes', value: 0 })) });

    await executeBlocksRecursively([
      { id: 'ask', type: 'show_choices', data: { question: 'Go?', choices: [{ text: 'Yes' }, { text: 'No' }], choiceChildren: [[{ id: 'yes', type: 'wait', data: { duration: 0 } }], []] } },
      { id: 'after', type: 'wait', data: { duration: 0 } },
    ] as any, context, executors as any);

    const depthOf = (id: string) => records.find((entry) => entry.blockId === id && entry.phase === 'start')?.depth;
    expect([depthOf('ask'), depthOf('yes'), depthOf('after')]).toEqual([0, 1, 0]);
  });

  test('gives what a block wrote in the context at its end: the choice of show_choices', async () => {
    const { records } = record();
    const executors = { show_choices };
    const context = contextWith(executors, { showChoices: vi.fn(async () => ({ text: 'No', value: 1 })) });

    await executeBlocksRecursively([
      { id: 'ask', type: 'show_choices', data: { question: 'Take it?', choices: [{ text: 'Yes' }, { text: 'No' }] } },
    ] as any, context, executors as any);

    const end = records.find((entry) => entry.phase === 'end')!;
    expect(end.context.getVariable?.('lastChoice')).toEqual({ text: 'No', value: 1 });
  });

  test('an observer that throws does not stop the game, and the others are still told', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    stops.push(observeBlockExecution(() => { throw new Error('journal is full'); }));
    const { steps } = record();
    const executors = { wait: vi.fn(async () => {}) };

    await executeBlocksRecursively([{ id: 'a', type: 'wait', data: { duration: 0 } }] as any, contextWith(executors), executors as any);

    expect(steps()).toEqual(['start:wait#a', 'end:wait#a']);
    expect(warn).toHaveBeenCalled();
  });

  test('stops observing, and is the same registry from @rpgjs/studio/server and the runtime', async () => {
    const fromServer: string[] = [];
    const stop = observeFromServer(({ phase, blockType }) => fromServer.push(`${phase}:${blockType}`));
    const executors = { wait: vi.fn(async () => {}) };

    await executeBlocksRecursively([{ type: 'wait', data: { duration: 0 } }] as any, contextWith(executors), executors as any);
    stop();
    await executeBlocksRecursively([{ type: 'wait', data: { duration: 0 } }] as any, contextWith(executors), executors as any);

    expect(fromServer).toEqual(['start:wait', 'end:wait']);
  });

  test('is exported by @rpgjs/studio/runtime too', () => {
    expect(observeFromRuntime).toBe(observeBlockExecution);
  });

  test('the blocks a custom executor runs with the public executeBlocksRecursively are one level below it', async () => {
    const { records } = record();
    const executors: Record<string, unknown> = {
      wait: vi.fn(async () => {}),
      my_branch: vi.fn(async (context: any, params: any) => {
        await publicExecuteBlocks(params.children, context, context.executors);
      }),
    };
    const context = contextWith(executors);

    await executeBlocksRecursively([
      { id: 'branch', type: 'my_branch', data: { children: [{ id: 'inner', type: 'wait', data: { duration: 0 } }] } },
    ] as any, context, executors as any);

    const depthOf = (id: string) => records.find((entry) => entry.blockId === id && entry.phase === 'start')?.depth;
    expect([depthOf('branch'), depthOf('inner')]).toEqual([0, 1]);
  });

  test('a sequence of cinematic blocks that fails tells each of its blocks as failed', async () => {
    const { steps } = record();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const failure = new Error('video missing');
    const executors = { show_cinematic };
    const context = contextWith(executors, { gui: () => ({ open: async () => { throw failure; } }) });

    await expect(executeBlocksRecursively([
      { id: 'intro', type: 'show_cinematic', data: { video: 'a' } },
      { id: 'outro', type: 'show_cinematic', data: { video: 'b' } },
    ] as any, context, executors as any)).rejects.toBe(failure);

    expect(steps()).toEqual([
      'start:show_cinematic#intro', 'start:show_cinematic#outro',
      'error:show_cinematic#intro', 'error:show_cinematic#outro',
    ]);
  });

  test('the same error thrown in another run is told again', async () => {
    const { steps } = record();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const failure = new Error('shared failure');
    const executors = { change_item: vi.fn(async () => { throw failure; }) };
    const blocks = [{ id: 'give', type: 'change_item', data: { itemId: 'potion' } }] as any;

    await expect(executeBlocksRecursively(blocks, contextWith(executors), executors as any)).rejects.toBe(failure);
    await expect(executeBlocksRecursively(blocks, contextWith(executors), executors as any)).rejects.toBe(failure);

    expect(steps().filter((step) => step.startsWith('error'))).toEqual(['error:change_item#give', 'error:change_item#give']);
  });
});

