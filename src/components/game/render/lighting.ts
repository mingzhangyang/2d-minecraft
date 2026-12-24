import { DECORATION_BLOCKS, TILE_SIZE, WORLD_HEIGHT, WORLD_WIDTH } from '../constants';
import type { GameState } from '../runtime';
import { BlockType } from '../types';
import { getWorldRevision, isInCocoaWorld } from '../world';

export const MAX_LIGHT = 15;
/** Light at or above this level looks fully bright. */
const FULL_BRIGHTNESS_LEVEL = 11;
/** What the player can still make out in complete darkness. */
const MIN_BRIGHTNESS = 0.1;
/** The player's own surroundings are never completely dark, so digging without torches works. */
const PLAYER_GLOW = 0.42;
const PLAYER_GLOW_TILES = 6;

const LIGHT_SOURCES: Partial<Record<BlockType, number>> = {
  [BlockType.TORCH]: 14,
  [BlockType.MAGMA]: 12,
};
/** The sun shines straight down through these at full strength. */
const CLEAR_BLOCKS = new Set<BlockType>([BlockType.AIR, BlockType.TORCH, ...DECORATION_BLOCKS]);
/** Light passes these as easily as air, but they cast a shadow below. */
const THIN_BLOCKS = new Set<BlockType>([
  ...CLEAR_BLOCKS,
  BlockType.LEAVES,
  BlockType.PINE_LEAVES,
  BlockType.PALM_LEAVES,
  BlockType.JUNGLE_LEAVES,
  BlockType.CACTUS,
  BlockType.COCOA_PORTAL,
]);

const TORCH_COLOR = [1, 0.92, 0.75];

/** Light levels of the columns from `minX`, over the full height of the world. */
export type LightMap = {
  minX: number;
  columns: number;
  /** From the sky, 0-15: to be scaled by the time of day. */
  sky: Uint8Array;
  /** From torches and lava, 0-15. */
  torch: Uint8Array;
};

/** Spreads light to the four neighbours, losing one level per open tile and two per solid one. */
const spread = (light: Uint8Array, cost: Uint8Array, columns: number) => {
  const queues: number[][] = Array.from({ length: MAX_LIGHT + 1 }, () => []);
  for (let i = 0; i < light.length; i++) if (light[i] > 1) queues[light[i]].push(i);
  const reach = (i: number, level: number) => {
    const next = level - cost[i];
    if (next <= light[i]) return;
    light[i] = next;
    queues[next].push(i);
  };
  for (let level = MAX_LIGHT; level > 1; level--) {
    for (const i of queues[level]) {
      if (light[i] !== level) continue;
      const row = i % WORLD_HEIGHT;
      if (row > 0) reach(i - 1, level);
      if (row < WORLD_HEIGHT - 1) reach(i + 1, level);
      if (i >= WORLD_HEIGHT) reach(i - WORLD_HEIGHT, level);
      if (i < (columns - 1) * WORLD_HEIGHT) reach(i + WORLD_HEIGHT, level);
    }
  }
};

/** `heldTorch` is the tile of a torch in the player's hand. */
export const computeLight = (
  world: BlockType[][],
  fromX: number,
  toX: number,
  heldTorch: { x: number; y: number } | null = null,
): LightMap => {
  // Light from just outside the range reaches into it.
  const minX = Math.max(0, fromX - MAX_LIGHT);
  const columns = Math.min(WORLD_WIDTH - 1, toX + MAX_LIGHT) - minX + 1;
  const sky = new Uint8Array(columns * WORLD_HEIGHT);
  const torch = new Uint8Array(columns * WORLD_HEIGHT);
  const cost = new Uint8Array(columns * WORLD_HEIGHT);

  for (let column = 0; column < columns; column++) {
    const x = minX + column;
    const blocks = world[x];
    // The castle in the Cocoa world has no dark corners: its roof must not hide the boss.
    const isAlwaysLit = isInCocoaWorld(x * TILE_SIZE);
    let isOpen = true;
    for (let y = 0; y < WORLD_HEIGHT; y++) {
      const i = column * WORLD_HEIGHT + y;
      const block = blocks[y];
      isOpen &&= CLEAR_BLOCKS.has(block);
      if (isOpen || isAlwaysLit) sky[i] = MAX_LIGHT;
      torch[i] = LIGHT_SOURCES[block] ?? 0;
      cost[i] = THIN_BLOCKS.has(block) ? 1 : 2;
    }
  }
  if (heldTorch) {
    const i = (heldTorch.x - minX) * WORLD_HEIGHT + heldTorch.y;
    if (i >= 0 && i < torch.length) torch[i] = LIGHT_SOURCES[BlockType.TORCH]!;
  }

  spread(sky, cost, columns);
  spread(torch, cost, columns);
  return { minX, columns, sky, torch };
};

