// The one rule (code health §1): the count at the head may not exceed the count at the merge
// base, per tool and per rule. Pure.
//
// Fail rules (inv-44), each red:
// - a rule's head count above its base count (`rule-up`); a rule absent at the base counts 0, so a
//   new rule above 0 is red (`rule-new`). Rules never net: one down and another up is red;
// - any tool that produced no counts on any side (crash, timeout, unparsable output, a missing
//   binary or config): no number is not a pass;
// - no merge base, no or bad config at the merge base, no tool configured, an unsafe overlay;
// - the head's own protected files (ignore files, manifests) lowering a rule against the head
//   measured with the merge base's (`head-files-hide`).
// The counts compared are of every tracked file, ignore files or not (review F3): a file the head
// adds or moves under a path the merge base ignores still counts.
// Green: every rule equal or lower, which includes "nothing relevant changed".
// A report-only tool's findings and failures go to `notes` and never make the job red.
import type {
  RatchetFailure,
  RatchetResult,
  RatchetRow,
  RowVerdict,
  RuleCounts,
  ToolComparison,
  ToolOutcome,
} from './types.js';

export interface CompareInput {
  mergeBase: string | null;
  head: string | null;
  /** Failures found before any tool ran (no base, config, overlay). */
  setup: readonly RatchetFailure[];
  tools: readonly ToolComparison[];
}

function count(c: RuleCounts, rule: string): number {
  return c.get(rule) ?? 0;
}

function validCounts(c: RuleCounts): boolean {
  for (const v of c.values()) if (!Number.isSafeInteger(v) || v < 0) return false;
  return true;
}

function outcomeFailure(tool: string, side: RatchetFailure['side'], o: ToolOutcome): RatchetFailure | null {
  if (!o.ok) return { code: o.failure, tool, side, detail: o.detail };
  if (!validCounts(o.counts)) return { code: 'tool-unparsable', tool, side, detail: 'invalid count' };
  return null;
}

function verdictOf(base: number, head: number, atBase: boolean): RowVerdict {
  if (head > base) return atBase ? 'up' : 'new';
  return head < base ? 'down' : 'equal';
}

export function compareRatchet(i: CompareInput): RatchetResult {
  const failures: RatchetFailure[] = [...i.setup];
  const notes: RatchetFailure[] = [];
  const rows: RatchetRow[] = [];
  if (i.mergeBase === null && !failures.some((f) => f.code === 'no-base')) failures.push({ code: 'no-base' });
  if (failures.length === 0 && i.tools.length === 0) failures.push({ code: 'no-tools' });

  for (const t of [...i.tools].sort((a, b) => a.tool.localeCompare(b.tool))) {
    const sink = t.reportOnly ? notes : failures;
    const broken = [
      outcomeFailure(t.tool, 'base', t.base),
      outcomeFailure(t.tool, 'head', t.head),
      t.headAsIs ? outcomeFailure(t.tool, 'head-as-is', t.headAsIs) : null,
      t.headIgnoring ? outcomeFailure(t.tool, 'head', t.headIgnoring) : null,
    ].filter((f): f is RatchetFailure => f !== null);
    if (broken.length > 0) {
      sink.push(...broken);
      continue;
    }
    if (!t.base.ok || !t.head.ok) continue; // narrowed above; keeps the types honest

    const base = t.base.counts;
    const head = t.head.counts;
    const rules = [...new Set([...base.keys(), ...head.keys()])].sort();
    for (const rule of rules) {
      const b = count(base, rule);
      const h = count(head, rule);
      if (b === 0 && h === 0) continue;
      const verdict = verdictOf(b, h, base.has(rule) && b > 0);
      rows.push({ tool: t.tool, rule, base: b, head: h, verdict, reportOnly: t.reportOnly });
      if (verdict === 'up' || verdict === 'new') {
        sink.push({ code: verdict === 'up' ? 'rule-up' : 'rule-new', tool: t.tool, rule, detail: `${b} -> ${h}` });
      }
    }

    if (t.headAsIs?.ok) {
      const asIs = t.headAsIs.counts;
      // Like with like: both honour ignore files, the head's own against the merge base's.
      const ignoring = t.headIgnoring?.ok ? t.headIgnoring.counts : head;
      const asIsRules = [...new Set([...ignoring.keys(), ...asIs.keys()])].sort();
      for (const rule of asIsRules) {
        const h = count(ignoring, rule);
        const a = count(asIs, rule);
        if (a < h) {
          sink.push({ code: 'head-files-hide', tool: t.tool, rule, side: 'head-as-is', detail: `${h} -> ${a}` });
        }
      }
    }
  }

  return {
    verdict: failures.length === 0 ? 'green' : 'red',
    mergeBase: i.mergeBase,
    head: i.head,
    rows,
    failures,
    notes,
  };
}
