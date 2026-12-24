import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { COCOA_ARMOUR_BLOCKS, COCOA_REWARD_BLOCKS, COCOA_TOOL_BLOCKS, TILE_SIZE } from '../../src/components/game/constants';
import { BlockType } from '../../src/components/game/types';
import { generateBaseColumnSync, getSurfaceY } from '../../src/components/game/world/generation';
import { bagSlot, gridSlot, hotbarSlot, openGame, panel, readSave, tileCenter } from './helpers';

const CANVAS = '.game-canvas';
const goal = (page: Page) => page.locator('.game-goal');
const count = async (page: Page, type: BlockType): Promise<number> =>
  (await readSave(page)).player.inventory[type] ?? 0;

/** The block at a position, from the generated world plus the saved edits. */
async function blockAt(page: Page, x: number, y: number): Promise<BlockType> {
  const edit = (await readSave(page)).worldDeltas.find(([ex, ey]: number[]) => ex === x && ey === y);
  return edit ? edit[2] : generateBaseColumnSync(x)[y];
}

/** Holds the left button on a block until it is gone. */
async function mine(page: Page, x: number, y: number) {
  expect(await blockAt(page, x, y), `block at ${x},${y}`).not.toBe(BlockType.AIR);
  const target = tileCenter(page, (await readSave(page)).player, x, y);
  await page.mouse.move(target.x, target.y);
  await page.mouse.down();
  await expect
    .poll(() => blockAt(page, x, y), { message: `mine ${x},${y}`, intervals: [50], timeout: 5_000 })
    .toBe(BlockType.AIR);
  await page.mouse.up();
}

/** Digs straight down until the player's feet stand in `row`. */
async function digDownTo(page: Page, column: number, row: number) {
  const feetY = async () => (await readSave(page)).player.y + 48;
  for (;;) {
    // The camera follows the player, so aim only after the fall is over.
    let y = NaN;
    await expect.poll(async () => y === (y = await feetY()), { intervals: [50] }).toBe(true);
    const feetRow = Math.floor((y - 1) / TILE_SIZE);
    if (feetRow >= row) return;
    await mine(page, column, feetRow + 1);
  }
}

/** Lays out one item per listed grid slot (0-8), takes the result and stores it. */
async function craft(page: Page, layout: [BlockType, number[]][], result: BlockType) {
  for (const [type, slots] of layout) {
    await bagSlot(page, type).click();
    for (const slot of slots) await gridSlot(page, slot).click({ button: 'right' });
    // Whatever is left on the cursor goes back into the bag.
    if (await page.locator('.fixed.pointer-events-none').isVisible()) await bagSlot(page, type).click();
  }
  await panel(page).locator('.h-20.w-20').click();
  await bagSlot(page, result).click();
}

test('a new player starts with nothing, also after a reload', async ({ page }) => {
  await page.goto('/');
  await expect(goal(page)).toContainText('Goal 1/5: Chop down a tree');
  for (const reload of [false, true]) {
    if (reload) await page.reload();
    await page.locator(CANVAS).waitFor();
    await page.waitForTimeout(300);
    await expect(page.locator('.game-hotbar button')).toHaveCount(0);
    const { inventory } = (await readSave(page)).player;
    expect(Object.values(inventory).every(amount => amount === 0)).toBe(true);
  }
});

test('an older save keeps its Cocoa tools and all other progress', async ({ page }) => {
  await openGame(page, {
    items: { ...Object.fromEntries(COCOA_REWARD_BLOCKS.map(item => [item, 1])), [BlockType.STONE]: 20 },
    worldDeltas: [[48, 28, BlockType.BRICKS]],
  }, save => {
    save.cocoaCatDefeated = true;
    save.tick = 72_000;
  });
  for (let load = 0; load < 2; load++) {
    if (load > 0) await page.reload();
    for (const tool of COCOA_TOOL_BLOCKS) await expect(hotbarSlot(page, tool)).toHaveText('1');
    await expect(hotbarSlot(page, BlockType.STONE)).toHaveText('20');
    const save = await readSave(page);
    expect(save.cocoaCatDefeated).toBe(true);
    expect(save.tick).toBeGreaterThanOrEqual(72_000);
    expect(save.worldDeltas).toEqual([[48, 28, BlockType.BRICKS]]);
    await expect(goal(page)).toHaveCount(0);
  }
});

test('dirt can be picked up, placed, and survives a reload', async ({ page }) => {
  await openGame(page, { worldDeltas: [[48, 28, BlockType.DIRT], [49, 27, BlockType.DIRT]] });
  // Dirt is the default selection; no slot has to be clicked first.
  await mine(page, 48, 28);
  await mine(page, 49, 27);
  await expect.poll(() => count(page, BlockType.DIRT)).toBe(2);

  const target = tileCenter(page, (await readSave(page)).player, 48, 28);
  await page.mouse.click(target.x, target.y, { button: 'right' });
  await expect(hotbarSlot(page, BlockType.DIRT)).toHaveText('1');

  await page.reload();
  await expect(hotbarSlot(page, BlockType.DIRT)).toHaveText('1');
  expect((await readSave(page)).worldDeltas).toContainEqual([48, 28, BlockType.DIRT]);
});

