// AU-7 (plan-autonomy §3, decision 90 proposed; issue #5): the PoC VM's toolchains. The VM gets
// Node 24 LTS and corepack by default (`vm/provision.sh`); an app may declare more in
// `.factory/factory.yaml` (`apps.<app>.toolchains`, a human-merged file), and
// `factory vm toolchain sync` installs them in the VM with `vm/toolchain.sh`, every download
// checked against the pinned table `vm/toolchains.lock`. `factory status` shows wanted and found
// (through the optional `vmToolchains` action: no served schema grows, inv-X-1).
//
// One VM serves every app, so it holds one Node major and one Rust version: two apps that want
// different ones are refused by name (never a silent pick). Apt packages are the union of what the
// apps list, each a plain Debian package name (no option, no version, no path).
//
// Issue #5: every VM also gets the pinned pnpm in a root-owned corepack cache (the table's `pnpm`
// line, equal to core/package.json's `packageManager`), and an app may ask for `postgres`: the
// server binaries of that major from Ubuntu's archive (`postgresql-<major>`), with no system
// cluster; each step starts its own server on a unix socket (scripts/dev-pg.sh).
import { z } from 'zod';
import { AppNameSchema, ShaSchema } from './ids.js';

/**
 * The Node majors with a pinned tarball checksum in `vm/toolchains.lock` (a test holds the two
 * equal). A major outside this list is refused at validate time, and `vm/toolchain.sh` refuses a
 * version the table does not pin rather than download it unchecked.
 */
export const VM_NODE_MAJORS = [22, 24] as const;
/** What the VM has when no app declares `node` (`vm/provision.sh`; Node 24 LTS, issue #5). */
export const VM_DEFAULT_NODE_MAJOR = 24;
/** Rust components `rustup toolchain install --profile minimal` may add. */
export const RUST_COMPONENTS = ['clippy', 'rustfmt', 'rust-src'] as const;
export type RustComponent = (typeof RUST_COMPONENTS)[number];
/** An exact Rust release (`1.91.1`): no channel name, no date, no range. */
export const RUST_VERSION_RE = /^(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})$/;
/** A Debian package name (policy §5.6.1), at most 63 characters: never an option or a path. */
// AU fixes S-L5: the name ends in a letter or digit (a trailing `-`, `+` or `.` is no package name).
export const APT_PACKAGE_RE = /^[a-z0-9][a-z0-9+.-]{0,61}[a-z0-9]$/;
export const APT_PACKAGES_MAX = 64;
/**
 * Installed with any Rust toolchain: rustc links with the system `cc`, and most crates with native
 * parts find them with pkg-config. (The Ubuntu cloud image has neither.)
 */
export const RUST_IMPLIED_PACKAGES = ['build-essential', 'pkg-config'] as const;
/**
 * The Postgres majors `apps.<app>.toolchains.postgres` may name: those the VM's Ubuntu release
 * (24.04) ships in its signed archive. The apt package pins the major; the exact build is the
 * archive's current one (an exact apt version is removed from the archive by its next security
 * update), and `vm/toolchain.sh` records it in the VM's manifest.
 */
export const VM_POSTGRES_MAJORS = [16] as const;
/** The apt package that brings a Postgres major's server binaries (`vm/toolchain.sh` reads this name). */
export const postgresPackage = (major: number): string => `postgresql-${major}`;

export const AppToolchainsSchema = z
  .object({
    node: z
      .number()
      .int()
      .refine((n) => (VM_NODE_MAJORS as readonly number[]).includes(n), {
        message: `a Node major with a pinned checksum: ${VM_NODE_MAJORS.join(', ')}`,
      })
      .optional(),
    rust: z.string().regex(RUST_VERSION_RE).optional(),
    rustComponents: z.array(z.enum(RUST_COMPONENTS)).max(RUST_COMPONENTS.length).optional(),
    packages: z.array(z.string().regex(APT_PACKAGE_RE)).max(APT_PACKAGES_MAX).optional(),
    /** Issue #5: a Postgres major for the app's tests: the server binaries, no running server. */
    postgres: z
      .number()
      .int()
      .refine((n) => (VM_POSTGRES_MAJORS as readonly number[]).includes(n), {
        message: `a Postgres major the VM's Ubuntu ships: ${VM_POSTGRES_MAJORS.join(', ')}`,
      })
      .optional(),
  })
  .strict();
export type AppToolchains = z.infer<typeof AppToolchainsSchema>;

/** What one sync installs in the VM. */
export interface VmToolchainPlan {
  node: number;
  /** Null: no app declares Rust; nothing Rust is touched. */
  rust: string | null;
  rustComponents: RustComponent[];
  /**
   * Sorted, deduplicated; the Rust implied packages included when `rust` is set, and
   * `postgresql-<major>` when an app asks for `postgres` (the sync carries it as a package).
   */
  packages: string[];
}

export type VmToolchainPlanResult = { ok: true; plan: VmToolchainPlan } | { ok: false; problems: string[] };

