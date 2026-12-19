// Every value of a `.factory/` tree (or a pack repo) as explain rows, from the code the service
// applies: the policies through `combine` (attributed in attribute.ts), `packs.allow` and the lock
// through `resolvePacks`, the lanes through `laneKind`, the ceilings' fallbacks as effective.ts
// sets them. The tree has passed parse and schema; later layers may still refuse it (validate.ts),
// and this reads it anyway, so the four spec examples explain under the full spec.
import { type PolicySpec, type Repo, tieredSkillRefs } from '@asf/api';
// AU-8: skills per app and step.
import { appSkillRowsOf } from '../app-skills.js';
import { BUILT_IN_POLICY } from '../combine/table.js';
import { autopilotOf, policiesInForce, policySpecOf, toCombined } from '../combine.js';
import { CORE_PACK_ALIAS } from '../core-pack.js';
import type { Agent } from '../generated/agent.js';
import type { Factory, Lane, Runner } from '../generated/factory.js';
import type { FactoryLock } from '../generated/lock.js';
import type { Pack } from '../generated/pack.js';
import type { Policy } from '../generated/policy.js';
import type { ModelMapV07 } from '../model-route.js';
import type { PackResolution } from '../resolve/packs.js';
import { resolvePacks } from '../resolve/packs.js';
import { effectiveSandbox } from '../sandbox.js';
import { laneKind, parseGitHubUrl, V01_AGENT, V01_INTAKE, V08_NEXT_RUNNER } from '../subset-table.js';
import type { ManifestFile, Tree } from '../tree.js';
import type { AttributedPolicy, PolicySource } from './attribute.js';
import { attributePolicy } from './attribute.js';
import type { CeilingKey, Fallback } from './policy-rows.js';
import { addPolicyRows, boundOf } from './policy-rows.js';
import type { ExplainOrigin } from './rows.js';
import { fileOrigin, RowList } from './rows.js';

export interface BuildOptions {
  /** Resolves `repo: .`; absent, such an app's repo reads `.`. */
  readonly controlRepo?: Repo;
  /** The listed core pack policies, when the caller has them (they combine as `pack`). */
  readonly packPolicies: readonly PolicySpec[];
}

function localSource(f: ManifestFile): PolicySource {
  return { spec: policySpecOf(f.parsed.value as Policy), origin: (docPath) => fileOrigin(f, docPath) };
}

// ---- AU-16 ----
/**
 * A local policy in force with its autopilot preset expanded: a value the preset set has the
 * `autopilot` line as its origin, so explain shows the expansion; everything else is as written.
 */
function autopilotSource(tree: Tree, f: ManifestFile): PolicySource {
  const x = autopilotOf(tree, f);
  if (x.expanded.length === 0) return localSource(f);
  const set = x.expanded.map((p) => p.split('.'));
  const byPreset = (docPath: readonly (string | number)[]): boolean =>
    set.some((segs) => segs.every((seg, i) => docPath[i + 1] === seg));
  return {
    spec: x.spec,
    origin: (docPath) => fileOrigin(f, byPreset(docPath) ? ['spec', 'autopilot'] : docPath),
  };
}

/** `policy.autopilot.expanded` and `.missing`: what the preset set and what it still needs. */
function addAutopilotRows(rows: RowList, tree: Tree, inForce: readonly ManifestFile[]): void {
  for (const f of inForce) {
    const x = autopilotOf(tree, f);
    if ((f.parsed.value as Policy).spec.autopilot !== true) continue;
    const at = fileOrigin(f, ['spec', 'autopilot']);
    rows.add('policy.autopilot.expanded', x.expanded, at);
    rows.add('policy.autopilot.explicit', x.explicit, at);
    rows.add('policy.autopilot.missing', x.missing, at);
  }
}
// ---- end AU-16 ----

/** An app's repo as one value: `owner/name`, `.` while the control repo is unknown, or the URL. */
export function repoText(value: string, controlRepo?: Repo): string {
  if (value === '.') return controlRepo ? `${controlRepo.owner}/${controlRepo.name}` : '.';
  const gh = parseGitHubUrl(value);
  return gh ? `${gh.owner}/${gh.name}` : value;
}

