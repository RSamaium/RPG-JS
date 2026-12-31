import { describe, expect, it } from 'vitest';
import { findBlockByType } from '../runtime/blocks/blocks';
import { evaluateConditionalBranch } from '../runtime/blocks/condition-evaluator';

/** The bag of RPGJS holds one entry for each item, whose id and quantity are signals. */
const bag = (...items: Array<[id: string, quantity: number]>) => ({ items: () => items.map(([id, quantity]) => ({ id: () => id, quantity: () => quantity })) });

const has = (itemComparison: string, itemCount: number, player: object) =>
  evaluateConditionalBranch({ conditionType: 'item', itemId: 'carrot', itemComparison, itemCount } as any, { player: player as any, event: null });

describe('conditional branch on the number of an item', () => {
  it('counts the quantity of the item, not its entries in the bag', () => {
    expect(has('count_greater', 1, bag(['carrot', 5]))).toBe(true);
    expect(has('count_greater', 4, bag(['carrot', 5]))).toBe(true);
    expect(has('count_greater', 5, bag(['carrot', 5]))).toBe(false);
    expect(has('count_equal', 5, bag(['carrot', 5]))).toBe(true);
    expect(has('count_equal', 1, bag(['carrot', 5]))).toBe(false);
  });

  it('does not count the other items', () => {
    expect(has('count_greater', 0, bag(['seed', 8]))).toBe(false);
    expect(has('count_equal', 0, bag(['seed', 8]))).toBe(true);
  });
});

describe('the text of the condition, which the agent and the author read', () => {
  it('says that « greater than » leaves out the number itself', () => {
    const rules = JSON.stringify(findBlockByType('conditional_branch')?.schema);

    expect(rules).not.toContain('Minimum number of items');
    expect(rules).toContain('more than this number: 1 means 2 or more');
  });
});
