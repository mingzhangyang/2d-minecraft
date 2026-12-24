/**
 * World persistence via localStorage.
 * Strategy: save player state + inventory + tracked world edits on top of the
 * deterministic procedural baseline. This keeps save size small without
 * generating a second baseline world during every save.
 */
import type { GameState, InventoryStack } from './runtime';
import { getMissingCocoaRewards, getSpawnPosition, withReturnedStacks } from './runtime';
import { createEmptyInventory } from './state';
import { BlockType, Weather } from './types';
import type { FurnaceData } from './types';
import {
  CLASSIC_SEED,
  disposeWorldStreaming,
  generateWorld,
  getDirtyWorldEdits,
  getWorldSeed,
  isWorldSeed,
  spawnAnimals,
} from './world';
import { clearAnimalGrid } from './update/updateAnimalSystem';
import { MAX_DURABILITY, TILE_SIZE, WORLD_HEIGHT, WORLD_WIDTH } from './constants';

const SAVE_KEY = 'blockbuilder_save_v2';
const LEGACY_SAVE_KEYS = ['blockbuilder_save_v1'];

type SaveData = {
  version: 2;
  /** Decides the terrain under `worldDeltas`. Absent in saves from before seeds: the classic world. */
  seed?: number;
  tick: number;
  timeOfDay: number;
  weather: string;
  cocoaCatDefeated: boolean;
  discoveredItems: Record<number, boolean>;
  furnaces: Record<string, unknown>;
  player: {
    x: number; y: number;
    health: number; maxHealth: number;
    hunger: number; maxHunger: number;
    exhaustion: number;
    poisonTimer: number; poisonTick: number;
    isFlying: boolean;
    inventory: Record<number, number>;
    durability: Record<number, number>;
  };
  // Only store tracked edits on top of deterministic generation
  worldDeltas: Array<[number, number, number]>; // [x, y, blockType]
};

/**
 * Saves the game. `heldStacks` are items on the cursor or in the crafting grid;
 * they are saved as part of the inventory so closing the page cannot lose them.
 */
export const saveGame = (state: GameState, heldStacks: (InventoryStack | null)[] = []): void => {
  try {
    const deltas = getDirtyWorldEdits(state.world);

    const data: SaveData = {
      version: 2,
      seed: getWorldSeed(state.world),
      tick: state.tick,
      timeOfDay: state.timeOfDay,
      weather: state.weather,
      cocoaCatDefeated: state.cocoaCatDefeated,
      discoveredItems: state.discoveredItems,
      furnaces: state.furnaces as Record<string, unknown>,
      player: {
        x: state.player.x,
        y: state.player.y,
        health: state.player.health,
        maxHealth: state.player.maxHealth,
        hunger: state.player.hunger,
        maxHunger: state.player.maxHunger,
        exhaustion: state.player.exhaustion,
        poisonTimer: state.player.poisonTimer,
        poisonTick: state.player.poisonTick,
        isFlying: state.player.isFlying,
        inventory: withReturnedStacks(state.player.inventory, heldStacks),
        durability: state.player.durability,
      },
      worldDeltas: deltas,
    };

    localStorage.setItem(SAVE_KEY, JSON.stringify(data));
  } catch (e) {
    console.warn('Failed to save game:', e);
  }
};

// ---------------------------------------------------------------------------
// Reading a save. Nothing in localStorage can be trusted to have the right
// shape, so each field is checked on its own: a bad one falls back to its
// default and the rest of the save is kept.
// ---------------------------------------------------------------------------

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const asNumber = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;

const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;

const isBlockType = (value: unknown): value is BlockType =>
  typeof value === 'number' && BlockType[value] !== undefined;

/** Reads a map of block type to amount, dropping unknown blocks and invalid amounts. */
const readCounts = (value: unknown): Record<number, number> => {
  const counts: Record<number, number> = {};
  for (const [key, count] of Object.entries(asRecord(value))) {
    if (isBlockType(Number(key)) && isCount(count)) counts[Number(key)] = count;
  }
  return counts;
};

const readStack = (value: unknown): InventoryStack | null => {
  const { type, count } = asRecord(value);
  return isBlockType(type) && isCount(count) && count > 0 ? { type, count } : null;
};

