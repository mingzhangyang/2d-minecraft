import { describe, expect, it } from 'vitest';
import { COCOA_REWARD_BLOCKS, TILE_SIZE } from './constants';
import { getCurrentGoal } from './goals';
import { createInitialGameState } from './runtime';
import { BlockType } from './types';

const find = (state: ReturnType<typeof createInitialGameState>, ...items: BlockType[]) => {
  for (const item of items) state.discoveredItems[item] = true;
};

describe('getCurrentGoal', () => {
  it('leads from the first tree to the Cocoa Cat and then disappears', () => {
    const state = createInitialGameState();
    const titles = [getCurrentGoal(state)?.title];
    const next = () => titles.push(getCurrentGoal(state)?.title);

    find(state, BlockType.PINE_WOOD);
    next();
    find(state, BlockType.WOODEN_PICKAXE);
    next();
    find(state, BlockType.IRON_INGOT);
    next();
    state.player.x = 90000 * TILE_SIZE;
    next();
    state.cocoaCatDefeated = true;
    expect(getCurrentGoal(state)?.hint).toMatch(/Collect/);
    for (const reward of COCOA_REWARD_BLOCKS) state.player.inventory[reward] = 1;
    next();

    expect(titles).toEqual([
      'Chop down a tree',
      'Make a pickaxe',
      'Smelt iron',
      'Find the portal',
      'Defeat the Cocoa Cat',
      undefined,
    ]);
  });

  it('names the next missing thing on the way to iron', () => {
    const state = createInitialGameState();
    const hints = [BlockType.WOODEN_PICKAXE, BlockType.STONE, BlockType.STONE_PICKAXE, BlockType.IRON_ORE, BlockType.FURNACE]
      .map(item => {
        find(state, item);
        return getCurrentGoal(state)?.hint;
      });
    expect(hints).toEqual([
      expect.stringMatching(/collect stone/),
      expect.stringMatching(/3 stone in a row/),
      expect.stringMatching(/iron ore/),
      expect.stringMatching(/8 stone/),
      expect.stringMatching(/Place the furnace/),
    ]);
  });

  it('points to the nearest portal, and back to it after dying in the Cocoa world', () => {
    const state = createInitialGameState();
    find(state, BlockType.IRON_INGOT);
    expect(getCurrentGoal(state)?.hint).toMatch(/east → about 950 blocks/);
    state.player.x = 1100 * TILE_SIZE;
    expect(getCurrentGoal(state)?.hint).toMatch(/← west about 100 blocks/);
    state.player.x = 990 * TILE_SIZE;
    expect(getCurrentGoal(state)?.hint).toMatch(/Break a block out of its brown frame/);
  });

  it('skips steps an existing player is already past', () => {
    const state = createInitialGameState();
    find(state, BlockType.COCOA_PICKAXE);
    expect(getCurrentGoal(state)?.title).toBe('Smelt iron');
  });
});
