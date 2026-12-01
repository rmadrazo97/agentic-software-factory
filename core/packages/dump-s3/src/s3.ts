// `DumpStore` on S3-compatible storage (plan v0.8 3.1, owner call 2). Five S3 calls, from the
// Amazon S3 API reference: PutObject, CreateMultipartUpload / UploadPart / CompleteMultipartUpload
// (and a best-effort AbortMultipartUpload), GetObject, ListObjectsV2. No SDK: SigV4 over node:https.
//
// Safety (inv-82): `put` reads the stream's first bytes and refuses anything that is not a binary
// `age` file to an X25519 recipient before one request is made; `get` refuses an object that is not
// one either. Writes are conditional (`If-None-Match: *`), so a dump is never replaced. Every request
// stays under `<prefix>/`; the credential is the host's instance role, never a configured key.
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { Readable } from 'node:stream';
import { type CredentialSource, instanceRoleCredentials } from './credentials.js';
import {
  AGE_HEADER_MAX,
  checkAgeHeader,
  type DumpRefusal,
  type DumpStore,
  DumpStoreError,
  isDumpName,
} from './proposed-contract.js';
import { type AwsCredentials, EMPTY_SHA256, sha256Hex, sign } from './sigv4.js';

export const MIB = 1024 * 1024;
/** S3's smallest part but the last (5 MiB); ours is 8 MiB. */
export const MIN_PART_SIZE = 5 * MIB;
export const DEFAULT_PART_SIZE = 8 * MIB;
/** S3's part-count limit. */
export const MAX_PARTS = 10_000;
export const DEFAULT_MAX_BYTES = 64 * 1024 * MIB;

export interface S3DumpStoreOptions {
  bucket: string;
  /** The one prefix the role may use (`a/b`); objects are `<prefix>/<name>`. */
  prefix: string;
  region: string;
  /**
   * S3-compatible storage's origin (path-style). Absent: AWS S3 in `region`, virtual-hosted.
   * `https:` only; `http:` is accepted on a loopback address alone (tests and local fakes).
   */
  endpoint?: string;
  /** Default: the instance role through IMDSv2. Tests pass their own. */
  credentials?: CredentialSource & { invalidate?: () => void };
  /** Default 8 MiB; at least 5 MiB (S3's minimum for a part that is not the last). */
  partSize?: number;
  /** A dump larger than this is refused (`too-large`). Default 64 GiB. */
  maxBytes?: number;
  now?: () => Date;
  /** Idle socket timeout per request. Default 60 s. */
  timeoutMs?: number;
}

interface Target {
  origin: URL;
  host: string;
  /** Path of the bucket root: `/` (virtual-hosted) or `/<bucket>/` (path-style). */
  root: string;
}

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);

function target(o: S3DumpStoreOptions): Target {
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(o.bucket)) throw new DumpStoreError('refused', 'bucket');
  if (!/^[a-z0-9][a-z0-9._-]{0,62}(\/[a-z0-9][a-z0-9._-]{0,62}){0,3}$/.test(o.prefix)) {
    throw new DumpStoreError('refused', 'prefix');
  }
  if (!/^[a-z]{2}(-[a-z0-9]+){1,3}$/.test(o.region)) throw new DumpStoreError('refused', 'region');
  if (o.endpoint === undefined) {
    const origin = new URL(`https://${o.bucket}.s3.${o.region}.amazonaws.com`);
    return { origin, host: origin.host, root: '/' };
  }
  const u = new URL(o.endpoint);
  const loopback = LOOPBACK.has(u.hostname.replace(/^\[|\]$/g, ''));
  const plain = u.protocol === 'http:' && loopback;
  if (
    (u.protocol !== 'https:' && !plain) ||
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    (u.pathname !== '/' && u.pathname !== '')
  ) {
    throw new DumpStoreError('refused', 'endpoint');
  }
  return { origin: new URL(u.origin), host: u.host, root: `/${o.bucket}/` };
}

