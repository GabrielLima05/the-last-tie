export const TAU = Math.PI * 2;

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

export function smoothstep(lo: number, hi: number, v: number): number {
  const t = clamp((v - lo) / (hi - lo), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Aproximação exponencial independente da taxa de quadros. */
export const damp = (a: number, b: number, rate: number, dt: number): number =>
  lerp(a, b, 1 - Math.exp(-rate * dt));

export function wrapAngle(a: number): number {
  a = (a + Math.PI) % TAU;
  return a < 0 ? a + Math.PI : a - Math.PI;
}

export const dampAngle = (a: number, b: number, rate: number, dt: number): number =>
  a + wrapAngle(b - a) * (1 - Math.exp(-rate * dt));

export type Rng = () => number;

/** Gerador determinístico (mulberry32): o mapa é sempre o mesmo. */
export function createRng(seed: number): Rng {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(ix: number, iz: number, seed: number): number {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263) ^ Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Ruído de valor em [0, 1]. Com `period`, repete a cada `period` células. */
export function valueNoise(x: number, z: number, seed: number, period = 0): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const v = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
  const w = (i: number): number => (period > 0 ? ((i % period) + period) % period : i);
  const a = hash2(w(ix), w(iz), seed);
  const b = hash2(w(ix + 1), w(iz), seed);
  const c = hash2(w(ix), w(iz + 1), seed);
  const d = hash2(w(ix + 1), w(iz + 1), seed);
  return lerp(lerp(a, b, u), lerp(c, d, u), v);
}

/** Soma de oitavas em [0, 1]. */
export function fbm(x: number, z: number, octaves: number, seed: number, period = 0): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let f = 1;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise(x * f, z * f, seed + i * 17, period * f);
    norm += amp;
    amp *= 0.5;
    f *= 2;
  }
  return sum / norm;
}

/** Distância horizontal de um ponto a um segmento, com o parâmetro do ponto mais próximo. */
export function closestOnSegment(
  px: number, pz: number, ax: number, az: number, bx: number, bz: number,
): { t: number; dist: number } {
  const dx = bx - ax;
  const dz = bz - az;
  const len2 = dx * dx + dz * dz;
  const t = len2 > 1e-6 ? clamp(((px - ax) * dx + (pz - az) * dz) / len2, 0, 1) : 0;
  return { t, dist: Math.hypot(px - ax - dx * t, pz - az - dz * t) };
}
