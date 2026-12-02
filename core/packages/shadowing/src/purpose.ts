// Purpose limit (shadowing design, "Purpose limit, beyond the factory's edge"; K6).
//
// Shadowing describes work, never a worker. Inside the factory this holds by structure: no record
// this package builds has a field that measures, ranks, times or compares a person. This file is
// the one place that names what is banned, so a source-level test can prove no other file in the
// package carries such a field.

/** The only purpose a consent record or the sheet may name. */
export const SHADOWING_PURPOSE = 'describe-one-named-task' as const;

/** Purposes the design rules out (S-556, S-557). A record that names any of them is refused. */
export const PROHIBITED_PURPOSES = [
  'performance-scoring',
  'ranking',
  'timing',
  'comparison-of-people',
  'emotion-inference',
  'appraisal',
  'discipline',
  'monitoring',
] as const;

/**
 * Keys that would carry a per-person measure. Matched case-insensitively against every key of a
 * value bound for a pull request. `atSec` (a step's source timestamp inside one recording) is
 * allowed: the design asks steps read from frames to cite one. A duration, an elapsed time, a
 * speed or any count tied to a person is not.
 */
export const PERSON_MEASURE_KEY =
  /score|rank|rating|grade|productiv|perform|duration|elapsed|timing|timeTaken|speed|throughput|velocity|efficien|emotion|sentiment|frustrat|mood|stress|keystroke|typed|perPerson|byPerson|leaderboard|appraisal|disciplin|compar|benchmarkPerson|author(Metric|Count|Stats)/i;

export class PurposeLimitError extends Error {
  readonly paths: readonly string[];
  constructor(paths: readonly string[]) {
    super(`purpose limit: per-person measure fields are not allowed (${paths.join(', ')})`);
    this.name = 'PurposeLimitError';
    this.paths = paths;
  }
}

/** Every key path in `value` whose key looks like a per-person measure. */
export function findPersonMeasures(value: unknown, path = '$'): string[] {
  const hits: string[] = [];
  if (Array.isArray(value)) {
    value.forEach((v, i) => {
      hits.push(...findPersonMeasures(v, `${path}[${i}]`));
    });
  } else if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const p = `${path}.${k}`;
      if (PERSON_MEASURE_KEY.test(k)) hits.push(p);
      hits.push(...findPersonMeasures(v, p));
    }
  }
  return hits;
}

/** Throws `PurposeLimitError` when `value` holds a per-person measure field. */
export function assertNoPersonMeasures(value: unknown): void {
  const hits = findPersonMeasures(value);
  if (hits.length > 0) throw new PurposeLimitError(hits);
}
