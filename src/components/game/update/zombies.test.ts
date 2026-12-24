import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ANIMAL_DEFS } from '../animalDefinitions';
import { TILE_SIZE, WEAPON_DAMAGE, ZOMBIE_FIRST_TICK, ZOMBIE_SPAWN_INTERVAL, ZOMBIE_TORCH_FEAR_RANGE } from '../constants';
import { createInitialGameState } from '../runtime';
import type { GameState, Rect } from '../runtime';
import { AnimalType, BlockType } from '../types';
import type { Animal } from '../types';
import { checkCollisionAgainstWorld } from './collisionUtils';
import { handleInteract } from './playerInteractions';
import { clearAnimalGrid } from './updateAnimalSystem';
import { updateGame } from './updateGame';
import { clearRewindHistory } from './updateWorldSystem';
import { spawnZombie } from './zombies';

const NOON = 3600;
const MIDNIGHT = 0;
const FLOOR = 30;
const START_X = 50;

const isIntersecting = (a: Rect, b: Rect) =>
  !(b.x >= a.x + a.width || b.x + b.width <= a.x || b.y >= a.y + a.height || b.y + b.height <= a.y);
const setters = { setFurnaceUI: () => {}, setOpenFurnaceId: () => {}, setIsInventoryOpen: () => {} };

/** A player on a flat, empty plain in the dead of night, long after the first one. */
const createNight = (): GameState => {
  const state = createInitialGameState(0);
  for (let x = 0; x <= 110; x++) {
    for (let y = 0; y < 60; y++) state.world[x][y] = y < FLOOR ? BlockType.AIR : BlockType.STONE;
  }
  state.animals = [];
  state.tick = ZOMBIE_FIRST_TICK * 3;
  state.timeOfDay = MIDNIGHT;
  Object.assign(state.player, { x: START_X * TILE_SIZE, y: FLOOR * TILE_SIZE - 48.01 });
  Object.assign(state.camera, { width: 1280, height: 720 });
  return state;
};

const addZombie = (state: GameState, tiles: number): Animal => {
  let zombie: Animal | null = null;
  state.tick += ZOMBIE_SPAWN_INTERVAL - (state.tick % ZOMBIE_SPAWN_INTERVAL);
  while (!zombie) zombie = spawnZombie(state);
  state.tick++; // so that no second one follows right away
  zombie.x = state.player.x + tiles * TILE_SIZE;
  zombie.y = FLOOR * TILE_SIZE - zombie.height - 0.01;
  return zombie;
};

/** Advances the whole game without any other animals turning up. */
const play = (state: GameState, ticks: number, onTick: () => void = () => {}) => {
  for (let i = 0; i < ticks; i++) {
    updateGame({
      canvas: { width: 1280, height: 720 } as HTMLCanvasElement,
      state,
      setFurnaceUI: () => {},
      checkCollision: (rect, type) => checkCollisionAgainstWorld(rect, state.world, type),
      isIntersecting,
      handleInteract: () => {},
    });
    state.animals = state.animals.filter(animal => animal.type === AnimalType.ZOMBIE);
    onTick();
  }
};

const centerDistance = (state: GameState, zombie: Animal) =>
  Math.abs(zombie.x + zombie.width / 2 - state.player.x - state.player.width / 2);

