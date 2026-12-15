// plan-ofs WP6a (§7.2, §7.3; §10 S23, S25): the checks of the code half against the host half.
// - Secret bindings are typed. Code may name a secret only in a slot whose use matches the binding's
//   declared use, and a run credential's host must be one the binding lists. A service-secret use
//   (`github-app`, `oauth-app`, `slack-*`, `door-*`) can never be named by code.
// - Trust anchors are host-only. A protected setting that names a destination (dump, pages, image,
//   OpenRouter upstream) must fall inside the host's `trust.*` allowlist, and code cannot assert a
//   trust anchor (`organisation`, `controlRepo`, `owner`, `oauth`) about itself.
// The inputs are plain shapes (no `@asf/api` import at run time); `@asf/api` `host.ts` holds the
// zod `HostConfigSchema` these mirror. Wiring these into apply and start is WP6b's. An unbound name
// is not an error here: start's `secrets-bound` check decides (§7.3).
import { diag, type FactoryDiagnostic } from './diagnostics.js';

/** One host binding, as `HostConfigSchema.secrets` holds it (only what the checks read). */
export interface HostBindingView {
  readonly use: string;
  readonly hosts?: readonly string[];
}

/** `host.yaml trust.*` (only what the checks read). */
export interface HostTrustView {
  readonly dumpSinks?: readonly { bucket: string; endpoint?: string; recipients: readonly string[] }[];
  readonly pageOrigins?: readonly string[];
  readonly imageRepositories?: readonly string[];
  readonly modelUpstreams?: readonly string[];
}

/** Every place the code half names a secret, with the file it is in (§7.3's slot table). */
export interface CodeSecretRefs {
  /** `x-asf.deployment.credentials[]`: run entries, `secret` replacing the legacy `file`. */
  readonly credentials?: readonly { name: string; secret: string; host: string }[];
  /** `workerDefaults.harness.auth.secretName`. */
  readonly harnessAuthSecretName?: string;
  /** `webhooks/<name>.yaml secretName`. */
  readonly webhooks?: readonly { name: string; secretName: string }[];
  /** The `x-asf.deployment.dump` credentials. */
  readonly dumpSecrets?: readonly string[];
  /** The runner's sandbox key. */
  readonly sandboxKey?: { runner: string; secretName: string };
}

/** The service-secret uses: only host keys reference them (§7.3). */
export const SERVICE_ONLY_USES: readonly string[] = Object.freeze([
  'github-app',
  'oauth-app',
  'slack-bot',
  'slack-app',
  'slack-oauth',
  'door-cli',
  'door-slack',
  'door-slack-team',
]);

const FACTORY = 'factory.yaml';

function useCheck(
  out: FactoryDiagnostic[],
  secrets: Readonly<Record<string, HostBindingView>>,
  name: string,
  want: string,
  file: string,
  path: string,
): HostBindingView | undefined {
  const b = Object.hasOwn(secrets, name) ? secrets[name] : undefined;
  if (b === undefined) return undefined;
  if (b.use !== want) {
    const service = SERVICE_ONLY_USES.includes(b.use) ? ' (a service secret: code can never name it)' : '';
    out.push(
      diag(
        'secret-use-mismatch',
        file,
        `${name} is bound with use: ${b.use}, but this slot takes use: ${want}${service}`,
        `name a secret bound with use: ${want} in host.yaml secrets`,
        { path },
      ),
    );
    return undefined;
  }
  return b;
}

/**
 * S23: every secret the code names sits in a slot of its binding's use, and a run credential's host is
 * in its binding's `hosts`. Names only, never a value.
 */
export function checkSecretBindings(
  refs: CodeSecretRefs,
  secrets: Readonly<Record<string, HostBindingView>>,
): FactoryDiagnostic[] {
  const out: FactoryDiagnostic[] = [];
  for (const [i, c] of (refs.credentials ?? []).entries()) {
    const path = `x-asf.deployment.credentials[${i}].secret`;
    const b = useCheck(out, secrets, c.secret, 'run', FACTORY, path);
    if (b && !(b.hosts ?? []).includes(c.host)) {
      out.push(
        diag(
          'secret-host-not-allowed',
          FACTORY,
          `credential ${c.name} sends ${c.secret} to ${c.host}, which its binding does not list in hosts`,
          `add ${c.host} to host.yaml secrets.${c.secret}.hosts, or change the credential's host`,
          { path },
        ),
      );
    }
  }
  if (refs.harnessAuthSecretName !== undefined) {
    useCheck(out, secrets, refs.harnessAuthSecretName, 'model', FACTORY, 'workerDefaults.harness.auth.secretName');
  }
  for (const w of refs.webhooks ?? []) {
    useCheck(out, secrets, w.secretName, 'hook', `webhooks/${w.name}.yaml`, 'secretName');
  }
  for (const [i, s] of (refs.dumpSecrets ?? []).entries()) {
    useCheck(out, secrets, s, 'dump', FACTORY, `x-asf.deployment.dump.secrets[${i}]`);
  }
  if (refs.sandboxKey) {
    const r = refs.sandboxKey;
    useCheck(out, secrets, r.secretName, 'sandbox', `runners/${r.runner}.yaml`, 'x-asf.sandbox.secretName');
  }
  return out;
}

