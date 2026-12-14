import { afterEach, describe, expect, test, vi } from 'vitest';
import { testing, type TestingFixture } from '@rpgjs/testing';
import { createModule, defineModule } from '@rpgjs/common';
import type { RpgPlayer, RpgServer } from '@rpgjs/server';
import { defaultBlocks } from '../runtime/blocks/blocks';
import { defaultExecutors, executeBlocksRecursively, isDefeatHandledByBattleBlock } from '../runtime/blocks/executors';
import { EventEnded } from '../runtime/blocks/executors/execution';
import { BATTLE_BRANCHES, BATTLE_OUTCOME_VALUES, runBattleHook, schemaStartBattle, start_battle } from '../runtime/blocks/executors/start-battle';
import { schemaStartTurnBattle, start_turn_battle } from '../runtime/blocks/executors/start-turn-battle';
import { schemaStartTacticalBattle, start_tactical_battle } from '../runtime/blocks/executors/start-tactical-battle';

type Observer = { next?: (value: unknown) => void; error?: (error: unknown) => void; complete?: () => void };
/** What `callHooks` returns: an observable the block subscribes to. */
const observable = (run: (observer: Required<Observer>) => void) => ({
  subscribe: (observer: Observer) => run({ next: () => {}, error: () => {}, complete: () => {}, ...observer }),
});

/** A player whose battle hook answers with the results of the modules that implement it, as `callHooks` does. */
const playerAnswering = (...results: unknown[]) => {
  const variables = new Map<string, unknown>();
  const callHooks = vi.fn(() => observable((subscriber) => {
    subscriber.next(results);
    subscriber.complete();
  }));
  return {
    player: { hooks: { callHooks }, setVariable: (id: string, value: unknown) => variables.set(id, value) },
    callHooks,
    variables,
  };
};

describe('battle blocks', () => {
  test('are registered with their executors, and offer the outcome variable', () => {
    expect(defaultBlocks.find((block) => block.type === 'start_battle')).toBe(schemaStartBattle);
    expect(defaultBlocks.find((block) => block.type === 'start_turn_battle')).toBe(schemaStartTurnBattle);
    expect(defaultBlocks.find((block) => block.type === 'start_tactical_battle')).toBe(schemaStartTacticalBattle);
    expect(defaultExecutors.start_battle).toBe(start_battle);
    expect(defaultExecutors.start_turn_battle).toBe(start_turn_battle);
    expect(defaultExecutors.start_tactical_battle).toBe(start_tactical_battle);
    for (const schema of [schemaStartBattle, schemaStartTurnBattle, schemaStartTacticalBattle]) {
      expect(schema.schema.required).toEqual(['troopId']);
      expect(schema.schema.properties.outcomeVariableId.$ref).toBe('#/functions/variable');
    }
  });

  test('each block calls its own hook of the battle systems with the troop', async () => {
    for (const [executor, hook] of [[start_battle, 'start'], [start_turn_battle, 'startTurnBased'], [start_tactical_battle, 'startTactical']] as const) {
      const { player, callHooks } = playerAnswering();
      await executor({ player } as any, { troopId: 'slimes' });
      expect(callHooks).toHaveBeenCalledWith(`server-studioBattle-${hook}`, player, 'slimes');
    }
  });

  test('writes 1 on victory, 2 on defeat and 3 on escape to the outcome variable', async () => {
    for (const [outcome, value] of [['victory', 1], ['defeat', 2], ['escape', 3]] as const) {
      const { player, variables } = playerAnswering({ outcome, exp: 10, gold: 5 });
      await start_turn_battle({ player } as any, { troopId: 'slimes', outcomeVariableId: 'v1' });
      expect(variables.get('v1')).toBe(value);
    }
  });

  test('counts a tactical battle the player left before its end as an escape', async () => {
    const { player, variables } = playerAnswering({ outcome: 'abandon', rounds: 2 });
    await start_tactical_battle({ player } as any, { troopId: 'slimes', outcomeVariableId: 'v1' });
    expect(variables.get('v1')).toBe(BATTLE_OUTCOME_VALUES.escape);
  });

  test('takes the outcome of the system that played the troop, the others answer nothing', async () => {
    const { player } = playerAnswering(undefined, { outcome: 'defeat' }, undefined);
    expect(await runBattleHook({ player }, 'start', 'slimes')).toBe('defeat');
  });

  test('writes through the context when it holds the variables, as the Set Variable block does', async () => {
    const { player, variables } = playerAnswering({ outcome: 'victory' });
    const setVariable = vi.fn();
    await start_battle({ player, setVariable } as any, { troopId: 'slimes', outcomeVariableId: 'v1' });
    expect(setVariable).toHaveBeenCalledWith('v1', 1);
    expect(variables.has('v1')).toBe(false);
  });

  test('changes no variable without outcomeVariableId, or when no system tells how the battle ended', async () => {
    const without = playerAnswering({ outcome: 'victory' });
    await start_battle({ player: without.player } as any, { troopId: 'slimes' });
    expect(without.variables.size).toBe(0);

    const silent = playerAnswering(undefined, undefined);
    await start_battle({ player: silent.player } as any, { troopId: 'slimes', outcomeVariableId: 'v1' });
    expect(silent.variables.size).toBe(0);
  });

  test('does nothing without a troop', async () => {
    const { player, callHooks } = playerAnswering({ outcome: 'victory' });
    await start_battle({ player } as any, { troopId: '', outcomeVariableId: 'v1' });
    expect(callHooks).not.toHaveBeenCalled();
  });

  test('fails when the battle system fails, as before', async () => {
    const error = new Error('battle crashed');
    const player = { hooks: { callHooks: () => observable((subscriber) => subscriber.error(error)) } };
    await expect(start_battle({ player } as any, { troopId: 'slimes', outcomeVariableId: 'v1' })).rejects.toBe(error);
  });
});

