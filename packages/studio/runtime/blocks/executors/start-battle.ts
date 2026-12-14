import { excludeTriggers } from '../context-helpers';
import type { BattleOutcome, BlockExecutor, GameExecutionContext, StartBattleParams } from '../types';
import { EventEnded, executeBlocksRecursively, getExecutorsFromContext } from './execution';
import { variableSchema } from '@common/schemas/database';

/** The hooks a battle system of the game implements (`studioBattle: { start, startTurnBased, startTactical }`). */
export type StudioBattleHook = 'start' | 'startTurnBased' | 'startTactical';

/**
 * The value `outcomeVariableId` receives for each outcome. `abandon` (the player left a tactical battle before its end)
 * counts as an escape: the player neither won nor lost.
 */
export const BATTLE_OUTCOME_VALUES: Readonly<Record<BattleOutcome | 'abandon', number>> = {
  victory: 1,
  defeat: 2,
  escape: 3,
  abandon: 3,
};

const OUTCOMES = new Set(Object.keys(BATTLE_OUTCOME_VALUES));

/**
 * The branches of a battle block, in the order of `data.choiceChildren` (the format of the answers of Show Choices): what
 * runs on a victory, a defeat and an escape. `abandon` runs the escape branch.
 */
export const BATTLE_BRANCHES = ['victory', 'defeat', 'escape'] as const;

/** The outcome a battle system answered, from what its hook returned: `{ outcome }` (a battle result) or the outcome itself. */
const outcomeOf = (value: unknown): keyof typeof BATTLE_OUTCOME_VALUES | undefined => {
  const outcome = value && typeof value === 'object' ? (value as { outcome?: unknown }).outcome : value;
  return typeof outcome === 'string' && OUTCOMES.has(outcome) ? (outcome as keyof typeof BATTLE_OUTCOME_VALUES) : undefined;
};

/**
 * The scenery a battle block sets for its battle, given to the hook of the battle system after the troop: a background (a
 * `battle-background` media id) and a music (a music id). A battle system that shows a scenery applies them before the
 * ones of the map, the troop and the project. The tactical battle has no background.
 */
export interface BattleScenery {
  background?: string;
  bgm?: string;
}

/** The scenery a block sets, or `undefined` when it sets none (an empty value counts as none). */
export const sceneryOf = (params: { background?: unknown; bgm?: unknown }): BattleScenery | undefined => {
  const scenery: BattleScenery = {};
  if (typeof params.background === 'string' && params.background.trim()) scenery.background = params.background;
  if (typeof params.bgm === 'string' && params.bgm.trim()) scenery.bgm = params.bgm;
  return Object.keys(scenery).length > 0 ? scenery : undefined;
};

/**
 * Asks the battle systems of the game to play a troop through one of their hooks (`studioBattle: { <name> }` of a game
 * module). The call ends with the battle, so the blocks after it run once it is over.
 *
 * Every module that implements the hook is called; the one that plays the troop returns its result (`{ outcome }`),
 * the others return nothing. A system that returns no outcome leaves it unknown.
 *
 * @returns The outcome of the battle, or `undefined` when no system played it or none told how it ended.
 */
export async function runBattleHook(
  context: { player: unknown },
  name: StudioBattleHook,
  troopId: string | undefined,
  scenery?: BattleScenery
): Promise<keyof typeof BATTLE_OUTCOME_VALUES | undefined> {
  const player = context.player as any;
  if (!troopId || !player?.hooks?.callHooks) return undefined;
  return new Promise((resolve, reject) => {
    let outcome: keyof typeof BATTLE_OUTCOME_VALUES | undefined;
    // the scenery of the block, after the troop, only when the block sets one
    player.hooks.callHooks(`server-studioBattle-${name}`, player, troopId, ...(scenery ? [scenery] : [])).subscribe({
      next: (results: unknown) => {
        for (const result of Array.isArray(results) ? results : [results]) {
          outcome ??= outcomeOf(result);
        }
      },
      error: reject,
      complete: () => resolve(outcome),
    });
  });
}

/** The players in a battle block that handles a defeat itself, with how many such blocks each one is in. */
const defeatHandledBy = new WeakMap<object, number>();

/**
 * Whether a player is in a battle block that handles a defeat itself (a defeat branch, or an outcome variable). The
 * `onDead` of the Studio leaves such a player alone: the death of the battle is the defeat of the block, not a game over.
 */
export function isDefeatHandledByBattleBlock(player: unknown): boolean {
  return !!player && typeof player === 'object' && (defeatHandledBy.get(player) ?? 0) > 0;
}

/** Whether the event says what follows a defeat: a block in the defeat branch, or a variable that receives the outcome. */
const handlesDefeat = (params: StartBattleParams): boolean => {
  const branch = params.choiceChildren?.[BATTLE_BRANCHES.indexOf('defeat')];
  return !!params.outcomeVariableId || (Array.isArray(branch) && branch.length > 0);
};

