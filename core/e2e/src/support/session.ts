// v0.2 helpers for the session lane scenarios (plan-v0.2 §3.1 to §3.4): items with an accepted
// brief whose run was killed (the "accept, kill, start" path, §12 call 5), the owner's own pull
// requests on `session/<key>` with green CI, and the session review's 2-minute rule.
import { REVIEW_SLOT_STATUS_CONTEXT, VERIFY_STATUS_CONTEXT } from '@asf/api';
import type { Pr } from '@asf/seams';
import { expect } from 'vitest';
import { OWNER } from './repo.js';
import type { World } from './world.js';

/** §3.3 "a head must be 2 minutes old" (`HEAD_SETTLE_MS` in the service's session module). */
export const HEAD_SETTLE_MS = 2 * 60 * 1000;

/** Branch protection off for the owner's own merge (admin bypass, v0.1 §11). */
const OPEN_RULES = { requiresPR: false, approvals: 0, codeOwnerReview: false, appCanBypass: false, requiredChecks: [] };

/**
 * `n` items accepted and then killed before any run started: each has an accepted brief and an
 * earlier run, and is `cancelled`. No sandbox step ran.
 */
export async function killedItems(w: World, n: number): Promise<{ key: string; id: string }[]> {
  const accepted = await w.acceptedMany(Array.from({ length: n }, (_, i) => `Session work number ${i + 1}`));
  const out: { key: string; id: string }[] = [];
  for (const { key } of accepted) {
    await w.client.kill({ key });
    const item = await w.store.getWorkItemByKey(key);
    if (item?.state !== 'cancelled') throw new Error(`${key} was not cancelled`);
    out.push({ key, id: item.id });
  }
  return out;
}

/** The owner pushes `session/<key>` and opens a pull request from it; CI goes green on the head. */
export async function sessionPr(
  w: World,
  key: string,
  o: { files?: Record<string, string>; draft?: boolean; title?: string } = {},
): Promise<Pr> {
  const branch = `session/${key}`;
  const head = await w.forge.pushAs(w.repo, branch, {
    authorId: OWNER.id,
    files: o.files ?? { [`src/${key.toLowerCase()}.ts`]: `export const ${key.replace('-', '_')} = 1;\n` },
  });
  const pr = await w.forge.openPrAs(w.repo, {
    branch,
    title: o.title ?? `My work on ${key}`,
    authorId: OWNER.id,
    draft: o.draft ?? false,
  });
  w.forge.setCheck(w.repo, head, 'ci', 'success');
  return pr;
}

/** Another push to the session branch, green; returns the new head. */
export async function pushSession(w: World, key: string, files: Record<string, string>): Promise<string> {
  const head = await w.forge.pushAs(w.repo, `session/${key}`, { authorId: OWNER.id, files });
  w.forge.setCheck(w.repo, head, 'ci', 'success');
  return head;
}

/** One tick to see the heads, then past the 2-minute rule, then one more tick (one review per tick). */
export async function settleAndTick(w: World): Promise<void> {
  await w.tick();
  w.clock.advance(HEAD_SETTLE_MS + 1000);
  await w.tick();
}

/** The latest `factory/review-slot` state on a head, as `checks` reports it. */
export async function slotState(w: World, sha: string): Promise<string | undefined> {
  return (await w.forge.checks(w.repo, sha)).find((c) => c.name === REVIEW_SLOT_STATUS_CONTEXT)?.status;
}

export async function verifyState(w: World, sha: string): Promise<string | undefined> {
  return (await w.forge.checks(w.repo, sha)).find((c) => c.name === VERIFY_STATUS_CONTEXT)?.status;
}

/** The `session.review` rows, oldest first, as `[prNumber, headSha, outcome]`. */
export async function sessionReviews(w: World): Promise<[number, string, string][]> {
  return (await w.events())
    .filter((e) => e.event === 'session.review')
    .map((e) => {
      const d = e.data as { prNumber: number; headSha: string; outcome: string };
      return [d.prNumber, d.headSha, d.outcome];
    });
}

/** The owner merges their own session pull request (admin bypass). The service never merges one. */
export async function ownerMerges(w: World, pr: Pr): Promise<void> {
  w.forge.setBranchRules(w.repo, 'main', OPEN_RULES);
  const head = (await w.forge.getPR(w.repo, pr.number)).headSha;
  await w.forge.mergeByOwner(w.repo, pr.number, head, `Merge ${pr.headRef}`);
}

/**
 * Every session review step ran with the same tools as a run's verify (v0.1 §6). v0.6 §3.4 on the
 * seat box: no built-in tool at all, and only the `factory` MCP tools `get_step_input` and `read`.
 */
export function expectVerifyOnly(w: World): void {
  for (const e of w.sandbox.of('verify')) expect(verifyTools(e.argv)).toEqual(verifyToolsOf(w));
}

/** v0.6: a seat-box verify step's `--tools` and `--allowedTools` (inv-51). */
export const VERIFY_TOOLS = { tools: '', allowedTools: 'mcp__factory__get_step_input,mcp__factory__read' };

/**
 * v0.7 (3.5): on a key route the harness runs in the microVM with its read-only built-in tools and
 * `get_step_input` only (no `factory` sandbox tools, inv-69).
 */
export const SANDBOX_VERIFY_TOOLS = {
  tools: 'Read,Grep,Glob',
  allowedTools: 'Read,Grep,Glob,mcp__factory__get_step_input',
};

/** The verify tools of the world's route. */
export function verifyToolsOf(w: Pick<World, 'route'>): typeof VERIFY_TOOLS {
  return w.route === 'seat' ? VERIFY_TOOLS : SANDBOX_VERIFY_TOOLS;
}

export function verifyTools(argv: readonly string[]): { tools: string | undefined; allowedTools: string | undefined } {
  return {
    tools: argv[argv.indexOf('--tools') + 1],
    allowedTools: argv.includes('--allowedTools') ? argv[argv.indexOf('--allowedTools') + 1] : undefined,
  };
}
