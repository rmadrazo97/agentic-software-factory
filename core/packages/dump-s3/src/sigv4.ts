// AWS Signature Version 4 for S3, header form only (AWS docs: "Signature Calculations for the
// Authorization Header: Transferring Payload in a Single Chunk"). We write no crypto: HMAC-SHA256 and
// SHA-256 are node:crypto's. No query-string (presigned) form: nothing here hands a URL to anyone.
import { createHash, createHmac } from 'node:crypto';

export interface AwsCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  /** The session token of a role's temporary credentials (`x-amz-security-token`). */
  sessionToken?: string;
  /** When the temporary credentials expire; absent: never refreshed. */
  expiration?: Date;
}

export const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

export function sha256Hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

const hmac = (key: string | Buffer, data: string): Buffer => createHmac('sha256', key).update(data, 'utf8').digest();

/** RFC 3986 encoding as SigV4 wants it: everything but `A-Za-z0-9-._~` is %XX (upper case). */
export function uriEncode(s: string, keepSlash: boolean): string {
  let out = '';
  for (const b of Buffer.from(s, 'utf8')) {
    const c = String.fromCharCode(b);
    if (/[A-Za-z0-9\-._~]/.test(c) || (keepSlash && c === '/')) out += c;
    else out += `%${b.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return out;
}

/** `20130524T000000Z` */
export function amzDate(d: Date): string {
  return d
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
}

export interface SignInput {
  method: string;
  /** The path, not yet encoded (S3 keys are encoded once, `/` kept). */
  path: string;
  /** Query parameters, not yet encoded. A value of '' still signs as `name=`. */
  query: Record<string, string>;
  /** Header names in any case; `host` and `x-amz-date` are added. All given headers are signed. */
  headers: Record<string, string>;
  payloadHash: string;
  host: string;
  region: string;
  service: string;
  now: Date;
  credentials: AwsCredentials;
}

export interface Signed {
  /** Every header to send, lower-case names, `authorization` included. */
  headers: Record<string, string>;
  canonicalRequest: string;
  stringToSign: string;
  signature: string;
}

export function canonicalQuery(query: Record<string, string>): string {
  return Object.entries(query)
    .map(([k, v]) => [uriEncode(k, false), uriEncode(v, false)] as const)
    .sort(([a, av], [b, bv]) => (a < b ? -1 : a > b ? 1 : av < bv ? -1 : av > bv ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
}

export function signingKey(secret: string, date: string, region: string, service: string): Buffer {
  return hmac(hmac(hmac(hmac(`AWS4${secret}`, date), region), service), 'aws4_request');
}

/** Signs one request. Header values are trimmed and inner runs of spaces collapsed, as SigV4 says. */
export function sign(i: SignInput): Signed {
  const date = amzDate(i.now);
  const day = date.slice(0, 8);
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(i.headers)) headers[k.toLowerCase()] = v.trim().replace(/ +/g, ' ');
  headers.host = i.host;
  headers['x-amz-date'] = date;
  headers['x-amz-content-sha256'] = i.payloadHash;
  if (i.credentials.sessionToken) headers['x-amz-security-token'] = i.credentials.sessionToken;
  const names = Object.keys(headers).sort();
  const canonicalRequest = [
    i.method,
    uriEncode(i.path, true),
    canonicalQuery(i.query),
    `${names.map((n) => `${n}:${headers[n]}`).join('\n')}\n`,
    names.join(';'),
    i.payloadHash,
  ].join('\n');
  const scope = `${day}/${i.region}/${i.service}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', date, scope, sha256Hex(canonicalRequest)].join('\n');
  const signature = hmac(signingKey(i.credentials.secretAccessKey, day, i.region, i.service), stringToSign).toString(
    'hex',
  );
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${i.credentials.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`;
  return { headers, canonicalRequest, stringToSign, signature };
}
