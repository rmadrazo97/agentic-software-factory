// A local HTTP fake of the S3 calls `dump-s3` makes, from the Amazon S3 API reference (PutObject
// with `If-None-Match`, CreateMultipartUpload, UploadPart, CompleteMultipartUpload,
// AbortMultipartUpload, GetObject, ListObjectsV2, the error document) and the SigV4 documentation.
// Path-style, loopback only. It checks every request's signature, payload hash, date and session
// token, and plays the instance role's policy: put, get and list on one prefix only (abort and
// delete are denied unless allowed). It records every request and every object byte it received.
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { canonicalQuery, sha256Hex, signingKey, uriEncode } from '../sigv4.js';

export interface FakeCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken: string;
}

export type FakeAction = 'put' | 'get' | 'list' | 'abort' | 'delete';

export interface FakeS3Options {
  bucket?: string;
  region?: string;
  /** The role's one prefix (no trailing slash). */
  prefix?: string;
  allow?: FakeAction[];
  /** ListObjectsV2 page size. */
  maxKeys?: number;
  /** Smallest part but the last; S3's is 5 MiB. */
  minPartSize?: number;
  now?: () => Date;
}

export interface RecordedS3Request {
  method: string;
  path: string;
  query: Record<string, string>;
  headers: IncomingMessage['headers'];
  bodyLength: number;
  status: number;
  /** The S3 error code answered, if any. */
  error: string | null;
}

interface StoredObject {
  data: Buffer;
  lastModified: Date;
  etag: string;
}

