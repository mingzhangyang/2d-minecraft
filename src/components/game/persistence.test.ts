import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COCOA_REWARD_BLOCKS, COCOA_TOOL_BLOCKS, TILE_SIZE } from './constants';
import { loadGame, saveGame } from './persistence';
import { createInitialGameState } from './runtime';
import type { GameState } from './runtime';
import { BlockType, Weather } from './types';
import { CLASSIC_SEED, generateBaseColumnSync, getSurfaceY, getWorldSeed } from './world';

const SAVE_KEY = 'blockbuilder_save_v2';
type Json = Record<string, any>;

const createPlayedState = (): GameState => {
  const state = createInitialGameState();
  Object.assign(state.player, { x: 70 * TILE_SIZE, y: 20 * TILE_SIZE, health: 7, hunger: 4 });
  state.player.inventory[BlockType.STONE] = 17;
  state.player.durability[BlockType.IRON_PICKAXE] = 12;
  state.discoveredItems[BlockType.STONE] = true;
  state.tick = 7201;
  state.timeOfDay = 1234;
  state.weather = Weather.SNOW;
  state.world[60][5] = BlockType.BRICKS;
  state.furnaces['60,6'] = {
    input: { type: BlockType.IRON_ORE, count: 3 }, fuel: null, output: null,
    progress: 10, fuelLeft: 20, maxFuel: 2400,
  };
  return state;
};

const load = () => {
  const state = createInitialGameState();
  return { loaded: loadGame(state), state };
};

/** Loads a save made from `createPlayedState` after `edit` has damaged it. */
const loadDamaged = (edit: (save: Json) => void) => {
  saveGame(createPlayedState());
  const save = JSON.parse(localStorage.getItem(SAVE_KEY)!);
  edit(save);
  localStorage.setItem(SAVE_KEY, JSON.stringify(save));
  return load();
};

const expectPlayable = (state: GameState) => {
  const { player } = state;
  for (const value of [player.x, player.y, player.health, player.hunger, player.exhaustion, state.tick, state.timeOfDay]) {
    expect(Number.isFinite(value)).toBe(true);
  }
  expect(state.world[Math.floor(player.x / TILE_SIZE)]).toBeDefined();
  expect(player.inventory[BlockType.DIRT]).toBe(0);
  expect(player.durability[BlockType.IRON_PICKAXE]).toBeGreaterThan(0);
  expect(Object.values(Weather)).toContain(state.weather);
};

