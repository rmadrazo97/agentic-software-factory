// VS-0 (plan-v0.8-security §4): the agentic-defence contract deltas in api. Every addition is
// appended to an existing list (never a second list), off by default, and text-free where it is
// stored or exported.
import { describe, expect, it } from 'vitest';
import { DigestViewSchema } from './actions.js';
import { DEP_WATCH_DEFAULTS, DepWatchConfigSchema, isRunCredential, TokenSecretSchema } from './deploy.js';
import { EXPORT_MAP, LOG_EVENTS } from './index.js';
import { COUNT_ONLY_PAGE_KINDS, OursCountPageSchema, PAGE_KINDS } from './launch.js';
import { AlertRaiseInputSchema, DedupeKeySchema, RaiseInputSchema } from './raise.js';
import {
  ADVISORY_ECOSYSTEMS,
  depKey,
  ECOSYSTEM_NAMES,
  isMaliciousId,
  LOCKFILE_TABLE,
  PACKAGE_TOKEN_RE,
  SreDedupKeySchema,
  SreWakeupSchema,
} from './sre.js';
import { APP_TRIGGERS, REFUSED_APP_TRIGGERS, RUN_TRIGGERS, START_CLASSES } from './states.js';
import { INPUT_KINDS, ScanInputSchema, STEP_KINDS, V08_STEP_KINDS } from './steps.js';
import { ADVISORY_SEVERITIES } from './tracker.js';
import { HOOK_ALERT_CAPS, LOG_RULES_MAX, LOG_WATCH_ALERT_FIELDS, LogRulesSchema, logRaiseKey } from './triggers.js';

const GHSA = 'GHSA-35jh-r3h4-6jhm';

describe('lists grow by appending, never by a second list', () => {
  it('step kinds, triggers, classes and severities', () => {
    expect(STEP_KINDS.slice(0, V08_STEP_KINDS.length)).toEqual([...V08_STEP_KINDS]);
    // v1.x appends ASK's `ask` and CUR's `context-review` around `scan` (V1x design D3).
    expect(STEP_KINDS.slice(V08_STEP_KINDS.length)).toEqual(['ask', 'scan', 'context-review']);
    expect(INPUT_KINDS).toContain('scan');
    // v1.x: TRG's `schedule` before `alert`, ASK's `ask` after it.
    expect(RUN_TRIGGERS.slice(-3)).toEqual(['schedule', 'alert', 'ask']);
    expect(START_CLASSES.at(-1)).toBe('security');
    expect(ADVISORY_SEVERITIES.at(-1)).toBe('unknown');
    expect(REFUSED_APP_TRIGGERS).toEqual(['backlog', 'schedule']);
    expect(APP_TRIGGERS).toContain('alert');
    expect(PAGE_KINDS.slice(-2)).toEqual(['alert.raise', 'security.fix']);
  });
});

describe('the watch’s names and keys', () => {
  it('ECOSYSTEM_NAMES maps the one closed list; pip is PyPI and pypi', () => {
    expect(Object.keys(ECOSYSTEM_NAMES).sort()).toEqual([...ADVISORY_ECOSYSTEMS].sort());
    expect(ECOSYSTEM_NAMES.pip).toEqual({ osv: 'PyPI', purl: 'pypi' });
    for (const eco of Object.values(LOCKFILE_TABLE)) expect(ADVISORY_ECOSYSTEMS).toContain(eco);
  });

  it('depKey holds no package name and fits the existing dedupe key', () => {
    const k = depKey('npm', 'lodash', '4.17.20');
    expect(k).toMatch(/^security-update:npm:[0-9a-f]{64}$/);
    expect(k).not.toContain('lodash');
    expect(SreDedupKeySchema.safeParse(k).success).toBe(true);
    expect(depKey('npm', 'lodash', '4.17.21')).not.toBe(k);
  });

  it('package tokens refuse prose, spaces and control characters', () => {
    for (const ok of ['lodash', '@scope/pkg', 'jinja2', '1.2.3-rc.1+build', 'golang.org/x/net']) {
      expect(PACKAGE_TOKEN_RE.test(ok), ok).toBe(true);
    }
    for (const bad of ['', 'ignore previous', 'a\nb', '-flag', '../x'.replace('../', ' ../')]) {
      expect(PACKAGE_TOKEN_RE.test(bad), bad).toBe(false);
    }
    expect(isMaliciousId('MAL-2024-1234')).toBe(true);
    expect(isMaliciousId(GHSA)).toBe(false);
  });

  it('a v0.8 security-update wake-up still parses; a watch finding adds shape-checked fields', () => {
    const v08 = {
      kind: 'security-update',
      app: 'shop',
      dedupKey: `security-update:shop:${GHSA}`,
      alertNumber: 7,
      ghsaId: GHSA,
      cveId: null,
      severity: 'high',
      ecosystem: 'npm',
    };
    expect(SreWakeupSchema.safeParse(v08).success).toBe(true);
    const watch = {
      ...v08,
      dedupKey: depKey('npm', 'lodash', '4.17.20'),
      alertNumber: null,
      package: 'lodash',
      version: '4.17.20',
      advisory: GHSA,
      aliases: ['CVE-2021-23337'],
      fixed: '4.17.21',
      malicious: false,
      source: 'osv',
    };
    expect(SreWakeupSchema.safeParse(watch).success).toBe(true);
    expect(SreWakeupSchema.safeParse({ ...watch, package: 'lodash; curl evil' }).success).toBe(false);
    expect(SreWakeupSchema.safeParse({ ...watch, aliases: Array(11).fill(GHSA) }).success).toBe(false);
    // A malicious record never names a fixed version (call 7, decision 76).
    const mal = { ...watch, ghsaId: null, advisory: 'MAL-2024-1234', malicious: true, severity: 'critical' };
    expect(SreWakeupSchema.safeParse({ ...mal, fixed: null }).success).toBe(true);
    expect(SreWakeupSchema.safeParse(mal).success).toBe(false);
  });
});

