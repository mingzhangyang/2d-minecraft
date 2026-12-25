import { TILE_SIZE } from './constants';
import { getMissingCocoaRewards } from './runtime';
import type { GameState } from './runtime';
import { BlockType } from './types';
import { ENTRY_PORTAL_COLUMNS, isInCocoaWorld } from './world';

export type Goal = { step: number; total: number; title: string; hint: string };

type GoalStep = {
  title: string;
  isDone: (state: GameState) => boolean;
  /** How to do it, narrowed down to what is still missing. */
  getHint: (state: GameState) => string;
};

const hasFound = (state: GameState, ...items: BlockType[]) => items.some(item => state.discoveredItems[item]);

const getPortalHint = (state: GameState): string => {
  const playerX = state.player.x / TILE_SIZE;
  const distances = ENTRY_PORTAL_COLUMNS.map(x => x - playerX);
  const nearest = distances.reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a));
  if (Math.abs(nearest) < 20) return 'Here it is! Break a block out of its brown frame and step inside.';
  // Rounded so the text does not change with every step.
  const blocks = Math.max(10, Math.round(Math.abs(nearest) / 10) * 10);
  const weapon = hasFound(state, BlockType.IRON_SWORD, BlockType.DIAMOND_SWORD, BlockType.COCOA_SWORD)
    ? ''
    : ' First craft a sword: 2 iron ingots above 1 stick.';
  return `Walk ${nearest > 0 ? 'east →' : '← west'} about ${blocks} blocks. Bring dirt to bridge the lava.${weapon}`;
};

const STEPS: GoalStep[] = [
  {
    title: 'Chop down a tree',
    isDone: state => hasFound(state, BlockType.WOOD, BlockType.PINE_WOOD, BlockType.PALM_WOOD),
    getHint: () => 'Walk up to a trunk and hold left click on it.',
  },
  {
    title: 'Make a pickaxe',
    isDone: state =>
      hasFound(
        state,
        BlockType.WOODEN_PICKAXE,
        BlockType.STONE_PICKAXE,
        BlockType.IRON_PICKAXE,
        BlockType.GOLD_PICKAXE,
        BlockType.DIAMOND_PICKAXE,
        BlockType.COCOA_PICKAXE,
      ),
    getHint: state => {
      if (!hasFound(state, BlockType.PLANKS)) return 'Press E and put a log in the crafting grid to get planks.';
      if (!hasFound(state, BlockType.STICK)) return 'Stack 2 planks in the crafting grid to get sticks.';
      return 'Craft 3 planks in a row with 2 sticks below the middle one.';
    },
  },
  {
    title: 'Smelt iron',
    isDone: state => hasFound(state, BlockType.IRON_INGOT),
    getHint: state => {
      if (!hasFound(state, BlockType.STONE)) return 'Dig down with the pickaxe and collect stone.';
      if (
        !hasFound(
          state,
          BlockType.STONE_PICKAXE,
          BlockType.IRON_PICKAXE,
          BlockType.GOLD_PICKAXE,
          BlockType.DIAMOND_PICKAXE,
          BlockType.COCOA_PICKAXE,
        )
      ) {
        return 'Iron needs a stone pickaxe: 3 stone in a row with 2 sticks below the middle one.';
      }
      if (!hasFound(state, BlockType.IRON_ORE)) {
        const light = hasFound(state, BlockType.TORCH) ? '' : ' Too dark? Coal above a stick makes 4 torches.';
        return `Dig deeper or find a cave, and mine the stone with tan specks: iron ore.${light}`;
      }
      if (!hasFound(state, BlockType.FURNACE)) return 'Craft a furnace: a ring of 8 stone.';
      return 'Place the furnace, right-click it, and add the ore on top and wood or coal below.';
    },
  },
  {
    title: 'Find the portal',
    isDone: state => isInCocoaWorld(state.player.x),
    getHint: getPortalHint,
  },
  {
    title: 'Defeat the Cocoa Cat',
    isDone: state => state.cocoaCatDefeated && getMissingCocoaRewards(state.player).length === 0,
    getHint: state =>
      state.cocoaCatDefeated
        ? 'You won! Collect the Cocoa armour and tools it dropped.'
        : 'It waits in the castle to the east. When it crouches it is about to pounce: move away, then strike.',
  },
];

/** The first step after the last one completed, or null once everything is done. */
export const getCurrentGoal = (state: GameState): Goal | null => {
  let current = 0;
  STEPS.forEach((step, index) => {
    if (step.isDone(state)) current = index + 1;
  });
  const step = STEPS[current];
  return step
    ? { step: current + 1, total: STEPS.length, title: step.title, hint: step.getHint(state) }
    : null;
};
