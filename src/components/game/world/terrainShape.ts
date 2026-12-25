import { SPAWN_X, TILE_SIZE, WORLD_HEIGHT } from '../constants';
import { rand01 } from './noise';
import { CLASSIC_SEED } from './seed';

export const enum BiomeType {
  FOREST = 0,
  DESERT = 1,
  SNOW = 2,
  OCEAN = 3,
  MOUNTAIN = 4,
  SNOWY_MOUNTAIN = 5,
  VOLCANO = 6,
  SWAMP = 7,
  JUNGLE = 8,
  BADLANDS = 9,
}

export const COCOA_WORLD_START_X = 89000;
export const WORLD_WATER_LEVEL = Math.floor(WORLD_HEIGHT / 2);
/** Portals into the Cocoa world. */
export const ENTRY_PORTAL_COLUMNS = [1000, 2000, 3000];
export const PORTAL_COLUMNS = [...ENTRY_PORTAL_COLUMNS, 89995];

const BIOME_WIDTH = 100;
/** After this many biomes the forest comes round again; the entry portals stand in it. */
const BIOMES_PER_LAP = 10;
/** Dying costs the current stretch of the journey, not all of it. */
export const RESPAWN_REGION_COLUMNS = BIOME_WIDTH;
/** Keeps respawns clear of the portals, which stand at the start of a region. */
export const RESPAWN_OFFSET_COLUMNS = 10;

const BIOME_ORDER_SALT = 20;
const HILL_PHASE_SALT = 21;

/** Whether a horizontal pixel position lies in the Cocoa world behind the portals. */
export const isInCocoaWorld = (x: number): boolean => x >= COCOA_WORLD_START_X * TILE_SIZE;

/** The Cocoa world is the same in every game: the boss fight is built around it. */
export const getSeedAt = (x: number, seed: number) => (x >= COCOA_WORLD_START_X ? CLASSIC_SEED : seed);

/** What a seed decides about the lie of the land, kept because every column asks for it. */
type Landscape = { seed: number; hillPhases: number[]; laps: Map<number, BiomeType[]> };
let landscape: Landscape = { seed: CLASSIC_SEED, hillPhases: [], laps: new Map() };

const getLandscape = (seed: number): Landscape => {
  if (landscape.seed !== seed) {
    const hillPhases = [0, 1, 2].map(i => rand01(i, 0, HILL_PHASE_SALT, seed) * Math.PI * 2);
    landscape = { seed, hillPhases, laps: new Map() };
  }
  return landscape;
};

const isGentle = (biome: BiomeType) =>
  biome === BiomeType.DESERT || biome === BiomeType.SNOW ||
  biome === BiomeType.SWAMP || biome === BiomeType.BADLANDS;
const isBarrier = (biome: BiomeType) => biome === BiomeType.OCEAN || biome === BiomeType.VOLCANO;

/** Every lap has all ten biomes: first the forest, then the others in a random order. */
const createLap = (lap: number, seed: number): BiomeType[] => {
  const others = Array.from({ length: BIOMES_PER_LAP - 1 }, (_, i) => (i + 1) as BiomeType);
  const rank = new Map(others.map(biome => [biome, rand01(lap, biome, BIOME_ORDER_SALT, seed)]));
  others.sort((a, b) => rank.get(a)! - rank.get(b)!);
  const swap = (i: number, j: number) => { [others[i], others[j]] = [others[j], others[i]]; };

  // The first steps out of the starting forest stay free of big cats, sea and lava.
  if (lap === 0 && !isGentle(others[0])) swap(0, others.findIndex(isGentle));
  // The way back to a portal after dying behind it starts on this last stretch.
  const last = others.length - 1;
  if (isBarrier(others[last])) swap(last, others.findIndex((biome, i) => i > 0 && !isBarrier(biome)));
  return [BiomeType.FOREST, ...others];
};

export const getBiome = (x: number, seed: number = CLASSIC_SEED): BiomeType => {
  const region = Math.floor(x / BIOME_WIDTH);
  if (getSeedAt(x, seed) === CLASSIC_SEED) return region % BIOMES_PER_LAP as BiomeType;
  const { laps } = getLandscape(seed);
  const lap = Math.floor(region / BIOMES_PER_LAP);
  let order = laps.get(lap);
  if (!order) laps.set(lap, order = createLap(lap, seed));
  return order[region % BIOMES_PER_LAP];
};

