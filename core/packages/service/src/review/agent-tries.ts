// Q-M6 (whole-release review): the review agent's tries on one head, on their own so the status
// comments (`items/updates.ts`) read them without importing the agent (no import cycle).

/**
 * How many times the review agent is tried on one head before it gives up *(ours)*. A try that
 * ends with no verdict (a timeout, an output it could not read, a refused start, no budget left)
 * logs a `review.agent` row with verdict null; the next poll tries once more.
 */
export const REVIEW_AGENT_TRIES = 2;

/** Whether the agent is done with these `review.agent` rows of one head: a verdict, or every try used. */
export function agentDone(rows: readonly { verdict: string | null }[]): boolean {
  return rows.some((r) => r.verdict !== null) || rows.length >= REVIEW_AGENT_TRIES;
}

/** Whether these rows of one head end in the agent giving up (every try, no verdict). */
export function agentGaveUp(rows: readonly { verdict: string | null }[]): boolean {
  return rows.length >= REVIEW_AGENT_TRIES && rows.every((r) => r.verdict === null);
}
