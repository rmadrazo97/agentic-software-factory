// Readiness levels 1 to 4 and the triggers they allow (onboarding §4; plan-v0.8 3.5; inv-77).
// The service scores nothing at run time: onboarding computes a level from fixed checks once,
// proposes `Policy.apps.<name>.triggers` for it, and a person merging that Policy is the gate.
// At run time only the merged list counts (`triggerAllowed`). Pure.
import { isDeepStrictEqual } from 'node:util';
import {
  type EffectiveConfig,
  type HooksConfig,
  LEVEL_CHECKS,
  LEVEL_TRIGGERS,
  type LevelCheck,
  type OnboardLevelV08,
  type OnboardTrigger,
  REFUSED_APP_TRIGGERS,
  type SmokeResult,
} from '@asf/api';
import { parse } from 'yaml';

/** What the sandbox step reported (levels 1 and 2 are the pack's fixed scripts; a claim). */
export interface SandboxFacts {
  /** `OnboardReport.level`: 1 or 2. */
  reportLevel: 1 | 2;
  build: boolean;
  failing: number;
  /** `OnboardReport.smoke`; null or absent reads as not booted. */
  smoke: SmokeResult | null;
}

/** The service's own secret scans (`secrets.ts`, `history-secrets.ts`). */
export interface SecretFacts {
  /** The tree at the run's start commit holds no finding. */
  treeClean: boolean;
  /** History: clean, or its findings acknowledged by the accepted estimate (fingerprint equal). */
  history: 'clean' | 'acknowledged' | 'unacknowledged';
}

/**
 * Facts the service read itself from its mirror and the forge (`repo-facts.ts`). `null` is "could
 * not tell", which fails the check (fail closed).
 */
export interface RepoFacts {
  ciOnEveryPr: boolean | null;
  codeowners: boolean | null;
  ciCredentialCheck: boolean | null;
  requiredContractCheck: boolean | null;
  /**
   * v0.8 3.7 (request ahead-v08-kit 5): the repo runs a licence check of its own (a workflow or a
   * required check). No level depends on it: false makes onboarding propose the kit's
   * `licence-check` for `mergeTiers.*.require`. Absent or null: could not tell.
   */
  licenceCheck?: boolean | null;
}

export interface LevelInput {
  sandbox: SandboxFacts;
  secrets: SecretFacts;
  repo: RepoFacts;
  /** `dataBoundaries.deny` entries in the applied Policy. */
  denyCount: number;
}

export type Assessment =
  /** Level 1 needs the secret scans clean or acknowledged: below it there is no level, no pull request. */
  { ok: false; failed: ['secret-scan'] } | { ok: true; level: OnboardLevelV08; failed: LevelCheck[] };

/**
 * The level (onboarding §4) from fixed checks only. Every check that failed is listed (those of
 * higher levels too, so the report names what the next level needs), in `LEVEL_CHECKS` order.
 * The level is the highest whose checks all passed; never above the sandbox's reported level 2
 * part, so a fooled agent cannot raise level 3 or 4 by itself, and the service's facts cannot
 * raise a sandbox level 1.
 */
export function assessLevel(i: LevelInput): Assessment {
  if (!i.secrets.treeClean || i.secrets.history === 'unacknowledged') return { ok: false, failed: ['secret-scan'] };
  const failed = new Set<LevelCheck>();
  const s = i.sandbox;
  if (s.reportLevel !== 2 || !s.build) failed.add('sandbox');
  // Onboarding §3: an app that cannot build without its denied paths stays at level 1.
  if (i.denyCount > 0 && !s.build) failed.add('deny-build');
  const level3: [LevelCheck, boolean][] = [
    ['no-failing-tests', s.failing === 0],
    ['smoke-boot', s.smoke === 'passed'],
    ['ci-on-every-pr', i.repo.ciOnEveryPr === true],
    ['codeowners', i.repo.codeowners === true],
    ['ci-credential-check', i.repo.ciCredentialCheck === true],
  ];
  for (const [check, passed] of level3) if (!passed) failed.add(check);
  if (i.repo.requiredContractCheck !== true) failed.add('required-contract-check');

  const l2 = !failed.has('sandbox') && !failed.has('deny-build');
  const l3 = l2 && level3.every(([c]) => !failed.has(c));
  const l4 = l3 && !failed.has('required-contract-check');
  const level: OnboardLevelV08 = l4 ? 4 : l3 ? 3 : l2 ? 2 : 1;
  return { ok: true, level, failed: LEVEL_CHECKS.filter((c) => failed.has(c)) };
}

