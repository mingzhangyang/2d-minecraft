import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ANIMAL_DEFS } from '../animalDefinitions';
import {
  COCOA_ARMOUR_BLOCKS,
  COCOA_CAT_TOUCH_DAMAGE,
  COCOA_REWARD_BLOCKS,
  COCOA_TOOL_BLOCKS,
  TILE_SIZE,
} from '../constants';
import { loadGame, saveGame } from '../persistence';
import { checkCollisionAgainstWorld } from './collisionUtils';
import { createInitialGameState, respawnPlayer } from '../runtime';
import type { GameState, Rect } from '../runtime';
import { AnimalType, BlockType } from '../types';
import type { Animal } from '../types';
import { handleInteract } from './playerInteractions';
import { clearAnimalGrid, updateAnimals } from './updateAnimalSystem';
import { updateGame } from './updateGame';
import { clearRewindHistory, rewindOrSaveHistory } from './updateWorldSystem';

const createCocoaCat = (x: number, y: number): Animal => ({
  id: -1, type: AnimalType.COCOA_CAT, x, y, vx: 0, vy: 0, width: 120, height: 120,
  facing: -1, state: 'idle', stateTime: 100,
  health: ANIMAL_DEFS[AnimalType.COCOA_CAT].health, maxHealth: ANIMAL_DEFS[AnimalType.COCOA_CAT].health,
  hurtTime: 0, attackCooldown: 0, launchCooldown: 0, aggro: false, poisonTimer: 0, poisonTick: 0,
  regenTimer: 0, tamed: false, attackTimer: 0, attackPattern: 'lunge', chargeTimer: 0,
});

/** A player who kept the Cocoa tools of an older save strikes from range, dies in the same tick, and respawns. */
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
  for (const tool of COCOA_TOOL_BLOCKS) state.player.inventory[tool] = 1;
  state.selectedBlock = BlockType.COCOA_SPEAR;
  handleInteract(0, state, () => false, {
    setFurnaceUI: () => {}, setOpenFurnaceId: () => {}, setIsInventoryOpen: () => {},
  });
  expect(state.player.health).toBe(10);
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

  it('drops the armour set where the cat stood even if the player is gone by then', () => {
    const state = strikeAndRespawn();
    expect(state.animals).toEqual([]);
    expect(state.cocoaCatDefeated).toBe(true);
    expect(state.droppedItems.map(item => item.type)).toEqual(COCOA_ARMOUR_BLOCKS);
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
    for (const piece of COCOA_ARMOUR_BLOCKS) state.player.inventory[piece] = 1;
    saveGame(state);
    const reloaded = createInitialGameState();
    loadGame(reloaded);
    expect(reloaded.cocoaCatDefeated).toBe(true);
  });
});

const isIntersecting = (a: Rect, b: Rect) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** The castle floor is the top of row 31; the throne stands at column 90070. */
const enterCastle = (column: number, weapon: BlockType) => {
  clearAnimalGrid();
  clearRewindHistory();
  const state = createInitialGameState();
  state.animals = [];
  state.player.x = column * TILE_SIZE;
  state.player.y = 31 * TILE_SIZE - state.player.height - 0.01;
  state.player.inventory[weapon] = 1;
  state.selectedBlock = weapon;
  const canvas = { width: 1280, height: 720 } as HTMLCanvasElement;
  const tick = () => updateGame({
    canvas, state, setFurnaceUI: () => {}, isIntersecting, handleInteract: () => {},
    checkCollision: (rect, type) => checkCollisionAgainstWorld(rect, state.world, type),
  });
  const cat = () => state.animals.find(animal => animal.type === AnimalType.COCOA_CAT);
  const strike = (target: Animal) => {
    // Aim at the part of the cat that is closest to the player.
    const near = (from: number, start: number, size: number) => Math.min(Math.max(from, start + 1), start + size - 1);
    state.mouse.x = near(state.player.x + 12, target.x, target.width) - state.camera.x;
    state.mouse.y = near(state.player.y + 24, target.y, target.height) - state.camera.y;
    handleInteract(0, state, isIntersecting, {
      setFurnaceUI: () => {}, setOpenFurnaceId: () => {}, setIsInventoryOpen: () => {},
    });
  };
  tick();
  return { state, tick, cat, strike };
};

