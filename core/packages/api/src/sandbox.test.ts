// V6-0 (plan-v0.6 §5): the v0.6 contract deltas in api. Isolation order and the floor (inv-50),
// injection's constant (inv-54), candidate A's step table (inv-51), the four sandbox tools' inputs
// (inv-56), the three events and what of them leaves, the denied-host label (§6), the new status,
// config and digest fields, and the deploy config with no injection field.
import { describe, expect, it } from 'vitest';
import { ACTIONS, DigestViewSchema, OpenItemRowSchema } from './actions.js';
import { ConfigViewSchema, DEFAULT_EFFECTIVE_SANDBOX, type DeployConfig } from './config.js';
import {
  DENIED_HOST_MASKED,
  DENIED_HOST_UNREADABLE,
  deniedHostLabel,
  type LOG_EVENTS,
  parseLogEntry,
  START_CHECKS,
} from './events.js';
import { EXPORT_GATES, exportRuleFor } from './export.js';
import {
  GET_STEP_INPUT_TOOL_ID,
  MCP_SERVER_NAME,
  SANDBOX_TOOL_IDS,
  SANDBOX_TOOLS_BY_KIND,
  SEAT_BOX_STEP_TOOLS,
  SEAT_PASS_THROUGH_HOSTS,
  STEP_TOOLS,
  stepToolsFor,
} from './harness.js';
import { mask } from './mask.js';
import {
  EditInputSchema,
  FILE_MAX_BYTES,
  ReadInputSchema,
  SANDBOX_TOOL_INPUT_SCHEMAS,
  SH_TIMEOUT_MAX_S,
  ShInputSchema,
  WriteInputSchema,
} from './mcp.js';
import {
  CONTAINMENT,
  DELIVERED_ISOLATION,
  INJECTION_MODE,
  ISOLATION_ORDER,
  isolationRank,
  isolationSatisfies,
  RUN_REASONS,
} from './states.js';
import { STEP_KINDS } from './steps.js';

const entry = <E extends keyof typeof LOG_EVENTS>(event: E, data: unknown) =>
  parseLogEntry({
    workItemId: null,
    runId: null,
    stepId: null,
    decision: 'info',
    reason: null,
    actor: 'service',
    event,
    data,
  } as Parameters<typeof parseLogEntry>[0]);

describe('isolation order and the floor (3.6, inv-50)', () => {
  it('orders vm < gvisor < container, strongest first; poc-vm and junk rank below all', () => {
    expect(ISOLATION_ORDER).toEqual(['vm', 'gvisor', 'container']);
    expect(ISOLATION_ORDER.map(isolationRank)).toEqual([0, 1, 2]);
    expect(isolationRank('poc-vm')).toBe(3);
    expect(isolationRank('none')).toBe(3);
    expect(DELIVERED_ISOLATION).toEqual(['vm', 'gvisor', 'container', 'poc-vm']);
  });

  // Every (delivered, required) pair: a run starts only when what is delivered is at least as strong.
  const table: [string, string, boolean][] = [];
  for (const d of [...DELIVERED_ISOLATION, 'none']) {
    for (const r of ISOLATION_ORDER) table.push([d, r, isolationRank(d) <= isolationRank(r)]);
  }
  it.each(table)('delivered %s, required %s: %s', (delivered, required, ok) => {
    expect(isolationSatisfies(delivered, required)).toBe(ok);
  });
  it('vm satisfies everything; poc-vm satisfies nothing; an unknown requirement reads as vm', () => {
    for (const r of ISOLATION_ORDER) expect(isolationSatisfies('vm', r)).toBe(true);
    for (const r of ISOLATION_ORDER) expect(isolationSatisfies('poc-vm', r)).toBe(false);
    expect(isolationSatisfies('gvisor', 'typo')).toBe(false);
    expect(isolationSatisfies('vm', 'typo')).toBe(true);
  });

  it('a lane with no sandbox block reads as vm, no egress, no hosts', () => {
    expect(DEFAULT_EFFECTIVE_SANDBOX).toEqual({ isolation: 'vm', egress: 'none', allowHosts: [] });
    expect(Object.isFrozen(DEFAULT_EFFECTIVE_SANDBOX)).toBe(true);
  });

  it('the fail reasons and start checks', () => {
    expect(RUN_REASONS).toContain('isolation-unavailable');
    expect(RUN_REASONS).toContain('proxy-lost');
    for (const c of ['egress-open-private', 'isolation-floor', 'proxy-refused'] as const) {
      expect(START_CHECKS).toContain(c);
      expect(EXPORT_GATES).toContain(c);
    }
    expect(CONTAINMENT).toEqual(['candidate-a', 'in-sandbox']);
  });
});

