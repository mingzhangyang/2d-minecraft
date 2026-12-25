import { SPAWN_X, WORLD_HEIGHT } from '../constants';
import { rand01, smoothNoise } from './noise';
import { CLASSIC_SEED } from './seed';
import { BiomeType, COCOA_WORLD_START_X, getBiome, getGroundY, getSeedAt, isLandingColumn } from './terrainShape';

const TUNNEL_SALT = 30;
const HALL_SALT = 31;
const ENTRANCE_SALT = 32;

/** Solid rows between the ground and the highest cave, so the ground never gives way. */
const CAVE_ROOF = 6;
/** Solid rows at the very bottom of the world. */
const CAVE_BED = 2;
/** No caves under the spawn point: a first shaft straight down is safe. */
const SPAWN_CLEARANCE = 12;
const isUnderSpawn = (x: number) => Math.abs(x - SPAWN_X) <= SPAWN_CLEARANCE;

/** Tunnels follow the lines where the noise crosses its middle; halls sit on its peaks. */
const isNaturalCave = (x: number, y: number, seed: number): boolean => {
  if (isUnderSpawn(x)) return false;
  if (y >= WORLD_HEIGHT - CAVE_BED || y < getGroundY(x, seed) + CAVE_ROOF) return false;
  return (
    Math.abs(smoothNoise(x / 18, y / 6, TUNNEL_SALT, seed) - 0.5) < 0.07 ||
    smoothNoise(x / 12, y / 4, HALL_SALT, seed) > 0.84
  );
};

/** A staircase of single steps from the surface to a cave, then level ground up to it. */
type Entrance = { startX: number; direction: 1 | -1; topY: number; steps: number; length: number };

/** One entrance at most in every stretch of this many columns. */
const ENTRANCE_SPACING = 50;
/** Places to try in each stretch; many do not work out. */
const ENTRANCE_ATTEMPTS = 8;
const ENTRANCE_HEIGHT = 3;
/** Columns over which the staircase is open to the sky: narrow enough to jump across. */
const ENTRANCE_MOUTH = 4;
const MAX_ENTRANCE_LENGTH = 50;

const getEntranceFloor = ({ topY, steps }: Entrance, i: number) => topY + Math.min(i, steps);

const createEntrance = (startX: number, steps: number, seed: number): Entrance | null => {
  // Dig into the rising side, where the tunnel is underground soonest.
  const direction = getGroundY(startX + 8, seed) <= getGroundY(startX - 8, seed) ? 1 : -1;
  const entrance: Entrance = { startX, direction, topY: getGroundY(startX, seed), steps, length: 0 };

  for (let i = -1; i < MAX_ENTRANCE_LENGTH; i++) {
    const x = startX + i * direction;
    if (x < 0 || x >= COCOA_WORLD_START_X || isUnderSpawn(x)) return null;
    const biome = getBiome(x, seed);
    if (biome === BiomeType.OCEAN || biome === BiomeType.SWAMP || biome === BiomeType.VOLCANO) return null;
    if (i <= ENTRANCE_MOUTH && isLandingColumn(x)) return null;
    const floor = getEntranceFloor(entrance, i);
    if (floor >= WORLD_HEIGHT - CAVE_BED) return null;
    // Past the mouth the ground must close over the tunnel.
    if (i > ENTRANCE_MOUTH && floor - ENTRANCE_HEIGHT <= getGroundY(x, seed) + 1) return null;
    if (i > entrance.steps && isNaturalCave(x, floor - 1, seed) && isNaturalCave(x, floor - 2, seed)) {
      return { ...entrance, length: i };
    }
  }
  return null; // It never met a cave.
};

const getEntranceEnds = ({ startX, direction, length }: Entrance) => {
  const endX = startX + direction * length;
  return [Math.min(startX, endX), Math.max(startX, endX)];
};

/**
 * Entrances must not cut through each other's stairs. Those of even stretches keep to
 * their own surroundings, which do not overlap; those of odd ones make way for them.
 */
const isClearOfOthers = (entrance: Entrance, stretch: number, seed: number): boolean => {
  const [from, to] = getEntranceEnds(entrance);
  if (stretch % 2 === 0) {
    const margin = ENTRANCE_SPACING / 2;
    return from >= stretch * ENTRANCE_SPACING - margin && to < (stretch + 1) * ENTRANCE_SPACING + margin;
  }
  return [stretch - 1, stretch + 1].every(neighbour => {
    const other = getEntrance(neighbour, seed);
    if (!other) return true;
    const [otherFrom, otherTo] = getEntranceEnds(other);
    return to < otherFrom - 1 || from > otherTo + 1;
  });
};

const findEntrance = (stretch: number, seed: number): Entrance | null => {
  for (let attempt = 0; attempt < ENTRANCE_ATTEMPTS; attempt++) {
    const startX = Math.floor((stretch + rand01(stretch, attempt * 2, ENTRANCE_SALT, seed)) * ENTRANCE_SPACING);
    const steps = 10 + Math.floor(rand01(stretch, attempt * 2 + 1, ENTRANCE_SALT, seed) * 8);
    const entrance = createEntrance(startX, steps, seed);
    if (entrance && isClearOfOthers(entrance, stretch, seed)) return entrance;
  }
  return null;
};

let entranceCache = { seed: CLASSIC_SEED, stretches: new Map<number, Entrance | null>() };

const getEntrance = (stretch: number, seed: number): Entrance | null => {
  if (entranceCache.seed !== seed) entranceCache = { seed, stretches: new Map() };
  let entrance = entranceCache.stretches.get(stretch);
  if (entrance === undefined) entranceCache.stretches.set(stretch, entrance = findEntrance(stretch, seed));
  return entrance;
};

/** The floor row of every entrance tunnel that passes through a column. */
const getTunnelFloors = (x: number, seed: number): number[] => {
  const floors: number[] = [];
  const stretch = Math.floor(x / ENTRANCE_SPACING);
  for (let s = stretch - 1; s <= stretch + 1; s++) {
    const entrance = getEntrance(s, seed);
    if (!entrance) continue;
    const i = (x - entrance.startX) * entrance.direction;
    if (i >= 0 && i <= entrance.length) floors.push(getEntranceFloor(entrance, i));
  }
  return floors;
};

/** Whether a cave entrance has taken away the ground block of a column. */
export const isCaveMouth = (x: number, seed: number): boolean => {
  if (seed === CLASSIC_SEED) return false;
  const groundY = getGroundY(x, seed);
  return getTunnelFloors(x, seed).some(floor => groundY >= floor - ENTRANCE_HEIGHT && groundY < floor);
};

/** The rows of a column that caves and their entrances hollow out. */
export const getCaveRows = (x: number, worldSeed: number): number[] => {
  const seed = getSeedAt(x, worldSeed);
  if (seed === CLASSIC_SEED) return [];
  const tunnels = getTunnelFloors(x, seed);
  const rows: number[] = [];
  const isInTunnel = (y: number) => tunnels.some(floor => y >= floor - ENTRANCE_HEIGHT && y < floor);
  for (let y = 0; y < WORLD_HEIGHT; y++) {
    if (isInTunnel(y)) rows.push(y);
    // Two rows of floor stay in place, so walking down an entrance is never a fall.
    else if (!tunnels.some(floor => y === floor || y === floor + 1) && isNaturalCave(x, y, seed)) rows.push(y);
  }
  return rows;
};
