// The service-side rules for an alert run, as tables: SEC-1 (input and mount), SEC-2 (benign is
// one digest count), SEC-3 (one page per key, private raises from alert runs only).
import { forbiddenClass, ScanInputSchema } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { type AlertWakeUpLike, SCRIPT_MONITOR_ALERT_FIELDS, scriptRaiseKey } from '../contract.js';
import { alertBody, type ScriptAlert } from '../sensor/alert.js';
import { pageBaselinePath, scriptBaselinePath, scriptCopyPath } from '../sensor/layout.js';
import { alertDigestLine, tallyAlertWeek } from './digest.js';
import { alertRunMount, alertStepInput, withheldFromAlertRun } from './input.js';
import { type AlertRaiseFacts, alertRaisePage, MemoryPagedKeys } from './page.js';

const OLD = 'a'.repeat(64);
const NEW = 'b'.repeat(64);
const sent: ScriptAlert = {
  script: 'analytics',
  old_hash: OLD,
  new_hash: NEW,
  sensor_run: '4242',
  pr: 12,
  old_bytes: 1000,
  new_bytes: 1400,
  new_host: true,
  critical: false,
};
/** What TRG hands over for the sensor's own body: the decoded fields, nothing else. */
const wake = (
  fields: Record<string, unknown> = JSON.parse(new TextDecoder().decode(alertBody(sent))),
): AlertWakeUpLike => ({
  kind: 'alert',
  source: 'script-monitor',
  deliveryId: 'sm.analytics.bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
  receivedAt: new Date(),
  fields: fields as AlertWakeUpLike['fields'],
});

const LANE = { app: 'shop', lane: 'scripts', commit: 'c'.repeat(40) };

describe('SEC-1: the alert run gets fixed fields only', () => {
  it('builds the scan step input (D3) from exactly the sensor’s fields', () => {
    const input = alertStepInput(LANE, wake());
    expect(input).toEqual({
      kind: 'scan',
      app: 'shop',
      lane: 'scripts',
      agent: 'security:script-triage',
      commit: 'c'.repeat(40),
      trigger: 'alert',
      alert: {
        source: 'script-monitor',
        alertId: 'sm.analytics.bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        fields: { ...sent },
      },
    });
    expect(ScanInputSchema.safeParse(input).success).toBe(true);
    expect(Object.keys(input?.alert.fields ?? {}).sort()).toEqual(Object.keys(SCRIPT_MONITOR_ALERT_FIELDS).sort());
    expect(Object.isFrozen(input?.alert.fields)).toBe(true);
  });

  const base = JSON.parse(new TextDecoder().decode(alertBody(sent))) as Record<string, unknown>;
  it.each([
    ['an extra field', { ...base, diff: '+evil()' }],
    ['a missing field', (({ critical: _, ...rest }) => rest)(base)],
    ['a script ID with a path', { ...base, script: '../copies/analytics' }],
    ['upper-case ID', { ...base, script: 'Analytics' }],
    ['a short hash', { ...base, new_hash: 'abc' }],
    ['the same hash twice', { ...base, new_hash: OLD }],
    ['a run ID with letters', { ...base, sensor_run: 'run-1' }],
    ['pull request 0', { ...base, pr: 0 }],
    ['a fractional size', { ...base, new_bytes: 1.5 }],
    ['a string flag', { ...base, new_host: 'yes' }],
    ['a URL as the script', { ...base, script: 'https://evil.test/x.js' }],
  ])('refuses %s (no run)', (_, fields) => {
    expect(alertStepInput(LANE, wake(fields))).toBeNull();
  });

  it('refuses a bad app, lane, commit or source', () => {
    expect(alertStepInput({ ...LANE, app: '../shop' }, wake())).toBeNull();
    expect(alertStepInput({ ...LANE, lane: 'Scripts' }, wake())).toBeNull();
    expect(alertStepInput({ ...LANE, commit: 'main' }, wake())).toBeNull();
    expect(alertStepInput(LANE, { ...wake(), source: 'Bad Source' })).toBeNull();
  });

  it('withholds the script copies from the mount, folded, and keeps the inventory and records', () => {
    const tree = [
      '.github/script-monitor/inventory.json',
      scriptBaselinePath('analytics'),
      pageBaselinePath('checkout'),
      scriptCopyPath('analytics'),
      '.GitHub/Script-Monitor/Copies/analytics.txt',
      'src/app.js',
      'secrets/prod.env',
    ];
    expect(alertRunMount(tree, ['secrets/**'])).toEqual([
      '.github/script-monitor/inventory.json',
      scriptBaselinePath('analytics'),
      pageBaselinePath('checkout'),
      'src/app.js',
    ]);
    expect(withheldFromAlertRun(scriptCopyPath('x'))).toBe(true);
  });
});

