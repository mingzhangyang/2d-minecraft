import { describe, expect, it } from 'vitest';
import { SPAWN_X, TILE_SIZE, WORLD_HEIGHT } from '../constants';
import { createInitialGameState, respawnPlayer } from '../runtime';
import { BlockType } from '../types';
import { checkCollisionAgainstWorld } from '../update/collisionUtils';
import { isCaveMouth } from './caves';
import {
  BiomeType,
  CLASSIC_SEED,
  createWorldSeed,
  ENTRY_PORTAL_COLUMNS,
  generateBaseColumnSync,
  getBiome,
  getGroundY,
  getSurfaceY,
  readSeedFromUrl,
} from './generation';

const SEEDS = [1, 2, 3, 0xffffffff, ...Array.from({ length: 96 }, (_, i) => (i + 1) * 40503917)];
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);
const cache = new Map<string, BlockType[]>();
const column = (x: number, seed: number) => {
  const key = `${seed},${x}`;
  if (!cache.has(key)) cache.set(key, generateBaseColumnSync(x, seed));
  return cache.get(key)!;
};

describe('world seeds', () => {
  it('are different for every new game and never the classic one', () => {
    const seeds = Array.from({ length: 50 }, () => createWorldSeed());
    expect(new Set(seeds).size).toBe(50);
    expect(seeds).not.toContain(CLASSIC_SEED);
  });

  it('can be given in the page address', () => {
    expect(readSeedFromUrl('?seed=12345')).toBe(12345);
    expect(readSeedFromUrl('?seed=0')).toBe(CLASSIC_SEED);
    for (const search of ['', '?seed=', '?seed=-1', '?seed=1e3', '?seed=abc', '?seed=4294967296']) {
      expect(readSeedFromUrl(search), search).toBeNull();
    }
  });

  it('change the hills, the order of the biomes and the ores', () => {
    const looks = SEEDS.map(seed => ({
      hills: range(0, 100).map(x => getSurfaceY(x, seed)).join(),
      biomes: range(0, 10).map(region => getBiome(region * 100, seed)).join(),
      ores: column(300, seed).join(),
    }));
    expect(new Set(looks.map(look => look.hills)).size).toBe(SEEDS.length);
    expect(new Set(looks.map(look => look.biomes)).size).toBeGreaterThan(90);
    expect(new Set(looks.map(look => look.ores)).size).toBe(SEEDS.length);
  });
});

describe.each([['every seed', SEEDS]])('the way to the Cocoa Cat with %s', (_, seeds) => {
  it('starts on free ground with a tree of at least three logs close by', () => {
    for (const seed of seeds) {
      const ground = getSurfaceY(SPAWN_X, seed);
      expect(column(SPAWN_X, seed)[ground], `seed ${seed}`).toBe(BlockType.GRASS);
      expect(column(SPAWN_X, seed).slice(0, ground).every(block => block !== BlockType.WOOD && block !== BlockType.LEAVES)).toBe(true);
      const logs = range(SPAWN_X - 9, SPAWN_X + 10).map(x => {
        const foot = getSurfaceY(x, seed) - 1;
        // Within reach of a player standing next to the trunk.
        return column(x, seed).slice(foot - 3, foot + 1).filter(block => block === BlockType.WOOD).length;
      });
      expect(Math.max(...logs), `seed ${seed}`).toBeGreaterThanOrEqual(3);
    }
  });

  it('has the iron for a sword under the spawn point, with solid ground on top', () => {
    for (const seed of seeds) {
      let iron = 0;
      for (const x of range(SPAWN_X - 8, SPAWN_X + 9)) {
        const ground = getGroundY(x, seed);
        const below = column(x, seed).slice(ground);
        expect(below.includes(BlockType.AIR), `seed ${seed}, column ${x}`).toBe(false);
        iron += below.slice(0, 16).filter(block => block === BlockType.IRON_ORE).length;
      }
      expect(iron, `seed ${seed}`).toBeGreaterThanOrEqual(2);
    }
  });

  it('never has a step higher than the player can jump', () => {
    for (const seed of seeds) {
      for (const x of range(0, 3000)) {
        const step = Math.abs(getSurfaceY(x + 1, seed) - getSurfaceY(x, seed));
        expect(step, `seed ${seed}, column ${x}`).toBeLessThanOrEqual(2);
      }
    }
  });

  it('visits all ten biomes, an easy one first', () => {
    for (const seed of seeds) {
      for (const lap of [0, 1, 2]) {
        const biomes = range(0, 10).map(region => getBiome((lap * 10 + region) * 100, seed));
        expect(new Set(biomes).size).toBe(10);
        expect(biomes[0]).toBe(BiomeType.FOREST);
        expect([BiomeType.OCEAN, BiomeType.VOLCANO]).not.toContain(biomes[9]);
      }
      expect([BiomeType.DESERT, BiomeType.SNOW, BiomeType.SWAMP, BiomeType.BADLANDS]).toContain(getBiome(100, seed));
    }
  });

  it('leads to complete portals and to the same Cocoa world as ever', () => {
    for (const seed of seeds) {
      for (const portalX of ENTRY_PORTAL_COLUMNS) {
        const bottom = getGroundY(portalX, seed) - 1;
        for (const x of [portalX, portalX + 1]) {
          expect(column(x, seed).slice(bottom - 4, bottom), `seed ${seed}`).toEqual(Array(4).fill(BlockType.COCOA_PORTAL));
          expect(column(x, seed)[bottom + 1]).not.toBe(BlockType.AIR);
        }
      }
    }
    for (const seed of seeds.slice(0, 5)) {
      for (const x of range(89000, 90200)) expect(generateBaseColumnSync(x, seed)).toEqual(column(x, CLASSIC_SEED));
    }
  });

  it('never sends a dead player back into rock, up a tree or over a hole', () => {
    for (const seed of seeds.slice(0, 40)) {
      const state = createInitialGameState(seed);
      for (const died of [...range(0, 30).map(region => region * 100 + 60), 90060]) {
        state.player.x = died * TILE_SIZE;
        respawnPlayer(state);
        const label = `seed ${seed}, died at ${died}`;
        expect(checkCollisionAgainstWorld(state.player, state.world), label).toBe(false);
        const x = Math.floor(state.player.x / TILE_SIZE);
        const below = Math.round(state.player.y / TILE_SIZE) + 2;
        // At most a small drop, where the ground next to the column is higher.
        expect(getSurfaceY(x, seed) - below, label).toBeLessThanOrEqual(2);
        expect(state.world[x][getSurfaceY(x, seed)], label).not.toBe(BlockType.AIR);
      }
    }
  });
});