/**
 * The VM's toolchains from every app's declaration. Two apps that want different Node majors or
 * Rust versions are refused, naming both; a component without `rust` is refused too.
 */
export function planVmToolchains(
  apps: readonly { name: string; toolchains?: AppToolchains | null | undefined }[],
): VmToolchainPlanResult {
  const problems: string[] = [];
  let node: { major: number; app: string } | null = null;
  let rust: { version: string; app: string } | null = null;
  let postgres: { major: number; app: string } | null = null;
  const components = new Set<RustComponent>();
  const packages = new Set<string>();
  for (const { name, toolchains } of [...apps].sort((a, b) => a.name.localeCompare(b.name))) {
    if (!toolchains) continue;
    const parsed = AppToolchainsSchema.safeParse(toolchains);
    if (!parsed.success) {
      problems.push(`apps.${name}.toolchains is not valid: ${parsed.error.issues[0]?.message ?? 'invalid'}`);
      continue;
    }
    const t = parsed.data;
    if (t.node !== undefined) {
      if (node && node.major !== t.node) {
        problems.push(
          `apps ${node.app} and ${name} want Node ${node.major} and ${t.node}: one VM holds one Node major`,
        );
      } else node = { major: t.node, app: name };
    }
    if (t.rust !== undefined) {
      if (rust && rust.version !== t.rust) {
        problems.push(
          `apps ${rust.app} and ${name} want Rust ${rust.version} and ${t.rust}: one VM holds one Rust version`,
        );
      } else rust = { version: t.rust, app: name };
    }
    if (t.postgres !== undefined) {
      if (postgres && postgres.major !== t.postgres) {
        problems.push(
          `apps ${postgres.app} and ${name} want Postgres ${postgres.major} and ${t.postgres}: one VM holds one Postgres major`,
        );
      } else postgres = { major: t.postgres, app: name };
    }
    if (t.rustComponents?.length && t.rust === undefined) {
      problems.push(`apps.${name}.toolchains.rustComponents needs apps.${name}.toolchains.rust`);
    }
    for (const c of t.rustComponents ?? []) components.add(c);
    for (const p of t.packages ?? []) packages.add(p);
  }
  if (problems.length > 0) return { ok: false, problems };
  if (rust) for (const p of RUST_IMPLIED_PACKAGES) packages.add(p);
  if (postgres) packages.add(postgresPackage(postgres.major));
  return {
    ok: true,
    plan: {
      node: node?.major ?? VM_DEFAULT_NODE_MAJOR,
      rust: rust?.version ?? null,
      rustComponents: RUST_COMPONENTS.filter((c) => components.has(c)),
      packages: [...packages].sort(),
    },
  };
}

/** True when some app declares toolchains (else the VM's default holds and status shows nothing new). */
export function anyToolchains(apps: readonly { toolchains?: AppToolchains | null | undefined }[]): boolean {
  return apps.some((a) => a.toolchains !== undefined && a.toolchains !== null);
}

/**
 * The `key=value` words `poc.sh toolchain-sync` takes (and writes to the VM's `toolchains.env`).
 * Every value matches `vm/toolchain.sh`'s own pattern; the script checks them again.
 */
export function toolchainSyncArgs(plan: VmToolchainPlan): string[] {
  return [
    `node=${plan.node}`,
    `rust=${plan.rust ?? ''}`,
    `rust_components=${plan.rustComponents.join(',')}`,
    `packages=${plan.packages.join(',')}`,
  ];
}

// ---- the pinned checksum table (`vm/toolchains.lock`) ----

export const TOOLCHAIN_LOCK_KINDS = ['node', 'rustup', 'pnpm'] as const;
export const TOOLCHAIN_LOCK_ARCHES = ['x86_64', 'aarch64'] as const;
export interface ToolchainLockEntry {
  kind: (typeof TOOLCHAIN_LOCK_KINDS)[number];
  version: string;
  arch: (typeof TOOLCHAIN_LOCK_ARCHES)[number];
  sha256: string;
}

/** One table line: `<kind> <x.y.z> <arch> <sha256>`, separated by spaces or tabs. */
export const TOOLCHAIN_LOCK_LINE_RE =
  /^(node|rustup|pnpm)[ \t]+((?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*))[ \t]+(x86_64|aarch64)[ \t]+([0-9a-f]{64})[ \t]*$/;

/**
 * Parses the table as `vm/toolchain.sh` does: blank and `#` lines are skipped; any other line must
 * match `TOOLCHAIN_LOCK_LINE_RE`; a kind, version and arch appear once; a Node major has one
 * version; rustup has one version; pnpm has one version.
 */