/** Position within the biome, from 0 at its west end to 1 at its east end. */
export const getBiomePosition = (x: number) => (x % BIOME_WIDTH) / BIOME_WIDTH;

/** Columns from the nearer edge of the biome. */
const getEdgeDistance = (x: number) => Math.min(x % BIOME_WIDTH, BIOME_WIDTH - 1 - (x % BIOME_WIDTH));

/** Hills level out over this many columns towards the edge of a biome. */
const HILL_FADE_COLUMNS = 20;

/**
 * Hills up to six rows high. In the classic world the biomes happen to meet at similar
 * heights. With random hills they would end in cliffs, so a seeded world levels them out
 * there, and spreads the height over three waves the player can always climb.
 */
const getHillOffset = (x: number, seed: number) => {
  if (seed === CLASSIC_SEED) return Math.sin(x / 8) * 4 + Math.sin(x / 3) * 2;
  const [a, b, c] = getLandscape(seed).hillPhases;
  const hills = Math.sin(x / 8 + a) * 3 + Math.sin(x / 3 + b) * 1.5 + Math.sin(x / 21 + c) * 1.5;
  return hills * Math.min(1, getEdgeDistance(x) / HILL_FADE_COLUMNS);
};

/** The row of the topmost ground block as generated: the sea floor where there is sea. */
export const getGroundY = (x: number, seed: number = CLASSIC_SEED): number => {
  if (x >= COCOA_WORLD_START_X) return WORLD_WATER_LEVEL;
  const biome = getBiome(x, seed);
  const biomePos = getBiomePosition(x);
  let heightOffset = getHillOffset(x, seed);
  const mountainHeight = Math.sin(biomePos * Math.PI);
  const isClassic = seed === CLASSIC_SEED;

  if (biome === BiomeType.MOUNTAIN) {
    heightOffset -= mountainHeight * 25;
  } else if (biome === BiomeType.SNOWY_MOUNTAIN) {
    heightOffset -= mountainHeight * 15;
  } else if (biome === BiomeType.VOLCANO) {
    heightOffset -= mountainHeight * 20;
    if (biomePos > 0.4 && biomePos < 0.6) {
      // The crater: a pit with sheer walls in the classic world, a bowl in the others.
      heightOffset += isClassic ? 5 : Math.min(5, (0.1 - Math.abs(biomePos - 0.5)) * BIOME_WIDTH);
    }
  } else if (biome === BiomeType.SWAMP) {
    heightOffset += isClassic ? 2 : Math.min(2, getEdgeDistance(x));
  } else if (biome === BiomeType.BADLANDS) {
    heightOffset -= mountainHeight * 15;
  }

  const groundY = Math.floor(WORLD_HEIGHT / 2 + heightOffset);
  if (biome === BiomeType.OCEAN) return groundY + 8;
  if (biome === BiomeType.SWAMP) return groundY + 1;
  return groundY;
};

/** The row of the surface as generated: the water's where there is sea. */
export const getSurfaceY = (x: number, seed: number = CLASSIC_SEED): number =>
  getBiome(x, seed) === BiomeType.OCEAN ? WORLD_WATER_LEVEL : getGroundY(x, seed);

/** Around the places where the player comes back to life, except the spawn point. */
export const isNearRespawn = (x: number): boolean =>
  Math.abs((x % RESPAWN_REGION_COLUMNS) - RESPAWN_OFFSET_COLUMNS) <= 4 ||
  PORTAL_COLUMNS.some(portalX => Math.abs(x - portalX + RESPAWN_OFFSET_COLUMNS) <= 4);

/** Columns where the player may appear, or needs firm ground to reach a portal. */
export const isLandingColumn = (x: number): boolean =>
  Math.abs(x - SPAWN_X) <= 15 ||
  isNearRespawn(x) ||
  PORTAL_COLUMNS.some(portalX => Math.abs(x - portalX) <= 12);
