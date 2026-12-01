// The host's instance role (plan v0.8 3.1: "its credential is the host's instance role, limited to
// put, get and list on one prefix"), read through EC2's instance metadata service, version 2 only
// (session token first; AWS docs "Use the Instance Metadata Service to access instance metadata" and
// "Retrieve security credentials from instance metadata"). No key is configured, stored or logged:
// the temporary credentials live in memory and are refreshed five minutes before they expire.
import { request } from 'node:http';
import { DumpStoreError } from './proposed-contract.js';
import type { AwsCredentials } from './sigv4.js';

export const IMDS_URL = 'http://169.254.169.254';
const TOKEN_TTL_SECONDS = 21600;
const REFRESH_BEFORE_MS = 5 * 60_000;
const ROLE_RE = /^[\w+=,.@-]{1,64}$/;

export type CredentialSource = () => Promise<AwsCredentials>;

interface Answer {
  status: number;
  body: string;
}

function call(url: URL, method: string, headers: Record<string, string>, timeoutMs: number): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const req = request(url, { method, headers, timeout: timeoutMs }, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (c: Buffer) => {
        size += c.length;
        if (size > 64 * 1024) req.destroy(new Error('metadata answer too large'));
        else chunks.push(c);
      });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('metadata timeout')));
    req.on('error', reject);
    req.end();
  });
}

/**
 * The metadata service's address. Only the link-local address, or loopback for tests: a credential
 * request never goes anywhere a name could be resolved elsewhere.
 */
function metadataBase(base: string): URL {
  const u = new URL(base);
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const ok = ['169.254.169.254', 'fd00:ec2::254', '127.0.0.1', '::1'].includes(host);
  if (u.protocol !== 'http:' || !ok || u.username || u.password || (u.pathname !== '/' && u.pathname !== '')) {
    throw new DumpStoreError('denied', 'metadata-address');
  }
  return u;
}

/**
 * Temporary credentials of the instance role, cached until five minutes before they expire. Every
 * failure is `unavailable` (the metadata service or the role is missing), with a code, never a value.
 */
export function instanceRoleCredentials(opts: { imdsUrl?: string; now?: () => Date; timeoutMs?: number } = {}) {
  const base = metadataBase(opts.imdsUrl ?? IMDS_URL);
  const now = opts.now ?? (() => new Date());
  const timeoutMs = opts.timeoutMs ?? 2000;
  let cached: AwsCredentials | null = null;
  let pending: Promise<AwsCredentials> | null = null;

  async function fetchOnce(): Promise<AwsCredentials> {
    const fail = (reason: string): never => {
      throw new DumpStoreError('unavailable', reason);
    };
    const token = await call(
      new URL('/latest/api/token', base),
      'PUT',
      { 'x-aws-ec2-metadata-token-ttl-seconds': String(TOKEN_TTL_SECONDS) },
      timeoutMs,
    ).catch(() => fail('metadata-unreachable'));
    if (token.status !== 200 || !/^[A-Za-z0-9_=+/-]{1,512}$/.test(token.body)) fail('metadata-token');
    const h = { 'x-aws-ec2-metadata-token': token.body };
    const roles = await call(new URL('/latest/meta-data/iam/security-credentials/', base), 'GET', h, timeoutMs).catch(
      () => fail('metadata-unreachable'),
    );
    const role = roles.body.split('\n')[0]?.trim() ?? '';
    if (roles.status !== 200 || !ROLE_RE.test(role)) fail('no-instance-role');
    const creds = await call(
      new URL(`/latest/meta-data/iam/security-credentials/${role}`, base),
      'GET',
      h,
      timeoutMs,
    ).catch(() => fail('metadata-unreachable'));
    if (creds.status !== 200) fail('no-instance-role');
    let j: Record<string, unknown> = {};
    try {
      j = JSON.parse(creds.body) as Record<string, unknown>;
    } catch {
      fail('metadata-answer');
    }
    const { Code, AccessKeyId, SecretAccessKey, Token, Expiration } = j;
    if (
      Code !== 'Success' ||
      typeof AccessKeyId !== 'string' ||
      typeof SecretAccessKey !== 'string' ||
      typeof Token !== 'string' ||
      typeof Expiration !== 'string' ||
      Number.isNaN(Date.parse(Expiration))
    ) {
      fail('metadata-answer');
    }
    return {
      accessKeyId: AccessKeyId as string,
      secretAccessKey: SecretAccessKey as string,
      sessionToken: Token as string,
      expiration: new Date(Expiration as string),
    };
  }

  const source: CredentialSource = async () => {
    if (cached?.expiration && cached.expiration.getTime() - REFRESH_BEFORE_MS > now().getTime()) return cached;
    pending ??= fetchOnce().finally(() => {
      pending = null;
    });
    cached = await pending;
    return cached;
  };
  return Object.assign(source, {
    /** Drops the cache, so the next call reads the role again (after an `ExpiredToken`). */
    invalidate(): void {
      cached = null;
    },
  });
}
