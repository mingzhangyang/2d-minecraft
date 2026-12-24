import type { Page } from '@playwright/test';
import { INVENTORY_BLOCKS, MAX_DURABILITY, TILE_SIZE } from '../../src/components/game/constants';
import { BlockType } from '../../src/components/game/types';

const SAVE_KEY = 'blockbuilder_save_v2';
const PLAYER_WIDTH = 24;
const PLAYER_HEIGHT = 48;

type SaveOptions = {
  items?: Partial<Record<BlockType, number>>;
  discovered?: BlockType[];
  player?: { x: number; y: number };
  health?: number;
  hunger?: number;
  furnaces?: Record<string, unknown>;
  worldDeltas?: Array<[number, number, BlockType]>;
};

/**
 * The default spawn on the forest surface, one pixel above the ground: a player
 * placed exactly on the tile boundary counts as inside it and gets pushed sideways.
 */
export const SPAWN = { x: 50 * TILE_SIZE, y: 911 };

/**
 * Starts the game from a crafted save, so tests set up state without touching internals.
 * `damage` can break the save before the game reads it.
 */
export async function openGame(
  page: Page,
  options: SaveOptions = {},
  damage: (save: Record<string, any>) => void = () => {},
) {
  const items = options.items ?? {};
  const discovered = [...Object.keys(items).map(Number), ...(options.discovered ?? [])];
  const save = {
    version: 2,
    tick: 0,
    timeOfDay: 3600,
    weather: 'CLEAR',
    cocoaCatDefeated: false,
    discoveredItems: Object.fromEntries(discovered.map(type => [type, true])),
    furnaces: options.furnaces ?? {},
    player: {
      ...(options.player ?? SPAWN),
      health: options.health ?? 10, maxHealth: 10,
      hunger: options.hunger ?? 10, maxHunger: 10,
      exhaustion: 0,
      poisonTimer: 0, poisonTick: 0,
      isFlying: false,
      inventory: items,
      durability: MAX_DURABILITY,
    },
    worldDeltas: options.worldDeltas ?? [],
  };
  damage(save);
  await page.addInitScript(([key, value]) => {
    // Only on the first load, so a test that reloads sees the game's own save.
    if (sessionStorage.getItem('save-seeded')) return;
    sessionStorage.setItem('save-seeded', '1');
    localStorage.setItem(key, value);
  }, [SAVE_KEY, JSON.stringify(save)]);
  await page.goto('/');
  await page.locator('.game-hotbar').waitFor();
  await page.waitForTimeout(100); // let the first frames position the camera
}

/** Triggers the game's own save and returns it: the state that would survive a reload. */
export const readSave = (page: Page) =>
  page.evaluate(key => {
    window.dispatchEvent(new Event('beforeunload'));
    return JSON.parse(localStorage.getItem(key)!);
  }, SAVE_KEY);

/** Screen position of a world pixel. The camera is centred on the player. */
export function toScreen(page: Page, player: { x: number; y: number }, worldX: number, worldY: number) {
  const { width, height } = page.viewportSize()!;
  return {
    x: worldX - (player.x + PLAYER_WIDTH / 2 - width / 2),
    y: worldY - (player.y + PLAYER_HEIGHT / 2 - height / 2),
  };
}

export const tileCenter = (page: Page, player: { x: number; y: number }, tileX: number, tileY: number) =>
  toScreen(page, player, (tileX + 0.5) * TILE_SIZE, (tileY + 0.5) * TILE_SIZE);

export const hotbarSlot = (page: Page, type: BlockType) =>
  page.locator(`.game-hotbar button[title=${BlockType[type]}]`);

export const panel = (page: Page) => page.locator('.game-inventory-panel');
export const bagSlot = (page: Page, type: BlockType) =>
  panel(page).locator('.grid-cols-4 > div').nth(INVENTORY_BLOCKS.indexOf(type));
export const gridSlot = (page: Page, index: number) => panel(page).locator('.grid-cols-3 > div').nth(index);

/** Lays out one item per listed grid slot (0-8), takes the result and stores it. */
export async function craft(page: Page, layout: [BlockType, number[]][], result: BlockType) {
  for (const [type, slots] of layout) {
    await bagSlot(page, type).click();
    for (const slot of slots) await gridSlot(page, slot).click({ button: 'right' });
    // Whatever is left on the cursor goes back into the bag.
    if (await page.locator('.fixed.pointer-events-none').isVisible()) await bagSlot(page, type).click();
  }
  await panel(page).locator('.h-20.w-20').click();
  await bagSlot(page, result).click();
}
