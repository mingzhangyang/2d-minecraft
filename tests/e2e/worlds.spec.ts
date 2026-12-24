import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { TILE_SIZE } from '../../src/components/game/constants';
import { BlockType } from '../../src/components/game/types';
import { generateBaseColumnSync, getGroundY } from '../../src/components/game/world/generation';
import { craft, hotbarSlot, openGame, readSave, SPAWN, tileCenter } from './helpers';

const CANVAS = '.game-canvas';
/** This world has a cave entrance that starts at column 428 and leads down to the right. */
const SEED = 567054838;
const ENTRANCE_X = 428;

type Column = [x: number, blocks: BlockType[]];

/** Records the terrain that the page's own worker sends to the game. */
const recordWorker = (page: Page) =>
  page.addInitScript(() => {
    const columns: unknown[] = [];
    (window as any).workerColumns = columns;
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.addEventListener('message', ({ data }) => columns.push(...data.columns));
      }
    };
  });

async function workerColumns(page: Page): Promise<Column[]> {
  await expect.poll(() => page.evaluate(() => (window as any).workerColumns.length)).toBeGreaterThan(30);
  return page.evaluate(() => (window as any).workerColumns);
}

const expectTerrain = (columns: Column[], seed: number) => {
  for (const [x, blocks] of columns) expect(blocks, `column ${x}`).toEqual(generateBaseColumnSync(x, seed));
};

/** Mean brightness, 0-255, of the picture in a square of tiles around a point on the screen. */
const brightnessAt = (page: Page, { x, y }: { x: number; y: number }, tiles = 3) =>
  page.locator(CANVAS).evaluate((canvas: HTMLCanvasElement, [x, y, size]) => {
    const { data } = canvas.getContext('2d')!.getImageData(x - size / 2, y - size / 2, size, size);
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) sum += data[i] + data[i + 1] + data[i + 2];
    return sum / (data.length / 4) / 3;
  }, [x, y, tiles * TILE_SIZE]);

test('every new game gets its own world, and reloading keeps it', async ({ page, browser, baseURL }) => {
  await recordWorker(page);
  await page.goto('/');
  await page.locator(CANVAS).waitFor();
  const { seed } = await readSave(page);
  expect(seed).toBeGreaterThan(0);
  expectTerrain(await workerColumns(page), seed);
  await expect(page.getByText(`World Seed: ${seed}`)).toBeVisible();

  await page.reload();
  await page.locator(CANVAS).waitFor();
  expect((await readSave(page)).seed).toBe(seed);
  expectTerrain(await workerColumns(page), seed);

  const context = await browser.newContext({ baseURL });
  const other = await context.newPage();
  await other.goto('/');
  await other.locator(CANVAS).waitFor();
  expect((await readSave(other)).seed).not.toBe(seed);
  await context.close();
});

test('New Game after dying makes a different world', async ({ page }) => {
  await recordWorker(page);
  await openGame(page, { health: 0 }, save => {
    save.seed = SEED;
  });
  await page.getByRole('button', { name: 'New Game' }).click();
  await expect(page.getByText('You Died!')).toBeHidden();
  const { seed } = await readSave(page);
  expect(seed).toBeGreaterThan(0);
  expect(seed).not.toBe(SEED);
  await expect(page.getByText(`World Seed: ${seed}`)).toBeVisible();
});

test('a world can be chosen with ?seed=', async ({ page }) => {
  await page.goto('/?seed=123');
  await expect(page.getByText('World Seed: 123')).toBeVisible();
  expect((await readSave(page)).seed).toBe(123);
});

test('a save from before seeds keeps its terrain and buildings', async ({ page }) => {
  await recordWorker(page);
  const worldDeltas: [number, number, BlockType][] = [[48, 28, BlockType.BRICKS]];
  await openGame(page, { items: { [BlockType.STONE]: 20 }, worldDeltas });
  for (let load = 0; load < 2; load++) {
    if (load > 0) await page.reload();
    await expect(page.getByText('World Seed: Classic')).toBeVisible();
    await expect(hotbarSlot(page, BlockType.STONE)).toHaveText('20');
    expectTerrain(await workerColumns(page), 0);
    const save = await readSave(page);
    expect(save.worldDeltas).toEqual(worldDeltas);
    // Still standing where the old world has its ground.
    expect(Math.abs(save.player.y - SPAWN.y)).toBeLessThan(2);
  }
});