test('from empty hands to an iron sword, following the goals', async ({ page }) => {
  test.setTimeout(150_000);
  await openGame(page);
  await expect(goal(page)).toContainText('1/5: Chop down a tree');

  // Trunks stand a few columns east of the spawn point, within reach.
  for (const [x, y] of [[53, 30], [53, 29], [54, 30]]) await mine(page, x, y);
  await expect.poll(() => count(page, BlockType.WOOD)).toBe(3);
  await expect(goal(page)).toContainText('2/5: Make a pickaxe');

  const { WOOD, PLANKS, STICK, STONE, IRON_ORE, IRON_INGOT } = BlockType;
  await page.keyboard.press('e');
  await expect(goal(page)).toContainText('log');
  for (let i = 0; i < 3; i++) await craft(page, [[WOOD, [0]]], PLANKS);
  await expect(goal(page)).toContainText('Stack 2 planks');
  for (let i = 0; i < 2; i++) await craft(page, [[PLANKS, [0, 3]]], STICK);
  await expect(goal(page)).toContainText('3 planks in a row');
  await craft(page, [[PLANKS, [0, 1, 2]], [STICK, [4, 7]]], BlockType.WOODEN_PICKAXE);
  await expect(goal(page)).toContainText('3/5: Smelt iron');
  await page.keyboard.press('e');

  await hotbarSlot(page, BlockType.WOODEN_PICKAXE).click();
  await digDownTo(page, 50, 41);
  await mine(page, 51, 41);
  await mine(page, 51, 40);
  await mine(page, 49, 41);
  await mine(page, 49, 40);
  await expect.poll(() => count(page, STONE)).toBeGreaterThanOrEqual(11);
  await page.keyboard.press('e');
  await craft(page, [[STONE, [0, 1, 2]], [STICK, [4, 7]]], BlockType.STONE_PICKAXE);
  await craft(page, [[STONE, [0, 1, 2, 3, 5, 6, 7, 8]]], BlockType.FURNACE);
  await page.keyboard.press('e');

  // Iron ore lies at (52, 42) and (49, 51); tunnel to it from the shaft.
  await hotbarSlot(page, BlockType.STONE_PICKAXE).click();
  await digDownTo(page, 50, 42);
  for (const x of [51, 52]) await mine(page, x, 42);
  await digDownTo(page, 50, 51);
  await mine(page, 49, 51);
  await expect.poll(() => count(page, IRON_ORE)).toBe(2);

  await hotbarSlot(page, BlockType.FURNACE).click();
  const furnace = tileCenter(page, (await readSave(page)).player, 49, 51);
  await page.mouse.click(furnace.x, furnace.y, { button: 'right' });
  await expect(goal(page)).toContainText('right-click it');
  await page.mouse.click(furnace.x, furnace.y, { button: 'right' });
  await expect(page.getByRole('heading', { name: 'Furnace' })).toBeVisible();
  const furnaceSlots = panel(page).locator('.flex-col > .h-16.w-16');
  await bagSlot(page, IRON_ORE).click();
  await furnaceSlots.nth(0).click();
  await bagSlot(page, PLANKS).click();
  await furnaceSlots.nth(1).click();
  await expect(panel(page).locator('.h-20.w-20')).toHaveText('2', { timeout: 40_000 });
  await panel(page).locator('.h-20.w-20').click();
  await bagSlot(page, IRON_INGOT).click();
  await expect(goal(page)).toContainText('4/5: Find the portal');
  await page.keyboard.press('Escape');

  await page.keyboard.press('e');
  await craft(page, [[IRON_INGOT, [0, 3]], [STICK, [6]]], BlockType.IRON_SWORD);
  await page.keyboard.press('e');
  await expect(hotbarSlot(page, BlockType.IRON_SWORD)).toHaveText('1');
});

