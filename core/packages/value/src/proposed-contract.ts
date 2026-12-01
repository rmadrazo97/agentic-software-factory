// Proposed contract additions for V8-0 (plan-v0.8 §5), defined here so this package builds before
// wave A. The exact diff is in core/.build/requests/ahead-v08-value.md. Once V8-0 lands them in
// `@asf/api`, this file goes and the package re-exports from there. Nothing here is imported by
// the judgement itself, which stays free of workspace packages.

import type { Word } from './types.js';

/** `@asf/api` `states.ts`: `VERDICTS` (plan §5). Same values, same order as this package's WORDS. */
export const VERDICTS = ['better', 'no better', 'cannot tell'] as const satisfies readonly Word[];
export type Verdict = (typeof VERDICTS)[number];

/**
 * `@asf/api` `events.ts`: the `value.note` event's data (plan §5), the one digest event line
 * (docs/value §4). Counts and words only; no person, no item title.
 */
export interface ValueNoteEventData {
  app: string;
  /** 12, 24, then every 12. */
  week: number;
  /** `.factory/value/week-NN.md` on the pull request the service opened. */
  path: string;
  prUrl: string;
  /** The word the terms read, and each judged number's word. */
  governing: Verdict;
  words: { number: 3 | 4; word: Verdict; standing: 'binding' | 'provisional' }[];
}

/** `@asf/api` `actions.ts`: `DigestView.valueNote?` (plan §5): the digest's one line. */
export interface DigestValueNote {
  app: string;
  week: number;
  governing: Verdict;
  prUrl: string;
}