export function parseToolchainLock(text: string): { entries: ToolchainLockEntry[]; problems: string[] } {
  const entries: ToolchainLockEntry[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  text.split('\n').forEach((raw, i) => {
    const l = raw.replace(/\r$/, '');
    if (/^[ \t]*(#.*)?$/.test(l)) return;
    const m = TOOLCHAIN_LOCK_LINE_RE.exec(l);
    if (!m) {
      problems.push(`line ${i + 1}: not "<node|rustup|pnpm> <x.y.z> <x86_64|aarch64> <sha256>"`);
      return;
    }
    const e = {
      kind: m[1] as ToolchainLockEntry['kind'],
      version: m[2] as string,
      arch: m[3] as ToolchainLockEntry['arch'],
      sha256: m[4] as string,
    };
    const k = `${e.kind} ${e.version} ${e.arch}`;
    if (seen.has(k)) problems.push(`line ${i + 1}: ${k} is listed twice`);
    seen.add(k);
    entries.push(e);
  });
  const versionsOf = (kind: string, arch: string, major?: string) =>
    new Set(
      entries
        .filter((e) => e.kind === kind && e.arch === arch && (major === undefined || e.version.split('.')[0] === major))
        .map((e) => e.version),
    );
  for (const arch of TOOLCHAIN_LOCK_ARCHES) {
    for (const major of new Set(entries.filter((e) => e.kind === 'node').map((e) => e.version.split('.')[0]))) {
      if (versionsOf('node', arch, major).size > 1)
        problems.push(`node ${major} has more than one version for ${arch}`);
    }
    if (versionsOf('rustup', arch).size > 1) problems.push(`rustup has more than one version for ${arch}`);
    if (versionsOf('pnpm', arch).size > 1) problems.push(`pnpm has more than one version for ${arch}`);
  }
  return { entries, problems };
}

// ---- what `factory status` shows ----

/** What the VM holds, from its manifest: the versions, or null when none is recorded. */
export interface ToolchainsFound {
  node: string | null;
  rust: string | null;
}

/**
 * Reads the runner's `toolchains` answer: `node <x.y.z>` and `rust <x.y.z>` lines from the
 * manifest `vm/toolchain.sh` writes after checking each version it installed. Anything else is
 * ignored.
 */
export function parseToolchainProbe(stdout: string): ToolchainsFound {
  const v = '((?:0|[1-9][0-9]{0,3})\\.(?:0|[1-9][0-9]{0,3})\\.(?:0|[1-9][0-9]{0,3}))';
  const node = new RegExp(`^node ${v}$`, 'm').exec(stdout)?.[1] ?? null;
  const rust = new RegExp(`^rust ${v}$`, 'm').exec(stdout)?.[1] ?? null;
  return { node, rust };
}

const CheckRuleSchema = z.string().regex(/^[a-z0-9-]{1,64}$/);
/** `factory status`'s toolchain line: wanted (from the applied config) against found (in the VM). */
export const ToolchainsCheckSchema = z
  .object({
    status: z.enum(['ok', 'fail', 'unknown']),
    rule: CheckRuleSchema.optional(),
    wanted: z.object({ node: z.number().int(), rust: z.string().regex(RUST_VERSION_RE).nullable() }).strict(),
    found: z
      .object({
        node: z.string().max(32).nullable(),
        rust: z.string().max(32).nullable(),
      })
      .strict()
      .nullable(),
  })
  .strict();
export type ToolchainsCheck = z.infer<typeof ToolchainsCheckSchema>;

/** Wanted against found: `toolchain-missing` names a wanted one the VM lacks or holds at another version. */
export function toolchainsCheck(plan: VmToolchainPlan, found: ToolchainsFound | null, rule?: string): ToolchainsCheck {
  const wanted = { node: plan.node, rust: plan.rust };
  if (found === null) return { status: 'unknown', rule: rule ?? 'not-probed', wanted, found: null };
  const nodeOk = found.node !== null && found.node.split('.')[0] === String(plan.node);
  const rustOk = plan.rust === null || found.rust === plan.rust;
  return nodeOk && rustOk
    ? { status: 'ok', wanted, found }
    : { status: 'fail', rule: 'toolchain-missing', wanted, found };
}

/**
 * The optional `vmToolchains` action's answer (`OPTIONAL_ACTIONS`, `cli` door; served only on the
 * PoC VM). Its own action, not a field of `status` or `config`: a served schema does not grow
 * (inv-X-1). `apps` lists only the apps that declare toolchains; `check` is null when none does.
 */
export const VmToolchainsViewSchema = z
  .object({
    appliedCommit: ShaSchema.nullable(),
    apps: z.array(z.object({ name: AppNameSchema, toolchains: AppToolchainsSchema }).strict()),
    check: ToolchainsCheckSchema.nullable(),
  })
  .strict();
export type VmToolchainsView = z.infer<typeof VmToolchainsViewSchema>;

// ---- decision 93: one Lima VM per slot ----
/**
 * A slot VM's seat login as `factory status` shows it: `broken` when that slot's last step failed
 * on the login (the owner signs in there again), `ok` after a step there succeeded, `unknown` before.
 */
export const SLOT_LOGIN_STATES = ['ok', 'broken', 'unknown'] as const;
export type SlotLoginState = (typeof SLOT_LOGIN_STATES)[number];
// ---- end decision 93 ----
