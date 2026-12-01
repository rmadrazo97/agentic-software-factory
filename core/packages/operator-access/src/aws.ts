// Grant documents for AWS, the cloud this package is built for (plan v0.8 call 2: "build for one";
// the dump adapter is `dump-s3` on the host's instance role). Documents are data: this module
// renders IAM JSON and the shapes of the API calls that would apply them. It holds no SDK, no
// credential and no network; nothing here is ever applied by a test.
//
// The mechanism (spike OP-1 confirms or replaces it):
// - Two roles per client account, `asf/asf-operator-read` and `asf/asf-operator-write`. At rest
//   their trust policy denies everyone (`renderAwsRoleSetup`): no standing access. Decision 62:
//   read and write differ by role (and write's approval), never by OS user; there is no OS user of ours.
// - A grant writes a trust policy that admits only this client's principal of ours, with MFA, with
//   the grant ID as session name, the operator's opaque ID as source identity and the work item as
//   a session tag, between the grant's start and end; and an inline policy that allows only pushing
//   a one-minute SSH key (EC2 Instance Connect) to this one host for the host's own login user
//   (`ClientRecord.loginUser`, the cloud image's; the install adds none).
// - Expiry holds without cleanup: the inline policy denies every action outside the window and
//   once the MFA sign-in is older than the grant, so even a session issued inside the window dies
//   with it. The hook-bypassing paths (SSM, serial console, user data) and IAM, STS, CloudTrail are
//   denied, so the `pam_exec` hook sees every session and the audit log stays intact.

import { GRANT_MAX_MINUTES, GRANT_MIN_MINUTES, type Grant, requireActive } from './grant.js';
import { ok, type Result, refuse } from './result.js';
import { type ClientRecord, type GrantScope, OS_LOGIN_USER } from './types.js';

export const ROLE_PATH = '/asf/';
export const INLINE_POLICY_NAME = 'asf-grant';
/** AWS limits: trust policy 2048 characters (default quota), inline role policies 10240 in total. */
export const TRUST_POLICY_MAX = 2048;
export const INLINE_POLICY_MAX = 10240;
/** AWS role `MaxSessionDuration` floor; the real bound is the window and the MFA-age deny. */
export const ROLE_MAX_SESSION_SECONDS = 3600;

/** Actions denied in every grant: each is a way into the host the hook would not see, or a way to
 * widen access, or to touch the record that counts (the cloud audit log). */
export const DENIED_ACTIONS = [
  'ssm:StartSession',
  'ssm:SendCommand',
  'ssm:StartAutomationExecution',
  'ec2-instance-connect:SendSerialConsoleSSHPublicKey',
  'ec2-instance-connect:OpenTunnel',
  'ec2:ModifyInstanceAttribute',
  'ec2:GetPasswordData',
  'ec2:CreateImage',
  'ec2:CreateSnapshot',
  'ec2:CreateSnapshots',
  'ec2:CreateKeyPair',
  'ec2:ImportKeyPair',
  'iam:*',
  'sts:*',
  'organizations:*',
  'cloudtrail:*',
] as const;

/** The only actions a grant allows. `ec2:DescribeInstances` has no resource-level permission. */
const ALLOWED_ACTIONS = new Set(['ec2-instance-connect:SendSSHPublicKey', 'ec2:DescribeInstances']);
const STAR_RESOURCE_ACTIONS = new Set(['ec2:DescribeInstances']);
const STATEMENT_KEYS = new Set(['Sid', 'Effect', 'Principal', 'Action', 'Resource', 'Condition']);

export interface PolicyStatement {
  Sid: string;
  Effect: 'Allow' | 'Deny';
  Principal?: { AWS: string };
  Action: string | string[];
  Resource?: string | string[];
  Condition?: Record<string, Record<string, string | string[]>>;
}

export interface PolicyDocument {
  Version: '2012-10-17';
  Statement: PolicyStatement[];
}

/** One IAM call, as its request shape. Policy documents are JSON strings, as the API takes them. */
export type AwsCall =
  | {
      api: 'iam:CreateRole';
      input: {
        RoleName: string;
        Path: string;
        AssumeRolePolicyDocument: string;
        MaxSessionDuration: number;
        Description: string;
        Tags: { Key: string; Value: string }[];
      };
    }
  | { api: 'iam:UpdateAssumeRolePolicy'; input: { RoleName: string; PolicyDocument: string } }
  | { api: 'iam:PutRolePolicy'; input: { RoleName: string; PolicyName: string; PolicyDocument: string } }
  | { api: 'iam:DeleteRolePolicy'; input: { RoleName: string; PolicyName: string } };

