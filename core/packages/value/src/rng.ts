// Seeded pseudo-random numbers. Every resample in this package draws from a generator made here,
// so the same inputs and seed give the same note on any machine: the client's own CI rerun
// (value §"Service vs skill") must print what the service printed.
//
// Generator: mulberry32 (Tommy Ettinger, public domain), a 32-bit state generator with a full
// 2^32 period. It is not cryptographic; it only has to be fast, uniform enough for resampling and
// exactly reproducible with 32-bit integer arithmetic (Math.imul), which every engine does alike.

/** A uniform draw in [0, 1). */
export type Rng = () => number;

/** The default seed. Fixed so a rerun without arguments reproduces the service's note. */
export const DEFAULT_SEED = 20261130;

export function mulberry32(seed: number): Rng {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a over a label, mixed with the seed: one independent stream per (seed, label). */
export function streamSeed(seed: number, label: string): number {
  let h = (0x811c9dc5 ^ (seed >>> 0)) >>> 0;
  for (let i = 0; i < label.length; i += 1) {
    h ^= label.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/**
 * A generator for one named computation. Each computation (a number, a reading, a horizon) gets
 * its own stream, so its result does not depend on what else was computed before it.
 */
export function rngFor(seed: number, label: string): Rng {
  return mulberry32(streamSeed(seed, label));
}

/** An integer in [0, n). */
export function randomIndex(rng: Rng, n: number): number {
  return Math.floor(rng() * n);
}
