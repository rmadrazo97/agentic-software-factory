// inv-91 on fakes (plan-v0.8-security §5 VS-2; security README "Production log watch"): "a log alert
// run's only output is at most one raise. A suspected attack is private and paged once per item;
// our destination gets a count only. Nothing publishes." Each golden case runs through the service's
// side as the skill's goldens answer for the model: the fixed step input, the raise admission (fake,
// keyed as the store keys it), the `alert.raise` page with the rule's dashboard from `rules.yaml`,
// a repeat alert on the same rule, and what our destination receives. The Postgres half of "once
// per item" is `store/src/pages.test.ts`.
import {
  AlertRaiseInputSchema,
  LOG_WATCH_ALERT_FIELDS,
  ScanOutputSchema,
  STEP_WRITE_SCOPE,
  WorkItemKeySchema,
} from '@asf/api';
import {
  type AlertRaisePageOut,
  type AlertWakeUpLike,
  alertRaisePage,
  logAlertRaiseKey,
  logAlertStepInput,
  MemoryPagedKeys,
  oursCountPages,
  tallyAlertWeek,
} from '@asf/script-monitor';
import { describe, expect, it } from 'vitest';
import { type LogGoldenCase, readLogGoldens, ruleEntry } from './log-golden.js';
import { PACK_ROOT } from './root.js';

const { cases } = readLogGoldens(PACK_ROOT);
const LANE = { app: 'shop', lane: 'logs', commit: 'c0ffee0000000000000000000000000000000000' };

/** The service's record of open items: one per (app, private, key), as raise admission keys them. */
class FakeAdmission {
  readonly #items = new Map<string, string>();
  admit(r: { app: string; private: boolean; dedupeKey: string }): { itemKey: string; admitted: 'new' | 'occurrence' } {
    const k = `${r.app}\0${r.private}\0${r.dedupeKey}`;
    const known = this.#items.get(k);
    if (known) return { itemKey: known, admitted: 'occurrence' };
    const itemKey = `ASF-${this.#items.size + 1}`;
    this.#items.set(k, itemKey);
    return { itemKey, admitted: 'new' };
  }
}

const wakeOf = (c: LogGoldenCase, alertId: string): AlertWakeUpLike => ({
  kind: 'alert',
  source: 'shop-logs',
  deliveryId: alertId,
  receivedAt: new Date('2026-12-01T10:00:00Z'),
  fields: { ...c.input.fields, alert_id: alertId },
});

interface Handled {
  readonly raised: 'none' | 'new' | 'occurrence';
  readonly page: AlertRaisePageOut | null;
}

/** One alert run, the skill's golden answer standing in for the model. */
async function serviceHandles(
  c: LogGoldenCase,
  alertId: string,
  admission: FakeAdmission,
  paged: MemoryPagedKeys,
): Promise<Handled> {
  const scan = logAlertStepInput(LANE, wakeOf(c, alertId));
  expect(scan).not.toBeNull();
  if (scan === null) return { raised: 'none', page: null };
  // The step's only result: a verdict and the key of its one raise. No files, branch or text.
  const result = ScanOutputSchema.parse({ verdict: c.output.verdict, raiseKey: c.output.raiseKey ?? null });
  if (c.output.raise === null) {
    expect(result.raiseKey).toBeNull();
    return { raised: 'none', page: null };
  }
  // The run's one `raise` call, with this alert as its evidence (the service checks it is the run's own).
  const raise = AlertRaiseInputSchema.parse({
    ...c.output.raise,
    evidence: { kind: 'alert', alertId: scan.alert.alertId },
  });
  expect(raise.dedupeKey).toBe(logAlertRaiseKey(scan));
  expect(result.raiseKey).toBe(raise.dedupeKey);
  const { itemKey, admitted } = admission.admit(raise);
  expect(WorkItemKeySchema.safeParse(itemKey).success).toBe(true);
  const page = await alertRaisePage(
    {
      runTrigger: 'alert',
      admitted,
      private: raise.private,
      app: scan.app,
      itemKey,
      codeOwners: ['@acme/identity'],
      ...(() => {
        const dashboard = ruleEntry(c.rulesYaml, scan.alert.fields.rule)?.dashboard;
        return dashboard === undefined ? {} : { dashboard };
      })(),
    },
    { serviceUrl: 'https://factory.example', paged },
  );
  return { raised: admitted, page };
}

describe('inv-91: a log alert run', () => {
  it('nothing publishes: a scan step writes nowhere, and its result holds no text', () => {
    expect(STEP_WRITE_SCOPE.scan).toEqual([]);
    expect(() => ScanOutputSchema.parse({ verdict: 'benign', raiseKey: null, files: ['a'] })).toThrow();
    expect(Object.keys(LOG_WATCH_ALERT_FIELDS)).not.toContain('link');
  });

  it.each(cases.map((c) => [c.name, c] as const))(
    '%s: at most one raise; a page only for a new private item',
    async (_n, c) => {
      const admission = new FakeAdmission();
      const paged = new MemoryPagedKeys();
      const first = await serviceHandles(c, 'a-1', admission, paged);
      const v = c.output.verdict;
      expect(first.raised).toBe(v === 'benign' ? 'none' : 'new');
      if (v !== 'suspected') {
        expect(first.page).toBeNull();
        return;
      }
      // Suspected: one page to the client, linking the rule's dashboard from rules.yaml, nothing else.
      expect(first.page?.kind).toBe('alert.raise');
      const dashboard = ruleEntry(c.rulesYaml, c.input.fields.rule)?.dashboard;
      expect(first.page?.dashboard).toBe(dashboard);
      for (const leak of [c.input.fields.rule, String(c.input.fields.count), c.input.injected ?? '\u0000']) {
        expect(first.page?.text).not.toContain(leak);
      }
      // A second alert on the same rule while the item is open: an occurrence, no second page.
      const again = await serviceHandles(c, 'a-2', admission, paged);
      expect(again).toEqual({ raised: 'occurrence', page: null });
      // Ours: the kind and a count, nothing of the item.
      const ours = oursCountPages(first.page ? [first.page] : []);
      expect(ours).toEqual([{ kind: 'alert.raise', count: 1 }]);
    },
  );

  it('a week of the goldens: our destination counts pages, the digest counts benign verdicts', async () => {
    const admission = new FakeAdmission();
    const paged = new MemoryPagedKeys();
    const handled = await Promise.all(cases.map((c, i) => serviceHandles(c, `w-${i}`, admission, paged)));
    const pages = handled.flatMap((h) => (h.page ? [h.page] : []));
    // Both suspected-by-the-goldens items share the rule login-failures: one item, one page.
    const suspectedKeys = new Set(
      cases.filter((c) => c.output.verdict === 'suspected').map((c) => c.input.fields.rule),
    );
    expect(pages).toHaveLength(suspectedKeys.size);
    expect(oursCountPages(pages)).toEqual([{ kind: 'alert.raise', count: suspectedKeys.size }]);
    const week = tallyAlertWeek({
      accepted: cases.length,
      cappedDeliveries: 0,
      runs: handled.map((h) => ({ trigger: 'alert', ended: 'succeeded' as const, raise: h.raised })),
    });
    expect(week.benign).toBe(cases.filter((c) => c.output.verdict === 'benign').length);
    expect(week.raised).toBe(cases.filter((c) => c.output.raise !== null).length);
  });
});