export interface AwsGrantDocuments {
  accountId: string;
  roleName: string;
  roleArn: string;
  trustPolicy: PolicyDocument;
  permissionPolicy: PolicyDocument;
  /** What the client's access feature (or its contact) applies to open the window. */
  apply: AwsCall[];
  /** The operator's `sts:AssumeRole` request (the MFA serial and code are added at sign-in). */
  assumeRole: {
    RoleArn: string;
    RoleSessionName: string;
    DurationSeconds: number;
    SourceIdentity: string;
    Tags: { Key: string; Value: string }[];
  };
  /** The host's own login user the key is pushed for (decision 62: no OS user of ours). */
  osUser: string;
  startsAt: string;
  endsAt: string;
}

export function roleName(scope: GrantScope): string {
  return `asf-operator-${scope}`;
}

function roleArn(client: ClientRecord, scope: GrantScope): string {
  return `arn:aws:iam::${client.accountId}:role${ROLE_PATH}${roleName(scope)}`;
}

function instanceArn(client: ClientRecord): string {
  return `arn:aws:ec2:${client.region}:${client.accountId}:instance/${client.instanceId}`;
}

/** At rest a role trusts nobody. */
export function closedTrustPolicy(): PolicyDocument {
  return {
    Version: '2012-10-17',
    Statement: [{ Sid: 'AsfClosed', Effect: 'Deny', Principal: { AWS: '*' }, Action: 'sts:AssumeRole' }],
  };
}

/** The one-time role creation, done by the client at install. The roles start closed. */
export function renderAwsRoleSetup(client: ClientRecord): AwsCall[] {
  return (['read', 'write'] as const).map((scope) => ({
    api: 'iam:CreateRole',
    input: {
      RoleName: roleName(scope),
      Path: ROLE_PATH,
      AssumeRolePolicyDocument: JSON.stringify(closedTrustPolicy()),
      MaxSessionDuration: ROLE_MAX_SESSION_SECONDS,
      Description: `Factory operator ${scope} access; closed except during a grant`,
      Tags: [{ Key: 'asf-client', Value: client.id }],
    },
  }));
}

/** Closes a role now: trust nobody, drop the grant policy. Safe to repeat. */
export function renderAwsRevoke(scope: GrantScope): AwsCall[] {
  return [
    {
      api: 'iam:UpdateAssumeRolePolicy',
      input: { RoleName: roleName(scope), PolicyDocument: JSON.stringify(closedTrustPolicy()) },
    },
    { api: 'iam:DeleteRolePolicy', input: { RoleName: roleName(scope), PolicyName: INLINE_POLICY_NAME } },
  ];
}