test('torches are crafted from coal and a stick', async ({ page }) => {
  await openGame(page, { items: { [BlockType.COAL]: 2, [BlockType.STICK]: 2 } });
  await page.keyboard.press('e');
  await craft(page, [[BlockType.COAL, [1]], [BlockType.STICK, [4]]], BlockType.TORCH);
  const { inventory } = (await readSave(page)).player;
  expect(inventory[BlockType.TORCH]).toBe(4);
  expect(inventory[BlockType.COAL]).toBe(1);
  expect(inventory[BlockType.STICK]).toBe(1);
});

test('a cave can be walked into, is dark, and stays lit by a torch after a reload', async ({ page }) => {
  const startX = ENTRANCE_X - 1;
  await openGame(page, {
    items: { [BlockType.TORCH]: 2, [BlockType.STONE]: 1 },
    player: { x: startX * TILE_SIZE, y: getGroundY(startX, SEED) * TILE_SIZE - 49 },
  }, save => {
    save.seed = SEED;
  });
  const player = async () => (await readSave(page)).player;
  const startY = (await player()).y;

  await page.keyboard.down('d');
  await expect.poll(async () => (await player()).x, { intervals: [50], timeout: 15_000 })
    .toBeGreaterThan((ENTRANCE_X + 12) * TILE_SIZE);
  await page.keyboard.up('d');
  await page.waitForTimeout(300);
  const inside = await player();
  expect(inside.y - startY).toBeGreaterThan(8 * TILE_SIZE);
  expect(inside.health).toBe(10);

  // Three tiles ahead at head height, held in the hand is a stone that gives no light.
  await hotbarSlot(page, BlockType.STONE).click();
  const tileX = Math.floor(inside.x / TILE_SIZE) + 3;
  const tileY = Math.floor(inside.y / TILE_SIZE);
  const target = tileCenter(page, inside, tileX, tileY);
  const further = { x: target.x + 5 * TILE_SIZE, y: target.y };
  const dark = await brightnessAt(page, further);

  await hotbarSlot(page, BlockType.TORCH).click();
  await page.mouse.click(target.x, target.y, { button: 'right' });
  expect((await readSave(page)).worldDeltas).toEqual([[tileX, tileY, BlockType.TORCH]]);
  await hotbarSlot(page, BlockType.STONE).click();
  await page.waitForTimeout(100);
  const lit = await brightnessAt(page, further);
  expect(lit).toBeGreaterThan(dark * 2);

  await page.reload();
  await page.locator(CANVAS).waitFor();
  await hotbarSlot(page, BlockType.STONE).click();
  await page.waitForTimeout(500);
  expect((await readSave(page)).worldDeltas).toEqual([[tileX, tileY, BlockType.TORCH]]);
  expect(await brightnessAt(page, further)).toBeGreaterThan(lit * 0.9);
});

// The player waits on a long bridge high in the air, where no other animal can come.
for (const hasTorches of [false, true]) {
  test(`at night zombies ${hasTorches ? 'stay away from torches' : 'come for the player and can be killed'}`, async ({ page }) => {
    test.setTimeout(60_000);
    const x = 100;
    const row = 14; // Higher up the camera would no longer be centred on the player.
    const bridge = Array.from({ length: 101 }, (_, i): [number, number, BlockType] => [x - 50 + i, row, BlockType.BRICKS]);
    const torches: typeof bridge = [[x - 2, row - 1, BlockType.TORCH], [x + 3, row - 1, BlockType.TORCH]];
    await openGame(page, {
      items: { [BlockType.DIAMOND_SWORD]: 1 },
      player: { x: x * TILE_SIZE, y: row * TILE_SIZE - 49 },
      worldDeltas: hasTorches ? [...bridge, ...torches] : bridge,
    }, save => {
      save.tick = 72_000;
      save.timeOfDay = 6000;
    });
    const player = async () => (await readSave(page)).player;

    if (hasTorches) {
      // Longer than a zombie needs to appear and walk here.
      await page.waitForTimeout(25_000);
      expect((await player()).health).toBe(10);
      return;
    }
    await expect.poll(async () => (await player()).health, { timeout: 25_000 }).toBeLessThan(10);
    await hotbarSlot(page, BlockType.DIAMOND_SWORD).click();
    const { width, height } = page.viewportSize()!;
    await expect.poll(async () => {
      await page.mouse.click(width / 2, height / 2);
      return (await player()).inventory[BlockType.COAL];
    }, { timeout: 15_000, intervals: [100] }).toBeGreaterThan(0);
    await expect(page.getByText('You Died!')).toBeHidden();
  });
}
