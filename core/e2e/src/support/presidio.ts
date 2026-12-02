// v1.x PRS (e2e only): a small fake of the Presidio Analyzer's REST service on loopback, enough for
// the service's redactor (`@asf/redactor-presidio`, loaded by wiring when `DeployConfig.redactor` is
// set). It answers `GET /health`, `GET /supportedentities` and `POST /analyze` in Presidio's shapes,
// offsets in code points (Python `str`), and keeps every body it was sent so a scenario can prove
// what reached it. `down` makes every route answer 503 (the adapter reads it as `http-error`).
// The adapter's own fake (`redactor-presidio/src/testing/`) is adapter test code; e2e does not import it.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/** Names the fake recognises as `PERSON` (whole words). */
export const FAKE_PERSONS = ['Ana Lopez', 'Jane Doe'] as const;

export class FakePresidio {
  /** Every `/analyze` text it was sent, in order. */
  readonly analyzed: string[] = [];
  down = false;
  readonly #server: Server;
  #url = '';

  private constructor() {
    this.#server = createServer((req, res) => void this.#handle(req, res));
  }

  static async start(): Promise<FakePresidio> {
    const f = new FakePresidio();
    await new Promise<void>((resolve) => f.#server.listen(0, '127.0.0.1', resolve));
    f.#url = `http://127.0.0.1:${(f.#server.address() as AddressInfo).port}`;
    return f;
  }

  /** The Analyzer base URL (loopback: an internal host for `DeployConfig.redactor.url`). */
  get url(): string {
    return this.#url;
  }

  close(): Promise<void> {
    return new Promise((resolve) => this.#server.close(() => resolve()));
  }

  async #handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    if (this.down) return send(res, 503, 'text/plain', 'Service Unavailable');
    if (req.method === 'GET' && path === '/health')
      return send(res, 200, 'text/plain', 'Presidio Analyzer service is up');
    if (req.method === 'GET' && path === '/supportedentities') {
      return send(res, 200, 'application/json', JSON.stringify(['PERSON', 'EMAIL_ADDRESS', 'PHONE_NUMBER']));
    }
    if (req.method === 'POST' && path === '/analyze') {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { text: string; entities?: string[] };
      this.analyzed.push(body.text);
      const out: { entity_type: string; start: number; end: number; score: number }[] = [];
      if (!body.entities || body.entities.includes('PERSON')) {
        for (const name of FAKE_PERSONS) {
          let from = 0;
          for (;;) {
            const at = body.text.indexOf(name, from);
            if (at < 0) break;
            // Python offsets: code points, not UTF-16 units.
            const start = [...body.text.slice(0, at)].length;
            out.push({ entity_type: 'PERSON', start, end: start + [...name].length, score: 0.85 });
            from = at + name.length;
          }
        }
      }
      return send(res, 200, 'application/json', JSON.stringify(out));
    }
    return send(res, 404, 'text/plain', 'Not Found');
  }
}

function send(res: ServerResponse, status: number, type: string, body: string): void {
  res.writeHead(status, { 'content-type': type });
  res.end(body);
}
