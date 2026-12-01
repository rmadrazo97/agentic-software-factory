// v0.5 scenarios (av) to (ax): a build step that calls the `raise` tool. The fake agent (behaviour
// `raise`) edits as usual, then calls the tool over its run token's MCP door the way an MCP client
// does, and appends each answer to a file outside the worktree; the scenario reads the answers as
// the agent saw them (a key or a refusal code, never the evidence result).
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { World } from './world.js';

/** One answer as fake-claude records it. */
export type RaiseAnswerLine =
  | { ok: true; value: { key: string } }
  | { ok: false; text: string }
  | { denied: true }
  | { error: string };

/** A raise input for the scenarios' app; `over` replaces fields (e.g. `evidence`, `private`). */
export function raiseInput(dedupeKey: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    app: 'my-app',
    title: 'Export crashes on an empty table',
    text: 'exportAll throws a TypeError when the table has no rows; seen while adding the flag.',
    dedupeKey,
    private: false,
    ...over,
  };
}

/** Where a world's fake agent writes its raise answers (inside the world's private home). */
function answersFile(w: World): string {
  return join(w.home, 'raise-answers.jsonl');
}

/**
 * One run that raises: request, triage, accept, then a build step that calls `raise` `times`
 * times with `input`. The run is killed and its pull request closed afterwards unless `keep` (so
 * many raising runs fit the lane). Returns the agent's answers, in order.
 */
export async function raisingRun(
  w: World,
  input: Record<string, unknown>,
  o: { times?: number; keep?: boolean; text?: string } = {},
): Promise<{ key: string; runId: string; answers: RaiseAnswerLine[] }> {
  const file = answersFile(w);
  await rm(file, { force: true });
  w.script('edit');
  const { key, runId } = await w.accepted(o.text ?? `Add export format ${Math.random().toString(36).slice(2, 8)}`);
  w.script('raise', {}, undefined, { input, times: o.times ?? 1, answersFile: file });
  await w.tick();
  w.script('edit');
  const text = await readFile(file, 'utf8').catch(() => '');
  const answers = text
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as RaiseAnswerLine);
  if (!o.keep) {
    // Killed, and its pull request closed on the forge, so the lane has room for the next one.
    const pr = (await w.item(key)).run?.prNumber ?? null;
    await w.client.kill({ key });
    if (pr !== null) await w.forge.closePr(w.repo, pr);
  }
  return { key, runId, answers };
}

/** The item key an answer names, or the refusal code (`refused: <code>`). */
export function answerOf(a: RaiseAnswerLine | undefined): string {
  if (!a) return 'none';
  if ('ok' in a) return a.ok ? a.value.key : a.text;
  if ('denied' in a) return 'denied';
  return `error: ${a.error}`;
}

export const DAY_MS = 24 * 60 * 60_000;

/**
 * Moves the world's clock to the next 12:00 UTC, so "a day" in a scenario never straddles a UTC
 * midnight (the per-day cap counts by UTC day).
 */
export function toNoonUtc(w: World): void {
  const now = w.clock.now();
  const noon = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 12);
  w.clock.advance((noon > now.getTime() ? noon : noon + DAY_MS) - now.getTime());
}
