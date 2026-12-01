// The credential registry (plan-v0.8 3.1; identity 3, 5, 7 and decision 7; inv-79). The registry is
// `DeployConfig.credentials[]`: names, files, the host, methods and path prefixes each is bound to,
// an owner role and a rotation date, never a value. A run gets only the names its app lists
// (`Policy.apps.<app>.credentials`), each as inject rules bound to its host, methods and path
// prefixes (the egress module's `credentialInjectRules`, `@asf/proxy/plan`); nothing else. Three checks, each fail closed:
// - at apply: every name an app lists is registered (`unregisteredCredentialProblems`, inv-79's
//   "an unregistered name fails apply");
// - at start: the registry is well formed, no entry is a production credential, every file reads
//   as a private file (0600, the service's own, no symlink) and no value has a known live prefix
//   (identity's fixed check; `checkCredentialRegistry`);
// - at each step: the app's names resolve again (`appCredentials`); an unregistered one refuses the
//   step (`credential-unregistered`), and the value is read and checked again (`credentialSecrets`).
// `model` is the registry's name for v0.7's `modelKey.file` (the key route's key): the route's model
// rule carries it (exact paths, the meter), so it never becomes an inject rule. While
// `INJECTION_MODE` is `off` (inv-54) every other credential's rule is refused by the plan builder: an
// app that lists one starts no step until spike ID-1 turns injection on.
// No value is ever logged, returned in a problem or held beyond the call that reads it.
import {
  type DeployConfig,
  type DeployCredential,
  DeployCredentialSchema,
  type EffectiveConfig,
  isRunCredential,
  PrivateFileError,
  type RunCredential,
  readPrivateFileChecked,
  type SecretResolver,
  type SpecProblem,
} from '@asf/api';
import type { InjectRule } from '@asf/seams';

/** The registry name of the key route's key (v0.7's `modelKey.file`). */
export const MODEL_CREDENTIAL = 'model';

/**
 * Value prefixes of known live (production) keys (identity: "fixed checks where it can"). A value
 * with one is refused at start and at every read: runs never hold a production credential
 * (decision 7). Stripe's secret, restricted and publishable live keys.
 */
export const LIVE_KEY_PREFIXES: readonly string[] = ['sk_live_', 'rk_live_', 'pk_live_'];

/** Refusal codes of the registry (start problems, step refusals, apply rules). No value, no path. */
export const CREDENTIAL_RULES = {
  /** An entry fails `DeployCredentialSchema` (`production: true` among them, decision 7). */
  badEntry: 'credential-bad-entry',
  /** Two entries share a name. */
  duplicate: 'credential-duplicate',
  /** An app lists a name the registry does not hold (inv-79). */
  unregistered: 'credential-unregistered',
  /** The file is missing, not a regular file, a symlink, empty or too large. */
  unreadable: 'credential-unreadable',
  /** The file is readable by its group or others, or not the service user's (0600 only). */
  fileMode: 'credential-file-mode',
  /** The value has a known live prefix (identity's fixed check; decision 7). */
  livePrefix: 'credential-live-prefix',
  /** The `model` entry is not bound like the key route's model rule (host, `POST`). */
  modelBinding: 'credential-model-binding',
} as const;
export type CredentialRule = (typeof CREDENTIAL_RULES)[keyof typeof CREDENTIAL_RULES];

/** One problem of the registry: the rule and the entry's name (or its index), never a value or path. */
export interface CredentialProblem {
  rule: CredentialRule;
  /** The entry's name when it has a valid one, else `#<index>`. */
  entry: string;
}

/** Reads a credential file's value (default `readCredentialFile`; tests pass a fixture). */
export type CredentialReader = (file: string) => Promise<string>;

const CREDENTIAL_FILE_MAX_BYTES = 8192;

/** A read failure with a fixed rule code (never the value or the path). */
export class CredentialRefused extends Error {
  override readonly name = 'CredentialRefused';
  constructor(
    readonly rule: CredentialRule,
    readonly entry: string,
  ) {
    super(`credential refused: ${rule} (${entry})`);
  }
}

/**
 * A credential file's value: opened with no-follow, a regular file, 0600 or stricter, the service
 * user's, in a folder no one else writes (`readPrivateFileChecked`), 1 to 8192 bytes; at most one
 * trailing newline removed. Throws `CredentialRefused` with `unreadable` or `file-mode` only.
 */
