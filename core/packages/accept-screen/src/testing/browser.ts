// A minimal scripted browser for the tests: raw `node:http` (so Host and Origin can be set the way
// an attacker's page or a rebound DNS name would set them), a cookie jar per host, no automatic
// redirects and no script (the page has none).
import { request } from 'node:http';

export interface BrowserResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
  location: string | null;
}

export interface RequestOptions {
  /** Extra or replacing headers; a value of null removes a default header. */
  headers?: Record<string, string | null>;
  /** Send no cookies with this request. */
  noCookies?: boolean;
}

export class TestBrowser {
  private readonly jar = new Map<string, Map<string, string>>();
  /**
   * The signed-in session's own prefix (`<origin>/s/<path key>` on a loopback origin), as the
   * callback's redirect gave it; null before sign-in. A real browser keeps it in its address bar.
   */
  sessionBase: string | null = null;

  constructor(
    /** The page's origin: the default `Origin` of a form POST. */
    private readonly origin: string,
  ) {}

  /** Where this browser's session pages are: the session prefix, else the origin. */
  at(): string {
    return this.sessionBase ?? this.origin;
  }

  cookies(host: string): Map<string, string> {
    let m = this.jar.get(host);
    if (!m) {
      m = new Map();
      this.jar.set(host, m);
    }
    return m;
  }

  get(url: string, o: RequestOptions = {}): Promise<BrowserResponse> {
    return this.send('GET', url, null, o);
  }

  /** A form POST, as a browser sends one from a page of `origin`. */
  post(url: string, fields: Record<string, string> | string, o: RequestOptions = {}): Promise<BrowserResponse> {
    const body = typeof fields === 'string' ? fields : new URLSearchParams(fields).toString();
    return this.send('POST', url, body, {
      ...o,
      headers: {
        origin: this.origin,
        'content-type': 'application/x-www-form-urlencoded',
        'sec-fetch-site': 'same-origin',
        ...o.headers,
      },
    });
  }

  send(method: string, url: string, body: string | null, o: RequestOptions = {}): Promise<BrowserResponse> {
    const u = new URL(url, this.origin);
    const headers: Record<string, string> = { host: u.host };
    // Per host name, as a browser keeps them: cookies have no port (security review 2).
    const jar = this.cookies(u.hostname);
    if (!o.noCookies && jar.size > 0) {
      headers.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    }
    if (body !== null) headers['content-length'] = String(Buffer.byteLength(body));
    for (const [k, v] of Object.entries(o.headers ?? {})) {
      if (v === null) delete headers[k];
      else headers[k] = v;
    }
    return new Promise((resolve, reject) => {
      const req = request(
        { host: u.hostname, port: u.port, path: `${u.pathname}${u.search}`, method, headers, setHost: false },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => {
            const set = res.headers['set-cookie'] ?? [];
            for (const line of set) {
              const [pair = '', ...attrs] = line.split(';');
              const i = pair.indexOf('=');
              const name = pair.slice(0, i).trim();
              const value = pair.slice(i + 1).trim();
              const gone = attrs.some((a) => /^\s*max-age=0\s*$/i.test(a));
              if (gone) jar.delete(name);
              else jar.set(name, value);
            }
            const loc = res.headers.location;
            resolve({
              status: res.statusCode ?? 0,
              headers: res.headers,
              body: Buffer.concat(chunks).toString('utf8'),
              location: typeof loc === 'string' ? new URL(loc, u).href : null,
            });
          });
        },
      );
      req.on('error', reject);
      if (body !== null) req.write(body);
      req.end();
    });
  }
}

/** The value of a hidden form field in a page. */
export function field(html: string, name: string): string | null {
  const m = new RegExp(`name="${name}" value="([^"]*)"`).exec(html);
  return m?.[1] ?? null;
}