/** Keeps its distance, backs off from every pounce, and strikes three times a second. */
const fightCarefully = (weapon: BlockType) => {
  const fight = enterCastle(90045, weapon);
  const { state, tick, cat, strike } = fight;
  for (let i = 1; i < 60 * 60 && state.player.health > 0; i++) {
    const target = cat();
    if (!target) break;
    const distance = target.x + target.width / 2 - (state.player.x + state.player.width / 2);
    const [towards, away] = distance > 0 ? ['KeyD', 'KeyA'] : ['KeyA', 'KeyD'];
    const isPouncing = target.state === 'attacking' || target.state === 'launching';
    const isCornered = state.player.x < 90039 * TILE_SIZE || state.player.x > 90100 * TILE_SIZE;
    state.keys = {};
    if (isCornered && Math.abs(distance) < 260) Object.assign(state.keys, { [towards]: true, Space: true });
    else if (Math.abs(distance) < (isPouncing ? 330 : 100)) state.keys[away] = true;
    else if (Math.abs(distance) > 190 && !isPouncing) state.keys[towards] = true;
    if (i % 20 === 0) strike(target);
    tick();
  }
  return fight;
};

describe('Cocoa Cat fight', () => {
  it.each([BlockType.WOODEN_SWORD, BlockType.IRON_SWORD])('can be won with ordinary weapon %i', weapon => {
    const { state, cat } = fightCarefully(weapon);
    expect(cat()).toBeUndefined();
    expect(state.player.health).toBeGreaterThan(0);
    expect(state.cocoaCatDefeated).toBe(true);
    const owned = COCOA_REWARD_BLOCKS.filter(reward => state.player.inventory[reward] > 0);
    const dropped = state.droppedItems.map(item => item.type);
    expect([...owned, ...dropped].sort()).toEqual([...COCOA_REWARD_BLOCKS].sort());
  });

  it('is lost by standing still, but takes several touches', () => {
    const { state, tick } = enterCastle(90060, BlockType.IRON_SWORD);
    const losses: number[] = [];
    for (let i = 0, health = 10; i < 1200 && state.player.health > 0; i++) {
      tick();
      if (state.player.health < health) losses.push(health - state.player.health);
      health = state.player.health;
    }
    expect(state.player.health).toBeLessThanOrEqual(0);
    expect(losses.length).toBeGreaterThanOrEqual(4);
    expect(new Set(losses)).toEqual(new Set([COCOA_CAT_TOUCH_DAMAGE]));
  });

  it('follows the player over its throne', () => {
    const { state, tick, cat } = enterCastle(90060, BlockType.IRON_SWORD);
    cat()!.x = 90062 * TILE_SIZE;
    cat()!.y = 31 * TILE_SIZE - 120.01;
    state.player.x = 90078 * TILE_SIZE;
    for (let i = 0; i < 600 && cat()!.x < 90073 * TILE_SIZE; i++) {
      state.player.health = 10;
      tick();
    }
    expect(cat()!.x).toBeGreaterThanOrEqual(90073 * TILE_SIZE);
  });

  it('leaves a player in full Cocoa armour alone', () => {
    const { state, tick, cat } = enterCastle(90060, BlockType.IRON_SWORD);
    for (const piece of COCOA_ARMOUR_BLOCKS) state.player.inventory[piece] = 1;
    state.player.x = cat()!.x;
    for (let i = 0; i < 300; i++) tick();
    expect(state.player.health).toBe(10);
  });

  it('is waiting again for a player who reloads inside the castle', () => {
    expect(enterCastle(90045, BlockType.IRON_SWORD).cat()).toBeDefined();
  });

  it('can be fought again after rewinding past the victory', () => {
    const { state, tick, cat, strike } = enterCastle(90060, BlockType.COCOA_SPEAR);
    for (let i = 0; i < 9; i++) tick();
    strike(cat()!);
    tick();
    expect(state.cocoaCatDefeated).toBe(true);
    state.keys.KeyG = true;
    rewindOrSaveHistory(state);
    expect(cat()).toBeDefined();
    expect(state.cocoaCatDefeated).toBe(false);
  });
});