describe('injection stays off (inv-54)', () => {
  it('is the constant off', () => {
    expect(INJECTION_MODE).toBe('off');
  });
  it('the deploy config has no injection field; config shows injection off only', () => {
    const deploy: DeployConfig = {
      sandbox: {
        adapter: 'e2b',
        e2bUrl: 'http://127.0.0.1:3000',
        templateId: 'asf',
        templateDigest: 'b1',
        maxConcurrent: 1,
        mirrors: ['registry.npmjs.org'],
      },
      proxy: {
        envoyBin: '/opt/envoy',
        envoyDigest: `sha256:${'a'.repeat(64)}`,
        listenHost: '10.0.0.1',
        seatPort: 7470,
        envoyUser: { uid: 990, gid: 990 },
        runRoot: '/var/lib/asf/envoy',
      },
    };
    expect(JSON.stringify(deploy)).not.toMatch(/inject/i);
    const sandbox = ConfigViewSchema.shape.sandbox.unwrap().unwrap();
    const view = {
      adapter: 'e2b',
      delivers: { isolation: 'vm', egress: 'package-mirrors' },
      containment: 'candidate-a',
      lane: { isolation: 'vm', egress: 'package-mirrors', allowHosts: ['codeload.github.com'] },
      mirrors: [{ host: 'registry.npmjs.org', readOnly: true }],
      injection: 'off',
    };
    expect(sandbox.parse(view)).toEqual(view);
    expect(() => sandbox.parse({ ...view, injection: 'on' })).toThrow();
  });
});

describe("candidate A's step table (3.4, inv-51)", () => {
  it.each(STEP_KINDS)('%s: an empty --tools list and factory MCP tools only', (kind) => {
    const row = SEAT_BOX_STEP_TOOLS[kind];
    expect(row.tools).toEqual([]);
    expect(row.mcp).toBe(STEP_TOOLS[kind].mcp);
    expect(row.maxTurns).toBe(STEP_TOOLS[kind].maxTurns);
    if (!row.mcp) {
      expect(row.allowedTools).toBeNull();
      return;
    }
    expect(row.allowedTools).toContain(GET_STEP_INPUT_TOOL_ID);
    for (const t of row.allowedTools ?? []) expect(t.startsWith(`mcp__${MCP_SERVER_NAME}__`), t).toBe(true);
    expect(row.allowedTools).toEqual([
      GET_STEP_INPUT_TOOL_ID,
      ...SANDBOX_TOOLS_BY_KIND[kind].map((t) => SANDBOX_TOOL_IDS[t]),
    ]);
  });
  it('verify reads only; triage has nothing; spec has no shell; build, fix and onboard have all four', () => {
    expect(SANDBOX_TOOLS_BY_KIND.verify).toEqual(['read']);
    expect(SANDBOX_TOOLS_BY_KIND.triage).toEqual([]);
    expect(SANDBOX_TOOLS_BY_KIND.spec).not.toContain('sh');
    for (const k of ['build', 'fix', 'onboard'] as const)
      expect(SANDBOX_TOOLS_BY_KIND[k]).toEqual(['sh', 'read', 'write', 'edit']);
  });
  it('stepToolsFor picks the table by harness host; STEP_TOOLS (the v0.5 path) is unchanged', () => {
    expect(stepToolsFor('seat-box')).toBe(SEAT_BOX_STEP_TOOLS);
    expect(stepToolsFor('sandbox')).toBe(STEP_TOOLS);
    expect(STEP_TOOLS.build.tools).toContain('Bash');
  });
  it('the seat route passes through public DNS names only', () => {
    for (const h of SEAT_PASS_THROUGH_HOSTS) expect(h).toMatch(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/);
  });
});

