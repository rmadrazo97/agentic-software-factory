// Plain facts and the two terms (decision P8, docs/value §5). At "cannot tell" the client gets a
// credit only if an agreed plain fact fails; the facts are the note's section 2: reverts, spend
// against the reference, exit checks. At "no better" the last month is credited and exit is free.

import type { Word } from './types.js';

/**
 * A plain fact as written under "Plain facts:" in criteria.md. Grammar (ours), one per line:
 * - `reverts at most <n>`: reverts and hotfixes in the judged weeks, all changes counted
 * - `monthly spend at most <p>% of reference`: every judged month's model spend
 * - `exit checks done`: every exit check in HANDOVER.md is done
 */
export type PlainFact =
  | { kind: 'reverts'; atMost: number; text: string }
  | { kind: 'spend'; atMostPercentOfReference: number; text: string }
  | { kind: 'exit-checks'; text: string };

export function parsePlainFact(line: string): PlainFact | null {
  const text = line.trim().replace(/\s+/g, ' ');
  const lower = text.toLowerCase();
  let m = /^reverts at most (0|[1-9]\d{0,5})$/.exec(lower);
  if (m) return { kind: 'reverts', atMost: Number(m[1]), text };
  m = /^monthly spend at most ([1-9]\d{0,3}(?:\.\d{1,2})?)% of reference$/.exec(lower);
  if (m) return { kind: 'spend', atMostPercentOfReference: Number(m[1]), text };
  if (lower === 'exit checks done') return { kind: 'exit-checks', text };
  return null;
}

/** What the note's section 2 shows. A missing field is a fact we could not measure. */
export interface ObservedFacts {
  /** Reverts and hotfixes in the judged weeks. */
  revertsInJudgedWeeks?: number;
  /** The reference monthly spend from the criteria's constants. */
  referenceMonthlySpend?: number;
  /** Model spend per month in the judged weeks (cost invariant 1). */
  monthlySpend?: readonly { month: string; amount: number }[];
  exitChecks?: { done: number; total: number };
}

export interface FactCheck {
  fact: PlainFact;
  /** `not measured` counts as failed: a fact we cannot show is one we cannot claim (ours). */
  result: 'holds' | 'fails' | 'not measured';
  observed: string;
}

export function checkPlainFacts(facts: readonly PlainFact[], observed: ObservedFacts): FactCheck[] {
  return facts.map((fact) => checkPlainFact(fact, observed));
}

function checkPlainFact(fact: PlainFact, observed: ObservedFacts): FactCheck {
  switch (fact.kind) {
    case 'reverts': {
      const n = observed.revertsInJudgedWeeks;
      if (n === undefined) return { fact, result: 'not measured', observed: 'reverts not measured' };
      return { fact, result: n <= fact.atMost ? 'holds' : 'fails', observed: `${n} reverts and hotfixes` };
    }
    case 'spend': {
      const ref = observed.referenceMonthlySpend;
      const months = observed.monthlySpend;
      if (ref === undefined || !(ref > 0) || !months || months.length === 0) {
        return { fact, result: 'not measured', observed: 'spend or reference not measured' };
      }
      const highest = months.reduce((a, b) => (b.amount > a.amount ? b : a));
      const limit = (ref * fact.atMostPercentOfReference) / 100;
      return {
        fact,
        result: highest.amount <= limit ? 'holds' : 'fails',
        observed: `highest month ${highest.month}: ${highest.amount} against a limit of ${limit}`,
      };
    }
    case 'exit-checks': {
      const e = observed.exitChecks;
      if (!e || e.total === 0) return { fact, result: 'not measured', observed: 'exit checks not measured' };
      return { fact, result: e.done >= e.total ? 'holds' : 'fails', observed: `${e.done} of ${e.total} done` };
    }
  }
}

/** What a note's word means under the terms (P8). */
export type TermOutcome =
  | { kind: 'nothing'; text: string }
  | { kind: 'credit last month, free exit'; text: string }
  | { kind: 'credit'; text: string; failed: FactCheck[] }
  | { kind: 'no credit'; text: string }
  | { kind: 'no term agreed'; text: string };

export interface TermInput {
  /** The governing word: number 3's (the guard is always judged), or "cannot tell" with none. */
  word: Word;
  termsAgreed: boolean;
  /** At "cannot tell", the checked plain facts. No facts agreed means none can fail. */
  facts: readonly FactCheck[];
}

export function termOutcome(input: TermInput): TermOutcome {
  if (!input.termsAgreed) return { kind: 'no term agreed', text: 'no term agreed' };
  switch (input.word) {
    case 'better':
      return { kind: 'nothing', text: 'better: nothing follows' };
    case 'no better':
      return { kind: 'credit last month, free exit', text: 'no better: the last month is credited and exit is free' };
    case 'cannot tell': {
      const failed = input.facts.filter((f) => f.result !== 'holds');
      return failed.length > 0
        ? { kind: 'credit', text: 'cannot tell: an agreed plain fact fails, so a credit is due', failed }
        : { kind: 'no credit', text: 'cannot tell: every agreed plain fact holds, so no credit is due' };
    }
  }
}
