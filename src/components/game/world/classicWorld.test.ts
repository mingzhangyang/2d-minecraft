import { afterEach, describe, expect, it, vi } from 'vitest';
import { BlockType } from '../types';
import { CLASSIC_SEED, generateBaseColumnSync, getSurfaceY } from './generation';
import { disposeWorldStreaming, generateWorld, getGeneratedWorldColumns, queueWorldPrefetch } from './store';

/**
 * Fingerprints of the terrain as it was before seeds, made with the code of commit 667f16f.
 * Saves from that time only hold edits on top of it, so these must never be updated:
 * a failure here means that players' buildings would end up inside other terrain.
 */
const FINGERPRINTS: [from: number, to: number, hash: number][] = [
  [0, 1100, 122490666],
  [1900, 2100, 960350703],
  [41000, 42000, 3097782741],
  [88900, 90200, 4087111094],
  [99900, 100000, 3359903943],
];

const fingerprint = (from: number, to: number, getColumn: (x: number) => BlockType[]) => {
  let hash = 0x811c9dc5;
  for (let x = from; x < to; x++) {
    for (const value of [...getColumn(x), getSurfaceY(x)]) hash = Math.imul(hash ^ value, 0x01000193) >>> 0;
  }
  return hash;
};

/** Runs the real worker script in this thread, passing messages the way a browser does. */
const loadWorker = async () => {
  const scope: { onmessage?: (event: unknown) => void; postMessage?: (message: unknown) => void } = {};
  vi.stubGlobal('self', scope);
  vi.resetModules();
  await import('../worldPrefetchWorker');
  return (message: unknown) => {
    let reply: unknown;
    scope.postMessage = data => { reply = structuredClone(data); };
    scope.onmessage!({ data: structuredClone(message) });
    return reply as { columns: [number, BlockType[]][] };
  };
};

describe('the classic world', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is still exactly what it was before seeds existed', () => {
    for (const [from, to, hash] of FINGERPRINTS) {
      expect(fingerprint(from, to, x => generateBaseColumnSync(x)), `columns ${from}-${to}`).toBe(hash);
    }
    const world = generateWorld();
    expect(fingerprint(0, 1100, x => Array.from(world[x]))).toBe(FINGERPRINTS[0][2]);
  });

  it('is the same when the worker generates it', async () => {
    const ask = await loadWorker();
    for (const [from, to, hash] of FINGERPRINTS) {
      const xs = Array.from({ length: to - from }, (_, i) => from + i);
      const columns = new Map(ask({ seed: CLASSIC_SEED, columns: xs }).columns);
      expect(fingerprint(from, to, x => columns.get(x)!), `columns ${from}-${to}`).toBe(hash);
    }
  });

  it.each([CLASSIC_SEED, 12345, 0xffffffff])('columns fetched ahead by the worker fit the world with seed %i', async seed => {
    const ask = await loadWorker();
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('Worker', class {
      onmessage: ((event: unknown) => void) | null = null;
      postMessage(message: unknown) {
        const data = ask(message);
        queueMicrotask(() => this.onmessage?.({ data }));
      }
      terminate() {}
    });
    const world = generateWorld(seed);
    queueWorldPrefetch(world, 200, 240);
    await vi.waitFor(() => expect(getGeneratedWorldColumns(world).length).toBe(256));

    for (const x of getGeneratedWorldColumns(world)) {
      expect(Array.from(world[x]), `column ${x}`).toEqual(generateBaseColumnSync(x, seed));
    }
    disposeWorldStreaming(world);
  });
});