describe('battle blocks with the hooks of a real game', () => {
  let fixture: TestingFixture | undefined;
  afterEach(async () => {
    await fixture?.clear();
    fixture = undefined;
  });

  test('read the outcome a battle module returns, while another module that does not play the troop returns nothing', async () => {
    const played: string[] = [];
    const turnBased = defineModule<RpgServer>({
      maps: [{ id: 'battle-map', file: '' }],
      player: {
        async onConnected(player: RpgPlayer) {
          await player.changeMap('battle-map', { x: 100, y: 100 });
        },
      },
      studioBattle: {
        async start(_player: RpgPlayer, troop: string) {
          played.push(troop);
          return { outcome: 'victory', exp: 10, gold: 5 };
        },
      },
    } as RpgServer);
    // A second battle system that does not play this troop
    const tactical = defineModule<RpgServer>({
      studioBattle: {
        async start() {
          return undefined;
        },
      },
    } as RpgServer);
    fixture = await testing(createModule('BattleBlocks', [{ server: turnBased }, { server: tactical }]));
    const client = await fixture.createClient();
    const player = await client.waitForMapChange('battle-map');

    await start_battle({ player } as any, { troopId: 'boss', outcomeVariableId: 'boss_result' });

    expect(played).toEqual(['boss']);
    expect(player.getVariable('boss_result')).toBe(1);
  });
});

describe('a defeat at 0 HP in a real game', () => {
  let fixture: TestingFixture | undefined;
  afterEach(async () => {
    await fixture?.clear();
    fixture = undefined;
  });

  test('onDead sees the defeat handled while a battle block with a defeat branch plays, and not once it is over', async () => {
    const handled: boolean[] = [];
    const game = defineModule<RpgServer>({
      maps: [{ id: 'battle-map', file: '' }],
      player: {
        async onConnected(player: RpgPlayer) {
          await player.changeMap('battle-map', { x: 100, y: 100 });
        },
        onDead(player: RpgPlayer) {
          handled.push(isDefeatHandledByBattleBlock(player));
        },
      },
      studioBattle: {
        async start(player: RpgPlayer) {
          player.hp = 0;
          return { outcome: 'defeat' };
        },
      },
    } as RpgServer);
    fixture = await testing(createModule('BattleDefeat', [{ server: game }]));
    const client = await fixture.createClient();
    const player = await client.waitForMapChange('battle-map');
    const ran: string[] = [];
    const executors = { ...defaultExecutors, mark: () => { ran.push('lost'); } } as any;

    await executeBlocksRecursively(
      [{ id: 'b', type: 'start_battle', data: { troopId: 'boss', choiceChildren: [[], [{ id: 'l', type: 'mark', data: {} }], []] } }] as any,
      { player, executors } as any,
      executors,
    );
    expect(ran).toEqual(['lost']);

    player.hp = player.param.maxHp ?? 100;
    player.hp = 0;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(handled).toEqual([true, false]);
  });
});