interface Answer {
  status: number;
  headers: IncomingMessage['headers'];
  body: Buffer;
}

const xmlUnescape = (s: string): string =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');

const tag = (xml: string, name: string): string | null => {
  const m = new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml);
  return m?.[1] === undefined ? null : xmlUnescape(m[1]);
};

/** An S3 error code made safe for a message: letters only. */
const errorCode = (body: Buffer): string => {
  const c = tag(body.toString('utf8'), 'Code') ?? '';
  return /^[A-Za-z]{1,64}$/.test(c) ? c : '';
};

const DENIED = new Set([
  'AccessDenied',
  'InvalidAccessKeyId',
  'SignatureDoesNotMatch',
  'InvalidToken',
  'ExpiredToken',
  'TokenRefreshRequired',
  'AllAccessDisabled',
]);

function failure(a: Answer): DumpStoreError {
  const code = errorCode(a.body);
  if (a.status === 404 && (code === 'NoSuchKey' || code === '')) return new DumpStoreError('not-found', 'no-such-key');
  if (a.status === 412 || code === 'PreconditionFailed') return new DumpStoreError('exists', 'name-taken');
  if (a.status === 409 && code === 'ConditionalRequestConflict') return new DumpStoreError('exists', 'name-taken');
  if (a.status === 403 || DENIED.has(code)) return new DumpStoreError('denied', code || `http-${a.status}`);
  return new DumpStoreError('unavailable', code || `http-${a.status}`);
}

/** Splits a stream into bounded parts, after its first bytes pass the `age` check. */
class PartReader {
  private readonly it: AsyncIterator<unknown>;
  private pending: Buffer[] = [];
  private pendingLen = 0;
  total = 0;
  private ended = false;

  constructor(
    private readonly data: Readable,
    private readonly partSize: number,
    private readonly maxBytes: number,
  ) {
    this.it = data[Symbol.asyncIterator]();
  }

  private async pull(): Promise<boolean> {
    if (this.ended) return false;
    let r: IteratorResult<unknown>;
    try {
      r = await this.it.next();
    } catch {
      throw new DumpStoreError('refused', 'source');
    }
    if (r.done) {
      this.ended = true;
      return false;
    }
    const c = typeof r.value === 'string' ? Buffer.from(r.value) : Buffer.from(r.value as Uint8Array);
    this.total += c.length;
    if (this.total > this.maxBytes) this.refuse('too-large');
    this.pending.push(c);
    this.pendingLen += c.length;
    return true;
  }

  refuse(reason: DumpRefusal): never {
    this.data.destroy();
    throw new DumpStoreError('refused', reason);
  }

  /** Reads until the `age` header is complete and acceptable; refuses otherwise. */
  async checkHeader(): Promise<void> {
    for (;;) {
      const more = await this.pull();
      const head = Buffer.concat(this.pending, Math.min(this.pendingLen, AGE_HEADER_MAX));
      if (!more && this.total === 0) this.refuse('empty');
      const c = checkAgeHeader(head);
      if (c.ok) return;
      if (c.reason !== 'need-more') this.refuse(c.reason);
      if (!more) this.refuse('not-age');
    }
  }

  /** The next part (at most `partSize`); `last` when the stream has ended after it. */
  async next(): Promise<{ part: Buffer; last: boolean }> {
    while (this.pendingLen <= this.partSize && (await this.pull()));
    const all = Buffer.concat(this.pending, this.pendingLen);
    const part = all.subarray(0, Math.min(all.length, this.partSize));
    const rest = all.subarray(part.length);
    this.pending = rest.length ? [rest] : [];
    this.pendingLen = rest.length;
    return { part, last: this.ended && rest.length === 0 };
  }
}

export class S3DumpStore implements DumpStore {
  private readonly t: Target;
  private readonly credentials: CredentialSource & { invalidate?: () => void };
  private readonly partSize: number;
  private readonly maxBytes: number;
  private readonly now: () => Date;
  private readonly timeoutMs: number;