describe('caves', () => {
  const openRows = (x: number, seed: number) => {
    const ground = getGroundY(x, seed);
    return range(ground, WORLD_HEIGHT).filter(y => column(x, seed)[y] === BlockType.AIR);
  };

  it('exist under every seeded world, and none under the classic one', () => {
    for (const seed of SEEDS.slice(0, 20)) {
      const cells = range(100, 1000).flatMap(x => openRows(x, seed)).length;
      expect(cells / (900 * 32), `seed ${seed}`).toBeGreaterThan(0.1);
      expect(cells / (900 * 32), `seed ${seed}`).toBeLessThan(0.4);
      // They never reach the bottom of the world.
      expect(range(100, 1000).some(x => column(x, seed)[WORLD_HEIGHT - 1] === BlockType.AIR)).toBe(false);
    }
    expect(range(0, 1000).flatMap(x => openRows(x, CLASSIC_SEED))).toEqual([]);
  });

  it('can be entered from the surface down a staircase of single steps', () => {
    let entrances = 0;
    for (const seed of SEEDS.slice(0, 20)) {
      let found = 0;
      for (let x = 60; x < 1000; x++) {
        if (!isCaveMouth(x, seed) || isCaveMouth(x - 1, seed)) continue;
        let end = x;
        while (isCaveMouth(end + 1, seed)) end++;
        // Follows the floor from either end of the opening while it changes by single steps.
        const depthReached = (from: number, direction: 1 | -1) => {
          const isFloor = (at: number, y: number) =>
            column(at, seed)[y] === BlockType.AIR && column(at, seed)[y + 1] !== BlockType.AIR;
          const first = openRows(from, seed).find(y => isFloor(from, y))!;
          let row = first;
          let deepest = first; // The cave beyond the stairs may lead up again.
          for (let i = 1; i < 40; i++) {
            const next = [row + 1, row, row - 1].find(y => isFloor(from + i * direction, y));
            if (next === undefined) break;
            row = next;
            deepest = Math.max(deepest, row);
          }
          return deepest - first;
        };
        const depth = Math.max(depthReached(x, 1), depthReached(end, -1));
        expect(depth, `seed ${seed}, entrance at ${x}`).toBeGreaterThanOrEqual(6);
        expect(end - x, `seed ${seed}, entrance at ${x}`).toBeLessThan(5);
        found++;
      }
      expect(found, `seed ${seed}`).toBeGreaterThan(0);
      entrances += found;
    }
    expect(entrances / 20).toBeGreaterThan(4);
  });
});