const toBrightness = (level: number) => Math.min(1, level / FULL_BRIGHTNESS_LEVEL);

// Spreading the light again is only needed when the view, a block or the held torch moves on.
let lastMap: { world: BlockType[][]; key: string; map: LightMap } | null = null;

const getLightMap = (state: GameState, fromX: number, toX: number): LightMap => {
  const { player, world } = state;
  const isHoldingTorch = state.selectedBlock === BlockType.TORCH && player.inventory[BlockType.TORCH] > 0;
  const heldTorch = isHoldingTorch
    ? {
        x: Math.floor((player.x + player.width / 2) / TILE_SIZE),
        y: Math.floor((player.y + player.height / 2) / TILE_SIZE),
      }
    : null;
  const key = [fromX, toX, getWorldRevision(world), heldTorch?.x, heldTorch?.y].join();
  if (lastMap?.world !== world || lastMap.key !== key) {
    lastMap = { world, key, map: computeLight(world, fromX, toX, heldTorch) };
  }
  return lastMap.map;
};

let shade: OffscreenCanvas | null = null;

/**
 * Darkens the finished picture tile by tile. `skyColor` is the daylight, white at noon,
 * as red, green and blue from 0 to 1. The shade is drawn at one pixel per tile and scaled
 * up, which blends the light smoothly from one tile to the next.
 */
export const drawLighting = (
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  state: GameState,
  skyColor: number[],
) => {
  const { camera, player } = state;
  // One tile more on every side, to blend with at the edges of the screen.
  const fromX = Math.max(0, Math.floor(camera.x / TILE_SIZE) - 1);
  const toX = Math.min(WORLD_WIDTH - 1, Math.floor((camera.x + canvas.width) / TILE_SIZE) + 1);
  const fromY = Math.max(0, Math.floor(camera.y / TILE_SIZE) - 1);
  const toY = Math.min(WORLD_HEIGHT - 1, Math.floor((camera.y + canvas.height) / TILE_SIZE) + 1);
  const width = toX - fromX + 1;
  const height = toY - fromY + 1;
  if (width < 1 || height < 1) return;

  const light = getLightMap(state, fromX, toX);
  const playerTileX = (player.x + player.width / 2) / TILE_SIZE - 0.5;
  const playerTileY = (player.y + player.height / 2) / TILE_SIZE - 0.5;
  const image = new ImageData(width, height);
  let isFullyLit = true;
  for (let y = fromY; y <= toY; y++) {
    for (let x = fromX; x <= toX; x++) {
      const i = (x - light.minX) * WORLD_HEIGHT + y;
      const sky = toBrightness(light.sky[i]);
      const torch = toBrightness(light.torch[i]);
      const distance = Math.hypot(x - playerTileX, y - playerTileY) / PLAYER_GLOW_TILES;
      const least = Math.max(MIN_BRIGHTNESS, PLAYER_GLOW * (1 - distance * distance));
      const pixel = ((y - fromY) * width + x - fromX) * 4;
      for (let c = 0; c < 3; c++) {
        const value = Math.floor(Math.max(least, sky * skyColor[c], torch * TORCH_COLOR[c]) * 255);
        image.data[pixel + c] = value;
        if (value < 255) isFullyLit = false;
      }
      image.data[pixel + 3] = 255;
    }
  }
  if (isFullyLit) return;

  shade ??= new OffscreenCanvas(width, height);
  if (shade.width !== width) shade.width = width;
  if (shade.height !== height) shade.height = height;
  const shadeCtx = shade.getContext('2d');
  if (!shadeCtx) return;
  shadeCtx.putImageData(image, 0, 0);

  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(
    shade,
    fromX * TILE_SIZE - camera.x,
    fromY * TILE_SIZE - camera.y,
    width * TILE_SIZE,
    height * TILE_SIZE,
  );
  ctx.restore();
};