  constructor(private readonly o: S3DumpStoreOptions) {
    this.t = target(o);
    this.credentials = o.credentials ?? instanceRoleCredentials();
    this.partSize = o.partSize ?? DEFAULT_PART_SIZE;
    if (!Number.isInteger(this.partSize) || this.partSize < MIN_PART_SIZE) {
      throw new DumpStoreError('refused', 'part-size');
    }
    this.maxBytes = o.maxBytes ?? DEFAULT_MAX_BYTES;
    this.now = o.now ?? (() => new Date());
    this.timeoutMs = o.timeoutMs ?? 60_000;
  }

  private key(name: string): string {
    return `${this.o.prefix}/${name}`;
  }

  /** One signed request; the answer's body is read whole unless `stream` is set. */
  private async send(
    method: string,
    path: string,
    query: Record<string, string>,
    headers: Record<string, string>,
    body: Buffer | null,
    stream = false,
    retried = false,
  ): Promise<{ answer: Answer; res: IncomingMessage | null }> {
    const credentials: AwsCredentials = await this.credentials();
    const signed = sign({
      method,
      path,
      query,
      headers: body ? { ...headers, 'content-length': String(body.length) } : headers,
      payloadHash: body ? sha256Hex(body) : EMPTY_SHA256,
      host: this.t.host,
      region: this.o.region,
      service: 's3',
      now: this.now(),
      credentials,
    });
    const url = new URL(this.t.origin);
    url.pathname = path;
    const qs = new URLSearchParams(query).toString().replace(/\+/g, '%20');
    url.search = qs;
    const res = await new Promise<IncomingMessage>((resolve, reject) => {
      const req = (url.protocol === 'https:' ? httpsRequest : httpRequest)(
        url,
        { method, headers: signed.headers, timeout: this.timeoutMs },
        resolve,
      );
      req.on('timeout', () => req.destroy(new Error('timeout')));
      req.on('error', reject);
      req.end(body ?? undefined);
    }).catch(() => {
      throw new DumpStoreError('unavailable', 'unreachable');
    });
    const status = res.statusCode ?? 0;
    if (stream && status === 200) return { answer: { status, headers: res.headers, body: Buffer.alloc(0) }, res };
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of res) {
      size += (c as Buffer).length;
      if (size <= MIB) chunks.push(c as Buffer);
    }
    const answer = { status, headers: res.headers, body: Buffer.concat(chunks) };
    if (!retried && (status === 400 || status === 403) && errorCode(answer.body) === 'ExpiredToken') {
      this.credentials.invalidate?.();
      return this.send(method, path, query, headers, body, stream, true);
    }
    return { answer, res: null };
  }

  private async ok(
    method: string,
    path: string,
    query: Record<string, string>,
    headers: Record<string, string>,
    body: Buffer | null,
  ): Promise<Answer> {
    const { answer } = await this.send(method, path, query, headers, body);
    if (answer.status < 200 || answer.status > 299) throw failure(answer);
    // CompleteMultipartUpload may answer 200 with an error document.
    if (answer.body.subarray(0, 512).toString('utf8').includes('<Error>')) throw failure({ ...answer, status: 500 });
    return answer;
  }

  async put(name: string, data: Readable): Promise<void> {
    if (!isDumpName(name)) {
      data.destroy();
      throw new DumpStoreError('refused', 'name');
    }
    const reader = new PartReader(data, this.partSize, this.maxBytes);
    await reader.checkHeader();
    const path = `${this.t.root}${this.key(name)}`;
    const first = await reader.next();
    if (first.last) {
      await this.ok('PUT', path, {}, { 'if-none-match': '*' }, first.part);
      return;
    }
    const created = await this.ok('POST', path, { uploads: '' }, {}, null);
    const uploadId = tag(created.body.toString('utf8'), 'UploadId');
    if (!uploadId) throw new DumpStoreError('unavailable', 'no-upload-id');
    try {
      const etags: string[] = [];
      let part = first;
      for (let n = 1; ; n += 1) {
        if (n > MAX_PARTS) reader.refuse('too-large');
        const a = await this.ok('PUT', path, { partNumber: String(n), uploadId }, {}, part.part);
        const etag = a.headers.etag;
        if (typeof etag !== 'string' || !/^"?[A-Za-z0-9-]{1,128}"?$/.test(etag)) {
          throw new DumpStoreError('unavailable', 'no-etag');
        }
        etags.push(etag);
        if (part.last) break;
        part = await reader.next();
        if (part.part.length === 0) break;
      }
      const xml = `<CompleteMultipartUpload>${etags
        .map((e, i) => `<Part><PartNumber>${i + 1}</PartNumber><ETag>${e.replace(/"/g, '&quot;')}</ETag></Part>`)
        .join('')}</CompleteMultipartUpload>`;
      await this.ok('POST', path, { uploadId }, { 'if-none-match': '*' }, Buffer.from(xml, 'utf8'));
    } catch (e) {
      // Best effort: the role may lack s3:AbortMultipartUpload; the bucket's lifecycle rule
      // (AbortIncompleteMultipartUpload) removes what is left. No object exists under the name.
      await this.send('DELETE', path, { uploadId }, {}, null).catch(() => undefined);
      throw e;
    }
  }

  async latest(): Promise<{ name: string; at: Date } | null> {
    const listPath = this.t.root === '/' ? '/' : this.t.root.slice(0, -1);
    const prefix = `${this.o.prefix}/`;
    let best: { name: string; at: Date } | null = null;
    let token: string | null = null;
    for (let page = 0; page < 1000; page += 1) {
      const query: Record<string, string> = { 'list-type': '2', prefix };
      if (token) query['continuation-token'] = token;
      const a = await this.ok('GET', listPath, query, {}, null);
      const xml = a.body.toString('utf8');
      for (const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
        const key = tag(m[1] ?? '', 'Key');
        const modified = tag(m[1] ?? '', 'LastModified');
        if (!key?.startsWith(prefix) || !modified) continue;
        const name = key.slice(prefix.length);
        const at = new Date(modified);
        if (!isDumpName(name) || Number.isNaN(at.getTime())) continue;
        if (!best || at > best.at || (at.getTime() === best.at.getTime() && name > best.name)) best = { name, at };
      }
      token = tag(xml, 'IsTruncated') === 'true' ? tag(xml, 'NextContinuationToken') : null;
      if (!token) return best;
    }
    throw new DumpStoreError('unavailable', 'list-too-long');
  }

  async get(name: string): Promise<Readable> {
    if (!isDumpName(name)) throw new DumpStoreError('refused', 'name');
    const { answer, res } = await this.send('GET', `${this.t.root}${this.key(name)}`, {}, {}, null, true);
    if (!res) throw failure(answer);
    // Read the header before handing the stream on: an object that is not `age` is refused.
    const it = res[Symbol.asyncIterator]();
    const head: Buffer[] = [];
    let len = 0;
    for (;;) {
      const r = await it.next();
      if (!r.done) {
        head.push(r.value as Buffer);
        len += (r.value as Buffer).length;
      }
      const c = checkAgeHeader(Buffer.concat(head, Math.min(len, AGE_HEADER_MAX)));
      if (c.ok) break;
      if (c.reason !== 'need-more' || r.done) {
        res.destroy();
        throw new DumpStoreError('refused', c.reason === 'need-more' ? 'not-age' : c.reason);
      }
    }
    const first = Buffer.concat(head, len);
    return Readable.from(
      (async function* () {
        yield first;
        for (;;) {
          const r = await it.next();
          if (r.done) return;
          yield r.value as Buffer;
        }
      })(),
      { objectMode: false },
    );
  }
}

/** The adapter wiring builds from `DeployConfig.dump` (its `recipients` and `at` are the service's). */
export function s3DumpStore(o: S3DumpStoreOptions): DumpStore {
  return new S3DumpStore(o);
}
