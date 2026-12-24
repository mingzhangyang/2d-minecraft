import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ANIMAL_DEFS } from '../animalDefinitions';
import { TILE_SIZE } from '../constants';
import { loadGame, saveGame } from '../persistence';
import { createInitialGameState, respawnPlayer } from '../runtime';
import type { GameState } from '../runtime';
import { AnimalType, BlockType } from '../types';
import type { Animal } from '../types';
import { handleInteract } from './playerInteractions';
import { updateAnimals } from './updateAnimalSystem';

const ARMOUR = [
  BlockType.COCOA_HELMET,
  BlockType.COCOA_CHESTPLATE,
  BlockType.COCOA_LEGGINGS,
  BlockType.COCOA_BOOTS,
];

const createCocoaCat = (x: number, y: number): Animal => ({
  id: -1, type: AnimalType.COCOA_CAT, x, y, vx: 0, vy: 0, width: 120, height: 120,
  facing: -1, state: 'idle', stateTime: 100,
  health: ANIMAL_DEFS[AnimalType.COCOA_CAT].health, maxHealth: ANIMAL_DEFS[AnimalType.COCOA_CAT].health,
  hurtTime: 0, attackCooldown: 0, launchCooldown: 0, aggro: false, poisonTimer: 0, poisonTick: 0,
  regenTimer: 0, tamed: false, attackTimer: 0, attackPattern: 'lunge', chargeTimer: 0,
});

/** The player strikes the cat from range with the starter spear, dies, and respawns at spawn. */
const strikeAndRespawn = (): GameState => {
  const state = createInitialGameState();
  const cat = createCocoaCat(90068 * TILE_SIZE, 25 * TILE_SIZE);
  state.animals = [cat];
  state.player.x = cat.x - 500;
  state.player.y = cat.y;
  state.camera.x = cat.x - 600;
  state.camera.y = cat.y - 200;
  state.mouse.x = 610;
  state.mouse.y = 210;
  state.selectedBlock = BlockType.COCOA_SPEAR;
  handleInteract(0, state, () => false, {
    setFurnaceUI: () => {}, setOpenFurnaceId: () => {}, setIsInventoryOpen: () => {},
  });
  expect(state.player.health).toBe(0);
  respawnPlayer(state);
  updateAnimals({ state, checkCollision: () => false, isIntersecting: () => false });
  return state;
};

describe('Cocoa Cat defeat', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('drops the armour set where the cat stood when both sides die in one blow', () => {
    const state = strikeAndRespawn();
    expect(state.animals).toEqual([]);
    expect(state.cocoaCatDefeated).toBe(true);
    expect(state.droppedItems.map(item => item.type)).toEqual(ARMOUR);
    expect(state.droppedItems.every(item => item.x > 90000 * TILE_SIZE)).toBe(true);
  });

  it('lets the cat return after a reload if the armour was never collected', () => {
    saveGame(strikeAndRespawn());
    const reloaded = createInitialGameState();
    expect(loadGame(reloaded)).toBe(true);
    expect(reloaded.cocoaCatDefeated).toBe(false);
  });

  it('keeps the cat defeated once the player owns the full set', () => {
    const state = strikeAndRespawn();
    for (const piece of ARMOUR) state.player.inventory[piece] = 1;
    saveGame(state);
    const reloaded = createInitialGameState();
    loadGame(reloaded);
    expect(reloaded.cocoaCatDefeated).toBe(true);
  });
});
