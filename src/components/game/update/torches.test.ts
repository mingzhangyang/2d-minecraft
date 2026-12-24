import { describe, expect, it } from 'vitest';
import { checkCrafting, getRequiredProgress } from '../crafting';
import { INVENTORY_BLOCKS, isNonCollidingBlock, isPlaceableBlock, TILE_SIZE } from '../constants';
import { createInitialGameState } from '../runtime';
import { BlockType } from '../types';
import { handleInteract } from './playerInteractions';

const setters = { setFurnaceUI: () => {}, setOpenFurnaceId: () => {}, setIsInventoryOpen: () => {} };

/** Right-clicks a tile next to a player in mid-air who holds two of `item`. */
const placeIn = (surroundings: BlockType, item = BlockType.TORCH, isOnPlayer = false) => {
  const state = createInitialGameState();
  const x = 50;
  const y = 10;
  state.world[x][y] = surroundings;
  Object.assign(state.player, { x: (isOnPlayer ? x : x + 2) * TILE_SIZE, y: y * TILE_SIZE });
  state.selectedBlock = item;
  state.player.inventory[item] = 2;
  Object.assign(state.mouse, { x: (x + 0.5) * TILE_SIZE, y: (y + 0.5) * TILE_SIZE });
  handleInteract(2, state, () => isOnPlayer, setters);
  return { block: state.world[x][y], left: state.player.inventory[item] };
};

describe('torches', () => {
  it('are made four at a time from coal above a stick', () => {
    const grid = Array(9).fill(null);
    grid[1] = { type: BlockType.COAL, count: 1 };
    grid[4] = { type: BlockType.STICK, count: 1 };
    expect(checkCrafting(grid)).toEqual({ type: BlockType.TORCH, count: 4 });
  });

  it('can be carried, walked through and taken down by hand', () => {
    expect(INVENTORY_BLOCKS).toContain(BlockType.TORCH);
    expect(isPlaceableBlock(BlockType.TORCH)).toBe(true);
    expect(isNonCollidingBlock(BlockType.TORCH)).toBe(true);
    expect(getRequiredProgress(BlockType.TORCH, BlockType.DIRT, false)).toEqual({ requiredProgress: 2, canMine: true });
  });

  it('can be placed, also where the player stands', () => {
    expect(placeIn(BlockType.AIR)).toEqual({ block: BlockType.TORCH, left: 1 });
    expect(placeIn(BlockType.AIR, BlockType.TORCH, true)).toEqual({ block: BlockType.TORCH, left: 1 });
    expect(placeIn(BlockType.AIR, BlockType.STONE, true)).toEqual({ block: BlockType.AIR, left: 2 });
  });

  it('do not burn in water or lava, and nothing is built over them by accident', () => {
    expect(placeIn(BlockType.WATER)).toEqual({ block: BlockType.WATER, left: 2 });
    expect(placeIn(BlockType.MAGMA)).toEqual({ block: BlockType.MAGMA, left: 2 });
    expect(placeIn(BlockType.TORCH, BlockType.STONE)).toEqual({ block: BlockType.TORCH, left: 2 });
  });
});
