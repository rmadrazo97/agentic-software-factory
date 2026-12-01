// E-SEC-a on fakes (plan-v1.x SEC): "a hash change produces the sensor's pull request, an alert,
// one private raise and one page". The shipped bundle (`templates/ci/script-monitor/monitor.mjs`,
// not its TypeScript source) runs against fake script hosts, a fake forge and a fake factory; the
// factory side uses SEC's service rules; the model is replaced by the triage skill's own decision
// table (the goldens hold the skill to it). The live proof is ring 0 (plan §5).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { forbiddenClass, RaiseInputSchema } from '@asf/api';
import {
  type AlertWakeUpLike,
  alertRaisePage,
  alertRunMount,
  alertStepInput,
  MemoryPagedKeys,
  scriptRaiseKey,
} from '@asf/script-monitor';
import type { main as sensorMain } from '@asf/script-monitor/sensor';
import {
  ALERT_SECRET,
  BASE,
  Clock,
  FACTORY_SOURCE,
  FACTORY_URL,
  FakeWeb,
  FORGE_API,
  REPO,
  recordedResponse,
  TOKEN,
} from '@asf/script-monitor/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type InventoryEntry, triageTitle, triageVerdict } from './golden.js';
import { TEMPLATE_FILES } from './layout.js';
import { PACK_ROOT } from './root.js';

const bundle = (await import(pathToFileURL(join(PACK_ROOT, TEMPLATE_FILES.monitor)).href)) as {
  main: typeof sensorMain;
};

const SCRIPT_URL = 'https://cdn.vendor.test/analytics.js';
const inventory = {
  version: 1,
  factory: { url: FACTORY_URL, source: FACTORY_SOURCE },
  scripts: [
    {
      id: 'analytics',
      url: SCRIPT_URL,
      owner: '@acme/growth',
      reason: 'Page analytics',
      breaks: 'Growth dashboards stop filling',
      critical: false,
      hosts: ['collect.vendor.test'],
    },
  ],
};
const INVENTORY_PATH = '.github/script-monitor/inventory.json';

let dir: string;
let clock: Clock;
let web: FakeWeb;
let runId = 5000;

/** The job's checkout: the forge's default branch, written to disk as actions/checkout would. */
function checkout(): void {
  rmSync(dir, { recursive: true, force: true });
  for (const p of web.forge.paths(BASE)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), web.forge.file(p) as Uint8Array);
  }
}