export async function readCredentialFile(file: string): Promise<string> {
  let buf: Buffer;
  try {
    buf = await readPrivateFileChecked(file, { maxBytes: CREDENTIAL_FILE_MAX_BYTES });
  } catch (err) {
    const p = err instanceof PrivateFileError ? err.problem : 'unreadable';
    const rule =
      p === 'mode' || p === 'owner' || p === 'folder' ? CREDENTIAL_RULES.fileMode : CREDENTIAL_RULES.unreadable;
    throw new CredentialRefused(rule, '');
  }
  const value = buf.toString('utf8').replace(/\r?\n$/, '');
  buf.fill(0);
  if (value.length === 0) throw new CredentialRefused(CREDENTIAL_RULES.unreadable, '');
  return value;
}

/** True when `value` starts with a known live key prefix (case-insensitive). */
export function hasLivePrefix(value: string): boolean {
  const v = value.trimStart().toLowerCase();
  return LIVE_KEY_PREFIXES.some((p) => v.startsWith(p));
}

/** The registry as configured (absent: empty). */
export function registryOf(deploy: DeployConfig | null | undefined): readonly DeployCredential[] {
  return deploy?.credentials ?? [];
}

/**
 * v0.8 agentic defence (v1.x D2): the registry's run credentials only (`kind` absent or `run`). A
 * service-side secret (a hook secret; v1.x adds OAuth clients and chat tokens) is never bound to a
 * run: a run that lists one gets it as unregistered (fail closed) and apply refuses it
 * (`credentials.not-for-runs`).
 */
export function runRegistryOf(deploy: DeployConfig | null | undefined): readonly RunCredential[] {
  return registryOf(deploy).filter(isRunCredential);
}

/**
 * v0.8 agentic defence (v1.x D2; VS-6): the resolver the hook intake reads its secrets with. Only a
 * service-side entry (never a run credential) of exactly that name and kind; its file read as every
 * credential file is (`readCredentialFile`). No entry: `undefined` (the intake refuses its start).
 * The value is never logged; a read failure throws `CredentialRefused` (codes only).
 */
export function serviceSecretResolver(deploy: DeployConfig | null | undefined): SecretResolver {
  return async (name, kind) => {
    const entry = registryOf(deploy).find((c) => !isRunCredential(c) && c.name === name && c.kind === kind);
    if (!entry) return undefined;
    return new Uint8Array(Buffer.from(await readCredentialFile(entry.file), 'utf8'));
  };
}

/**
 * The registry's structural problems (pure): each entry re-parsed with the strict schema (a
 * `production: true` entry, an unknown key, a bad host or path fails it; decision 7), and no two
 * entries of one name. The `model` entry must be bound to `POST` (its host is checked against the
 * route's rule by `modelCredentialProblem`).
 */
export function registryProblems(deploy: DeployConfig | null | undefined): CredentialProblem[] {
  const out: CredentialProblem[] = [];
  const raw: unknown = deploy?.credentials ?? [];
  if (!Array.isArray(raw)) return [{ rule: CREDENTIAL_RULES.badEntry, entry: '#0' }];
  const seen = new Set<string>();
  raw.forEach((e: unknown, i) => {
    const parsed = DeployCredentialSchema.safeParse(e);
    if (!parsed.success) {
      out.push({ rule: CREDENTIAL_RULES.badEntry, entry: `#${i}` });
      return;
    }
    const c = parsed.data;
    if (seen.has(c.name)) out.push({ rule: CREDENTIAL_RULES.duplicate, entry: c.name });
    seen.add(c.name);
    if (c.name === MODEL_CREDENTIAL && (!isRunCredential(c) || !c.methods.includes('POST')))
      out.push({ rule: CREDENTIAL_RULES.modelBinding, entry: c.name });
  });
  return out;
}

/**
 * The start check of the registry (3.1): `registryProblems`, then every entry's file read and its
 * value checked for a live prefix. Every problem at once; the service refuses to start on any
 * (decision 7: "`production: true` fails start, as does a key with a known live prefix").
 */
export async function checkCredentialRegistry(
  deploy: DeployConfig | null | undefined,
  read: CredentialReader = readCredentialFile,
): Promise<CredentialProblem[]> {
  const out = registryProblems(deploy);
  if (out.some((p) => p.rule === CREDENTIAL_RULES.badEntry)) return out;
  for (const c of registryOf(deploy)) {
    try {
      const value = await read(c.file);
      if (hasLivePrefix(value)) out.push({ rule: CREDENTIAL_RULES.livePrefix, entry: c.name });
    } catch (err) {
      out.push({ rule: err instanceof CredentialRefused ? err.rule : CREDENTIAL_RULES.unreadable, entry: c.name });
    }
  }
  return out;
}

/**
 * The `model` entry against the key route's model rule (3.1: v0.7's `modelKey.file` becomes the entry
 * `model`): its host must be the rule's host. Null when there is no entry or it agrees.
 */