describe('save games', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('restores an intact save completely', () => {
    const original = createPlayedState();
    saveGame(original);
    const { loaded, state } = load();

    expect(loaded).toBe(true);
    for (const key of ['x', 'y', 'health', 'hunger', 'inventory', 'durability'] as const) {
      expect(state.player[key], key).toEqual(original.player[key]);
    }
    for (const key of ['tick', 'timeOfDay', 'weather', 'furnaces', 'discoveredItems'] as const) {
      expect(state[key], key).toEqual(original[key]);
    }
    expect(state.world[60][5]).toBe(BlockType.BRICKS);
  });

  it('keeps the terrain of a seeded world, including its torches', () => {
    const original = createInitialGameState(987654321);
    original.world[60][5] = BlockType.TORCH;
    saveGame(original);
    const { state } = load();
    expect(getWorldSeed(state.world)).toBe(987654321);
    expect(state.world[60][5]).toBe(BlockType.TORCH);
    for (const x of [0, 61, 250, 999]) {
      expect(Array.from(state.world[x])).toEqual(generateBaseColumnSync(x, 987654321));
    }
  });

  it('opens a save from before seeds, or with a broken one, in the classic world', () => {
    for (const seed of [undefined, null, 'bad', -1, 1.5, 2 ** 32]) {
      const { loaded, state } = loadDamaged(save => {
        save.seed = seed;
        delete save.player.x;
      });
      expect(loaded).toBe(true);
      expect(getWorldSeed(state.world)).toBe(CLASSIC_SEED);
      expect(state.world[60][5]).toBe(BlockType.BRICKS);
      for (const x of [0, 61, 250, 999]) expect(Array.from(state.world[x])).toEqual(generateBaseColumnSync(x));
      // Everything placed by surface height belongs to the loaded world, not the discarded new one.
      expect(state.player.y).toBe((getSurfaceY(50) - 2) * TILE_SIZE);
      // And goes on being saved as the classic world.
      saveGame(state);
      expect(JSON.parse(localStorage.getItem(SAVE_KEY)!).seed).toBe(CLASSIC_SEED);
    }
  });

  it('saves items held on the cursor or in the crafting grid as inventory', () => {
    const original = createPlayedState();
    saveGame(original, [{ type: BlockType.STONE, count: 3 }, null, { type: BlockType.WOOD, count: 5 }]);
    const { player } = load().state;

    expect(player.inventory[BlockType.STONE]).toBe(20);
    expect(player.inventory[BlockType.WOOD]).toBe(5);
    expect(original.player.inventory[BlockType.STONE]).toBe(17);
  });

  it('keeps the Cocoa tools an older save already has', () => {
    const original = createPlayedState();
    for (const tool of COCOA_TOOL_BLOCKS) original.player.inventory[tool] = 1;
    saveGame(original);
    const { player, discoveredItems } = load().state;
    for (const tool of COCOA_TOOL_BLOCKS) {
      expect(player.inventory[tool]).toBe(1);
      expect(discoveredItems[tool]).toBe(true);
    }
  });

  it('lets the Cocoa Cat return if any of its rewards was never collected', () => {
    const original = createPlayedState();
    original.cocoaCatDefeated = true;
    for (const reward of COCOA_REWARD_BLOCKS) original.player.inventory[reward] = 1;
    saveGame(original);
    expect(load().state.cocoaCatDefeated).toBe(true);

    original.player.inventory[BlockType.COCOA_PICKAXE] = 0;
    saveGame(original);
    expect(load().state.cocoaCatDefeated).toBe(false);
  });

  it('stays playable when any single field is missing or has the wrong type', () => {
    saveGame(createPlayedState());
    const save = JSON.parse(localStorage.getItem(SAVE_KEY)!);
    const paths = [
      ...Object.keys(save).filter(key => key !== 'version').map(key => [key]),
      ...Object.keys(save.player).map(key => ['player', key]),
    ];
    for (const path of paths) {
      for (const bad of [undefined, null, 'bad', [1], { 5: 'bad' }]) {
        const { loaded, state } = loadDamaged(target => {
          const parent = path.length === 1 ? target : target.player;
          parent[path[path.length - 1]] = bad;
        });
        expect(loaded, `${path.join('.')} = ${JSON.stringify(bad)}`).toBe(true);
        expectPlayable(state);
      }
    }
  });

  it('keeps the healthy parts of a damaged save', () => {
    const { state } = loadDamaged(save => {
      delete save.player.x;
      delete save.discoveredItems;
      save.worldDeltas.push(null, [60, 7], [1.5, 2, 3], [60, 8, 9999]);
      save.furnaces['61,6'] = null;
    });
    expect(state.player.x).toBe(createInitialGameState().player.x);
    expect(state.player.inventory[BlockType.STONE]).toBe(17);
    expect(state.discoveredItems[BlockType.STONE]).toBe(true);
    expect(state.world[60][5]).toBe(BlockType.BRICKS);
    expect(state.furnaces['60,6'].input).toEqual({ type: BlockType.IRON_ORE, count: 3 });
  });

  it('starts a new game when the save cannot be read at all', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const raw of ['{bad', 'null', '[]', '{"version":1}']) {
      localStorage.setItem(SAVE_KEY, raw);
      const { loaded, state } = load();
      expect(loaded, raw).toBe(false);
      expectPlayable(state);
    }
  });
});