// Issue #535: a battle block holds what runs on a victory, a defeat and an escape, as Show Choices holds its answers.
describe('branches of the battle blocks', () => {
  const branches = () => [
    [{ id: 'won', type: 'mark', data: { branch: 'victory' } }],
    [{ id: 'lost', type: 'mark', data: { branch: 'defeat' } }],
    [{ id: 'fled', type: 'mark', data: { branch: 'escape' } }],
  ];
  /** A context whose `mark` block records the branch it runs in. */
  const contextFor = (player: Record<string, unknown>) => {
    const ran: string[] = [];
    return { ran, context: { player, executors: { mark: (_context: unknown, params: { branch: string }) => { ran.push(params.branch); } } } as any };
  };

  test('declare the branches of the outcome', () => {
    expect(BATTLE_BRANCHES).toEqual(['victory', 'defeat', 'escape']);
    for (const schema of [schemaStartBattle, schemaStartTurnBattle, schemaStartTacticalBattle]) {
      expect(schema.canHaveChildren).toBe(true);
      expect(schema.outputs).toEqual(['victory', 'defeat', 'escape']);
    }
  });

  test('each battle block runs the branch of its outcome only, after writing the variable', async () => {
    for (const executor of [start_battle, start_turn_battle, start_tactical_battle]) {
      for (const outcome of ['victory', 'defeat', 'escape'] as const) {
        const { player, variables } = playerAnswering({ outcome });
        const { ran, context } = contextFor(player);
        await executor(context, { troopId: 'slimes', outcomeVariableId: 'v1', choiceChildren: branches() } as any);
        expect(ran).toEqual([outcome]);
        expect(variables.get('v1')).toBe(BATTLE_OUTCOME_VALUES[outcome]);
      }
    }
  });

  test('run their branches themselves: children a block holds besides them do not run after the battle', async () => {
    for (const type of ['start_battle', 'start_turn_battle', 'start_tactical_battle']) {
      const { player } = playerAnswering({ outcome: 'victory' });
      const { ran, context } = contextFor(player);
      const executors = { ...context.executors, start_battle, start_turn_battle, start_tactical_battle };
      await executeBlocksRecursively(
        [{ id: 'battle', type, data: { troopId: 'slimes', choiceChildren: branches() }, children: [{ id: 'c', type: 'mark', data: { branch: 'children' } }] }] as any,
        { ...context, executors },
        executors,
      );
      expect(ran).toEqual(['victory']);
    }
  });

  test('runs the escape branch when the player left a tactical battle (abandon)', async () => {
    const { player } = playerAnswering({ outcome: 'abandon' });
    const { ran, context } = contextFor(player);
    await start_tactical_battle(context, { troopId: 'arena', choiceChildren: branches() } as any);
    expect(ran).toEqual(['escape']);
  });

  test('ends the game on a defeat with an empty branch and no outcome variable, through onDead of the game', async () => {
    const runHook = vi.fn(async () => undefined);
    const callGameover = vi.fn(async () => null);
    const { player } = playerAnswering({ outcome: 'defeat' });
    const { context } = contextFor({ ...player, runHook, callGameover });
    await expect(start_battle(context, { troopId: 'slimes', choiceChildren: [[], [], []] } as any)).rejects.toBeInstanceOf(EventEnded);
    // the game over of the game (the Studio one asks Title or Load), not a bare game over screen
    expect(runHook).toHaveBeenCalledWith('onDead');
    expect(callGameover).not.toHaveBeenCalled();
  });

  test('a game over after a defeat ends the event: the blocks after the battle do not run', async () => {
    for (const extra of [{ runHook: vi.fn(async () => undefined) }, { hp: 0 }]) {
      const { player } = playerAnswering({ outcome: 'defeat' });
      const { ran, context } = contextFor({ ...player, ...extra });
      const blocks = [
        { id: 'battle', type: 'start_battle', data: { troopId: 'slimes' } },
        { id: 'after', type: 'mark', data: { branch: 'after' } },
      ];
      context.executors.start_battle = start_battle;
      // a battle in a branch: the enclosing blocks stop too
      await executeBlocksRecursively(
        [{ id: 'if', type: 'nest', data: {}, children: blocks }, { id: 'end', type: 'mark', data: { branch: 'end' } }] as any,
        context,
        { ...context.executors, nest: () => {} },
      );
      expect(ran).toEqual([]);
    }
  });

  test('a battle block with a defeat branch or an outcome variable keeps the hero out of onDead during the battle', async () => {
    const seen: boolean[] = [];
    for (const params of [{ choiceChildren: branches() }, { outcomeVariableId: 'v1' }, {}, { choiceChildren: [[], [], []] }]) {
      const player: any = {
        hooks: {
          callHooks: () => observable((subscriber) => {
            seen.push(isDefeatHandledByBattleBlock(player));
            subscriber.next([{ outcome: 'victory' }]);
            subscriber.complete();
          }),
        },
        setVariable: () => {},
      };
      const { context } = contextFor(player);
      await start_battle(context, { troopId: 'slimes', ...params } as any);
      expect(isDefeatHandledByBattleBlock(player)).toBe(false);
    }
    expect(seen).toEqual([true, true, false, false]);
  });

  test('no game over with a defeat branch, an outcome variable, another outcome, or a player already dead', async () => {
    const callGameover = vi.fn(async () => null);
    const cases: Array<[unknown, Record<string, unknown>, Record<string, unknown>]> = [
      [{ outcome: 'defeat' }, { choiceChildren: branches() }, {}],
      [{ outcome: 'defeat' }, { outcomeVariableId: 'v1' }, {}],
      [{ outcome: 'victory' }, {}, {}],
      [{ outcome: 'escape' }, {}, {}],
    ];
    for (const [result, params, extra] of cases) {
      const { player } = playerAnswering(result);
      const { context } = contextFor({ ...player, ...extra, callGameover });
      await start_battle(context, { troopId: 'slimes', ...params } as any);
    }
    expect(callGameover).not.toHaveBeenCalled();
  });

  test('a hero already at 0 HP got onDead from the battle: no second game over, the event ends', async () => {
    const runHook = vi.fn(async () => undefined);
    const { player } = playerAnswering({ outcome: 'defeat' });
    const { context } = contextFor({ ...player, hp: 0, runHook });
    await expect(start_battle(context, { troopId: 'slimes' } as any)).rejects.toBeInstanceOf(EventEnded);
    expect(runHook).not.toHaveBeenCalled();
  });

  test('runs nothing when no battle system told the outcome', async () => {
    const callGameover = vi.fn(async () => null);
    const { player } = playerAnswering();
    const { ran, context } = contextFor({ ...player, callGameover });
    await start_battle(context, { troopId: 'slimes', choiceChildren: branches() } as any);
    expect(ran).toEqual([]);
    expect(callGameover).not.toHaveBeenCalled();
  });
});

