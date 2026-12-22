// The one-click GitHub App from a manifest, shared by `factory setup signin` (the sign-in App) and
// `factory setup remote-mcp` (the remote MCP door's App). A listener on 127.0.0.1 posts the manifest
// to GitHub's new-App page; GitHub sends the browser back with a one-time code, which is swapped for
// the App's credentials. Only the client secret is kept, and only by the caller's `write`: the App's
// private key and webhook secret are dropped unread and never written.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { LOOPBACK_HOST } from '@asf/api';
import { z } from 'zod';
import type { CliDeps } from '../deps.js';
import { CliError } from '../errors.js';
import { appSettingsUrl } from './signin-app.js';

/** What the pages and messages call the App, and the command that starts again. */
export interface ManifestLabels {
  /** e.g. `sign-in App`. */
  app: string;
  /** e.g. `factory setup signin`. */
  rerun: string;
}

export const ClientIdSchema = z.string().regex(/^[A-Za-z0-9._-]{1,64}$/);
/** The manifest code GitHub puts in the redirect (opaque, short-lived, single-use). */
const CodeSchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
/** A GitHub App's client secret (40 hex characters today; kept loose, within the console reader's 20-255). */
export const SecretSchema = z.string().regex(/^[A-Za-z0-9._-]{20,255}$/);

/**
 * What the conversion answers that setup keeps. `pem` and `webhook_secret` are not in it: zod drops
 * them, and nothing reads or writes them.
 */
const ConversionSchema = z.object({
  id: z.number().int().positive(),
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/),
  client_id: ClientIdSchema,
  client_secret: SecretSchema,
  html_url: z.url().optional(),
  // Who the App was made on and what it may do, as GitHub answers it. Optional: a caller that needs
  // them decides what their absence means.
  owner: z
    .object({
      id: z.number().int().positive(),
      login: z
        .string()
        .regex(/^[A-Za-z0-9-]{1,39}$/)
        .optional(),
    })
    .optional()
    .catch(undefined),
  permissions: z.record(z.string(), z.string()).optional().catch(undefined),
});

/** What the conversion says about the App made, for a caller to check before the secret is kept. */
export interface MadeApp {
  ownerId: number | null;
  ownerLogin: string | null;
  /** `name:level` pairs; empty when GitHub gave none. */
  permissions: string[];
}

function escapeHtml(s: string): string {
  return s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string,
  );
}