function addRunnerRows(
  rows: RowList,
  prefix: string,
  f: ManifestFile,
  name: string,
  runner: Runner,
  policy: PolicySpec,
): void {
  const at = (...rest: string[]) => fileOrigin(f, ['spec', 'runners', name, ...rest]);
  rows.add(`${prefix}.harness.type`, runner.harness.type, at('harness', 'type'));
  rows.add(`${prefix}.harness.version`, runner.harness.version, at('harness', 'version'));
  rows.add(`${prefix}.model`, runner.model, at('model'), boundOf(policy, 'models'));
  const limits = runner.limits ?? {};
  rows.add(`${prefix}.maxTurns`, limits.maxTurns, at('limits', 'maxTurns'), boundOf(policy, 'maxTurns'));
  // v0.7: `EffectiveRunner.limits.maxBudgetUsd` (the api nests it under `limits`).
  rows.add(
    `${prefix}.limits.maxBudgetUsd`,
    limits.maxBudgetUsd,
    at('limits', 'maxBudgetUsd'),
    boundOf(policy, 'maxBudgetUsd'),
  );
  rows.add(
    `${prefix}.timeoutMinutes`,
    limits.timeoutMinutes,
    at('limits', 'timeoutMinutes'),
    boundOf(policy, 'timeoutMinutes'),
  );
  const sandbox = runner.sandbox ?? {};
  rows.add(`${prefix}.isolation`, sandbox.isolation, at('sandbox', 'isolation'), boundOf(policy, 'isolation'));
  rows.add(`${prefix}.egress`, sandbox.egress, at('sandbox', 'egress'), boundOf(policy, 'egress'));
  rows.add(`${prefix}.allowHosts`, sandbox.allowHosts, at('sandbox', 'allowHosts'), boundOf(policy, 'allowHosts'));
}

/**
 * v0.6: `EffectiveConfig.lane.sandbox`, the default runner's block narrowed to the ceilings. A
 * value the runner states is from its line; a default the ceiling narrowed is from the ceiling;
 * any other default is built in.
 */
function addLaneSandboxRows(rows: RowList, f: ManifestFile, runner: Runner, attributed: AttributedPolicy): void {
  const policy = attributed.spec;
  const stated = runner.sandbox ?? {};
  const eff = effectiveSandbox(runner.sandbox, toCombined(policy).ceilings);
  const at = (k: string) => fileOrigin(f, ['spec', 'runners', 'default', 'sandbox', k]);
  const origin = (k: 'isolation' | 'egress', value: string): ExplainOrigin => {
    if (stated[k] === value) return at(k);
    if (policy.ceilings?.[k] === value) return attributed.origin(['ceilings', k]) ?? 'built-in';
    return 'built-in';
  };
  rows.add('lane.sandbox.isolation', eff.isolation, origin('isolation', eff.isolation), boundOf(policy, 'isolation'));
  rows.add('lane.sandbox.egress', eff.egress, origin('egress', eff.egress), boundOf(policy, 'egress'));
  rows.add(
    'lane.sandbox.allowHosts',
    eff.allowHosts,
    stated.allowHosts !== undefined ? at('allowHosts') : 'built-in',
    boundOf(policy, 'allowHosts'),
  );
}

function addLaneRows(rows: RowList, f: ManifestFile, name: string, lane: Lane, policy: PolicySpec): void {
  const at = (...rest: string[]) => fileOrigin(f, ['spec', 'lanes', name, ...rest]);
  const prefix = `lanes.${name}`;
  rows.add(`${prefix}.triggers`, lane.triggers, at('triggers'));
  rows.add(`${prefix}.agent`, lane.agent, at('agent'));
  rows.add(`${prefix}.intake`, lane.intake, at('intake'));
  rows.add(`${prefix}.maxOpenPRs`, lane.maxOpenPRs, at('maxOpenPRs'), boundOf(policy, 'maxOpenPRs'));
}

function addAgentRows(rows: RowList, f: ManifestFile, policy: PolicySpec | null): void {
  const agent = f.parsed.value as Agent;
  const prefix = `agent/${agent.metadata.name}`;
  const at = (k: string) => fileOrigin(f, ['spec', k]);
  const s = agent.spec;
  rows.add(`${prefix}.extends`, s.extends, at('extends'));
  rows.add(`${prefix}.description`, s.description, at('description'));
  // An agent that names no runner runs on `default` (spec: Agent.runner).
  rows.add(`${prefix}.runner`, s.runner ?? 'default', s.runner === undefined ? 'built-in' : at('runner'));
  rows.add(`${prefix}.skills`, s.skills, at('skills'));
  rows.add(`${prefix}.tools`, s.tools, at('tools'), policy ? boundOf(policy, 'tools') : undefined);
}