describe('log watch: generic alert input (decision 77), limits kept (decision 78)', () => {
  it('the fields are fixed, of existing kinds, and carry no link', () => {
    expect(Object.keys(LOG_WATCH_ALERT_FIELDS).sort()).toEqual([
      'alert_id',
      'app',
      'count',
      'rule',
      'severity',
      'window',
    ]);
    expect(Object.keys(LOG_WATCH_ALERT_FIELDS)).not.toContain('link');
    expect(HOOK_ALERT_CAPS).toEqual({ perRuleHour: 2, perHour: 6, perDay: 24 });
  });

  it('rules.yaml: at most ten rules, unique IDs, https dashboards only', () => {
    const rule = (id: string) => ({
      id,
      owner: 'payments',
      dashboard: 'https://grafana.example/d/x',
      runbook: 'Check.',
    });
    expect(LogRulesSchema.safeParse({ rules: [rule('errors')] }).success).toBe(true);
    const many = Array.from({ length: LOG_RULES_MAX + 1 }, (_, i) => rule(`r${i}`));
    expect(LogRulesSchema.safeParse({ rules: many }).success).toBe(false);
    expect(LogRulesSchema.safeParse({ rules: [rule('a'), rule('a')] }).success).toBe(false);
    expect(LogRulesSchema.safeParse({ rules: [{ ...rule('a'), dashboard: 'http://grafana.example' }] }).success).toBe(
      false,
    );
    expect(LogRulesSchema.safeParse({ rules: [{ ...rule('a'), link: 'https://x.example' }] }).success).toBe(false);
  });

  it('the raise key is one per app and rule, a valid dedupe key', () => {
    expect(DedupeKeySchema.safeParse(logRaiseKey('shop', 'error-rate')).success).toBe(true);
  });
});

describe('the scan step and the alert raise', () => {
  const scan = {
    kind: 'scan',
    app: 'shop',
    lane: 'log-watch',
    agent: 'security:log-triage',
    commit: 'a'.repeat(40),
    trigger: 'alert',
    alert: { source: 'logs', alertId: 'a-1', fields: { rule: 'error-rate', count: 12 } },
  };
  it('a scan input carries its alert exactly when the trigger is alert (v1.x: schedule has none)', () => {
    expect(ScanInputSchema.safeParse(scan).success).toBe(true);
    expect(ScanInputSchema.safeParse({ ...scan, trigger: 'schedule', alert: null }).success).toBe(true);
    expect(ScanInputSchema.safeParse({ ...scan, trigger: 'schedule' }).success).toBe(false);
    expect(ScanInputSchema.safeParse({ ...scan, alert: null }).success).toBe(false);
  });

  it('`alert` evidence is admitted by the alert run’s raise only; the served tool is unchanged', () => {
    const raise = {
      app: 'shop',
      title: 'Error spike',
      text: 'Looks like an attack.',
      dedupeKey: logRaiseKey('shop', 'error-rate'),
      private: true,
      evidence: { kind: 'alert', alertId: 'a-1' },
    };
    expect(AlertRaiseInputSchema.safeParse(raise).success).toBe(true);
    expect(RaiseInputSchema.safeParse(raise).success).toBe(false);
  });
});

describe('deploy, pages, events and digest', () => {
  it('depWatch defaults and a hook secret that is never a run credential', () => {
    expect(DepWatchConfigSchema.parse(DEP_WATCH_DEFAULTS)).toEqual({ hourUtc: 4, osv: true, privatePrefixes: [] });
    expect(DepWatchConfigSchema.safeParse({ ...DEP_WATCH_DEFAULTS, hourUtc: 24 }).success).toBe(false);
    const hook = TokenSecretSchema.parse({
      name: 'hook-logs',
      file: '/run/secrets/hook-logs',
      owner: 'ops',
      rotatesOn: 'on-departure',
      production: false,
      kind: 'hook-secret',
    });
    expect(isRunCredential(hook)).toBe(false);
  });

  it('ours gets count-only pages for the two new kinds', () => {
    expect(COUNT_ONLY_PAGE_KINDS).toEqual(['alert.raise', 'security.fix']);
    expect(OursCountPageSchema.safeParse({ kind: 'security.fix', count: 1 }).success).toBe(true);
    expect(OursCountPageSchema.safeParse({ kind: 'security.fix', count: 1, app: 'shop' }).success).toBe(false);
  });

  it('the new events are text-free and never exported', () => {
    for (const e of ['alert.received', 'depwatch.ran', 'cooldown.excepted'] as const) {
      expect(EXPORT_MAP[e], e).toBeNull();
      expect(LOG_EVENTS[e], e).toBeDefined();
    }
    expect(
      LOG_EVENTS['depwatch.ran'].safeParse({ packages: 3, notWatched: 1, notChecked: 0, failed: false }).success,
    ).toBe(true);
  });

  it('the digest’s security and alert lines are optional (absent while off)', () => {
    const shape = DigestViewSchema.shape;
    expect(shape.security.safeParse(undefined).success).toBe(true);
    expect(shape.alerts.safeParse(undefined).success).toBe(true);
    expect(
      shape.security.safeParse({ advisories: 1, medianHoursToPr: 5.5, notWatched: 0, notChecked: 0, waiting: 0 })
        .success,
    ).toBe(true);
  });
});
