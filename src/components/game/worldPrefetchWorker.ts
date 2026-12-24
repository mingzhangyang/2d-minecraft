import { generateBaseColumnSync } from './world/generation';
import { BlockType } from './types';

type PrefetchRequest = {
  /** Must be the seed of the world that asks, or its columns would not fit together. */
  seed: number;
  columns: number[];
};

type PrefetchResponse = {
  columns: Array<[number, BlockType[]]>;
};

const workerScope = self as typeof globalThis & {
  onmessage: ((event: MessageEvent<PrefetchRequest>) => void) | null;
  postMessage: (message: PrefetchResponse) => void;
};

workerScope.onmessage = (event: MessageEvent<PrefetchRequest>) => {
  const requestedColumns = Array.isArray(event.data?.columns) ? event.data.columns : [];
  const columns: Array<[number, BlockType[]]> = requestedColumns.map(x => [
    x,
    generateBaseColumnSync(x, event.data.seed),
  ]);
  workerScope.postMessage({ columns });
};

export {};
