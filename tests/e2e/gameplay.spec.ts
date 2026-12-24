import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { INVENTORY_BLOCKS, TILE_SIZE } from '../../src/components/game/constants';
import { BlockType } from '../../src/components/game/types';
import { getSurfaceY } from '../../src/components/game/world/generation';
import { hotbarSlot, openGame, readSave, SPAWN, tileCenter, toScreen } from './helpers';

const panel = (page: Page) => page.locator('.game-inventory-panel');
const bagSlot = (page: Page, type: BlockType) =>
  panel(page).locator('.grid-cols-4 > div').nth(INVENTORY_BLOCKS.indexOf(type));
const gridSlot = (page: Page, index: number) => panel(page).locator('.grid-cols-3 > div').nth(index);
const cursorStack = (page: Page) => page.locator('.fixed.pointer-events-none');

for (const width of [1280, 1920]) {
  test(`every hotbar slot can be clicked on a ${width}px wide screen`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await openGame(page, { items: { [BlockType.GRASS]: 5 }, discovered: INVENTORY_BLOCKS });

    const slots = page.locator('.game-hotbar button');
    await expect(slots).toHaveCount(INVENTORY_BLOCKS.length);
    const blocked = await slots.evaluateAll(buttons =>
      buttons
        .filter(button => {
          const box = button.getBoundingClientRect();
          const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
          return !button.contains(hit);
        })
        .map(button => button.getAttribute('title')),
    );
    expect(blocked).toEqual([]);

    // The selection reaches the game: the grass block can be placed.
    await hotbarSlot(page, BlockType.GRASS).click();
    const target = tileCenter(page, SPAWN, 48, 28);
    await page.mouse.click(target.x, target.y, { button: 'right' });
    expect((await readSave(page)).player.inventory[BlockType.GRASS]).toBe(4);
  });
}

for (const key of ['e', 'Escape']) {
  test(`closing the inventory with ${key} returns cursor and grid items`, async ({ page }) => {
    await openGame(page, { items: { [BlockType.WOOD]: 10, [BlockType.STONE]: 20 } });

    await page.keyboard.press('e');
    await bagSlot(page, BlockType.WOOD).click();
    await gridSlot(page, 0).click();
    await bagSlot(page, BlockType.STONE).click();
    await expect(cursorStack(page)).toBeVisible();
    await page.keyboard.press(key);
    await expect(panel(page)).toBeHidden();

    const { inventory } = (await readSave(page)).player;
    expect(inventory[BlockType.WOOD]).toBe(10);
    expect(inventory[BlockType.STONE]).toBe(20);
    await expect(hotbarSlot(page, BlockType.WOOD)).toHaveText('10');
    await expect(hotbarSlot(page, BlockType.STONE)).toHaveText('20');
  });
}

test('a smelted ingot can be stored and used for crafting', async ({ page }) => {
  const furnace = { x: 48, y: 28 };
  await openGame(page, {
    items: { [BlockType.IRON_ORE]: 1 },
    worldDeltas: [[furnace.x, furnace.y, BlockType.FURNACE]],
    furnaces: {
      [`${furnace.x},${furnace.y}`]: {
        input: null,
        fuel: null,
        output: { type: BlockType.IRON_INGOT, count: 2 },
        progress: 0,
        fuelLeft: 0,
        maxFuel: 0,
      },
    },
  });

  const target = tileCenter(page, SPAWN, furnace.x, furnace.y);
  await page.mouse.click(target.x, target.y, { button: 'right' });
  await expect(page.getByRole('heading', { name: 'Furnace' })).toBeVisible();
  await panel(page).locator('.h-20.w-20').click();
  await bagSlot(page, BlockType.IRON_INGOT).click();
  await expect(cursorStack(page)).toBeHidden();
  await expect(bagSlot(page, BlockType.IRON_INGOT)).toHaveText('2');

  await page.keyboard.press('Escape');
  await page.keyboard.press('e');
  await bagSlot(page, BlockType.IRON_INGOT).click();
  await gridSlot(page, 0).click();
  await expect(gridSlot(page, 0)).toHaveText('2');
});

test('killing the Cocoa Cat counts even though it takes the player down too', async ({ page }) => {
  await page.setViewportSize({ width: 2560, height: 900 });
  const portalX = 1000;
  await openGame(page, {
    // Step out of the portal into the castle; bridge the gap at its first doorway.
    player: { x: portalX * TILE_SIZE, y: (getSurfaceY(portalX) - 4) * TILE_SIZE },
    worldDeltas: [[90030, 32, BlockType.OBSIDIAN]],
  });
  await hotbarSlot(page, BlockType.COCOA_SPEAR).click();

  const throneX = 90070 * TILE_SIZE;
  const player = async () => (await readSave(page)).player;
  await page.keyboard.down('d');
  await expect.poll(async () => (await player()).x, { timeout: 15_000 }).toBeGreaterThan(throneX - 1140);
  await page.keyboard.up('d');
  await page.waitForTimeout(200);

  // The cat paces around its throne, so keep sweeping the spear across it.
  const died = page.getByText('You Died!');
  const position = await player();
  await expect(async () => {
    for (let dx = -400; dx <= 400; dx += 80) {
      if (await died.isVisible()) return;
      const target = toScreen(page, position, throneX + dx, 28 * TILE_SIZE);
      await page.mouse.click(target.x, target.y);
      await page.waitForTimeout(50);
    }
    expect(await died.isVisible()).toBe(true);
  }).toPass({ timeout: 10_000 });

  await page.getByRole('button', { name: 'Respawn' }).click();
  await expect.poll(async () => (await readSave(page)).cocoaCatDefeated).toBe(true);
});

for (const hz of [30, 144]) {
  test(`the game runs at 60 ticks per second on a ${hz} Hz display`, async ({ page }) => {
    await page.addInitScript(rate => {
      let callbacks = new Map<number, FrameRequestCallback>();
      let nextId = 0;
      let nextFrame = performance.now();
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        const now = performance.now();
        if (now >= nextFrame) {
          nextFrame = Math.max(nextFrame + 1000 / rate, now - 50);
          const due = callbacks;
          callbacks = new Map();
          due.forEach(callback => callback(now));
        }
        channel.port2.postMessage(0);
      };
      channel.port2.postMessage(0);
      window.requestAnimationFrame = callback => {
        callbacks.set(++nextId, callback);
        return nextId;
      };
      window.cancelAnimationFrame = id => void callbacks.delete(id);
    }, hz);
    await openGame(page);

    const sample = async () => ({ time: await page.evaluate(() => performance.now()), tick: (await readSave(page)).tick });
    const start = await sample();
    await page.waitForTimeout(2000);
    const end = await sample();
    const ticksPerSecond = ((end.tick - start.tick) * 1000) / (end.time - start.time);
    expect(ticksPerSecond).toBeGreaterThan(54);
    expect(ticksPerSecond).toBeLessThan(66);
  });
}
