import { describe, expect, it } from 'vitest';
import { WORLD_HEIGHT } from '../constants';
import { BlockType } from '../types';
import { generateWorld, getWorldGroundY, getWorldRevision, THRONE_CENTER_X, THRONE_TOP_Y } from '../world';
import { computeLight, MAX_LIGHT } from './lighting';

const X = 50;

/** A level cave with nothing but rock around it, 20 rows below the ground. */
const createCave = () => {
  const world = generateWorld();
  const row = getWorldGroundY(world, X) + 20;
  for (let x = X - 10; x <= X + 10; x++) world[x][row] = BlockType.AIR;
  return { world, row };
};

const lightAt = (light: ReturnType<typeof computeLight>, x: number, y: number) => {
  const i = (x - light.minX) * WORLD_HEIGHT + y;
  return { sky: light.sky[i], torch: light.torch[i] };
};

describe('computeLight', () => {
  it('leaves the surface bright and caves dark', () => {
    const { world, row } = createCave();
    const light = computeLight(world, X - 5, X + 5);
    expect(lightAt(light, X, getWorldGroundY(world, X) - 1).sky).toBe(MAX_LIGHT);
    // The ground block itself and the one below it still look fully lit.
    expect(lightAt(light, X, getWorldGroundY(world, X) + 1).sky).toBeGreaterThanOrEqual(11);
    expect(lightAt(light, X, row)).toEqual({ sky: 0, torch: 0 });
  });

  it('lets a torch light up a cave, less with every tile and hardly through rock', () => {
    const { world, row } = createCave();
    world[X][row] = BlockType.TORCH;
    const light = computeLight(world, X - 5, X + 5);
    const along = [0, 1, 2, 5].map(distance => lightAt(light, X + distance, row).torch);
    expect(along).toEqual([14, 13, 12, 9]);
    expect(lightAt(light, X, row + 5).torch).toBe(4);
  });

  it('lights the way with a torch in the hand', () => {
    const { world, row } = createCave();
    const light = computeLight(world, X - 5, X + 5, { x: X + 2, y: row });
    expect(lightAt(light, X, row).torch).toBe(12);
  });

  it('lets daylight fall down a shaft', () => {
    const { world, row } = createCave();
    for (let y = getWorldGroundY(world, X); y < row; y++) world[X][y] = BlockType.AIR;
    const light = computeLight(world, X - 5, X + 5);
    expect(lightAt(light, X, row).sky).toBe(MAX_LIGHT);
    expect(lightAt(light, X + 3, row).sky).toBe(MAX_LIGHT - 3);
  });

  it('keeps the boss fight under the castle roof bright', () => {
    const light = computeLight(generateWorld(123), THRONE_CENTER_X - 5, THRONE_CENTER_X + 5);
    expect(lightAt(light, THRONE_CENTER_X, THRONE_TOP_Y - 1).sky).toBe(MAX_LIGHT);
  });

  it('is told about every changed block', () => {
    const { world, row } = createCave();
    const before = getWorldRevision(world);
    world[X][row] = BlockType.TORCH;
    expect(getWorldRevision(world)).toBeGreaterThan(before);
  });
});