// Issues #536 and #537: a battle block may set the background and the music of its battle.
describe('scenery of the battle blocks', () => {
  test('start_battle and start_turn_battle have a background and a music, start_tactical_battle only a music', () => {
    for (const schema of [schemaStartBattle, schemaStartTurnBattle]) {
      expect(schema.schema.properties).toHaveProperty('background');
      expect(schema.schema.properties).toHaveProperty('bgm');
      expect(schema.schema.properties.background.format.type).toBe('battle-background');
      expect(schema.schema.properties.bgm.format.type).toBe('bgm');
    }
    expect(schemaStartTacticalBattle.schema.properties).toHaveProperty('bgm');
    expect(schemaStartTacticalBattle.schema.properties).not.toHaveProperty('background');
    for (const schema of [schemaStartBattle, schemaStartTurnBattle, schemaStartTacticalBattle]) expect(schema.schema.required).toEqual(['troopId']);
  });

  test('the hook receives the scenery after the troop when the block sets it', async () => {
    for (const [executor, hook] of [[start_battle, 'start'], [start_turn_battle, 'startTurnBased']] as const) {
      const { player, callHooks } = playerAnswering();
      await executor({ player } as any, { troopId: 'boss', background: 'desert', bgm: 'boss-theme' } as any);
      expect(callHooks).toHaveBeenCalledWith(`server-studioBattle-${hook}`, player, 'boss', { background: 'desert', bgm: 'boss-theme' });
    }
    const { player, callHooks } = playerAnswering();
    await start_tactical_battle({ player } as any, { troopId: 'arena', bgm: 'boss-theme' } as any);
    expect(callHooks).toHaveBeenCalledWith('server-studioBattle-startTactical', player, 'arena', { bgm: 'boss-theme' });
  });

  test('the hook receives nothing more when the block sets no scenery (an empty value counts as none)', async () => {
    for (const params of [{}, { background: '', bgm: '  ' }]) {
      const { player, callHooks } = playerAnswering();
      await start_battle({ player } as any, { troopId: 'slimes', ...params } as any);
      expect(callHooks).toHaveBeenCalledWith('server-studioBattle-start', player, 'slimes');
      expect(callHooks.mock.calls[0]).toHaveLength(3);
    }
    const { player, callHooks } = playerAnswering();
    await start_battle({ player } as any, { troopId: 'slimes', bgm: 'theme', background: '' } as any);
    expect(callHooks).toHaveBeenCalledWith('server-studioBattle-start', player, 'slimes', { bgm: 'theme' });
  });
});
