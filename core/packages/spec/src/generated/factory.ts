/* Generated from schemas/asf.dev/v1alpha1/factory.schema.json by json-schema-to-typescript (pnpm --filter @asf/spec generate). Do not edit. */

/**
 * A name: a DNS label (a-z, 0-9, -), at most 63 characters.
 */
export type DnsLabel = string;
export type HttpsUrl = string;
/**
 * [<pack-alias>:]<name>. A bare name is local.
 */
export type Ref = string;
/**
 * A capability tier, mapped to a model ID per deployment (.factory/models.yaml).
 */
export type Tier = string;
export type Hostname = string;
export type Trigger =
  "backlog" | "schedule" | "request" | "alert" | "ci-failure" | "dependency-update" | "security-update" | "session";
/**
 * Other apps of this factory that share context with this one for planning. Each names a listed app, never the app itself, once. Two-way: listing it on one side is enough, and readers treat the pair as related both ways.
 */
export type AppRelated = DnsLabel[];

/**
 * kind: Factory, .factory/factory.yaml (exactly one per factory). Spec: docs/factory-as-code/README.md#factory.
 */
export interface Factory {
  apiVersion: "asf.dev/v1alpha1";
  kind: "Factory";
  metadata: Metadata;
  spec: FactorySpec;
}
export interface Metadata {
  name: DnsLabel;
}
export interface FactorySpec {
  /**
   * Pack alias -> source. The alias must equal the pack's metadata.name.
   */
  packs?: {
    [k: string]: PackSource;
  };
  /**
   * Policy refs in force. Every local policy file must be listed.
   */
  policies?: Ref[];
  /**
   * How agents run. 'default' is required.
   */
  runners: {
    default: Runner;
    [k: string]: Runner;
  };
  /**
   * Who starts work. At least one.
   */
  lanes: {
    [k: string]: Lane;
  };
  /**
   * Applications the factory works on. Omitted: the repo holding .factory/ is the only app.
   */
  apps?: {
    [k: string]: App;
  };
  /**
   * Skill refs every app gets (an app's own apps.<name>.skills adds to them; a ref in both is loaded once): a bare name is .factory/skills/<name>/SKILL.md, core:<name> a skill of the pinned core pack, <pack>:<name> a skill of a pinned add-on pack. Their text reaches each app's spec, build, fix, verify and review steps.
   */
  skills?: Ref[];
  chat?: Chat;
}
export interface PackSource {
  git: HttpsUrl;
  /**
   * A tag vX.Y.Z or a full commit SHA. No branches.
   */
  ref: string;
  /**
   * AU-11: the pack's folder inside the repository at ref (e.g. packs/core in the factory repo). Absent: the repository root. No '.' or '..' segment; the lock hashes that subtree only.
   */
  path?: string;
}
export interface Runner {
  harness: Harness;
  model: Tier;
  sandbox?: Sandbox;
  limits?: Limits;
}
export interface Harness {
  /**
   * A name: a DNS label (a-z, 0-9, -), at most 63 characters.
   */
  type: string;
  /**
   * An exact version: no range operators.
   */
  version: string;
}
/**
 * Defaults: isolation vm, egress package-mirrors.
 */
export interface Sandbox {
  isolation?: "vm" | "gvisor" | "container";
  egress?: "none" | "package-mirrors" | "open";
  allowHosts?: Hostname[];
}
export interface Limits {
  maxTurns?: number;
  maxBudgetUsd?: number;
  /**
   * Wall-clock time summed over the run's sandboxes.
   */
  timeoutMinutes?: number;
}
export interface Lane {
  /**
   * @minItems 1
   */
  triggers: [Trigger, ...Trigger[]];
  /**
   * [<pack-alias>:]<name>. A bare name is local.
   */
  agent?: string;
  /**
   * [<pack-alias>:]<name>. A bare name is local.
   */
  intake?: string;
  /**
   * Review budget.
   */
  maxOpenPRs?: number;
}
export interface App {
  /**
   * HTTPS git URL, or '.' for the repo holding .factory/.
   */
  repo: "." | HttpsUrl;
  /**
   * Subfolder in a monorepo. Default: the repo root.
   */
  path?: string;
  /**
   * Path to the app's devcontainer.json, relative to the app root.
   */
  environment?: string;
  /**
   * AU-12: at most this many runs of the app at once (running or waiting); another waits in the queue. Absent: no limit of the app's own.
   */
  maxParallelRuns?: number;
  /**
   * Skill refs attached to this app, after the factory-wide spec.skills: a bare name is .factory/skills/<name>/SKILL.md, core:<name> a skill of the pinned core pack, <pack>:<name> a skill of a pinned add-on pack. Their text reaches this app's spec, build, fix, verify and review steps only.
   */
  skills?: Ref[];
  /**
   * AU-2: the app's own tracker. issues: the app repo's GitHub issues with the deployment's tracker label are polled, and requests for the app are filed there. Omitted: the control tracker only.
   */
  tracker?: "issues";
  toolchains?: Toolchains;
  display?: AppDisplay;
  related?: AppRelated;
}
/**
 * What the app needs in the local VM. Omitted: the VM's default (Node 24 LTS with corepack). `factory vm toolchain sync` installs it, every download checked against vm/toolchains.lock.
 */
export interface Toolchains {
  /**
   * The Node major (22 or 24): the pinned release of that major.
   */
  node?: 22 | 24;
  /**
   * An exact Rust release, e.g. 1.91.1: installed with rustup --profile minimal.
   */
  rust?: string;
  /**
   * Extra rustup components. Needs rust.
   */
  rustComponents?: ("clippy" | "rustfmt" | "rust-src")[];
  /**
   * Ubuntu packages (apt), by plain name: e.g. libgtk-3-dev, libxkbcommon-dev.
   *
   * @maxItems 64
   */
  packages?: string[];
  /**
   * A Postgres major for the app's tests (16, the one Ubuntu 24.04 ships): the server binaries only. No server runs in the VM; a step starts its own on a unix socket in a private folder (no TCP), e.g. scripts/dev-pg.sh run -- <tests>.
   */
  postgres?: 16;
}
/**
 * How people see the app in the doors (the console, the CLI). Text for people: it decides nothing.
 */
export interface AppDisplay {
  /**
   * The app's colour in the console. Absent: the console picks one.
   */
  color?: "blue" | "green" | "orange" | "violet" | "rose" | "slate" | "amber" | "teal";
  /**
   * The app's name for people in the doors ("Get Rusty" for getrusty): trimmed, 1 to 60 characters, no control character. Text for people: it decides nothing. Served folded (NFKC, invisible characters removed) and masked, so "™" becomes "TM" and a phone number "[phone]"; a name the mask puts out of shape is not served. Absent: the doors show the app's id.
   */
  name?: string;
}
/**
 * The team chat door's settings the factory chooses (read only while the deployment turns the door on). Omitted: history false.
 */
export interface Chat {
  /**
   * false (default): the bot works only through /factory in DMs and asks for the minimal Slack scopes. true: the install asks for the channel history scopes and the bot may read the channels it is in.
   */
  history?: boolean;
}
