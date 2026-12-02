// The quote check (ASK-2; design service invariant 2): an answer holds only claims whose quote
// the service found, verbatim, at `path@commit` in this ask's mount. Everything the agent returns
// is checked; nothing it says is believed. A claim that fails any step is dropped, silently to the
// asker (the count goes to the log). Then the mask runs on each kept quote (ASK-3).
import { mask } from '@asf/api';
import { commitsBehind } from './behind.js';
import { type AnswerOutput, AnswerOutputSchema, ASK_LIMITS, type AskClaim } from './contract.js';
import { isOverdue, readFrontmatter } from './frontmatter.js';
import type { Mount } from './mount.js';

export type QuoteWeakness = 'too-short' | 'too-long' | 'too-few-letters';

/**
 * (ours) A quote too weak to stand for anything: under 12 code points once white space folds,
 * fewer than 8 letters or digits, or over 1000 code points. A three-letter quote is found in
 * almost any file and would "check" any claim.
 */
export function quoteWeakness(quote: string): QuoteWeakness | null {
  if ([...quote].length > ASK_LIMITS.quoteMax) return 'too-long';
  const folded = [...quote.replace(/\s+/gu, ' ').trim()];
  if (folded.length < ASK_LIMITS.quoteMin) return 'too-short';
  if (folded.filter((c) => /[\p{L}\p{N}]/u.test(c)).length < ASK_LIMITS.quoteMinAlnum) return 'too-few-letters';
  return null;
}

export type DropReason = 'unknown-scope' | 'wrong-commit' | 'not-in-mount' | 'weak-quote' | 'not-found' | 'duplicate';

/** A claim that passed: where it was found. Flags and the mask come after. */
export interface CheckedQuote {
  quote: string;
  scope: string;
  path: string;
  commit: string;
}

/**
 * Parses the agent's output strictly (`AnswerOutputSchema`); null when it does not parse (the
 * handler then refuses with `answer-failed`, never "not found": a broken run is not an answer).
 */
export function parseAnswer(output: unknown): AnswerOutput | null {
  const r = AnswerOutputSchema.safeParse(output);
  return r.success ? r.data : null;
}

/**
 * Checks each claim against the mount, in order: the scope is a mounted folder; the commit is
 * exactly the commit that folder was read at; the path is a mounted file (so never code, never a
 * denied or unreadable repo's file); the quote is strong enough; the file's text holds the quote
 * byte for byte (no folding, no trimming). Repeats of one (scope, path, quote) count once.
 */
export function checkQuotes(
  answer: AnswerOutput,
  mount: Mount,
): { kept: CheckedQuote[]; dropped: { reason: DropReason }[] } {
  const kept: CheckedQuote[] = [];
  const dropped: { reason: DropReason }[] = [];
  const seen = new Set<string>();
  for (const c of answer.claims) {
    const repo = mount.repos.find((r) => r.folder === c.scope);
    if (!repo) {
      dropped.push({ reason: 'unknown-scope' });
      continue;
    }
    if (c.commit !== repo.commit) {
      dropped.push({ reason: 'wrong-commit' });
      continue;
    }
    const text = repo.files.get(c.path);
    if (text === undefined) {
      dropped.push({ reason: 'not-in-mount' });
      continue;
    }
    if (quoteWeakness(c.quote) !== null) {
      dropped.push({ reason: 'weak-quote' });
      continue;
    }
    if (!text.includes(c.quote)) {
      dropped.push({ reason: 'not-found' });
      continue;
    }
    const k = JSON.stringify([c.scope, c.path, c.quote]);
    if (seen.has(k)) {
      dropped.push({ reason: 'duplicate' });
      continue;
    }
    seen.add(k);
    kept.push({ quote: c.quote, scope: c.scope, path: c.path, commit: c.commit });
  }
  return { kept, dropped };
}

/**
 * The reply's claims: each checked quote with its flags, masked (ASK-3). The mask runs after the
 * check, on the text the service itself read; a quote that holds a secret is shown masked.
 */
export async function toClaims(kept: readonly CheckedQuote[], mount: Mount, now: Date): Promise<AskClaim[]> {
  const out: AskClaim[] = [];
  for (const q of kept) {
    const repo = mount.repos.find((r) => r.folder === q.scope);
    const text = repo?.files.get(q.path);
    if (!repo || text === undefined) continue;
    const behind = await commitsBehind({ gitDir: repo.gitDir, commit: repo.commit, path: q.path, text });
    out.push({
      quote: mask(q.quote),
      scope: q.scope,
      // A path is the repo's own name, but the reply is masked whole (ASK-3): a token-shaped
      // file name is shown masked too.
      path: mask(q.path),
      commit: q.commit,
      behind,
      overdue: isOverdue(readFrontmatter(text), now),
    });
  }
  return out;
}
