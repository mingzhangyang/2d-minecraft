export const hash32 = (a: number, b: number, c: number) => {
  let h = Math.imul((a | 0) ^ 0x9e3779b9, 0x85ebca6b);
  h = (h + Math.imul((b | 0) ^ 0xc2b2ae35, 0x27d4eb2d)) | 0;
  h = (h + Math.imul((c | 0) ^ 0x165667b1, 0x9e3779b1)) | 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
};

/** Mixes the world seed into a salt. Seed 0, the classic world, leaves the salt as it was. */
const seededSalt = (salt: number, seed: number) => Math.imul(seed, 0x2545f491) ^ salt;

/** A repeatable random number in [0, 1) for a position, a purpose (`salt`) and a world. */
export const rand01 = (a: number, b: number, salt: number, seed: number) =>
  hash32(a, b, seededSalt(salt, seed)) / 0x100000000;

const smooth = (t: number) => t * t * (3 - 2 * t);

/** Value noise in [0, 1) that varies smoothly between whole-numbered coordinates. */
export const smoothNoise = (x: number, y: number, salt: number, seed: number) => {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = smooth(x - x0);
  const ty = smooth(y - y0);
  const top = rand01(x0, y0, salt, seed) * (1 - tx) + rand01(x0 + 1, y0, salt, seed) * tx;
  const bottom = rand01(x0, y0 + 1, salt, seed) * (1 - tx) + rand01(x0 + 1, y0 + 1, salt, seed) * tx;
  return top * (1 - ty) + bottom * ty;
};