export function modelCredentialProblem(
  deploy: DeployConfig | null | undefined,
  rule: { host: string } | null,
): CredentialProblem | null {
  const entry = runRegistryOf(deploy).find((c) => c.name === MODEL_CREDENTIAL);
  if (!entry) return null;
  if (!rule || entry.host !== rule.host.toLowerCase() || !entry.methods.includes('POST'))
    return { rule: CREDENTIAL_RULES.modelBinding, entry: MODEL_CREDENTIAL };
  return null;
}

/** The key file of the key route from the registry's `model` entry, if there is one. */
export function modelCredentialFile(deploy: DeployConfig | null | undefined): string | undefined {
  return runRegistryOf(deploy).find((c) => c.name === MODEL_CREDENTIAL)?.file;
}

/** The names `app` lists (`Policy.apps.<app>.credentials`; absent: none), sorted and unique. */
export function appCredentialNames(config: Pick<EffectiveConfig, 'policy'>, app: string): string[] {
  return [...new Set(config.policy.apps[app]?.credentials ?? [])].sort();
}

/**
 * The registry entries a run of an app gets (inv-79): exactly the names it lists, `model` aside (the
 * route's rule carries the key). An unregistered name refuses the whole set (fail closed).
 */
export function appCredentials(
  names: readonly string[] | null,
  deploy: DeployConfig | null | undefined,
): { ok: true; entries: RunCredential[] } | { ok: false; unregistered: string[] } {
  if (names === null) return { ok: false, unregistered: [] };
  const byName = new Map(runRegistryOf(deploy).map((c) => [c.name, c]));
  const entries: RunCredential[] = [];
  const unregistered: string[] = [];
  for (const n of [...new Set(names)].sort()) {
    if (n === MODEL_CREDENTIAL) continue;
    const c = byName.get(n);
    if (c) entries.push(c);
    else unregistered.push(n);
  }
  return unregistered.length > 0 ? { ok: false, unregistered } : { ok: true, entries };
}

/**
 * The secret map `Proxy.start` gets for the plan's inject rules (identity 3): each rule's credential
 * read now from its file and checked again (a live prefix refuses the step). Only names the rules
 * use; a rule whose name the registry does not hold refuses. Throws `CredentialRefused`.
 */
export async function credentialSecrets(
  rules: readonly InjectRule[],
  deploy: DeployConfig | null | undefined,
  read: CredentialReader = readCredentialFile,
): Promise<Record<string, string>> {
  const byName = new Map(runRegistryOf(deploy).map((c) => [c.name, c]));
  const out: Record<string, string> = {};
  for (const name of new Set(rules.map((r) => r.secretRef))) {
    const c = byName.get(name);
    if (!c || name === MODEL_CREDENTIAL) throw new CredentialRefused(CREDENTIAL_RULES.unregistered, name);
    let value: string;
    try {
      value = await read(c.file);
    } catch (err) {
      throw new CredentialRefused(err instanceof CredentialRefused ? err.rule : CREDENTIAL_RULES.unreadable, name);
    }
    if (hasLivePrefix(value)) throw new CredentialRefused(CREDENTIAL_RULES.livePrefix, name);
    out[name] = value;
  }
  return out;
}

/**
 * Apply's check (inv-79: "an unregistered name fails apply"): one `subset` problem per app and name
 * the registry does not hold. `model` is the key route's and always registered when the route is.
 */
export function unregisteredCredentialProblems(
  config: Pick<EffectiveConfig, 'policy'>,
  deploy: DeployConfig | null | undefined,
): SpecProblem[] {
  const registered = new Set(runRegistryOf(deploy).map((c) => c.name));
  const serviceSide = new Set(
    registryOf(deploy)
      .filter((c) => !isRunCredential(c))
      .map((c) => c.name),
  );
  const out: SpecProblem[] = [];
  for (const app of Object.keys(config.policy.apps).sort()) {
    for (const name of appCredentialNames(config, app)) {
      if (name === MODEL_CREDENTIAL || registered.has(name)) continue;
      if (serviceSide.has(name)) {
        // v0.8 agentic defence (v1.x D2): a service-side secret never reaches a run.
        out.push({
          file: '.factory/policies',
          line: null,
          rule: 'credentials.not-for-runs',
          layer: 'subset',
          message: `app ${app} lists credential ${name}, a service-side secret that no run may hold`,
          fix: 'Remove it from the app; only run credentials (no kind, or kind run) may be listed.',
        });
        continue;
      }
      out.push({
        file: '.factory/policies',
        line: null,
        rule: 'credentials.unregistered',
        layer: 'subset',
        message: `app ${app} lists credential ${name}, which the deployment's registry does not hold`,
        fix: 'Register the credential in deploy.yaml (credentials[]) or remove it from the app.',
      });
    }
  }
  return out;
}