/** The destination-naming protected settings of `x-asf.deployment` (only what the checks read). */
export interface CodeDestinations {
  readonly dump?: { bucket: string; endpoint?: string; recipients: readonly string[] };
  readonly pages?: { ours: { url: string }; client: { url: string } };
  readonly image?: { repository: string };
  readonly openrouter?: { upstream?: { slug: string } };
}

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

function outside(what: string, path: string, list: string): FactoryDiagnostic {
  return diag(
    'outside-host-trust',
    FACTORY,
    `${what} is not inside host.yaml trust.${list}`,
    `add it to trust.${list} in host.yaml (the host decides where data may go), or change the code`,
    { path },
  );
}

/** S25: each destination the code names falls inside the host's `trust.*` allowlist. Absent list: nothing is trusted. */
export function checkHostTrust(code: CodeDestinations, trust: HostTrustView): FactoryDiagnostic[] {
  const out: FactoryDiagnostic[] = [];
  if (code.dump) {
    const d = code.dump;
    const ok = (trust.dumpSinks ?? []).some(
      (s) =>
        s.bucket === d.bucket &&
        (s.endpoint === undefined
          ? d.endpoint === undefined
          : d.endpoint !== undefined && originOf(d.endpoint) === originOf(s.endpoint)) &&
        d.recipients.every((r) => s.recipients.includes(r)),
    );
    if (!ok) out.push(outside('the dump sink (bucket, endpoint and recipients)', 'x-asf.deployment.dump', 'dumpSinks'));
  }
  if (code.pages) {
    const origins = new Set((trust.pageOrigins ?? []).map(originOf));
    for (const k of ['ours', 'client'] as const) {
      const o = originOf(code.pages[k].url);
      if (o === null || !origins.has(o)) {
        out.push(outside(`the ${k} page destination`, `x-asf.deployment.pages.${k}.url`, 'pageOrigins'));
      }
    }
  }
  if (code.image && !(trust.imageRepositories ?? []).includes(code.image.repository)) {
    out.push(outside('the image repository', 'x-asf.deployment.image.repository', 'imageRepositories'));
  }
  const slug = code.openrouter?.upstream?.slug;
  if (slug !== undefined && !(trust.modelUpstreams ?? []).includes(slug)) {
    out.push(outside('the OpenRouter upstream', 'x-asf.deployment.openrouter.upstream', 'modelUpstreams'));
  }
  return out;
}

/** Trust anchors (P5): values the control repo must not assert about itself, and their host key. */
export const TRUST_ANCHOR_KEYS: Readonly<Record<string, string>> = Object.freeze({
  organisation: 'host.yaml organisation',
  controlRepo: 'host.yaml controlRepo',
  owner: 'host.yaml owner',
  oauth: 'host.yaml oauth',
});

/**
 * S25: a trust anchor written into `x-asf.deployment` is refused, naming its host home. The plan's
 * test names the code `moved-to-code` (§10 S25); the message says where the key lives.
 */
export function checkTrustAnchorsInCode(deployment: unknown): FactoryDiagnostic[] {
  if (deployment === null || typeof deployment !== 'object' || Array.isArray(deployment)) return [];
  const out: FactoryDiagnostic[] = [];
  for (const [key, home] of Object.entries(TRUST_ANCHOR_KEYS)) {
    if (!Object.hasOwn(deployment, key)) continue;
    out.push(
      diag(
        'moved-to-code',
        FACTORY,
        `${key} is a trust anchor: it lives in ${home}, never in code`,
        `delete x-asf.deployment.${key}; set it in ${home}`,
        { path: `x-asf.deployment.${key}` },
      ),
    );
  }
  return out;
}
