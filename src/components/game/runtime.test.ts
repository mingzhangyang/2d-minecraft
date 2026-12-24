import { describe, expect, it } from 'vitest';
import { createInitialGameState } from './runtime';
import { COCOA_TOOL_BLOCKS, MAX_DURABILITY } from './constants';

describe('createInitialGameState', () => {
  it('starts empty-handed', () => {
    const state = createInitialGameState();
    expect(Object.values(state.player.inventory).every(count => count === 0)).toBe(true);
    expect(state.discoveredItems).toEqual({});
  });
});

describe('Cocoa tools', () => {
  it('never wear out', () => {
    for (const tool of COCOA_TOOL_BLOCKS) expect(MAX_DURABILITY[tool]).toBeUndefined();
  });
});
