import { describe, expect, it } from 'vitest';
import { TILE_SIZE } from '../constants';
import { createInitialGameState } from '../runtime';
import { BlockType } from '../types';
import { checkCollisionAgainstWorld } from './collisionUtils';
import { updatePlayerState } from './updatePlayerSystem';

const COLUMN = 5;
const FLOOR_Y = 40;

/** Drops the player onto stone from `height` tiles up, with `waterDepth` tiles of water on top of it. */
const healthAfterFall = (height: number, waterDepth: number) => {
  const state = createInitialGameState();
  for (let x = COLUMN - 1; x <= COLUMN + 1; x++) {
    for (let y = 0; y <= FLOOR_Y; y++) {
      const isWater = y >= FLOOR_Y - waterDepth && y < FLOOR_Y;
      state.world[x][y] = y === FLOOR_Y ? BlockType.STONE : isWater ? BlockType.WATER : BlockType.AIR;
    }
  }
  const { player } = state;
  player.x = COLUMN * TILE_SIZE + 4;
  player.y = (FLOOR_Y - height) * TILE_SIZE - player.height - 1;
  const checkCollision = (rect: Parameters<typeof checkCollisionAgainstWorld>[0]) =>
    checkCollisionAgainstWorld(rect, state.world);
  for (let tick = 0; tick < 600 && !player.grounded; tick++) {
    updatePlayerState({ state, checkCollision });
  }
  expect(player.grounded).toBe(true);
  return player.health;
};

describe('fall damage', () => {
  it('still hurts on dry land beyond three tiles', () => {
    expect(healthAfterFall(3, 0)).toBe(10);
    expect(healthAfterFall(8, 0)).toBe(5);
  });

  it('is absorbed by water, however deep the player then sinks', () => {
    expect(healthAfterFall(12, 12)).toBe(10);
    expect(healthAfterFall(12, 2)).toBe(10);
  });
});