/** The triggers onboarding proposes for a level (onboarding §4; `session` is always allowed). */
export function proposedTriggers(level: OnboardLevelV08): OnboardTrigger[] {
  return [...LEVEL_TRIGGERS[level]];
}

/**
 * The triggers a person merged for `app`: `EffectiveConfig.apps.<app>.triggers`, else
 * `policy.apps.<app>.triggers`; null when neither lists the app (it then allows nothing).
 */
export function appTriggers(config: Pick<EffectiveConfig, 'apps' | 'policy'>, app: string): readonly string[] | null {
  const own = Object.hasOwn(config.apps, app) ? config.apps[app]?.triggers : undefined;
  if (own !== undefined) return own;
  const entry = Object.hasOwn(config.policy.apps, app) ? config.policy.apps[app] : undefined;
  return entry?.triggers ?? null;
}

/**
 * inv-77, first clause: an app starts only the triggers a person merged. `session` is always
 * allowed (onboarding §4, level 1); a trigger v0.8 refuses (`backlog`, `schedule`) never starts,
 * even when a Policy lists it; an app with no entry starts nothing else.
 *
 * v0.8 agentic defence (inv-92): `alert` needs both switches merged: `alert` in the app's triggers
 * and a `DeployConfig.hooks` source of kind `alert` naming the app (`hooks`). Without `hooks` it is
 * refused (fail closed), whatever the Policy lists.
 */
export function triggerAllowed(
  config: Pick<EffectiveConfig, 'apps' | 'policy'>,
  app: string,
  trigger: string,
  hooks?: Pick<HooksConfig, 'sources'> | null,
): boolean {
  if (trigger === 'session') return true;
  if ((REFUSED_APP_TRIGGERS as readonly string[]).includes(trigger)) return false;
  const merged = appTriggers(config, app);
  if (!(merged?.includes(trigger) ?? false)) return false;
  if (trigger === 'alert') return (hooks?.sources ?? []).some((s) => s.kind === 'alert' && s.app === app);
  return true;
}

/**
 * Defence in depth over `renderOnboarding`: the rendered local Policy gives `app` exactly the
 * triggers of `level` and leaves every other app's entry as the protected head had it, and the
 * protected head did not list `app` yet. Unparsable YAML is refused.
 */
export function triggersKept(base: Buffer | string, rendered: string, app: string, level: OnboardLevelV08): boolean {
  const apps = (text: string): Record<string, unknown> | null => {
    try {
      const doc: unknown = parse(text);
      const spec = isRecord(doc) ? doc.spec : undefined;
      const a = isRecord(spec) ? spec.apps : undefined;
      return a === undefined || a === null ? {} : isRecord(a) ? a : null;
    } catch {
      return null;
    }
  };
  const before = apps(base.toString());
  const after = apps(rendered);
  if (before === null || after === null || Object.hasOwn(before, app)) return false;
  const others = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== app));
  if (!isDeepStrictEqual(others(before), others(after))) return false;
  const entry = after[app];
  const triggers = isRecord(entry) ? entry.triggers : undefined;
  if (!Array.isArray(triggers) || !triggers.every((t) => typeof t === 'string')) return false;
  const want = LEVEL_TRIGGERS[level];
  return triggers.length === new Set(triggers).size && sameSet(triggers as string[], want);
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x) => b.includes(x));
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
