import { createInitialGameState } from './runtime';
import type { GameState } from './runtime';
import { clearAnimalGrid } from './update/updateAnimalSystem';
import { clearRewindHistory } from './update/updateWorldSystem';
import { disposeWorldStreaming } from './world';

/** Replaces the running game in place, including state that lives outside GameState. */
export const startNewGame = (state: GameState): void => {
  disposeWorldStreaming(state.world);
  clearRewindHistory();
  clearAnimalGrid();
  Object.assign(state, createInitialGameState());
};
