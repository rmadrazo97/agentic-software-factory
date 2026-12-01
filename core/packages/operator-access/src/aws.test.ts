// AWS grant documents: generated as data, audited, never applied. No test here (or anywhere in this
// package) holds an SDK, a credential or a network call.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  type AwsGrantDocuments,
  auditAwsGrant,
  closedTrustPolicy,
  DENIED_ACTIONS,
  INLINE_POLICY_MAX,
  type PolicyStatement,
  renderAwsGrant,
  renderAwsRevoke,
  renderAwsRoleSetup,
  TRUST_POLICY_MAX,
} from './aws.js';
import { type Approval, approveGrant, type Grant, requestDigest, requestGrant, revokeGrant } from './grant.js';
import type { Result } from './result.js';
import { ACME, CLIENTS, ctx, GLOBEX, input, minutes, SOLO, T0 } from './testing/fixtures.js';

function value<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(`refused: ${r.refusal.code} ${r.refusal.detail}`);
  return r.value;
}
function code<T>(r: Result<T>): string {
  return r.ok ? 'ok' : r.refusal.code;
}

function readGrant(): Grant {
  return value(requestGrant(input({ workItem: 'GH-7' }), ctx(), T0)).grant;
}
function writeGrant(): Grant {
  const g = value(requestGrant(input({ scope: 'write' }), ctx(SOLO), T0)).grant;
  const a: Approval = { requestId: g.request.id, requestDigest: requestDigest(g.request), approver: 'acme-contact-1' };
  return value(approveGrant(g, a, ctx(SOLO), T0));
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

describe('rendering', () => {
  it('a read grant: this host only, as the host login user, inside the exact window, MFA, item and identity bound', () => {
    const g = readGrant();
    const d = value(renderAwsGrant(g, ACME, minutes(1), CLIENTS));
    expect(d.roleArn).toBe('arn:aws:iam::111111111111:role/asf/asf-operator-read');
    expect(d.osUser).toBe('ubuntu');
    expect(d.startsAt).toBe('2026-12-01T10:00:00Z');
    expect(d.endsAt).toBe('2026-12-01T10:30:00Z');
    const trust = d.trustPolicy.Statement[0] as PolicyStatement;
    expect(trust.Principal).toEqual({ AWS: ACME.principalArn });
    expect(trust.Condition?.StringEquals).toEqual({
      'sts:RoleSessionName': g.request.id,
      'sts:SourceIdentity': 'op-ana',
      'aws:RequestTag/asf-item': 'GH-7',
    });
    const push = d.permissionPolicy.Statement.find((s) => s.Sid === 'PushKeyToHost') as PolicyStatement;
    expect(push.Resource).toBe('arn:aws:ec2:eu-central-1:111111111111:instance/i-0123456789abcdef0');
    expect(push.Condition).toEqual({ StringEquals: { 'ec2:osuser': 'ubuntu' } });
    expect(d.assumeRole).toMatchObject({ RoleSessionName: g.request.id, DurationSeconds: 1800 });
    expect(auditAwsGrant(d, g, ACME, CLIENTS)).toEqual([]);
  });

  it('decision 62: a write grant differs by its cloud role, not by OS user (no OS user of ours)', () => {
    const d = value(renderAwsGrant(writeGrant(), ACME, minutes(1), CLIENTS));
    expect(d.roleName).toBe('asf-operator-write');
    expect(d.osUser).toBe('ubuntu');
    expect(JSON.stringify(d)).not.toMatch(/asf-read|asf-ops/);
    // A registry entry naming root (or garbage) as the login user renders nothing.
    expect(code(renderAwsGrant(writeGrant(), { ...ACME, loginUser: 'root' }, minutes(1), CLIENTS))).toBe(
      'document-unsafe',
    );
  });

  it('expiry needs no cleanup: every action is denied after the end and once the sign-in is older than the grant', () => {
    const d = value(renderAwsGrant(readGrant(), ACME, minutes(1), CLIENTS));
    const after = d.permissionPolicy.Statement.find((s) => s.Sid === 'AfterWindow');
    expect(after).toMatchObject({ Effect: 'Deny', Action: '*', Resource: '*' });
    expect(after?.Condition).toEqual({ DateGreaterThanEquals: { 'aws:CurrentTime': '2026-12-01T10:30:00Z' } });
    const mfa = d.permissionPolicy.Statement.find((s) => s.Sid === 'StaleSignIn');
    expect(mfa?.Condition).toEqual({ NumericGreaterThan: { 'aws:MultiFactorAuthAge': '1800' } });
  });

  it('denies every path that bypasses the session hook or widens access, and allows nothing else', () => {
    const d = value(renderAwsGrant(readGrant(), ACME, minutes(1), CLIENTS));
    const allowed = d.permissionPolicy.Statement.filter((s) => s.Effect === 'Allow').flatMap((s) => [s.Action].flat());
    expect(allowed.sort()).toEqual(['ec2-instance-connect:SendSSHPublicKey', 'ec2:DescribeInstances']);
    const denied = d.permissionPolicy.Statement.find((s) => s.Sid === 'NoBypassNoWidening');
    for (const a of [
      'ssm:StartSession',
      'ec2-instance-connect:SendSerialConsoleSSHPublicKey',
      'cloudtrail:*',
      'iam:*',
    ]) {
      expect([denied?.Action].flat()).toContain(a);
    }
  });

  it('documents fit AWS size limits and the apply list writes exactly these two documents', () => {
    const d = value(renderAwsGrant(writeGrant(), ACME, minutes(1), CLIENTS));
    expect(JSON.stringify(d.trustPolicy).length).toBeLessThanOrEqual(TRUST_POLICY_MAX);
    expect(JSON.stringify(d.permissionPolicy).length).toBeLessThanOrEqual(INLINE_POLICY_MAX);
    expect(d.apply.map((c) => c.api)).toEqual(['iam:PutRolePolicy', 'iam:UpdateAssumeRolePolicy']);
    // Permissions go on before the trust opens; both are the rendered documents.
    const [put, trust] = d.apply as unknown as [
      { input: { PolicyDocument: string } },
      { input: { PolicyDocument: string } },
    ];
    expect(JSON.parse(put.input.PolicyDocument)).toEqual(d.permissionPolicy);
    expect(JSON.parse(trust.input.PolicyDocument)).toEqual(d.trustPolicy);
  });

  it('roles are created closed (trust nobody) and a revoke closes them again', () => {
    const setup = renderAwsRoleSetup(ACME);
    expect(setup.map((c) => c.api)).toEqual(['iam:CreateRole', 'iam:CreateRole']);
    for (const c of setup) {
      if (c.api !== 'iam:CreateRole') throw new Error('shape');
      expect(JSON.parse(c.input.AssumeRolePolicyDocument)).toEqual(closedTrustPolicy());
      expect(c.input.MaxSessionDuration).toBe(3600);
    }
    const revoke = renderAwsRevoke('write');
    expect(revoke[0]).toEqual({
      api: 'iam:UpdateAssumeRolePolicy',
      input: { RoleName: 'asf-operator-write', PolicyDocument: JSON.stringify(closedTrustPolicy()) },
    });
    expect(revoke[1]?.api).toBe('iam:DeleteRolePolicy');
  });
});

describe('refusals (adversarial)', () => {
  it('an expired grant renders nothing', () => {
    expect(code(renderAwsGrant(readGrant(), ACME, minutes(30), CLIENTS))).toBe('grant-expired');
    expect(code(renderAwsGrant(readGrant(), ACME, minutes(600), CLIENTS))).toBe('grant-expired');
  });

  it('a pending or revoked grant renders nothing', () => {
    const pending = value(requestGrant(input({ scope: 'write' }), ctx(), T0)).grant;
    expect(code(renderAwsGrant(pending, ACME, minutes(1), CLIENTS))).toBe('grant-pending');
    expect(code(renderAwsGrant(revokeGrant(readGrant(), minutes(1)), ACME, minutes(2), CLIENTS))).toBe('grant-revoked');
  });

  it("a grant for one client cannot be rendered on another client's account", () => {
    expect(code(renderAwsGrant(readGrant(), GLOBEX, minutes(1), CLIENTS))).toBe('credential-other-client');
    // Same id, but someone swapped the principal in the client record.
    const swapped = { ...ACME, principalArn: GLOBEX.principalArn };
    expect(code(renderAwsGrant(readGrant(), swapped, minutes(1), CLIENTS))).toBe('credential-other-client');
  });

  it('a grant whose stored window was stretched is caught by the audit, not rendered', () => {
    const g = readGrant();
    const stretched: Grant = { ...g, endsAt: minutes(24 * 60) };
    const r = renderAwsGrant(stretched, ACME, minutes(1), CLIENTS);
    expect(code(r)).toBe('document-unsafe');
  });
});

describe('audit catches tampered documents', () => {
  const g = readGrant();
  const good = value(renderAwsGrant(g, ACME, minutes(1), CLIENTS));
  const tamper = (f: (d: AwsGrantDocuments) => void): string[] => {
    const d = clone(good);
    f(d);
    return auditAwsGrant(d, g, ACME, CLIENTS);
  };
  const stmt = (d: AwsGrantDocuments, sid: string) =>
    d.permissionPolicy.Statement.find((s) => s.Sid === sid) as PolicyStatement;
  const trust = (d: AwsGrantDocuments) => d.trustPolicy.Statement[0] as PolicyStatement;

  const cases: [string, (d: AwsGrantDocuments) => void][] = [
    ['principal widened to *', (d) => (trust(d).Principal = { AWS: '*' })],
    ["principal swapped to another client's", (d) => (trust(d).Principal = { AWS: GLOBEX.principalArn })],
    ['MFA dropped', (d) => delete trust(d).Condition?.Bool],
    [
      'trust window end moved',
      (d) =>
        ((trust(d).Condition as Record<string, Record<string, string>>).DateLessThan = {
          'aws:CurrentTime': '2027-01-01T00:00:00Z',
        }),
    ],
    ['trust allows role chaining', (d) => (trust(d).Action = ['sts:AssumeRole', 'sts:AssumeRoleWithWebIdentity'])],
    ['second Allow in trust', (d) => d.trustPolicy.Statement.push({ ...trust(d), Sid: 'More' })],
    ['action wildcard allowed', (d) => (stmt(d, 'PushKeyToHost').Action = '*')],
    [
      'ssm allowed',
      (d) =>
        d.permissionPolicy.Statement.push({ Sid: 'X', Effect: 'Allow', Action: 'ssm:StartSession', Resource: '*' }),
    ],
    ['key push on every host', (d) => (stmt(d, 'PushKeyToHost').Resource = '*')],
    [
      'key push on another account host',
      (d) =>
        (stmt(d, 'PushKeyToHost').Resource = `arn:aws:ec2:eu-west-1:${GLOBEX.accountId}:instance/${GLOBEX.instanceId}`),
    ],
    ['key push for root', (d) => (stmt(d, 'PushKeyToHost').Condition = { StringEquals: { 'ec2:osuser': 'root' } })],
    [
      'after-window deny removed',
      (d) => (d.permissionPolicy.Statement = d.permissionPolicy.Statement.filter((s) => s.Sid !== 'AfterWindow')),
    ],
    [
      'MFA-age deny loosened',
      (d) => (stmt(d, 'StaleSignIn').Condition = { NumericGreaterThan: { 'aws:MultiFactorAuthAge': '86400' } }),
    ],
    [
      'cloudtrail no longer denied',
      (d) => (stmt(d, 'NoBypassNoWidening').Action = DENIED_ACTIONS.filter((a) => a !== 'cloudtrail:*')),
    ],
    ['session too long', (d) => (d.assumeRole.DurationSeconds = 43200)],
    ['session name changed', (d) => (d.assumeRole.RoleSessionName = 'g-other000')],
    ['os user switched to another user', (d) => (d.osUser = 'ec2-user')],
    ['os user switched to root', (d) => (d.osUser = 'root')],
    ["another client's account mentioned", (d) => (stmt(d, 'SeeHost').Sid = `See${GLOBEX.accountId}`)],
    [
      'NotAction allow added',
      (d) =>
        d.permissionPolicy.Statement.push({
          Sid: 'Y',
          Effect: 'Allow',
          NotAction: 'iam:*',
          Resource: '*',
        } as unknown as PolicyStatement),
    ],
    ['NotPrincipal in trust', (d) => Object.assign(trust(d), { NotPrincipal: { AWS: GLOBEX.principalArn } })],
    [
      'apply list swapped for a wider policy',
      (d) => {
        const wide = {
          Version: '2012-10-17',
          Statement: [{ Sid: 'All', Effect: 'Allow', Action: '*', Resource: '*' }],
        };
        d.apply[0] = {
          api: 'iam:PutRolePolicy',
          input: { RoleName: d.roleName, PolicyName: 'asf-grant', PolicyDocument: JSON.stringify(wide) },
        };
      },
    ],
    [
      'apply list targets the write role',
      (d) => {
        const c = d.apply[1];
        if (c?.api === 'iam:UpdateAssumeRolePolicy') c.input.RoleName = 'asf-operator-write';
      },
    ],
    ['trust policy bloated past the limit', (d) => (trust(d).Sid = 'x'.repeat(TRUST_POLICY_MAX))],
  ];

  for (const [name, f] of cases) {
    it(name, () => {
      expect(tamper(f).length).toBeGreaterThan(0);
    });
  }
});

describe('never applied', () => {
  it('the package depends on no cloud SDK and no HTTP client', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    expect(Object.keys(pkg.dependencies)).toEqual(['@asf/api']);
  });

  it('no source file imports a network or process module', () => {
    for (const f of ['aws.ts', 'grant.ts', 'credentials.ts', 'hook.ts', 'result.ts', 'types.ts']) {
      const text = readFileSync(new URL(`./${f}`, import.meta.url), 'utf8');
      expect(text, f).not.toMatch(/from 'node:(http|https|net|dgram|child_process|fs|tls|dns)'/);
      expect(text, f).not.toMatch(/@aws-sdk|aws-sdk|fetch\(/);
    }
  });
});