const xmlEscape = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export class FakeS3Server {
  readonly bucket: string;
  readonly region: string;
  readonly prefix: string;
  allow: Set<FakeAction>;
  maxKeys: number;
  minPartSize: number;
  now: () => Date;
  credentials: FakeCredentials;
  readonly objects = new Map<string, StoredObject>();
  readonly uploads = new Map<string, { key: string; parts: Map<number, { data: Buffer; etag: string }> }>();
  readonly requests: RecordedS3Request[] = [];
  /** Every body that carried object bytes (PutObject, UploadPart), in arrival order. */
  readonly received: Buffer[] = [];
  /** The next request answers this, once (after its signature is checked). */
  failNext: { status: number; code: string } | null = null;
  /** Every credential the fake ever issued; all but the current one are expired. */
  private readonly issued = new Map<string, { secret: string; token: string; expired: boolean }>();
  /** Drop the connection of the next UploadPart number N (simulates a cut). */
  cutPart: number | null = null;
  private server: Server | null = null;
  private seq = 0;

  constructor(o: FakeS3Options = {}) {
    this.bucket = o.bucket ?? 'client-dumps';
    this.region = o.region ?? 'eu-central-1';
    this.prefix = o.prefix ?? 'asf/host-1';
    this.allow = new Set(o.allow ?? ['put', 'get', 'list']);
    this.maxKeys = o.maxKeys ?? 1000;
    this.minPartSize = o.minPartSize ?? 5 * 1024 * 1024;
    this.now = o.now ?? (() => new Date());
    this.credentials = this.issue();
  }

  private issue(): FakeCredentials {
    const c = FakeS3Server.newCredentials();
    this.issued.set(c.accessKeyId, { secret: c.secretAccessKey, token: c.sessionToken, expired: false });
    return c;
  }

  /** Credential-shaped values built at run time (no fixture looks like a real key). */
  static newCredentials(): FakeCredentials {
    const r = () => randomUUID().replace(/-/g, '').toUpperCase();
    return {
      accessKeyId: ['ASIA', r().slice(0, 16)].join(''),
      secretAccessKey: `${r()}${r()}`.slice(0, 40),
      sessionToken: `fake-session-${r()}`,
    };
  }

  /**
   * The role's credentials expire and new ones are issued (what the metadata service hands out
   * next). A request signed with the old ones is answered `ExpiredToken`.
   */
  rotate(): FakeCredentials {
    for (const c of this.issued.values()) c.expired = true;
    this.credentials = this.issue();
    return this.credentials;
  }

  async start(): Promise<string> {
    this.server = createServer((req, res) => {
      this.handle(req, res).catch(() => {
        if (!res.headersSent) res.writeHead(500);
        res.end();
      });
    });
    this.server.listen(0, '127.0.0.1');
    await once(this.server, 'listening');
    const { port } = this.server.address() as AddressInfo;
    return `http://127.0.0.1:${port}`;
  }

  async stop(): Promise<void> {
    if (!this.server) return;
    this.server.closeAllConnections();
    await new Promise<void>((r) => this.server?.close(() => r()));
    this.server = null;
  }

  private error(res: ServerResponse, rec: RecordedS3Request, status: number, code: string): void {
    rec.status = status;
    rec.error = code;
    res.writeHead(status, { 'content-type': 'application/xml' });
    res.end(`<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>fake</Message></Error>`);
  }

  private xml(res: ServerResponse, rec: RecordedS3Request, body: string, headers: Record<string, string> = {}): void {
    rec.status = 200;
    res.writeHead(200, { 'content-type': 'application/xml', ...headers });
    res.end(`<?xml version="1.0" encoding="UTF-8"?>${body}`);
  }

  /** Recomputes the SigV4 signature from what arrived; returns an S3 error code or null. */
  private verify(req: IncomingMessage, rawPath: string, query: Record<string, string>, body: Buffer): string | null {
    const auth = req.headers.authorization ?? '';
    const m =
      /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/s3\/aws4_request, SignedHeaders=([a-z0-9;-]+), Signature=([0-9a-f]{64})$/.exec(
        auth,
      );
    if (!m) return 'AccessDenied';
    const [, akid, day, region, signedList, signature] = m as unknown as string[];
    const cred = this.issued.get(akid ?? '');
    if (!cred) return 'InvalidAccessKeyId';
    if (region !== this.region) return 'AuthorizationHeaderMalformed';
    const date = String(req.headers['x-amz-date'] ?? '');
    if (!/^\d{8}T\d{6}Z$/.test(date) || date.slice(0, 8) !== day) return 'AccessDenied';
    const at = Date.parse(
      `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}T${date.slice(9, 11)}:${date.slice(11, 13)}:${date.slice(13, 15)}Z`,
    );
    if (Math.abs(at - this.now().getTime()) > 15 * 60_000) return 'RequestTimeTooSkewed';
    const signed = (signedList ?? '').split(';');
    for (const h of ['host', 'x-amz-date', 'x-amz-content-sha256', 'x-amz-security-token']) {
      if (!signed.includes(h)) return 'AccessDenied';
    }
    if (req.headers['x-amz-security-token'] !== cred.token) return 'InvalidToken';
    if (cred.expired) return 'ExpiredToken';
    const payloadHash = String(req.headers['x-amz-content-sha256'] ?? '');
    if (payloadHash !== sha256Hex(body)) return 'XAmzContentSHA256Mismatch';
    const canonical = [
      req.method,
      uriEncode(decodeURIComponent(rawPath), true),
      canonicalQuery(query),
      `${signed
        .map(
          (h) =>
            `${h}:${String(req.headers[h] ?? '')
              .trim()
              .replace(/ +/g, ' ')}`,
        )
        .join('\n')}\n`,
      signed.join(';'),
      payloadHash,
    ].join('\n');
    const sts = ['AWS4-HMAC-SHA256', date, `${day}/${region}/s3/aws4_request`, sha256Hex(canonical)].join('\n');
    const expected = createHmac('sha256', signingKey(cred.secret, day ?? '', region ?? '', 's3'))
      .update(sts)
      .digest('hex');
    return expected === signature ? null : 'SignatureDoesNotMatch';
  }

  private underPrefix(key: string): boolean {
    return key.startsWith(`${this.prefix}/`) && !key.includes('..');
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://fake');
    const query: Record<string, string> = {};
    for (const [k, v] of url.searchParams) query[k] = v;
    const rec: RecordedS3Request = {
      method: req.method ?? '',
      path: url.pathname,
      query,
      headers: req.headers,
      bodyLength: 0,
      status: 0,
      error: null,
    };
    this.requests.push(rec);
    if (req.method === 'PUT' && query.partNumber && Number(query.partNumber) === this.cutPart) {
      this.cutPart = null;
      req.socket.destroy();
      return;
    }
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = Buffer.concat(chunks);
    rec.bodyLength = body.length;

    const bad = this.verify(req, url.pathname, query, body);
    if (bad)
      return this.error(res, rec, ['ExpiredToken', 'AuthorizationHeaderMalformed'].includes(bad) ? 400 : 403, bad);
    if (this.failNext) {
      const f = this.failNext;
      this.failNext = null;
      return this.error(res, rec, f.status, f.code);
    }

    const parts = url.pathname.split('/');
    const bucket = decodeURIComponent(parts[1] ?? '');
    const key = decodeURIComponent(parts.slice(2).join('/'));
    if (bucket !== this.bucket) return this.error(res, rec, 404, 'NoSuchBucket');

    // ListObjectsV2
    if (req.method === 'GET' && key === '') {
      if (!this.allow.has('list') || query['list-type'] !== '2') return this.error(res, rec, 403, 'AccessDenied');
      const prefix = query.prefix ?? '';
      if (!prefix.startsWith(`${this.prefix}/`)) return this.error(res, rec, 403, 'AccessDenied');
      const keys = [...this.objects.keys()].filter((k) => k.startsWith(prefix)).sort();
      const start = query['continuation-token'] ? Number(query['continuation-token'].replace(/^t/, '')) : 0;
      const page = keys.slice(start, start + this.maxKeys);
      const truncated = start + this.maxKeys < keys.length;
      const contents = page
        .map((k) => {
          const o = this.objects.get(k) as StoredObject;
          return `<Contents><Key>${xmlEscape(k)}</Key><LastModified>${o.lastModified.toISOString()}</LastModified><ETag>${xmlEscape(o.etag)}</ETag><Size>${o.data.length}</Size><StorageClass>STANDARD</StorageClass></Contents>`;
        })
        .join('');
      return this.xml(
        res,
        rec,
        `<ListBucketResult><Name>${this.bucket}</Name><Prefix>${xmlEscape(prefix)}</Prefix><KeyCount>${page.length}</KeyCount><MaxKeys>${this.maxKeys}</MaxKeys><IsTruncated>${truncated}</IsTruncated>${contents}${truncated ? `<NextContinuationToken>t${start + this.maxKeys}</NextContinuationToken>` : ''}</ListBucketResult>`,
      );
    }
    if (!this.underPrefix(key)) return this.error(res, rec, 403, 'AccessDenied');

    if (req.method === 'GET') {
      if (!this.allow.has('get')) return this.error(res, rec, 403, 'AccessDenied');
      const o = this.objects.get(key);
      if (!o) return this.error(res, rec, 404, 'NoSuchKey');
      rec.status = 200;
      res.writeHead(200, { 'content-type': 'application/octet-stream', etag: o.etag, 'content-length': o.data.length });
      // Several writes, so the client sees the body in more than one chunk. At most 256 of them:
      // on Node 24 a million 7-byte writes in one tick reach the socket as one writev that fails
      // with EINVAL (too many buffers), which the client sees as a hang-up.
      const step = Math.max(7, Math.ceil(o.data.length / 256));
      for (let i = 0; i < o.data.length; i += step) res.write(o.data.subarray(i, i + step));
      res.end();
      return;
    }

    if (req.method === 'PUT' && query.uploadId === undefined) {
      if (!this.allow.has('put')) return this.error(res, rec, 403, 'AccessDenied');
      if (req.headers['content-length'] === undefined) return this.error(res, rec, 411, 'MissingContentLength');
      this.received.push(body);
      if (req.headers['if-none-match'] === '*' && this.objects.has(key)) {
        return this.error(res, rec, 412, 'PreconditionFailed');
      }
      const etag = `"${createHash('md5').update(body).digest('hex')}"`;
      this.objects.set(key, { data: body, lastModified: this.lastModified(), etag });
      rec.status = 200;
      res.writeHead(200, { etag });
      res.end();
      return;
    }

    if (req.method === 'POST' && query.uploads !== undefined) {
      if (!this.allow.has('put')) return this.error(res, rec, 403, 'AccessDenied');
      this.seq += 1;
      const id = `up-${this.seq}-${randomUUID()}`;
      this.uploads.set(id, { key, parts: new Map() });
      return this.xml(
        res,
        rec,
        `<InitiateMultipartUploadResult><Bucket>${this.bucket}</Bucket><Key>${xmlEscape(key)}</Key><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`,
      );
    }

    const upload = query.uploadId === undefined ? undefined : this.uploads.get(query.uploadId);
    if (req.method === 'PUT' && query.uploadId !== undefined) {
      if (!this.allow.has('put')) return this.error(res, rec, 403, 'AccessDenied');
      if (!upload || upload.key !== key) return this.error(res, rec, 404, 'NoSuchUpload');
      const n = Number(query.partNumber);
      if (!Number.isInteger(n) || n < 1 || n > 10_000) return this.error(res, rec, 400, 'InvalidArgument');
      this.received.push(body);
      const etag = `"${createHash('md5').update(body).digest('hex')}"`;
      upload.parts.set(n, { data: body, etag });
      rec.status = 200;
      res.writeHead(200, { etag });
      res.end();
      return;
    }

    if (req.method === 'POST' && query.uploadId !== undefined) {
      if (!this.allow.has('put')) return this.error(res, rec, 403, 'AccessDenied');
      if (!upload || upload.key !== key) return this.error(res, rec, 404, 'NoSuchUpload');
      const listed = [
        ...body.toString('utf8').matchAll(/<Part><PartNumber>(\d+)<\/PartNumber><ETag>([^<]+)<\/ETag><\/Part>/g),
      ].map((m) => ({ n: Number(m[1]), etag: (m[2] ?? '').replace(/&quot;/g, '"') }));
      if (listed.length === 0) return this.error(res, rec, 400, 'MalformedXML');
      const chosen: Buffer[] = [];
      for (const [i, p] of listed.entries()) {
        const stored = upload.parts.get(p.n);
        if (!stored || stored.etag !== p.etag || (i > 0 && (listed[i - 1]?.n ?? 0) >= p.n)) {
          return this.error(res, rec, 400, 'InvalidPart');
        }
        if (i < listed.length - 1 && stored.data.length < this.minPartSize) {
          return this.error(res, rec, 400, 'EntityTooSmall');
        }
        chosen.push(stored.data);
      }
      if (req.headers['if-none-match'] === '*' && this.objects.has(key)) {
        return this.error(res, rec, 412, 'PreconditionFailed');
      }
      const data = Buffer.concat(chosen);
      this.objects.set(key, { data, lastModified: this.lastModified(), etag: `"multi-${listed.length}"` });
      this.uploads.delete(query.uploadId as string);
      return this.xml(
        res,
        rec,
        `<CompleteMultipartUploadResult><Bucket>${this.bucket}</Bucket><Key>${xmlEscape(key)}</Key><ETag>"multi"</ETag></CompleteMultipartUploadResult>`,
      );
    }

    if (req.method === 'DELETE' && query.uploadId !== undefined) {
      if (!this.allow.has('abort')) return this.error(res, rec, 403, 'AccessDenied');
      this.uploads.delete(query.uploadId);
      rec.status = 204;
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method === 'DELETE') {
      if (!this.allow.has('delete')) return this.error(res, rec, 403, 'AccessDenied');
      this.objects.delete(key);
      rec.status = 204;
      res.writeHead(204);
      res.end();
      return;
    }
    return this.error(res, rec, 405, 'MethodNotAllowed');
  }

  /** S3 keeps LastModified to the second. */
  private lastModified(): Date {
    return new Date(Math.floor(this.now().getTime() / 1000) * 1000);
  }
}
