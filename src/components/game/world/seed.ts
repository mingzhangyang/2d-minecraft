/**
 * The world every game had before seeds existed. Saves without a seed belong to it.
 * They only store edits on top of generated terrain, so its terrain must never change.
 */
export const CLASSIC_SEED = 0;

const MAX_SEED = 0xffffffff;

export const isWorldSeed = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= CLASSIC_SEED && (value as number) <= MAX_SEED;

/** Reads `?seed=123` from the page address: a way to share a world or play it again. */
export const readSeedFromUrl = (search: string): number | null => {
  const text = new URLSearchParams(search).get('seed') ?? '';
  const seed = /^\d{1,10}$/.test(text) ? Number(text) : null;
  return isWorldSeed(seed) ? seed : null;
};

/** The seed for a new world: the one in the page address, or else a random one. */
export const createWorldSeed = (): number => {
  const requested = typeof window === 'undefined' ? null : readSeedFromUrl(window.location?.search ?? '');
  return requested ?? 1 + Math.floor(Math.random() * MAX_SEED);
};