function page(title: string, body: string): string {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head><body style="font:16px system-ui;margin:3rem auto;max-width:36rem">${body}</body></html>`;
}

function sameState(got: string, want: string): boolean {
  const a = Buffer.from(got);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * The one-click part. A listener on 127.0.0.1 (a random port) serves a page that posts the manifest
 * to GitHub's new-App page with a fresh `state`; GitHub sends the browser back to `/done` with a
 * code. Only a request to this exact host and port, with this `state`, ends it. Resolves the code.
 */
export async function manifestCode(
  deps: CliDeps,
  build: (redirectUrl: string) => Record<string, unknown>,
  org: string | null,
  timeoutMs: number,
  labels: ManifestLabels,
): Promise<string> {
  const state = randomBytes(16).toString('hex');
  const server = createServer();
  await new Promise<void>((res, rej) => {
    server.once('error', rej);
    server.listen(0, LOOPBACK_HOST, () => res());
  });
  const port = (server.address() as AddressInfo).port;
  const origin = `http://${LOOPBACK_HOST}:${port}`;
  const manifest = build(`${origin}/done`);
  const action = `${org ? `https://github.com/organizations/${org}/settings/apps/new` : 'https://github.com/settings/apps/new'}?state=${state}`;
  const html = (status: number, title: string, body: string) => ({ status, text: page(title, body) });
  try {
    return await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new CliError(`no answer from GitHub in time; nothing was saved (run ${labels.rerun} again)`)),
        timeoutMs,
      );
      timer.unref();
      const end = (err: CliError | null, code?: string) => {
        clearTimeout(timer);
        if (err) reject(err);
        else resolve(code as string);
      };
      server.on('request', (req, res) => {
        const send = (r: { status: number; text: string }) => {
          res.writeHead(r.status, {
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'no-store',
            'referrer-policy': 'no-referrer',
          });
          res.end(r.text);
        };
        // DNS rebinding: only the loopback address and this port, as typed.
        if (req.headers.host !== `${LOOPBACK_HOST}:${port}` || req.method !== 'GET') {
          res.writeHead(421).end();
          return;
        }
        const url = new URL(req.url ?? '/', origin);
        if (url.pathname === '/start') {
          send(
            html(
              200,
              `Create the ${labels.app}`,
              `<p>Sending you to GitHub to create the factory's ${escapeHtml(labels.app)}. On GitHub, click <b>Create GitHub App</b>.</p>` +
                `<form method="post" action="${escapeHtml(action)}"><input type="hidden" name="manifest" value="${escapeHtml(JSON.stringify(manifest))}">` +
                `<button type="submit">Continue to GitHub</button></form><script>document.forms[0].submit()</script>`,
            ),
          );
          return;
        }
        if (url.pathname === '/done') {
          const code = CodeSchema.safeParse(url.searchParams.get('code') ?? '');
          if (!sameState(url.searchParams.get('state') ?? '', state)) {
            // Not this setup's answer: refused and ignored, so a stray request cannot end the setup
            // after the App exists on GitHub.
            send(html(400, 'Refused', '<p>This answer is not for the setup running in your terminal.</p>'));
            return;
          }
          if (!code.success) {
            send(html(400, 'Refused', '<p>GitHub sent no usable code.</p>'));
            end(new CliError('GitHub sent no usable code; nothing was saved'));
            return;
          }
          send(html(200, 'Created', `<p>The ${escapeHtml(labels.app)} was created. Go back to your terminal.</p>`));
          end(null, code.data);
          return;
        }
        res.writeHead(404).end();
      });
      const start = `${origin}/start`;
      deps.io.out(`Opening ${start} in your browser; it sends you to GitHub with the App filled in.`);
      deps.io.out('If no browser opens, open that address yourself. On GitHub, click "Create GitHub App".');
      void deps.openUrl?.(start);
    });
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

export interface CreatedApp {
  slug: string;
  clientId: string;
  htmlUrl: string | null;
}

/** Swaps the one-time code for the App's credentials; keeps the secret in `write` only. */
export async function convertManifest(
  deps: CliDeps,
  code: string,
  org: string | null,
  write: (secret: string, clientId: string, made: MadeApp) => Promise<void>,
): Promise<CreatedApp> {
  const f = deps.fetch ?? fetch;
  let res: Response;
  try {
    res = await f(`https://api.github.com/app-manifests/${encodeURIComponent(code)}/conversions`, {
      method: 'POST',
      headers: {
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': 'asf-factory-cli',
      },
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new CliError(
      `could not reach GitHub to finish; the App may exist without its secret: delete it on ${appSettingsUrl(null, org)} and run setup again`,
    );
  }
  if (res.status !== 201) {
    throw new CliError(
      `GitHub refused to finish the App (HTTP ${res.status}); nothing was saved. The code works once and for one hour: run setup again`,
    );
  }
  const parsed = ConversionSchema.safeParse(await res.json().catch(() => null));
  if (!parsed.success) {
    throw new CliError(
      `GitHub's answer was not an App; nothing was saved. Check ${appSettingsUrl(null, org)} and delete a half-made App there`,
    );
  }
  const d = parsed.data;
  await write(d.client_secret, d.client_id, {
    ownerId: d.owner?.id ?? null,
    ownerLogin: d.owner?.login ?? null,
    permissions: Object.entries(d.permissions ?? {}).map(([k, v]) => `${k}:${v}`),
  });
  return { slug: parsed.data.slug, clientId: parsed.data.client_id, htmlUrl: parsed.data.html_url ?? null };
}