/**
 * Plays the battle of a block, writes its outcome to `outcomeVariableId` when the block names one, then runs the branch of
 * the outcome (`choiceChildren`, in the order of `BATTLE_BRANCHES`).
 *
 * - A block that handles a defeat (a defeat branch, or an outcome variable) keeps the hero in the game: a hero brought to
 *   0 HP by the battle does not get the game over of `onDead`. The hero stays at the HP the battle left; the branch may
 *   recover them.
 * - Otherwise a defeat ends the game, as the death of the hero does: `onDead` of the game (the game over of the Studio,
 *   with its Title and Load choices) runs, once, and the event ends there: the blocks after the battle do not run.
 * - A victory or an escape with an empty branch goes on with the event.
 * - Nothing runs when no battle system told the outcome.
 */
export async function playBattleBlock(context: GameExecutionContext, name: StudioBattleHook, params: StartBattleParams): Promise<void> {
  const player = context.player as any;
  const handled = handlesDefeat(params);
  const key = player && typeof player === 'object' ? player : undefined;
  if (handled && key) defeatHandledBy.set(key, (defeatHandledBy.get(key) ?? 0) + 1);
  let outcome: Awaited<ReturnType<typeof runBattleHook>>;
  try {
    outcome = await runBattleHook(context, name, params.troopId, sceneryOf(params));
  } finally {
    if (handled && key) {
      const count = (defeatHandledBy.get(key) ?? 1) - 1;
      if (count > 0) defeatHandledBy.set(key, count);
      else defeatHandledBy.delete(key);
    }
  }
  if (!outcome) return;
  if (params.outcomeVariableId) {
    const value = BATTLE_OUTCOME_VALUES[outcome];
    // Written as the Set Variable block does: through the context, else on the player
    if (typeof context.setVariable === 'function') context.setVariable(params.outcomeVariableId, value);
    else player?.setVariable?.(params.outcomeVariableId, value);
  }
  const branch = params.choiceChildren?.[BATTLE_BRANCHES.indexOf(outcome === 'abandon' ? 'escape' : outcome)];
  if (Array.isArray(branch) && branch.length > 0) {
    await executeBlocksRecursively(branch, context, getExecutorsFromContext(context));
    return;
  }
  if (outcome !== 'defeat' || handled) return;
  // A hero at 0 HP already got `onDead` when the battle brought them there; one still standing gets it now.
  const dead = typeof player?.hp === 'number' && player.hp <= 0;
  if (!dead) {
    if (typeof player?.runHook === 'function') await player.runHook('onDead');
    else await player?.callGameover?.({});
  }
  throw new EventEnded('game over after a defeat');
}

/** The music of a battle block: played over the music of the map for the length of the battle. */
const bgmField = {
  type: 'string',
  title: 'Battle Music',
  description: 'Optional. The music of this battle, before the one of the map, the troop and the project',
  format: {
    name: 'media',
    type: 'bgm',
    buttonLabel: 'Select Battle Music',
    useUpload: { accept: 'audio/*' }
  }
} as const;

/** The background of a battle block: the scenery of a battle with a background (not the tactical one). */
const backgroundField = {
  type: 'string',
  title: 'Battle Background',
  description: 'Optional. The background of this battle, before the one of the map, the troop and the project',
  format: {
    name: 'media',
    type: 'battle-background',
    buttonLabel: 'Select Battle Background',
    useUpload: { accept: 'image/*' }
  }
} as const;

/** Schema of a battle block: the troop to fight, and the variable that receives how the battle ended. */
const battleBlockBaseSchema = {
  type: 'object',
  properties: {
    troopId: {
      type: 'string',
      title: 'Troop',
      description: 'Select a troop from the database',
      $ref: '#/functions/troop'
    },
    outcomeVariableId: {
      type: 'string',
      title: 'Outcome Variable',
      description: 'Optional. Receives how the battle ended: 1 victory, 2 defeat, 3 escape. With it, or with blocks in the defeat branch, a defeat does not end the game',
      $ref: '#/functions/variable',
      format: {
        add: {
          schema: variableSchema
        }
      }
    }
  },
  required: ['troopId']
} as const;

/** Schema of `start_battle` and `start_turn_battle`: the troop, the outcome variable, and an optional background and music. */
export const battleBlockSchema = {
  ...battleBlockBaseSchema,
  properties: { ...battleBlockBaseSchema.properties, background: backgroundField, bgm: bgmField }
} as const;

/** Schema of `start_tactical_battle`: fought on the map, it shows no background, only an optional music. */
export const battleMusicBlockSchema = {
  ...battleBlockBaseSchema,
  properties: { ...battleBlockBaseSchema.properties, bgm: bgmField }
} as const;

export const schemaStartBattle = {
  type: 'start_battle',
  label: 'Start Battle',
  description: 'Fight a troop of the database. The battle system the project uses plays it (turn-based, or tactical when the troop has an arena); the event goes on when the battle is over',
  category: 'scene',
  icon: '⚔️',
  requiredCapabilities: ['player'],
  // the branches of the outcome: what runs on a victory, a defeat, an escape (`choiceChildren`)
  outputs: [...BATTLE_BRANCHES],
  canHaveChildren: true,
  contextCondition: excludeTriggers('onInit'),
  schema: battleBlockSchema
} as const;

// The system that plays the troop answers: the hook is called once, and ends when the battle does
export const start_battle: BlockExecutor<'start_battle'> = (context, params) => playBattleBlock(context, 'start', params);
