// AU-18 (plan-autonomy §3, owner: "every dispatched agent gets a clean context, orchestrated by the
// master"). The service is the orchestrator; each step is a new session that starts with only its
// kit text, its one stdin line and the step input it reads over MCP. This test pins what each step
// kind starts with, in bytes and approximate tokens (bytes / 4), as a budget. A kind more than 20%
// over its budget fails: growth is then a reviewed change, made by raising the budget here in the
// same pull request with its reason. A budget more than twice the measured size fails too, so a
// budget never hides growth.
//
// Measured: the kit text as the pack composes it, the kind's stdin (triage: the fixed frame around
// the golden request), and the largest golden step input of the kind. Not measured: what a run adds
// on top (the `raise` skill when the tool is offered, an add-on pack's skill) and verify's diff,
// which `STEP_LIMITS.diffBytes` caps on its own; the golden inputs stand for a small change.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { PackKitStepKind } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { NOTES_FILE } from './golden.js';
import { corePack, PACK_ROOT } from './index.js';
import { GOLDEN_DIR } from './layout.js';

type Measured = PackKitStepKind | 'session' | 'review';

/**
 * Bytes each kind starts with, recorded 2026-12-05 and rounded up to 100 (about 800 to 3,000
 * tokens; spec is the largest: its kit carries both `core:interview` and `core:spec`). Raise one
 * only with the reason in the pull request. Re-recorded after the autonomy merge: build and fix
 * now count AU-6's checks rule (the service appends it to both kits; +707 bytes) and fix's AU-12
 * kit line; review (AU-4) is the review agent's kit, whose input is the change's diff.
 * Recorded again on 2026-12-13: build, fix and verify were already 14% to 20% over their old budgets.
 * On top come the lines on a brief's `assumptions`, the owner's `answers` and, for a fix, what `earlier`
 * steps reported, and a larger golden fix.
 * Triage was already 20% over its old budget; on top come what its input says of the app's notes, a
 * golden case that has some, the factory's own rules and the order "settle it, assume it or ask it". The
 * service caps the notes themselves (9,500 characters and one last line).
 */
const STEP_INPUT_BUDGET_BYTES: Readonly<Record<Measured, number>> = {
  triage: 11_800,
  build: 7_200,
  fix: 9_900,
  verify: 9_400,
  spec: 11_900,
  onboard: 8_900,
  scan: 2_200,
  ask: 5_700,
  session: 3_300,
  review: 5_200,
};

/** The growth over budget that fails. */
const GROWTH = 0.2;
const bytes = (s: string) => Buffer.byteLength(s, 'utf8');
const tokens = (b: number) => Math.ceil(b / 4);

function goldenCases(kind: string): string[] {
  const dir = join(PACK_ROOT, GOLDEN_DIR, kind);
  try {
    return readdirSync(dir)
      .map((c) => join(dir, c))
      .filter((p) => statSync(p).isDirectory());
  } catch {
    return [];
  }
}

function notesOf(c: string): string {
  const file = join(c, NOTES_FILE);
  return existsSync(file) ? readFileSync(file, 'utf8').trimEnd() : '';
}

/** The largest golden input of a kind, as the step reads it (triage: its stdin with the notes and the request). */
function largestInput(kind: Measured): number {
  let max = 0;
  for (const c of goldenCases(kind)) {
    const file = kind === 'triage' ? join(c, 'request.txt') : join(c, 'input.json');
    let text: string;
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    max = Math.max(max, bytes(kind === 'triage' ? corePack.triageStdin(text, notesOf(c)) : text));
  }
  return max;
}

function measure(kind: Measured): { kit: number; stdin: number; input: number; total: number } {
  // Autonomy AU-4: the review agent's kit (`run`, then `core:review`); its input is the change's diff,
  // which has no golden case. AU-6: the service appends the checks rule to every build and fix kit.
  const base =
    kind === 'session'
      ? corePack.sessionKitText
      : kind === 'review'
        ? (corePack.autonomy?.review?.kitText ?? '')
        : (corePack.kitText[kind] ?? '');
  const checks = kind === 'build' || kind === 'fix' ? (corePack.autonomy?.checksRule ?? '') : '';
  const kit = bytes(base) + bytes(checks);
  const stdin = kind === 'session' || kind === 'triage' || kind === 'review' ? 0 : bytes(corePack.stdin[kind] ?? '');
  const input = largestInput(kind);
  return { kit, stdin, input, total: kit + stdin + input };
}

const KINDS = [...Object.keys(corePack.kitText), 'session', 'review'] as Measured[];

describe('AU-18: each step kind starts within its size budget', () => {
  it('every kind the pack composes has a budget, and every budget names such a kind', () => {
    expect(Object.keys(STEP_INPUT_BUDGET_BYTES).sort()).toEqual([...KINDS].sort());
  });

  it.each(KINDS)('%s: kit text, stdin and input within 20%% of the budget', (kind) => {
    const m = measure(kind);
    const budget = STEP_INPUT_BUDGET_BYTES[kind];
    const what = `${kind}: ${m.total} bytes (~${tokens(m.total)} tokens; kit ${m.kit}, stdin ${m.stdin}, input ${m.input}), budget ${budget} (~${tokens(budget)} tokens)`;
    expect(m.total, `${what}: grew more than 20%; trim it, or raise the budget with the reason`).toBeLessThanOrEqual(
      Math.floor(budget * (1 + GROWTH)),
    );
    expect(m.total * 2, `${what}: the budget is stale; lower it`).toBeGreaterThan(budget);
  });
});