/** The request lane and the session lane, as effective.ts finds them (the first of each kind). */
function lanesOf(factory: Factory): { request?: [string, Lane]; session?: [string, Lane] } {
  const lanes = Object.entries(factory.spec.lanes);
  return {
    request: lanes.find(([, l]) => laneKind(l) === 'request'),
    session: lanes.find(([, l]) => laneKind(l) === 'session'),
  };
}

/** The values effective.ts gives a ceiling no policy sets: the setting it would bound. */
function ceilingFallbacks(f: ManifestFile, factory: Factory): Partial<Record<CeilingKey, Fallback>> {
  const out: Partial<Record<CeilingKey, Fallback>> = {};
  const runner = factory.spec.runners.default;
  // v0.8: the fallback covers the candidate runner too (effective.ts); default's line on a tie.
  const next = factory.spec.runners[V08_NEXT_RUNNER];
  const at = (...rest: (string | number)[]) => fileOrigin(f, ['spec', ...rest]);
  const limit = (k: 'maxTurns' | 'timeoutMinutes') => {
    const v = runner.limits?.[k];
    if (v === undefined) return;
    const n = next?.limits?.[k];
    out[k] =
      n !== undefined && n > v
        ? { value: n, origin: at('runners', V08_NEXT_RUNNER, 'limits', k) }
        : { value: v, origin: at('runners', 'default', 'limits', k) };
  };
  limit('maxTurns');
  limit('timeoutMinutes');
  const models = [...new Set([runner.model, ...(next ? [next.model] : [])])];
  out.models = { value: models, origin: at('runners', models.length > 1 ? V08_NEXT_RUNNER : 'default', 'model') };
  // v0.5: no policy sets ceilings.tools: no tool at all (effective.ts), from no line.
  out.tools = { value: null, origin: 'built-in' };
  // v0.6: no policy sets ceilings.allowHosts: no host (sandbox.ts).
  out.allowHosts = { value: [], origin: 'built-in' };
  const { request, session } = lanesOf(factory);
  const laneMax = request?.[1].maxOpenPRs;
  if (request && laneMax !== undefined) {
    const sessionMax = session?.[1].maxOpenPRs ?? 0;
    // With no ceiling set, the larger lane number (effective.ts); the request lane on a tie.
    out.maxOpenPRs =
      session && sessionMax > laneMax
        ? { value: sessionMax, origin: at('lanes', session[0], 'maxOpenPRs') }
        : { value: laneMax, origin: at('lanes', request[0], 'maxOpenPRs') };
  }
  return out;
}