test('the portal can be opened by hand, and dying behind it leads back to it', async ({ page }) => {
  await openGame(page, {
    items: { [BlockType.IRON_INGOT]: 1 },
    player: { x: 997 * TILE_SIZE, y: getSurfaceY(997) * TILE_SIZE - 49 },
  });
  await expect(goal(page)).toContainText('Break a block out of its brown frame');
  await page.keyboard.down('d');
  await page.waitForTimeout(400);
  await page.keyboard.up('d');
  // The frame's west side is column 999; open it at the player's height.
  const feetRow = Math.floor(((await readSave(page)).player.y + 47) / TILE_SIZE);
  for (const y of [feetRow, feetRow - 1]) await mine(page, 999, y);
  await page.keyboard.down('d');
  await page.keyboard.down('Space');
  await expect(goal(page)).toContainText('5/5: Defeat the Cocoa Cat');
  await page.keyboard.up('Space');
  await page.keyboard.up('d');
  expect((await readSave(page)).player.x).toBeGreaterThan(89_999 * TILE_SIZE);

  // Reload with no health left: dead in the Cocoa world.
  const save = await readSave(page);
  save.player.health = 0;
  await page.goto('/manifest.webmanifest');
  await page.evaluate(data => localStorage.setItem('blockbuilder_save_v2', data), JSON.stringify(save));
  await page.goto('/');
  await page.getByRole('button', { name: 'Respawn' }).click();
  await expect(goal(page)).toContainText('4/5: Find the portal');
  expect(Math.floor((await readSave(page)).player.x / TILE_SIZE)).toBe(990);
});

/** Where the boss is on screen, read off its health bar the way a player would see it. */
const lookForCat = (page: Page) =>
  page.locator(CANVAS).evaluate((canvas: HTMLCanvasElement) => {
    const { data, width, height } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    const has = (x: number, y: number, r: number, g: number, b: number) => {
      const i = (y * width + x) * 4;
      return Math.abs(data[i] - r) < 6 && Math.abs(data[i + 1] - g) < 6 && Math.abs(data[i + 2] - b) < 6;
    };
    for (let y = 0; y < height - 60; y += 5) {
      for (let x = 0; x < width; x++) {
        if (!has(x, y, 229, 57, 53)) continue;
        let isCrouching = false;
        for (let dy = 8; dy < 45 && y - dy > 0; dy += 2) {
          for (let dx = 50; dx < 70; dx += 2) isCrouching ||= has(x + dx, y - dy, 255, 235, 59);
        }
        return { left: x, top: y + 44, isCrouching };
      }
    }
    return null;
  });

test('the Cocoa Cat can be beaten with an iron sword and hands over its rewards', async ({ page }) => {
  test.setTimeout(120_000);
  await openGame(page, {
    items: { [BlockType.IRON_SWORD]: 1 },
    // Loaded inside the castle, just past the first tower.
    player: { x: 90045 * TILE_SIZE, y: 31 * TILE_SIZE - 49 },
  });
  await hotbarSlot(page, BlockType.IRON_SWORD).click();
  await expect(goal(page)).toContainText('5/5: Defeat the Cocoa Cat');

  const centre = page.viewportSize()!.width / 2;
  const held = new Set<string>();
  const hold = async (...keys: string[]) => {
    for (const key of [...held]) if (!keys.includes(key)) { await page.keyboard.up(key); held.delete(key); }
    for (const key of keys) if (!held.has(key)) { await page.keyboard.down(key); held.add(key); }
  };

  let unsafeUntil = 0;
  let nextStrike = 0;
  let lastSeen = 1;
  for (;;) {
    const save = await readSave(page);
    if (save.cocoaCatDefeated) break;
    expect(save.player.health, 'player survives').toBeGreaterThan(0);
    const cat = await lookForCat(page);
    if (!cat) {
      await hold(lastSeen > 0 ? 'd' : 'a');
      continue;
    }
    const now = Date.now();
    if (cat.isCrouching) unsafeUntil = now + 900;
    const distance = cat.left + 60 - centre;
    lastSeen = distance;
    const [towards, away] = distance > 0 ? ['d', 'a'] : ['a', 'd'];
    const isUnsafe = now < unsafeUntil;
    const isCornered = save.player.x < 90039 * TILE_SIZE || save.player.x > 90100 * TILE_SIZE;
    if (isCornered && Math.abs(distance) < 260) await hold(towards, 'Space');
    else if (Math.abs(distance) < (isUnsafe ? 330 : 110)) await hold(away);
    else if (Math.abs(distance) > 190 && !isUnsafe) await hold(towards);
    else await hold();

    if (now >= nextStrike) {
      nextStrike = now + 330;
      const y = page.viewportSize()!.height / 2;
      const near = (from: number, start: number) => Math.min(Math.max(from, start + 10), start + 110);
      await page.mouse.click(near(centre, cat.left), near(y, cat.top));
    }
  }

  await hold();
  // The rewards fly towards the player; walk over to any that are out of range.
  const missing = async () => {
    const { inventory } = (await readSave(page)).player;
    return COCOA_REWARD_BLOCKS.filter(reward => !inventory[reward]);
  };
  await hold(lastSeen > 0 ? 'd' : 'a');
  await expect.poll(missing, { timeout: 15_000 }).toEqual([]);
  await hold();
  await expect(goal(page)).toHaveCount(0);

  await page.reload();
  for (const reward of [...COCOA_ARMOUR_BLOCKS, ...COCOA_TOOL_BLOCKS]) {
    await expect(hotbarSlot(page, reward)).toHaveText('1');
  }
  expect((await readSave(page)).cocoaCatDefeated).toBe(true);
});
