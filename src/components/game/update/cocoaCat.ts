import { ANIMAL_DEFS } from '../animalDefinitions';
import {
  ANIMAL_DESPAWN_DISTANCE,
  COCOA_CAT_CHASE_SPEED,
  COCOA_CAT_GIVE_UP_RANGE,
  COCOA_CAT_HIGH_LEAP_VELOCITY,
  COCOA_CAT_MAX_LEAP_SPEED,
  COCOA_CAT_POUNCE_INTERVAL,
  COCOA_CAT_POUNCE_RANGE,
  COCOA_CAT_POUNCE_VELOCITY,
  COCOA_CAT_SIGHT_RANGE,
  COCOA_CAT_TOUCH_COOLDOWN,
  COCOA_CAT_TOUCH_DAMAGE,
  COCOA_CAT_WINDUP_TICKS,
  GRAVITY,
  TILE_SIZE,
} from '../constants';
import { nextId } from '../ids';
import { hasFullCocoaArmor } from '../runtime';
import type { GameState } from '../runtime';
import { AnimalType } from '../types';
import type { Animal } from '../types';
import { THRONE_CENTER_X, THRONE_TOP_Y } from '../world';
import type { Intersector } from './updateContext';

const THRONE_X = (THRONE_CENTER_X + 0.5) * TILE_SIZE;

/**
 * Puts the Cocoa Cat on top of its throne whenever the player is around, unless it
 * was defeated. Animals are not saved, so this also brings it back after a reload.
 */
export const spawnCocoaCat = (state: GameState): void => {
  if (state.cocoaCatDefeated) return;
  if (Math.abs(state.player.x - THRONE_X) >= ANIMAL_DESPAWN_DISTANCE) return;
  if (state.animals.some(animal => animal.type === AnimalType.COCOA_CAT)) return;

  const { width, height, health, attackPattern } = ANIMAL_DEFS[AnimalType.COCOA_CAT];
  state.animals.push({
    id: nextId(),
    type: AnimalType.COCOA_CAT,
    x: THRONE_X - width / 2,
    y: THRONE_TOP_Y * TILE_SIZE - height - 0.01,
    vx: 0,
    vy: 0,
    width,
    height,
    facing: -1,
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
  });
};

/** Full Cocoa armour makes the player one of its own. */
const canHurtPlayer = ({ player }: GameState): boolean => !hasFullCocoaArmor(player) && !player.isFlying;

/** Leaps so that the cat comes down where the player is standing right now. */
const leap = (animal: Animal, distance: number, velocity: number): void => {
  const airTicks = (-2 * velocity) / GRAVITY;
  const speed = Math.min(Math.abs(distance) / airTicks, COCOA_CAT_MAX_LEAP_SPEED);
  animal.state = 'launching';
  animal.vy = velocity;
  animal.vx = speed * animal.facing;
};

/**
 * Decides the boss's next move: rest on the throne, chase, crouch ('attacking'),
 * pounce ('launching'), then catch its breath ('idle') before chasing again.
 * Must be called before applyAnimalPhysics, which ends a pounce on landing.
 */
export const applyCocoaCatMovement = (animal: Animal, state: GameState): void => {
  const { player } = state;
  const distance = player.x + player.width / 2 - (animal.x + animal.width / 2);

  if (animal.state === 'launching') {
    // A wall stops horizontal movement; keep pushing so the leap can clear its edge.
    if (animal.vx === 0) animal.vx = COCOA_CAT_CHASE_SPEED * animal.facing;
    return;
  }

  const range = animal.aggro ? COCOA_CAT_GIVE_UP_RANGE : COCOA_CAT_SIGHT_RANGE;
  const isHunting = canHurtPlayer(state) && Math.abs(distance) < range;
  const isCatchingBreath = animal.aggro && animal.state === 'idle' && animal.stateTime > 0;
  animal.aggro = isHunting;
  if (!isHunting || isCatchingBreath) {
    animal.state = 'idle';
    animal.vx = 0;
    return;
  }

  animal.facing = distance > 0 ? 1 : -1;
  const isPlayerAbove = player.y + player.height < animal.y;

  if (animal.state === 'attacking') {
    animal.vx = 0;
    if (animal.chargeTimer <= 0) {
      leap(animal, distance, isPlayerAbove ? COCOA_CAT_HIGH_LEAP_VELOCITY : COCOA_CAT_POUNCE_VELOCITY);
      animal.launchCooldown = COCOA_CAT_POUNCE_INTERVAL;
    }
    return;
  }

  const isGrounded = animal.vy === 0;
  if (isGrounded && animal.launchCooldown <= 0 && Math.abs(distance) < COCOA_CAT_POUNCE_RANGE) {
    animal.state = 'attacking';
    animal.chargeTimer = COCOA_CAT_WINDUP_TICKS;
    animal.vx = 0;
    return;
  }

  // Physics zeroes vx when the cat walks into a wall, such as its own throne.
  const isBlocked = animal.state === 'walking' && animal.vx === 0;
  animal.state = 'walking';
  animal.vx = COCOA_CAT_CHASE_SPEED * animal.facing;
  if (isBlocked && isGrounded) leap(animal, distance, COCOA_CAT_HIGH_LEAP_VELOCITY);
};

/** Hurts the player on contact, at most once per cooldown. Ticked by applyAnimalCombat. */
export const applyCocoaCatTouch = (animal: Animal, state: GameState, isIntersecting: Intersector): void => {
  const { player } = state;
  if (animal.attackCooldown > 0 || !canHurtPlayer(state) || !isIntersecting(animal, player)) return;

  player.health -= COCOA_CAT_TOUCH_DAMAGE;
  player.hurtTime = 10;
  player.vy = -3;
  animal.attackCooldown = COCOA_CAT_TOUCH_COOLDOWN;
  animal.attackTimer = 15;
};
