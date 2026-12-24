import { ANIMAL_DEFS } from '../animalDefinitions';
import {
  isDecorationBlock,
  isNonCollidingBlock,
  isTransparentBlock,
  TILE_SIZE,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  ZOMBIE_FIRST_TICK,
  ZOMBIE_SIGHT_RANGE,
  ZOMBIE_SIGHT_RANGE_VERTICAL,
  ZOMBIE_SPAWN_INTERVAL,
  ZOMBIE_SPAWN_TORCH_DISTANCE,
  ZOMBIE_SUNBURN_INTERVAL,
  ZOMBIE_TORCH_FEAR_RANGE,
} from '../constants';
import { nextId } from '../ids';
import type { GameState } from '../runtime';
import { AnimalType, BlockType } from '../types';
import type { Animal } from '../types';
import { isInCocoaWorld } from '../world';
import type { AnimalIntent } from './animalBehavior';
import type { Intersector } from './updateContext';

/** Columns beyond the edge of the screen in which zombies appear. */
const SPAWN_BAND_TILES = 10;
/** They appear on the player's level: on the surface above, or in the same cave. */
const SPAWN_MAX_ROW_DIFFERENCE = 12;

const isDaylight = ({ timeOfDay }: GameState) => timeOfDay > 1800 && timeOfDay < 5400;

/** The torch closest to a position, up to `range` pixels away, measured in a straight line. */
const findNearestTorch = (state: GameState, x: number, y: number, range: number) => {
  let nearest: { x: number; distance: number } | null = null;
  const minX = Math.max(0, Math.floor((x - range) / TILE_SIZE));
  const maxX = Math.min(WORLD_WIDTH - 1, Math.floor((x + range) / TILE_SIZE));
  const minY = Math.max(0, Math.floor((y - range) / TILE_SIZE));
  const maxY = Math.min(WORLD_HEIGHT - 1, Math.floor((y + range) / TILE_SIZE));
  for (let column = minX; column <= maxX; column++) {
    const blocks = state.world[column];
    for (let row = minY; row <= maxY; row++) {
      if (blocks[row] !== BlockType.TORCH) continue;
      const torchX = (column + 0.5) * TILE_SIZE;
      const distance = Math.hypot(torchX - x, (row + 0.5) * TILE_SIZE - y);
      if (distance <= range && (!nearest || distance < nearest.distance)) nearest = { x: torchX, distance };
    }
  }
  return nearest;
};

/** The row for a zombie's feet in a column, as close to `nearRow` as there is room, or null. */
const findStandingRow = (state: GameState, column: number, nearRow: number): number | null => {
  const blocks = state.world[column];
  const isRoom = (row: number) => blocks[row] === BlockType.AIR || isDecorationBlock(blocks[row]);
  for (let offset = 0; offset <= SPAWN_MAX_ROW_DIFFERENCE; offset++) {
    for (const row of [nearRow - offset, nearRow + offset]) {
      if (row < 1 || row >= WORLD_HEIGHT - 1) continue;
      if (isRoom(row) && isRoom(row - 1) && !isNonCollidingBlock(blocks[row + 1])) return row;
    }
  }
  return null;
};