function addFactoryRows(
  rows: RowList,
  tree: Tree,
  f: ManifestFile,
  attributed: AttributedPolicy,
  resolved: PackResolution,
  o: BuildOptions,
): void {
  const policy = attributed.spec;
  const factory = f.parsed.value as Factory;
  const spec = factory.spec;
  const at = (...rest: (string | number)[]) => fileOrigin(f, ['spec', ...rest]);
  rows.add('name', factory.metadata.name, fileOrigin(f, ['metadata', 'name']));

  // The runner the service runs (`EffectiveConfig.runner`), then every runner as written.
  addRunnerRows(rows, 'runner', f, 'default', spec.runners.default, policy);
  // v0.8: the candidate runner (`nextRunner`), when declared.
  const next = spec.runners[V08_NEXT_RUNNER];
  if (next) addRunnerRows(rows, 'nextRunner', f, V08_NEXT_RUNNER, next, policy);
  for (const [name, runner] of Object.entries(spec.runners))
    addRunnerRows(rows, `runners.${name}`, f, name, runner, policy);

  // The request lane (`EffectiveConfig.lane`) and the session lane (`attended`), then every lane.
  const { request, session } = lanesOf(factory);
  if (request) {
    const [name, lane] = request;
    rows.add('lane.name', name, at('lanes', name));
    rows.add('lane.triggers', lane.triggers, at('lanes', name, 'triggers'));
    rows.add('lane.agent', lane.agent ?? V01_AGENT, lane.agent ? at('lanes', name, 'agent') : 'built-in');
    rows.add('lane.intake', lane.intake ?? V01_INTAKE, lane.intake ? at('lanes', name, 'intake') : 'built-in');
    rows.add('lane.maxOpenPRs', lane.maxOpenPRs, at('lanes', name, 'maxOpenPRs'), boundOf(policy, 'maxOpenPRs'));
    addLaneSandboxRows(rows, f, spec.runners.default, attributed);
  }
  if (session?.[1].maxOpenPRs !== undefined) {
    const [name, lane] = session;
    rows.add('attended.maxOpenPRs', lane.maxOpenPRs, at('lanes', name, 'maxOpenPRs'), boundOf(policy, 'maxOpenPRs'));
  } else {
    // No session lane, or none with maxOpenPRs: no review slot (fail closed).
    rows.add('attended', null, session ? at('lanes', session[0]) : 'built-in');
  }
  for (const [name, lane] of Object.entries(spec.lanes)) addLaneRows(rows, f, name, lane, policy);

  // Issue 14: the factory-wide skill tier as written (`EffectiveConfig.skills`; none when empty).
  if (spec.skills?.length) rows.add('skills', spec.skills, at('skills'));
  for (const [name, app] of Object.entries(spec.apps ?? {})) {
    rows.add(`apps.${name}.repo`, repoText(app.repo, o.controlRepo), at('apps', name, 'repo'));
    // `EffectiveConfig.apps.<name>.triggers`: the policy's gate, copied per app.
    const gate = policy.apps?.[name];
    if (gate) {
      const origin = gate.triggers ? attributed.origin(['apps', name, 'triggers']) : attributed.origin(['apps', name]);
      rows.add(`apps.${name}.triggers`, gate.triggers ?? ['request'], origin);
    }
    rows.add(`apps.${name}.path`, app.path, at('apps', name, 'path'));
    rows.add(`apps.${name}.environment`, app.environment, at('apps', name, 'environment'));
    rows.add(`apps.${name}.display.color`, app.display?.color, at('apps', name, 'display', 'color'));
    rows.add(`apps.${name}.display.name`, app.display?.name, at('apps', name, 'display', 'name'));
    rows.add(`apps.${name}.related`, app.related, at('apps', name, 'related'));
    // AU-8 (issue 14): the effective skills of each step kind (`appSkillRefsFor`), spec.skills first;
    // the origin is the app's own list, or spec.skills when it has none.
    const skillsAt = app.skills?.length ? at('apps', name, 'skills') : at('skills');
    for (const [step, refs] of appSkillRowsOf(tieredSkillRefs(spec.skills, app.skills))) {
      rows.add(`apps.${name}.skills.${step}`, refs, skillsAt);
    }
  }

  rows.add('policies', spec.policies, at('policies'));
  for (const [alias, src] of Object.entries(spec.packs ?? {})) {
    rows.add(`packs.${alias}.git`, src.git, at('packs', alias, 'git'));
    rows.add(`packs.${alias}.ref`, src.ref, at('packs', alias, 'ref'));
    // AU-11: a pack pinned from a folder of its repo; absent (the repo root), no row.
    rows.add(`packs.${alias}.path`, src.path, at('packs', alias, 'path'));
  }
  addPackRows(rows, tree, f, resolved);
}

/** A locked pack's values; `path` (AU-11) only when the lock states it (`RowList` skips an absent value). */
const LOCKED_KEYS = ['git', 'ref', 'commit', 'contentHash', 'path'] as const;