async function sensorRun(): Promise<number> {
  checkout();
  runId += 1;
  return bundle.main(
    {
      GITHUB_WORKSPACE: dir,
      GITHUB_API_URL: FORGE_API,
      GITHUB_REPOSITORY: REPO,
      GITHUB_TOKEN: TOKEN,
      GITHUB_RUN_ID: String(runId),
      BASE_BRANCH: BASE,
      ASF_ALERT_SECRET: ALERT_SECRET,
    },
    { fetch: web.fetch, now: clock.now, log: () => undefined },
  );
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'asf-e-sec-'));
  clock = new Clock(new Date('2026-12-01T10:00:00Z'));
  web = new FakeWeb({ [INVENTORY_PATH]: JSON.stringify(inventory) }, clock.now);
  web.cdn.set(SCRIPT_URL, recordedResponse('analytics-v1'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** The service's side of one accepted alert: step input, the run (the skill's table), admission, page. */
async function serviceHandles(
  wake: AlertWakeUpLike,
  admitted: Map<string, string>,
  paged: MemoryPagedKeys,
): Promise<{ raised: boolean; page: Awaited<ReturnType<typeof alertRaisePage>> }> {
  const scan = alertStepInput({ app: 'shop', lane: 'scripts', commit: 'c'.repeat(40) }, wake);
  expect(scan).not.toBeNull();
  if (scan === null) return { raised: false, page: null };
  const step = { app: scan.app, fields: scan.alert.fields };
  // The run's mount: the default branch minus the withheld copies (SEC-1).
  const mount = alertRunMount(web.forge.paths(BASE), []);
  expect(mount.some((p) => p.includes('/copies/'))).toBe(false);
  expect(mount).toContain(INVENTORY_PATH);
  const inv = JSON.parse(new TextDecoder().decode(web.forge.file(INVENTORY_PATH) as Uint8Array)) as {
    scripts: InventoryEntry[];
  };
  const entry = inv.scripts.find((s) => s.id === step.fields.script) ?? null;
  const verdict = triageVerdict(step.fields, entry);
  if (verdict === 'benign') return { raised: false, page: null };
  const raise = {
    app: step.app,
    title: triageTitle(verdict, step.fields.script),
    text: `The script monitor saw script ${step.fields.script} change (pull request #${step.fields.pr}). This verdict is a guess from metadata.`,
    dedupeKey: scriptRaiseKey(step.fields.script, step.fields.new_hash),
    private: verdict === 'suspected',
  };
  expect(RaiseInputSchema.safeParse(raise).success).toBe(true);
  // Admission (fake): a known key is an occurrence of its open item.
  const known = admitted.get(raise.dedupeKey);
  const itemKey = known ?? `ASF-${admitted.size + 1}`;
  admitted.set(raise.dedupeKey, itemKey);
  const page = await alertRaisePage(
    {
      runTrigger: 'alert',
      admitted: known ? 'occurrence' : 'new',
      private: raise.private,
      app: step.app,
      itemKey,
      codeOwners: ['@acme/growth'],
    },
    { serviceUrl: 'https://factory.example', paged },
  );
  return { raised: true, page };
}

describe('E-SEC-a: a hash change', () => {
  it('produces the sensor’s pull request, an alert, one private raise and one page', async () => {
    // Install: the first copy, merged by a person.
    expect(await sensorRun()).toBe(0);
    expect(web.forge.pulls).toHaveLength(1);
    web.forge.merge(web.forge.pulls[0]?.number as number);
    clock.advance(3600_000);
    expect(await sensorRun()).toBe(0);
    expect(web.forge.pulls).toHaveLength(1);
    expect(web.factory.accepted).toHaveLength(0);

    // The vendor's file turns hostile.
    web.cdn.set(SCRIPT_URL, recordedResponse('analytics-v3-skimmer'));
    expect(await sensorRun()).toBe(0);

    // 1. The sensor's pull request, unverified, for the owner, touching only its two files.
    const pr = web.forge.pulls.at(-1);
    expect(pr?.title).toBe('Unverified script change: analytics');
    expect(pr?.teamReviewers).toEqual(['growth']);
    for (const p of web.forge.changedPaths(pr?.number as number)) expect(forbiddenClass(p, [])).toBe('forge-config');

    // 2. One alert with fixed fields.
    expect(web.factory.accepted).toHaveLength(1);
    const a = web.factory.accepted[0];
    const wake: AlertWakeUpLike = {
      kind: 'alert',
      source: FACTORY_SOURCE,
      deliveryId: a?.deliveryId as string,
      receivedAt: clock.now(),
      fields: a?.fields ?? {},
    };

    // 3 and 4. One private raise, one page.
    const admitted = new Map<string, string>();
    const paged = new MemoryPagedKeys();
    const first = await serviceHandles(wake, admitted, paged);
    expect(first.raised).toBe(true);
    expect([...admitted.keys()]).toEqual([scriptRaiseKey('analytics', a?.fields.new_hash as string)]);
    expect(first.page?.kind).toBe('alert.raise');
    expect(first.page?.text).not.toContain('analytics');

    // The same change again: no new pull request, no new alert, and a repeat raise pages nobody.
    expect(await sensorRun()).toBe(0);
    expect(web.factory.accepted).toHaveLength(1);
    const again = await serviceHandles(wake, admitted, paged);
    expect(again.page).toBeNull();

    // SEC-2: nothing in the flow closed or merged the sensor's pull request.
    expect(web.forge.pulls.find((p) => p.number === pr?.number)?.state).toBe('open');
  });

  it('a benign change: the pull request and the alert, no raise, no page', async () => {
    expect(await sensorRun()).toBe(0);
    web.forge.merge(web.forge.pulls[0]?.number as number);
    web.cdn.set(SCRIPT_URL, recordedResponse('analytics-v2-benign'));
    expect(await sensorRun()).toBe(0);
    expect(web.factory.accepted).toHaveLength(1);
    const a = web.factory.accepted[0];
    const r = await serviceHandles(
      {
        kind: 'alert',
        source: FACTORY_SOURCE,
        deliveryId: a?.deliveryId as string,
        receivedAt: clock.now(),
        fields: a?.fields ?? {},
      },
      new Map(),
      new MemoryPagedKeys(),
    );
    expect(r).toEqual({ raised: false, page: null });
    expect(web.forge.pulls.at(-1)?.state).toBe('open');
  });
});