describe('zombies', () => {
  beforeEach(() => {
    clearAnimalGrid();
    clearRewindHistory();
  });
  afterEach(() => vi.restoreAllMocks());

  const countSpawned = (state: GameState) => {
    for (let i = 0; i < 100; i++) spawnZombie(state);
    return state.animals.length;
  };

  it('come at night, a few at a time, from outside the screen', () => {
    const state = createNight();
    expect(countSpawned(state)).toBe(ANIMAL_DEFS[AnimalType.ZOMBIE].maxCount);
    for (const zombie of state.animals) {
      expect(centerDistance(state, zombie)).toBeGreaterThan(640);
      expect(checkCollisionAgainstWorld(zombie, state.world)).toBe(false);
      expect(checkCollisionAgainstWorld({ ...zombie, y: zombie.y + 1 }, state.world)).toBe(true);
    }
  });

  it('stay away by day, in the first night and in the Cocoa world', () => {
    const day = createNight();
    day.timeOfDay = NOON;
    expect(countSpawned(day)).toBe(0);

    const firstNight = createNight();
    firstNight.tick = ZOMBIE_FIRST_TICK - ZOMBIE_SPAWN_INTERVAL;
    expect(countSpawned(firstNight)).toBe(0);

    const cocoa = createNight();
    cocoa.player.x = 90060 * TILE_SIZE;
    expect(countSpawned(cocoa)).toBe(0);
  });

  it('do not appear near a torch', () => {
    const state = createNight();
    for (let x = 0; x <= 110; x += 8) state.world[x][FLOOR - 1] = BlockType.TORCH;
    expect(countSpawned(state)).toBe(0);
  });

  it('walk up to the player, over steps, and hit', () => {
    const state = createNight();
    for (const y of [FLOOR - 1, FLOOR - 2]) state.world[START_X + 5][y] = BlockType.STONE;
    addZombie(state, 9);
    const hitTicks: number[] = [];
    let health = state.player.health;
    play(state, 290, () => {
      if (state.player.health < health) hitTicks.push(state.tick);
      health = state.player.health;
    });
    expect(hitTicks.length).toBeGreaterThan(1);
    // One hit is far from fatal, and there is time to react before the next one.
    expect(ANIMAL_DEFS[AnimalType.ZOMBIE].attackDamage).toBeLessThanOrEqual(2);
    for (let i = 1; i < hitTicks.length; i++) expect(hitTicks[i] - hitTicks[i - 1]).toBeGreaterThanOrEqual(60);
  });

  it('are slower than a player who walks away', () => {
    const state = createNight();
    const zombie = addZombie(state, -4);
    const before = centerDistance(state, zombie);
    state.keys.KeyD = true;
    play(state, 120);
    expect(centerDistance(state, zombie)).toBeGreaterThan(before + 100);
  });

  it.each([-3, 3])('do not follow into torchlight, with the torch %i tiles from the player', offset => {
    const state = createNight();
    state.world[START_X + offset][FLOOR - 1] = BlockType.TORCH;
    const zombie = addZombie(state, 14);
    play(state, 600, () => {
      const distance = Math.hypot(
        zombie.x + zombie.width / 2 - (START_X + offset + 0.5) * TILE_SIZE,
        zombie.y + zombie.height / 2 - (FLOOR - 0.5) * TILE_SIZE,
      );
      expect(distance).toBeGreaterThan(ZOMBIE_TORCH_FEAR_RANGE - 8);
    });
    expect(offset === 3 ? state.player.health : 10).toBe(10);
  });

  it('forget their fear of torches once they are hit', () => {
    const state = createNight();
    state.world[START_X + 1][FLOOR - 1] = BlockType.TORCH;
    addZombie(state, 4).aggro = true;
    play(state, 200);
    expect(state.player.health).toBeLessThan(10);
  });

  it('can be killed with a wooden sword and leave coal for torches', () => {
    const state = createNight();
    const zombie = addZombie(state, 1);
    state.selectedBlock = BlockType.WOODEN_SWORD;
    state.player.inventory[BlockType.WOODEN_SWORD] = 1;
    const blows = Math.ceil(ANIMAL_DEFS[AnimalType.ZOMBIE].health / WEAPON_DAMAGE[BlockType.WOODEN_SWORD]!);
    expect(blows).toBe(3);
    for (let i = 0; i < blows; i++) {
      state.camera.x = zombie.x - 600;
      state.camera.y = zombie.y - 300;
      state.mouse.x = 610;
      state.mouse.y = 310;
      handleInteract(0, state, isIntersecting, setters);
      if (i < blows - 1) play(state, 12);
    }
    play(state, 1);
    expect(state.animals).toEqual([]);
    expect(state.droppedItems.map(item => item.type)).toEqual([BlockType.COAL]);
  });

  it('burn up in daylight without leaving anything, but not under a roof', () => {
    const state = createNight();
    state.timeOfDay = NOON;
    state.player.isFlying = true; // out of the fight
    const make = (tiles: number) => {
      state.timeOfDay = MIDNIGHT;
      const zombie = addZombie(state, tiles);
      state.timeOfDay = NOON;
      return zombie;
    };
    make(-12);
    const sheltered = make(20);
    for (let x = 60; x <= 80; x++) state.world[x][FLOOR - 4] = BlockType.STONE;
    state.world[60][FLOOR - 1] = state.world[60][FLOOR - 2] = state.world[60][FLOOR - 3] = BlockType.STONE;
    play(state, 300);
    expect(state.animals).toEqual([sheltered]);
    expect(state.droppedItems).toEqual([]);
  });
});