function iso(d: Date): string {
  return d.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/**
 * Renders the documents for an active grant on its client. Refused for a pending, expired or
 * revoked grant, for a client that is not the grant's, and for any document the audit flags.
 */
export function renderAwsGrant(
  grant: Grant,
  client: ClientRecord,
  now: Date,
  others: readonly ClientRecord[] = [],
): Result<AwsGrantDocuments> {
  const active = requireActive(grant, now);
  if (!active.ok) return active;
  const r = grant.request;
  if (r.clientId !== client.id || r.principalArn !== client.principalArn) {
    return refuse('credential-other-client', 'the grant belongs to another client');
  }
  // requireActive guarantees both are set.
  const start = iso(grant.startsAt as Date);
  const end = iso(grant.endsAt as Date);
  const maxMfaAge = String(r.minutes * 60);
  if (!OS_LOGIN_USER.test(client.loginUser) || client.loginUser === 'root') {
    return refuse('document-unsafe', 'the host login user is not a plain login user');
  }
  const osUser = client.loginUser;
  const name = roleName(r.scope);
  const arn = roleArn(client, r.scope);

  const trustPolicy: PolicyDocument = {
    Version: '2012-10-17',
    Statement: [
      {
        Sid: 'AsfGrant',
        Effect: 'Allow',
        Principal: { AWS: client.principalArn },
        Action: ['sts:AssumeRole', 'sts:SetSourceIdentity', 'sts:TagSession'],
        Condition: {
          Bool: { 'aws:MultiFactorAuthPresent': 'true' },
          DateGreaterThanEquals: { 'aws:CurrentTime': start },
          DateLessThan: { 'aws:CurrentTime': end },
          StringEquals: {
            'sts:RoleSessionName': r.id,
            'sts:SourceIdentity': r.requester,
            'aws:RequestTag/asf-item': r.workItem,
          },
        },
      },
    ],
  };

  const permissionPolicy: PolicyDocument = {
    Version: '2012-10-17',
    Statement: [
      {
        Sid: 'PushKeyToHost',
        Effect: 'Allow',
        Action: 'ec2-instance-connect:SendSSHPublicKey',
        Resource: instanceArn(client),
        Condition: { StringEquals: { 'ec2:osuser': osUser } },
      },
      {
        Sid: 'SeeHost',
        Effect: 'Allow',
        Action: 'ec2:DescribeInstances',
        Resource: '*',
        Condition: { StringEquals: { 'aws:RequestedRegion': client.region } },
      },
      {
        Sid: 'OnlyThisUser',
        Effect: 'Deny',
        Action: 'ec2-instance-connect:SendSSHPublicKey',
        Resource: '*',
        Condition: { StringNotEquals: { 'ec2:osuser': osUser } },
      },
      {
        Sid: 'BeforeWindow',
        Effect: 'Deny',
        Action: '*',
        Resource: '*',
        Condition: { DateLessThan: { 'aws:CurrentTime': start } },
      },
      {
        Sid: 'AfterWindow',
        Effect: 'Deny',
        Action: '*',
        Resource: '*',
        Condition: { DateGreaterThanEquals: { 'aws:CurrentTime': end } },
      },
      {
        Sid: 'StaleSignIn',
        Effect: 'Deny',
        Action: '*',
        Resource: '*',
        Condition: { NumericGreaterThan: { 'aws:MultiFactorAuthAge': maxMfaAge } },
      },
      {
        Sid: 'NoMfa',
        Effect: 'Deny',
        Action: '*',
        Resource: '*',
        Condition: { BoolIfExists: { 'aws:MultiFactorAuthPresent': 'false' } },
      },
      { Sid: 'NoBypassNoWidening', Effect: 'Deny', Action: [...DENIED_ACTIONS], Resource: '*' },
    ],
  };

  const docs: AwsGrantDocuments = {
    accountId: client.accountId,
    roleName: name,
    roleArn: arn,
    trustPolicy,
    permissionPolicy,
    apply: [
      {
        api: 'iam:PutRolePolicy',
        input: { RoleName: name, PolicyName: INLINE_POLICY_NAME, PolicyDocument: JSON.stringify(permissionPolicy) },
      },
      { api: 'iam:UpdateAssumeRolePolicy', input: { RoleName: name, PolicyDocument: JSON.stringify(trustPolicy) } },
    ],
    assumeRole: {
      RoleArn: arn,
      RoleSessionName: r.id,
      DurationSeconds: Math.max(900, r.minutes * 60),
      SourceIdentity: r.requester,
      Tags: [{ Key: 'asf-item', Value: r.workItem }],
    },
    osUser,
    startsAt: start,
    endsAt: end,
  };
  const problems = auditAwsGrant(docs, grant, client, others);
  if (problems.length > 0) return refuse('document-unsafe', problems.join('; '));
  return ok(docs);
}

function list(v: string | string[] | undefined): string[] {
  return v === undefined ? [] : Array.isArray(v) ? v : [v];
}

/**
 * Independent check of rendered documents against the grant and the client. Returns every problem
 * found; empty means safe. `renderAwsGrant` runs it on its own output, and a caller that edits or
 * stores documents runs it again before applying them.
 */
export function auditAwsGrant(
  docs: AwsGrantDocuments,
  grant: Grant,
  client: ClientRecord,
  others: readonly ClientRecord[] = [],
): string[] {
  const p: string[] = [];
  const r = grant.request;
  const start = grant.startsAt ? iso(grant.startsAt) : null;
  const end = grant.endsAt ? iso(grant.endsAt) : null;
  if (start === null || end === null) p.push('grant has no window');
  if (grant.startsAt && grant.endsAt && grant.endsAt.getTime() - grant.startsAt.getTime() !== r.minutes * 60_000) {
    p.push('window is not the granted minutes');
  }
  if (r.minutes > GRANT_MAX_MINUTES || r.minutes < GRANT_MIN_MINUTES) p.push('minutes out of bounds');
  if (docs.accountId !== client.accountId) p.push('wrong account');
  if (docs.roleArn !== roleArn(client, r.scope)) p.push('wrong role');

  // Trust: one Allow, this client's principal only, MFA, the exact window, session name and identity.
  const trust = docs.trustPolicy.Statement;
  const allows = trust.filter((s) => s.Effect === 'Allow');
  if (allows.length !== 1) p.push('trust policy must have exactly one Allow');
  for (const s of allows) {
    if (s.Principal?.AWS !== client.principalArn) p.push("trust principal is not this client's");
    for (const a of list(s.Action)) {
      if (!['sts:AssumeRole', 'sts:SetSourceIdentity', 'sts:TagSession'].includes(a)) p.push(`trust allows ${a}`);
    }
    const c = s.Condition ?? {};
    if (c.Bool?.['aws:MultiFactorAuthPresent'] !== 'true') p.push('trust lacks MFA');
    if (c.DateGreaterThanEquals?.['aws:CurrentTime'] !== start) p.push('trust window start');
    if (c.DateLessThan?.['aws:CurrentTime'] !== end) p.push('trust window end');
    if (c.StringEquals?.['sts:RoleSessionName'] !== r.id) p.push('trust session name');
    if (c.StringEquals?.['sts:SourceIdentity'] !== r.requester) p.push('trust source identity');
    if (c.StringEquals?.['aws:RequestTag/asf-item'] !== r.workItem) p.push('trust work item');
  }

  // Permissions: allows limited to the two actions on this host; the expiry and bypass denies present.
  const perm = docs.permissionPolicy.Statement;
  for (const s of perm.filter((x) => x.Effect === 'Allow')) {
    if (s.Principal) p.push('permission statement has a principal');
    for (const a of list(s.Action)) {
      if (!ALLOWED_ACTIONS.has(a)) p.push(`allows ${a}`);
      for (const res of list(s.Resource)) {
        if (res === '*' ? !STAR_RESOURCE_ACTIONS.has(a) : res !== instanceArn(client)) p.push(`allows ${a} on ${res}`);
      }
      if (a === 'ec2-instance-connect:SendSSHPublicKey' && s.Condition?.StringEquals?.['ec2:osuser'] !== docs.osUser) {
        p.push('key push not bound to the scope user');
      }
    }
  }
  if (docs.osUser !== client.loginUser || docs.osUser === 'root') p.push("os user is not the host's login user");
  const denyAll = (key: string, cond: string, value: string | null) =>
    perm.some(
      (s) =>
        s.Effect === 'Deny' &&
        list(s.Action).includes('*') &&
        list(s.Resource).includes('*') &&
        s.Condition?.[key]?.[cond] === value,
    );
  if (!denyAll('DateLessThan', 'aws:CurrentTime', start)) p.push('no deny before the window');
  if (!denyAll('DateGreaterThanEquals', 'aws:CurrentTime', end)) p.push('no deny after the window');
  if (!denyAll('NumericGreaterThan', 'aws:MultiFactorAuthAge', String(r.minutes * 60))) p.push('no MFA-age deny');
  if (!denyAll('BoolIfExists', 'aws:MultiFactorAuthPresent', 'false')) p.push('no MFA deny');
  const denied = new Set(perm.filter((s) => s.Effect === 'Deny' && !s.Condition).flatMap((s) => list(s.Action)));
  for (const a of DENIED_ACTIONS) if (!denied.has(a)) p.push(`does not deny ${a}`);

  // Only the keys we write: `NotAction`, `NotResource` or `NotPrincipal` would invert a statement.
  for (const s of [...trust, ...perm]) {
    for (const k of Object.keys(s)) if (!STATEMENT_KEYS.has(k)) p.push(`statement key ${k}`);
    if (s.Effect === 'Allow' && list(s.Resource).length === 0 && !s.Principal) p.push('allow without a resource');
  }

  // What gets applied is exactly what was audited.
  const expected = JSON.stringify([
    {
      api: 'iam:PutRolePolicy',
      input: {
        RoleName: docs.roleName,
        PolicyName: INLINE_POLICY_NAME,
        PolicyDocument: JSON.stringify(docs.permissionPolicy),
      },
    },
    {
      api: 'iam:UpdateAssumeRolePolicy',
      input: { RoleName: docs.roleName, PolicyDocument: JSON.stringify(docs.trustPolicy) },
    },
  ]);
  if (JSON.stringify(docs.apply) !== expected) p.push('apply list differs from the documents');
  if (docs.roleName !== roleName(r.scope)) p.push('role name');

  // The session the operator asks for matches the grant.
  if (docs.assumeRole.RoleSessionName !== r.id) p.push('session name');
  if (docs.assumeRole.SourceIdentity !== r.requester) p.push('source identity');
  if (docs.assumeRole.DurationSeconds > ROLE_MAX_SESSION_SECONDS) p.push('session too long');

  // Nothing names another client's account, and the documents fit AWS's limits.
  const text = JSON.stringify(docs);
  for (const o of others) {
    if (o.id !== client.id && text.includes(o.accountId)) p.push("names another client's account");
  }
  if (JSON.stringify(docs.trustPolicy).length > TRUST_POLICY_MAX) p.push('trust policy too large');
  if (JSON.stringify(docs.permissionPolicy).length > INLINE_POLICY_MAX) p.push('inline policy too large');
  return p;
}