const readFurnaces = (value: unknown): Record<string, FurnaceData> => {
  const furnaces: Record<string, FurnaceData> = {};
  for (const [id, entry] of Object.entries(asRecord(value))) {
    const furnace = asRecord(entry);
    furnaces[id] = {
      input: readStack(furnace.input),
      fuel: readStack(furnace.fuel),
      output: readStack(furnace.output),
      progress: asNumber(furnace.progress, 0),
      fuelLeft: asNumber(furnace.fuelLeft, 0),
      maxFuel: asNumber(furnace.maxFuel, 0),
    };
  }
  return furnaces;
};

/** Discovered items, plus everything owned: an undiscovered item has no usable slot. */
const readDiscoveredItems = (value: unknown, inventory: Record<number, number>): Record<number, boolean> => {
  const discovered: Record<number, boolean> = {};
  for (const [key, isDiscovered] of Object.entries(asRecord(value))) {
    if (isBlockType(Number(key)) && isDiscovered === true) discovered[Number(key)] = true;
  }
  for (const [key, count] of Object.entries(inventory)) {
    if (count > 0) discovered[Number(key)] = true;
  }
  return discovered;
};

const isInsideWorld = (x: number, y: number): boolean =>
  x >= 0 && x < WORLD_WIDTH * TILE_SIZE && y >= 0 && y < WORLD_HEIGHT * TILE_SIZE;

/** Loads the save into a freshly created `state`, whose values serve as the defaults. */
export const loadGame = (state: GameState): boolean => {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return false;

    const data = asRecord(JSON.parse(raw));
    if (data.version !== 2) return false;
    const saved = asRecord(data.player);
    const { player } = state;

    // Restore world from the deterministic baseline and replay tracked edits.
    disposeWorldStreaming(state.world);
    state.world = generateWorld(isWorldSeed(data.seed) ? data.seed : CLASSIC_SEED);
    // Animals are not saved; those already there stood on the terrain of another world.
    state.animals = spawnAnimals(state.world);
    clearAnimalGrid();
    for (const edit of Array.isArray(data.worldDeltas) ? data.worldDeltas : []) {
      if (!Array.isArray(edit)) continue;
      const [x, y, block] = edit;
      if (isCount(x) && x < WORLD_WIDTH && isCount(y) && y < WORLD_HEIGHT && isBlockType(block)) {
        state.world[x][y] = block;
      }
    }

    // Restore player. A position is only usable as a pair; otherwise start at spawn.
    Object.assign(player, getSpawnPosition(state.world));
    const x = asNumber(saved.x, -1);
    const y = asNumber(saved.y, -1);
    if (isInsideWorld(x, y)) {
      player.x = x;
      player.y = y;
    }
    player.maxHealth = asNumber(saved.maxHealth, player.maxHealth);
    player.health = asNumber(saved.health, player.maxHealth);
    player.maxHunger = asNumber(saved.maxHunger, player.maxHunger);
    player.hunger = asNumber(saved.hunger, player.maxHunger);
    player.exhaustion = asNumber(saved.exhaustion, 0);
    player.poisonTimer = asNumber(saved.poisonTimer, 0);
    player.poisonTick = asNumber(saved.poisonTick, 0);
    player.isFlying = saved.isFlying === true;
    player.breath = player.maxBreath;
    player.attackTimer = 0;
    player.inventory = { ...createEmptyInventory(), ...readCounts(saved.inventory) };
    player.durability = { ...MAX_DURABILITY, ...readCounts(saved.durability) };
    player.vx = 0;
    player.vy = 0;

    // Restore world state
    state.tick = isCount(data.tick) ? data.tick : state.tick;
    state.timeOfDay = isCount(data.timeOfDay) ? data.timeOfDay : state.timeOfDay;
    state.weather = Object.values(Weather).find(weather => weather === data.weather) ?? state.weather;
    // Dropped items are not saved, so rewards left on the ground are gone after a
    // reload. Let the Cocoa Cat return until the player actually owns all of them.
    state.cocoaCatDefeated = data.cocoaCatDefeated === true && getMissingCocoaRewards(player).length === 0;
    state.discoveredItems = readDiscoveredItems(data.discoveredItems, player.inventory);
    state.furnaces = readFurnaces(data.furnaces);
    state.invChanged = true;

    return true;
  } catch (e) {
    console.warn('Failed to load game:', e);
    return false;
  }
};

export const deleteSave = (): void => {
  localStorage.removeItem(SAVE_KEY);
  for (const key of LEGACY_SAVE_KEYS) {
    localStorage.removeItem(key);
  }
};

export const hasSave = (): boolean => {
  return localStorage.getItem(SAVE_KEY) !== null;
};