/** `EffectiveConfig.pack` (the locked core entry, from the lock) and every lock entry as written. */
function addPackRows(rows: RowList, tree: Tree, f: ManifestFile, resolved: PackResolution): void {
  const lock = tree.lock;
  if (resolved.pack && lock) {
    const at = (...rest: string[]) => fileOrigin(lock, ['packs', CORE_PACK_ALIAS, ...rest]);
    rows.add('pack.alias', resolved.pack.alias, at());
    for (const k of LOCKED_KEYS) rows.add(`pack.${k}`, resolved.pack[k], at(k));
    // `EffectiveConfig.addOnPacks` (v0.8 VS-6, v1.x NPR, AU-19): each add-on that resolved, from its
    // lock lines.
    for (const entry of [resolved.security, resolved.newProduct, resolved.visual]) {
      if (!entry) continue;
      const add = (...rest: string[]) => fileOrigin(lock, ['packs', entry.alias, ...rest]);
      rows.add(`addOnPacks.${entry.alias}.alias`, entry.alias, add());
      for (const k of LOCKED_KEYS) rows.add(`addOnPacks.${entry.alias}.${k}`, entry[k], add(k));
    }
  } else {
    // No lock (or one that disagrees): no pack, and every run fails start check `lock`.
    const declared = (f.parsed.value as Factory).spec.packs?.[CORE_PACK_ALIAS];
    rows.add('pack', null, declared ? fileOrigin(f, ['spec', 'packs', CORE_PACK_ALIAS]) : 'built-in');
  }
  if (!lock) return;
  const doc = lock.parsed.value as FactoryLock;
  rows.add('lock.lockVersion', doc.lockVersion, fileOrigin(lock, ['lockVersion']));
  for (const [alias, entry] of Object.entries(doc.packs)) {
    for (const k of LOCKED_KEYS) {
      rows.add(`lock.${alias}.${k}`, entry[k], fileOrigin(lock, ['packs', alias, k]));
    }
  }
}

function addModelRows(rows: RowList, m: ManifestFile): void {
  const map = m.parsed.value as ModelMapV07;
  rows.add('models.provider', map.provider, fileOrigin(m, ['provider']));
  rows.add('models.plan', map.plan, fileOrigin(m, ['plan']));
  for (const [tier, id] of Object.entries(map.tiers))
    rows.add(`models.tiers.${tier}`, id, fileOrigin(m, ['tiers', tier]));
  // v0.7: as written (the effective map leaves both out with plan: seat).
  for (const [id, row] of Object.entries(map.prices ?? {})) {
    for (const [k, v] of Object.entries(row)) rows.add(`models.prices.${id}.${k}`, v, fileOrigin(m, ['prices', id, k]));
  }
  rows.add('models.monthlyBudgetUsd', map.monthlyBudgetUsd, fileOrigin(m, ['monthlyBudgetUsd']));
}

function factoryTreeRows(tree: Tree, o: BuildOptions): RowList {
  const rows = new RowList();
  const inForce = policiesInForce(tree);
  // AU-16: the autopilot preset expanded, with its own origin.
  const attributed = attributePolicy(
    BUILT_IN_POLICY,
    inForce.map((f) => autopilotSource(tree, f)),
    o.packPolicies,
  );
  const f = tree.factory;
  const resolved = resolvePacks(tree, o.packPolicies);
  const one = inForce.length === 1 ? (inForce[0] as ManifestFile) : null;
  const name: { value: string; origin: ExplainOrigin } | null = one
    ? { value: (one.parsed.value as Policy).metadata.name, origin: fileOrigin(one, ['metadata', 'name']) }
    : null;
  if (f) addFactoryRows(rows, tree, f, attributed, resolved, o);
  const fallbacks = f ? ceilingFallbacks(f, f.parsed.value as Factory) : {};
  addPolicyRows(rows, attributed, {
    prefix: 'policy',
    effective: {
      fallbacks,
      name,
      packsAllow: resolved.allow,
    },
  });
  // AU-16
  addAutopilotRows(rows, tree, inForce);
  if (tree.models) addModelRows(rows, tree.models);
  for (const a of tree.agents.values()) addAgentRows(rows, a, attributed.spec);
  return rows;
}

function packTreeRows(tree: Tree): RowList {
  const rows = new RowList();
  const pack = tree.pack;
  if (pack) {
    const doc = pack.parsed.value as Pack;
    rows.add('name', doc.metadata.name, fileOrigin(pack, ['metadata', 'name']));
    rows.add('description', doc.spec.description, fileOrigin(pack, ['spec', 'description']));
    rows.add('requires.api', doc.spec.requires.api, fileOrigin(pack, ['spec', 'requires', 'api']));
  }
  for (const a of tree.agents.values()) addAgentRows(rows, a, null);
  // A pack's policies apply only where a factory lists them: each is explained on its own.
  for (const [name, p] of tree.policies) {
    addPolicyRows(rows, attributePolicy({}, [localSource(p)], []), { prefix: `policy/${name}` });
  }
  return rows;
}

/** Every row of a tree that passed parse and schema. */
export function buildRows(tree: Tree, o: BuildOptions): RowList {
  return tree.mode === 'pack' ? packTreeRows(tree) : factoryTreeRows(tree, o);
}
