import { describe, expect, it } from 'vitest';
import { createInitialGameState, getRespawnColumn, respawnPlayer } from './runtime';
import { COCOA_TOOL_BLOCKS, MAX_DURABILITY, TILE_SIZE } from './constants';
import { checkCollisionAgainstWorld } from './update/collisionUtils';
import { BlockType } from './types';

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

describe('respawnPlayer', () => {
  it.each([
    [70, 50],
    [185, 110],
    [972, 910],
    [1003, 1010],
    [90060, 990],
  ])('after dying at column %i returns to column %i', (died, expected) => {
    expect(getRespawnColumn(died * TILE_SIZE)).toBe(expected);
  });

  it('never puts the player inside a block or a portal', () => {
    const state = createInitialGameState();
    for (let region = 0; region < 40; region++) {
      state.player.x = (region * 100 + 60) * TILE_SIZE;
      respawnPlayer(state);
      expect(checkCollisionAgainstWorld(state.player, state.world), `region ${region}`).toBe(false);
      const column = state.player.x / TILE_SIZE;
      expect(state.world[column][Math.floor(state.player.y / TILE_SIZE)]).not.toBe(BlockType.COCOA_PORTAL);
    }
  });
});
