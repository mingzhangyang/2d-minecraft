import { describe, expect, it } from 'vitest';
import { ANIMAL_DEFS } from './animalDefinitions';
import { TILE_SIZE } from './constants';
import { startNewGame } from './newGame';
import { createInitialGameState } from './runtime';
import { AnimalType, BlockType } from './types';
import type { Animal } from './types';
import { updateAnimals } from './update/updateAnimalSystem';
import { getWorldSeed, getWorldSurfaceY } from './world';
import { rewindOrSaveHistory } from './update/updateWorldSystem';

const createAnimal = (id: number, type: AnimalType, x: number, y: number): Animal => {
  const { width, height, health, attackPattern } = ANIMAL_DEFS[type];
  return {
    id, type, x, y, vx: 0, vy: 0, width, height, facing: 1, state: 'idle', stateTime: 100,
    health, maxHealth: health, hurtTime: 0, attackCooldown: 0, launchCooldown: 0, aggro: false,
    poisonTimer: 0, poisonTick: 0, regenTimer: 0, tamed: false, attackTimer: 0, attackPattern, chargeTimer: 0,
  };
};

describe('startNewGame', () => {
  it('starts in a different world every time', () => {
    const state = createInitialGameState();
    const seeds = [getWorldSeed(state.world)];
    for (let i = 0; i < 3; i++) {
      startNewGame(state);
      seeds.push(getWorldSeed(state.world));
      expect(Math.floor(state.player.y / TILE_SIZE)).toBe(getWorldSurfaceY(state.world, 50) - 2);
    }
    expect(new Set(seeds).size).toBe(4);
  });

  it('cannot be rewound into the previous game', () => {
    const state = createInitialGameState();
    state.player.inventory[BlockType.DIAMOND] = 50;
    for (let i = 0; i < 10; i++) rewindOrSaveHistory(state);

    startNewGame(state);
    state.keys.KeyG = true;
    rewindOrSaveHistory(state);
    expect(state.player.inventory[BlockType.DIAMOND]).toBe(0);
  });

  it('does not let animals react to animals from the previous game', () => {
    const state = createInitialGameState();
    const update = () => updateAnimals({ state, checkCollision: () => false, isIntersecting: () => false });
    const x = state.player.x;
    const y = 10 * TILE_SIZE;
    state.animals = [createAnimal(1, AnimalType.SNAKE, x, y)];
    update();

    startNewGame(state);
    // Chickens flee snakes within 200px; the only snake belonged to the old game.
    const chicken = createAnimal(2, AnimalType.CHICKEN, x + 60, y);
    state.animals = [chicken];
    update();
    expect(chicken.state).toBe('idle');
  });
});