describe('the four sandbox tools (3.4, inv-56)', () => {
  it('sh takes an argv only: no environment, no command string', () => {
    expect(ShInputSchema.parse({ argv: ['ls', '-a'] })).toEqual({ argv: ['ls', '-a'] });
    for (const bad of [
      { argv: [] },
      { argv: ['ls'], env: { A: 'b' } },
      { argv: ['ls'], command: 'ls' },
      { command: 'ls' },
      { argv: ['ls'], timeoutS: SH_TIMEOUT_MAX_S + 1 },
      { argv: ['ls'], timeoutS: 0 },
      { argv: 'ls' },
    ]) {
      expect(ShInputSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
  it('read, write and edit take a path and their fields only', () => {
    expect(ReadInputSchema.safeParse({ path: 'a.txt', offset: 3 }).success).toBe(true);
    expect(ReadInputSchema.safeParse({ path: '' }).success).toBe(false);
    expect(WriteInputSchema.safeParse({ path: 'a', content: 'x', mode: 0o777 }).success).toBe(false);
    expect(EditInputSchema.safeParse({ path: 'a', oldText: '', newText: 'x' }).success).toBe(false);
    expect(ShInputSchema.safeParse({ argv: ['cat'], stdin: 'x'.repeat(FILE_MAX_BYTES + 1) }).success).toBe(false);
    expect(Object.keys(SANDBOX_TOOL_INPUT_SCHEMAS)).toEqual(['sh', 'read', 'write', 'edit']);
  });
});

describe('the three events (§5)', () => {
  it('egress.denied takes a masked DNS name or IPv4, a port and the class', () => {
    expect(entry('egress.denied', { host: 'evil.example.com', port: 443, internal: false }).data).toEqual({
      host: 'evil.example.com',
      port: 443,
      internal: false,
    });
    expect(entry('egress.denied', { host: '169.254.169.254', port: 80, internal: true }).data).toMatchObject({
      internal: true,
    });
    for (const host of ['Evil.example.com', '[::1]', 'a b', `${'a'.repeat(250)}.com`, '', 'x/y']) {
      expect(() => entry('egress.denied', { host, port: 443, internal: false }), host).toThrow();
    }
    expect(() => entry('egress.denied', { host: 'a.b', port: 70000, internal: false })).toThrow();
    expect(() => entry('egress.denied', { host: 'a.b', port: 1, internal: false, count: 2 })).toThrow();
  });
  it('sandbox.reaped and proxy.lost carry a kind and nothing', () => {
    expect(entry('sandbox.reaped', { kind: 'proxy' }).data).toEqual({ kind: 'proxy' });
    expect(() => entry('sandbox.reaped', { kind: 'vm' })).toThrow();
    expect(entry('proxy.lost', {}).data).toEqual({});
    expect(() => entry('proxy.lost', { host: 'x' })).toThrow();
  });
  it('all three leave as guardrails: the denial with its host, the other two as tamper signals', () => {
    expect(exportRuleFor('egress.denied', { host: 'a.example', port: 443, internal: false })).toMatchObject({
      event: 'egress.denied',
      type: 'guardrail',
      extras: { host: { data: 'host' }, port: { data: 'port' }, internal: { data: 'internal' } },
    });
    expect(exportRuleFor('sandbox.reaped', { kind: 'sandbox' })).toMatchObject({
      event: 'tamper.signal',
      type: 'guardrail',
      extras: { signal: { value: 'orphan' } },
    });
    expect(exportRuleFor('proxy.lost', {})).toMatchObject({
      event: 'tamper.signal',
      extras: { signal: { value: 'proxy_stopped' } },
    });
  });
});

describe('the denied host as stored (§6)', () => {
  it.each([
    ['Evil.Example.COM.', 'evil.example.com'],
    ['10.0.0.5', '10.0.0.5'],
    ['[::1]', DENIED_HOST_UNREADABLE],
    ['2606:4700::1111', DENIED_HOST_UNREADABLE],
    ['evil.example.com:443', DENIED_HOST_UNREADABLE],
    ['a\u0000b.example', DENIED_HOST_UNREADABLE],
    [
      `${'a'.repeat(60)}.${'b'.repeat(60)}.${'c'.repeat(60)}.${'d'.repeat(60)}.${'e'.repeat(60)}.example`,
      DENIED_HOST_UNREADABLE,
    ],
    ['sk-ant-abcdefgh1234.evil.example', DENIED_HOST_MASKED],
  ])('%s → %s', (raw, want) => {
    expect(deniedHostLabel(raw, mask)).toBe(want);
  });
  it('the two fixed labels are valid stored hosts', () => {
    for (const h of [DENIED_HOST_MASKED, DENIED_HOST_UNREADABLE]) {
      expect(entry('egress.denied', { host: h, port: 1, internal: false }).data).toMatchObject({ host: h });
    }
  });
});

describe('status, config and digest fields (§5 actions.ts)', () => {
  const row = {
    key: 'ASF-1',
    app: 'web',
    state: 'running',
    reason: null,
    title: null,
    runState: 'running',
    waitKind: null,
    tier: null,
    prNumber: null,
    prUrl: null,
    updatedAt: '2026-12-01T00:00:00.000Z',
  };
  it('status rows take isolation, egress, containment and the denied count; never a host', () => {
    const v06 = { isolation: 'vm', egress: 'package-mirrors', containment: 'candidate-a', deniedEgress: 3 };
    expect(OpenItemRowSchema.parse({ ...row, ...v06 })).toMatchObject(v06);
    expect(OpenItemRowSchema.parse(row)).toEqual(row);
    expect(() => OpenItemRowSchema.parse({ ...row, deniedHosts: ['evil.example.com'] })).toThrow();
    expect(() => OpenItemRowSchema.parse({ ...row, isolation: 'none' })).toThrow();
    expect(ACTIONS.status.output).toBeDefined();
  });
  it('the digest counts denied egress, never a host', () => {
    const d = DigestViewSchema.shape.deniedEgress.unwrap();
    expect(d.parse({ total: 5, internal: 2, runs: 1 })).toEqual({ total: 5, internal: 2, runs: 1 });
    expect(() => d.parse({ total: 1, internal: 2, runs: 1 })).toThrow();
    expect(() => d.parse({ total: 5, internal: 2, runs: 1, hosts: ['a.example'] })).toThrow();
  });
});
