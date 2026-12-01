// A local fake of EC2's instance metadata service, version 2 (AWS docs: "Use IMDSv2"; "Retrieve
// security credentials from instance metadata"): a session token by PUT, then the role name and its
// temporary credentials by GET with that token. A GET without a token is 401, as with IMDSv2 required.
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { FakeCredentials } from './fake-s3-server.js';

export class FakeImdsServer {
  role: string | null = 'asf-dump-role';
  /** Number of credential documents served. */
  served = 0;
  /** Requests seen, `METHOD path`. */
  readonly seen: string[] = [];
  expiration: () => Date = () => new Date(Date.now() + 6 * 3600_000);
  private readonly tokens = new Set<string>();
  private server: Server | null = null;

  constructor(private readonly credentials: () => FakeCredentials) {}

  async start(): Promise<string> {
    this.server = createServer((req, res) => {
      this.seen.push(`${req.method} ${req.url}`);
      const send = (status: number, body = '') => {
        res.writeHead(status, { 'content-type': 'text/plain' });
        res.end(body);
      };
      if (req.method === 'PUT' && req.url === '/latest/api/token') {
        if (!req.headers['x-aws-ec2-metadata-token-ttl-seconds']) return send(400);
        const t = `AQAE${randomUUID().replace(/-/g, '')}==`;
        this.tokens.add(t);
        return send(200, t);
      }
      const token = String(req.headers['x-aws-ec2-metadata-token'] ?? '');
      if (!this.tokens.has(token)) return send(401);
      if (req.method !== 'GET') return send(405);
      if (req.url === '/latest/meta-data/iam/security-credentials/') {
        return this.role ? send(200, this.role) : send(404);
      }
      if (this.role && req.url === `/latest/meta-data/iam/security-credentials/${this.role}`) {
        const c = this.credentials();
        this.served += 1;
        return send(
          200,
          JSON.stringify({
            Code: 'Success',
            LastUpdated: new Date().toISOString(),
            Type: 'AWS-HMAC',
            AccessKeyId: c.accessKeyId,
            SecretAccessKey: c.secretAccessKey,
            Token: c.sessionToken,
            Expiration: this.expiration().toISOString(),
          }),
        );
      }
      return send(404);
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
}