/** At night, sends zombies in from just outside the screen. Returns the new one, if any. */
export const spawnZombie = (state: GameState): Animal | null => {
  const { player, camera } = state;
  if (state.tick < ZOMBIE_FIRST_TICK || state.tick % ZOMBIE_SPAWN_INTERVAL !== 0) return null;
  if (isDaylight(state) || isInCocoaWorld(player.x)) return null;

  const { width, height, health, attackPattern, maxCount } = ANIMAL_DEFS[AnimalType.ZOMBIE];
  if (state.animals.filter(animal => animal.type === AnimalType.ZOMBIE).length >= maxCount) return null;

  const distance = camera.width / 2 / TILE_SIZE + 2 + Math.random() * SPAWN_BAND_TILES;
  const column = Math.floor(player.x / TILE_SIZE + (Math.random() < 0.5 ? -distance : distance));
  if (column < 0 || column >= WORLD_WIDTH || isInCocoaWorld(column * TILE_SIZE)) return null;
  const row = findStandingRow(state, column, Math.floor((player.y + player.height - 1) / TILE_SIZE));
  if (row === null) return null;

  const x = column * TILE_SIZE + (TILE_SIZE - width) / 2;
  const y = (row + 1) * TILE_SIZE - height - 0.01;
  if (findNearestTorch(state, x, y, ZOMBIE_SPAWN_TORCH_DISTANCE)) return null;

  const zombie: Animal = {
    id: nextId(),
    type: AnimalType.ZOMBIE,
    x,
    y,
    vx: 0,
    vy: 0,
    width,
    height,
    facing: player.x > x ? 1 : -1,
    state: 'idle',
    stateTime: 0,
    health,
    maxHealth: health,
    hurtTime: 0,
    attackCooldown: 0,
    launchCooldown: 0,
    aggro: false,
    poisonTimer: 0,
    poisonTick: 0,
    regenTimer: 0,
    tamed: false,
    attackTimer: 0,
    attackPattern,
    chargeTimer: 0,
  };
  state.animals.push(zombie);
  return zombie;
};

/** Daylight kills zombies under the open sky within seconds. */
export const burnInDaylight = (zombie: Animal, state: GameState): void => {
  if (!isDaylight(state) || state.tick % ZOMBIE_SUNBURN_INTERVAL !== 0) return;
  const column = Math.floor((zombie.x + zombie.width / 2) / TILE_SIZE);
  for (let row = Math.floor(zombie.y / TILE_SIZE); row >= 0; row--) {
    if (!isTransparentBlock(state.world[column][row])) return;
  }
  zombie.health -= 1;
  zombie.hurtTime = 10;
};

/**
 * Walks straight at the player, but not into torchlight: it turns away from a torch or
 * waits at the edge of the light. One that has been hit (`aggro`) no longer cares.
 */
export const getZombieIntent = (zombie: Animal, state: GameState): AnimalIntent => {
  const { player } = state;
  const intent: AnimalIntent = { targetX: null, fleeX: null, isTargetingPlayer: false };
  const centerX = zombie.x + zombie.width / 2;
  const playerX = player.x + player.width / 2;
  const isPlayerSeen =
    Math.abs(playerX - centerX) < ZOMBIE_SIGHT_RANGE && Math.abs(player.y - zombie.y) < ZOMBIE_SIGHT_RANGE_VERTICAL;
  if (!isPlayerSeen) zombie.aggro = false;

  if (!zombie.aggro) {
    const centerY = zombie.y + zombie.height / 2;
    const torch = findNearestTorch(state, centerX, centerY, ZOMBIE_TORCH_FEAR_RANGE + TILE_SIZE);
    if (torch && torch.distance < ZOMBIE_TORCH_FEAR_RANGE) return { ...intent, fleeX: torch.x };
    if (torch && isPlayerSeen && Math.sign(torch.x - centerX) === Math.sign(playerX - centerX)) {
      zombie.state = 'idle';
      zombie.stateTime = 10;
      zombie.facing = playerX > centerX ? 1 : -1;
      return intent;
    }
  }
  // Right on top of the player it stops, instead of turning around on every step.
  if (isPlayerSeen && Math.abs(playerX - centerX) > 4) return { ...intent, targetX: playerX, isTargetingPlayer: true };
  return intent;
};

/** Hits a player it touches. The cooldown is ticked by applyAnimalCombat. */
export const applyZombieTouch = (zombie: Animal, state: GameState, isIntersecting: Intersector): void => {
  const { player } = state;
  if (zombie.attackCooldown > 0 || player.isFlying || !isIntersecting(zombie, player)) return;
  player.health -= ANIMAL_DEFS[AnimalType.ZOMBIE].attackDamage;
  player.hurtTime = 10;
  player.vy = -3;
  zombie.attackCooldown = 60;
  zombie.attackTimer = 15;
};