describe('SEC-4: no run can write the baseline', () => {
  it.each([
    scriptBaselinePath('analytics'),
    scriptCopyPath('analytics'),
    '.github/script-monitor/inventory.json',
    '.github/workflows/script-monitor.yml',
  ])('%s is forge configuration: a run that changes it fails publish', (p) => {
    expect(forbiddenClass(p, [])).toBe('forge-config');
  });
});

describe('SEC-3: the fourth page', () => {
  const facts: AlertRaiseFacts = {
    runTrigger: 'alert',
    admitted: 'new',
    private: true,
    app: 'shop',
    itemKey: 'ASF-41',
    codeOwners: ['@dana', '@acme/payments', 'not an owner', '@dana'],
  };
  const page = (f: Partial<AlertRaiseFacts>, paged = new MemoryPagedKeys()) =>
    alertRaisePage({ ...facts, ...f }, { serviceUrl: 'https://factory.example/', paged });

  it('pages once per key, with fixed fields and a link only', async () => {
    const paged = new MemoryPagedKeys();
    const p = await page({}, paged);
    expect(p).toEqual({
      kind: 'alert.raise',
      app: 'shop',
      itemKey: 'ASF-41',
      codeOwners: ['@dana', '@acme/payments'],
      link: 'https://factory.example/items/ASF-41',
      text: 'Security: an alert run raised a private request on shop (ASF-41). Code owners: @dana @acme/payments. https://factory.example/items/ASF-41',
    });
    expect(await page({}, paged)).toBeNull();
    expect(await page({ itemKey: 'ASF-42' }, paged)).not.toBeNull();
  });

  it.each([
    ['a public raise (unclear)', { private: false }],
    ['an occurrence of an open item', { admitted: 'occurrence' as const }],
    ['a raise from a build run', { runTrigger: 'request' }],
    ['a raise from a scheduled scan', { runTrigger: 'schedule' }],
    ['a bad item key', { itemKey: 'script:analytics#abc' }],
    ['a bad app', { app: 'shop; rm' }],
  ])('does not page for %s', async (_, f) => {
    expect(await page(f)).toBeNull();
  });

  it('the page names no script, hash or key text', async () => {
    const text = (await page({}))?.text ?? '';
    expect(text).not.toContain('analytics');
    expect(text).not.toContain(scriptRaiseKey('analytics', NEW));
  });

  it('refuses a service URL that is not https', async () => {
    await expect(
      alertRaisePage(facts, { serviceUrl: 'http://factory.example', paged: new MemoryPagedKeys() }),
    ).rejects.toThrow();
  });
});

describe('SEC-2: benign is one digest count', () => {
  it('counts alerts, benign, raised and capped', () => {
    const c = tallyAlertWeek({
      accepted: 5,
      cappedDeliveries: 2,
      runs: [
        { trigger: 'alert', ended: 'succeeded', raise: 'none' },
        { trigger: 'alert', ended: 'succeeded', raise: 'none' },
        { trigger: 'alert', ended: 'succeeded', raise: 'new' },
        { trigger: 'alert', ended: 'succeeded', raise: 'occurrence' },
        { trigger: 'alert', ended: 'succeeded', raise: 'refused-cap' },
        { trigger: 'alert', ended: 'failed', raise: 'none' },
        { trigger: 'request', ended: 'succeeded', raise: 'new' },
      ],
    });
    expect(c).toEqual({ alerts: 7, benign: 2, raised: 2, capped: 3 });
    expect(alertDigestLine(c)).toBe(
      'Script alerts: 7; judged benign by a model, not reviewed: 2; raised: 2; capped: 3.',
    );
  });

  it('says nothing in a week with no alert', () => {
    expect(alertDigestLine(tallyAlertWeek({ accepted: 0, cappedDeliveries: 0, runs: [] }))).toBeNull();
  });
});
