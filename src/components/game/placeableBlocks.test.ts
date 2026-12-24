import { describe, expect, it } from 'vitest';
import { isPlaceableBlock, MAX_DURABILITY } from './constants';
import { isCookedMeat, isRawMeat } from './runtime';
import { BlockType } from './types';
import { generateBaseColumnSync } from './world/generation';

const ALL_TYPES = Object.values(BlockType).filter((value): value is BlockType => typeof value === 'number');

describe('isPlaceableBlock', () => {
  it('accepts every block the world is made of', () => {
    const generated = new Set<BlockType>();
    for (let x = 0; x < 1010; x++) generateBaseColumnSync(x).forEach(block => generated.add(block));
    for (let x = 90000; x < 90120; x++) generateBaseColumnSync(x).forEach(block => generated.add(block));
    generated.delete(BlockType.AIR);
    expect(generated.size).toBeGreaterThan(25);
    for (const block of generated) expect(isPlaceableBlock(block), BlockType[block]).toBe(true);
  });

  it('accepts crafted building blocks', () => {
    for (const block of [BlockType.PLANKS, BlockType.BRICKS, BlockType.FURNACE, BlockType.TORCH]) {
      expect(isPlaceableBlock(block), BlockType[block]).toBe(true);
    }
  });

  it('rejects tools, food and materials', () => {
    const items = ALL_TYPES.filter(type =>
      MAX_DURABILITY[type] !== undefined || isRawMeat(type) || isCookedMeat(type) || BlockType[type].endsWith('_INGOT'),
    );
    for (const item of [...items, BlockType.APPLE, BlockType.STICK, BlockType.COAL, BlockType.COCOA_SWORD, BlockType.AIR]) {
      expect(isPlaceableBlock(item), BlockType[item]).toBe(false);
    }
  });
});
