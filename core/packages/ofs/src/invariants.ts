// O4 OFS invariants (plan-ofs §6.8): the cross-file rules the schemas cannot express. Every check reads
// its input defensively (the schema layer runs first, but nothing here trusts a shape it did not test).
// Scorer and benchmark invariants are deferred in R1 (README, "Known gaps"); only their runner
// references and model/harness exclusivity are checked here.
import { type Diagnostic, diag, quote } from './diagnostics.js';
import type { DocPath, OfsDoc, OfsTree } from './parse.js';

type Rec = Readonly<Record<string, unknown>>;

export function isRec(v: unknown): v is Rec {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Set: present and not null. */
function set(v: unknown): boolean {
  return v !== undefined && v !== null;
}

export const RESERVED_STAGE_NAMES = ['start', 'end', 'foreman'] as const;
const FOREMAN_ROLE = 'foreman';
const STAGE_TARGET_FORBIDS = ['model', 'harness', 'runner', 'secrets', 'mcpServers', 'requiredRepos'] as const;
/** RFC 9110 `token`. */
const HEADER_TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const CREDENTIAL_HEADERS = /^(authorization|cookie|proxy-authorization|set-cookie|x-hub-signature.*)$/i;

/** The names an edge list (`to`) points at: a string, or an ordered list of `{stage, when}`. */
export function edgeTargets(to: unknown): { target: unknown; index: number | null }[] {
  if (typeof to === 'string') return [{ target: to, index: null }];
  if (Array.isArray(to)) {
    return to.map((e, index) => ({ target: isRec(e) ? e.stage : e, index }));
  }
  return [];
}

/** A stage found in the blueprint, with where it sits. */
export interface StageInfo {
  readonly name: string;
  readonly stage: Rec;
  readonly path: DocPath;
  /** 0 for the root scope's stages, n for stages inside n nested scopes. */
  readonly depth: number;
}

/** Every stage of the blueprint, depth first (names may repeat in an invalid tree). */
export function blueprintStages(blueprint: unknown): StageInfo[] {
  const out: StageInfo[] = [];
  const walk = (stages: unknown, path: DocPath, depth: number) => {
    if (!isRec(stages)) return;
    for (const [name, stage] of Object.entries(stages)) {
      const p = [...path, name];
      out.push({ name, stage: isRec(stage) ? stage : {}, path: p, depth });
      if (isRec(stage)) walk(stage.stages, [...p, 'stages'], depth + 1);
    }
  };
  if (isRec(blueprint)) walk(blueprint.stages, ['blueprint', 'stages'], 0);
  return out;
}

function forgeKey(v: unknown): string | null {
  if (typeof v === 'string') return v;
  if (isRec(v)) {
    for (const k of ['name', 'host', 'type']) if (typeof v[k] === 'string') return v[k] as string;
  }
  return null;
}

/** The forge names `codeForges` declares (a list, or a mapping keyed by name). */
function declaredForges(codeForges: unknown): string[] {
  if (Array.isArray(codeForges)) return codeForges.map(forgeKey).filter((f): f is string => f !== null);
  if (isRec(codeForges)) return Object.keys(codeForges);
  return [];
}

interface Repo {
  readonly owner: unknown;
  readonly name: unknown;
  /** The declared forge, or the single declared forge when there is one. */
  readonly forge: string | null;
  readonly index: number;
}

/** A `requiredRepos` entry: `owner/name`, `forge:owner/name`, or `{owner, name, codeForge?}`. */
function repoRef(v: unknown): { owner: unknown; name: unknown; forge: string | null } | null {
  if (typeof v === 'string') {
    const m = /^(?:([^:/]+):)?([^/]+)\/([^/]+)$/.exec(v);
    return m ? { owner: m[2], name: m[3], forge: m[1] ?? null } : null;
  }
  if (isRec(v)) return { owner: v.owner, name: v.name, forge: forgeKey(v.codeForge) };
  return null;
}

export function checkInvariants(tree: OfsTree): Diagnostic[] {
  const out: Diagnostic[] = [];
  const factory = tree.factory;
  if (!factory) return out;
  const f = factory.value;
  const at = (doc: OfsDoc, path: DocPath) => doc.locate(path);
  const err = (code: Diagnostic['code'], doc: OfsDoc, path: DocPath, message: string, fix: string) =>
    out.push(diag(code, 'error', 'resolve', doc.file, at(doc, path), message, fix, path));

  const workerNames = new Set(tree.workers.keys());
  const blueprint = isRec(f.blueprint) ? f.blueprint : null;
  const stages = blueprintStages(blueprint);
  const stageNames = new Set(stages.map((s) => s.name));

  // ---- Workers
  for (const dir of tree.resourceDirs.workers) {
    const file = `workers/${dir}/worker.md`;
    if (!tree.files.has(file) && !tree.symlinks.has(file)) {
      out.push(
        diag(
          'missing-resource-file',
          'error',
          'resolve',
          `workers/${dir}`,
          null,
          `workers/${dir}/ has no worker.md`,
          'Add worker.md or remove the folder.',
        ),
      );
    }
  }
  const foremen = [...tree.workers].filter(([, d]) => d.value.workerRole === FOREMAN_ROLE).map(([n]) => n);
  if (foremen.length !== 1) {
    out.push(
      diag(
        'foreman-count',
        'error',
        'resolve',
        foremen.length === 0 ? 'workers' : `workers/${foremen[1]}/worker.md`,
        null,
        tree.workers.size === 0
          ? 'the tree has no workers; one worker must have workerRole: foreman'
          : `${foremen.length} workers have workerRole: foreman (${foremen.map((n) => quote(n)).join(', ') || 'none'}); exactly one must`,
        'Give exactly one worker workerRole: foreman (lowercase).',
      ),
    );
  }
  const foreman = foremen.length === 1 ? foremen[0] : undefined;
  for (const [name, doc] of tree.workers) {
    const sb = doc.value.spawnableBy;
    if (!set(sb)) continue;
    if (blueprint) {
      err(
        'spawnable-by-with-blueprint',
        doc,
        ['spawnableBy'],
        `worker ${quote(name)} sets spawnableBy, but the blueprint decides every spawn`,
        'Remove spawnableBy.',
      );
    }
    if (Array.isArray(sb)) {
      sb.forEach((s, i) => {
        if (typeof s !== 'string' || !workerNames.has(s)) {
          err(
            'spawnable-by-unknown',
            doc,
            ['spawnableBy', i],
            `spawnableBy names ${quote(s)}, which is not a worker`,
            'Name a worker under workers/.',
          );
        }
      });
    }
  }

  // ---- Model XOR harness
  const workerDefaults = isRec(f.workerDefaults) ? f.workerDefaults : null;
  if (workerDefaults && set(workerDefaults.model) === set(workerDefaults.harness)) {
    err(
      'model-xor-harness',
      factory,
      ['workerDefaults'],
      'workerDefaults must declare exactly one of model and harness',
      'Keep one of model or harness.',
    );
  }
  const scorerDefaults = isRec(f.scorerDefaults) ? f.scorerDefaults : null;
  if (scorerDefaults && set(scorerDefaults.model) && set(scorerDefaults.harness)) {
    err('model-xor-harness', factory, ['scorerDefaults'], 'scorerDefaults sets both model and harness', 'Keep one.');
  }
  for (const doc of [...tree.workers.values(), ...tree.automations.values(), ...tree.scorers.values()]) {
    if (set(doc.value.model) && set(doc.value.harness)) {
      err('model-xor-harness', doc, ['harness'], 'model and harness are both set', 'Keep one of model or harness.');
    }
  }

  // ---- Runner references
  const runnerRef = (doc: OfsDoc, path: DocPath, v: unknown) => {
    if (!set(v)) return;
    if (typeof v !== 'string' || !tree.runners.has(v)) {
      err('runner-missing', doc, path, `runner ${quote(v)} has no runners/${String(v)}.yaml`, 'Add the runner file.');
    }
  };
  if (workerDefaults) runnerRef(factory, ['workerDefaults', 'runner'], workerDefaults.runner);
  if (scorerDefaults) runnerRef(factory, ['scorerDefaults', 'runner'], scorerDefaults.runner);
  for (const doc of [...tree.workers.values(), ...tree.automations.values(), ...tree.scorers.values()]) {
    runnerRef(doc, ['runner'], doc.value.runner);
  }
  for (const s of tree.suites.values()) {
    const cs = s.suite?.value.correctnessScorer;
    if (s.suite && isRec(cs)) runnerRef(s.suite, ['correctnessScorer', 'runner'], cs.runner);
  }

  // ---- Repositories
  const forges = declaredForges(f.codeForges);
  const repos: Repo[] = [];
  if (Array.isArray(f.repositories)) {
    f.repositories.forEach((r, index) => {
      if (!isRec(r)) return;
      const declared = forgeKey(r.codeForge);
      if (forges.length > 1 && declared === null) {
        err(
          'forge-required',
          factory,
          ['repositories', index],
          `repository ${quote(`${String(r.owner)}/${String(r.name)}`)} must declare codeForge: codeForges lists ${forges.length}`,
          'Add codeForge.',
        );
      }
      if (declared !== null && !forges.includes(declared)) {
        out.push(
          diag(
            'forge-unknown',
            'warning',
            'resolve',
            factory.file,
            at(factory, ['repositories', index, 'codeForge']),
            `codeForge ${quote(declared)} is not in codeForges`,
            'Declare the forge in codeForges.',
            ['repositories', index, 'codeForge'],
          ),
        );
      }
      const forge = declared ?? (forges.length === 1 ? (forges[0] ?? null) : null);
      const dup = repos.find((o) => o.owner === r.owner && o.name === r.name && o.forge === forge);
      if (dup) {
        err(
          'duplicate-repository',
          factory,
          ['repositories', index],
          `repository ${quote(`${String(r.owner)}/${String(r.name)}`)} is declared twice (also item ${dup.index})`,
          'Keep one entry.',
        );
      }
      repos.push({ owner: r.owner, name: r.name, forge, index });
    });
  }
  const requiredRepos = (doc: OfsDoc, path: DocPath, list: unknown) => {
    if (!Array.isArray(list)) return;
    list.forEach((entry, i) => {
      const ref = repoRef(entry);
      const hits = ref
        ? repos.filter(
            (r) => r.owner === ref.owner && r.name === ref.name && (ref.forge === null || r.forge === ref.forge),
          )
        : [];
      if (hits.length !== 1) {
        err(
          'required-repo-unknown',
          doc,
          [...path, i],
          hits.length === 0
            ? `requiredRepos entry ${quote(entry)} matches no declared repository`
            : `requiredRepos entry ${quote(entry)} matches ${hits.length} repositories; name the forge`,
          'Declare the repository in factory.yaml repositories, or name its codeForge.',
        );
      }
    });
  };
  // Workers and automations only: the factory schema allows no requiredRepos in workerDefaults.
  for (const doc of [...tree.workers.values(), ...tree.automations.values()]) {
    requiredRepos(doc, ['requiredRepos'], doc.value.requiredRepos);
  }

  // ---- Blueprint
  if (blueprint) checkBlueprint(tree, factory, blueprint, foreman, err);

  // ---- Automations
  for (const dir of tree.resourceDirs.automations) {
    const file = `automations/${dir}/automation.md`;
    if (!tree.files.has(file) && !tree.symlinks.has(file)) {
      out.push(
        diag(
          'missing-resource-file',
          'error',
          'resolve',
          `automations/${dir}`,
          null,
          `automations/${dir}/ has no automation.md`,
          'Add automation.md or remove the folder.',
        ),
      );
    }
  }
  for (const [name, doc] of tree.automations) {
    const a = doc.value;
    // SPEC §5.4: worker and stage are mutually exclusive; with neither, the worker is the foreman.
    if (set(a.worker) && set(a.stage)) {
      err(
        'automation-target',
        doc,
        ['stage'],
        `automation ${quote(name)} must not set both worker and stage`,
        'Keep one of worker or stage.',
      );
    } else if (set(a.worker)) {
      if (typeof a.worker !== 'string' || !workerNames.has(a.worker)) {
        err('automation-target', doc, ['worker'], `worker ${quote(a.worker)} does not exist`, 'Name a worker.');
      }
    } else if (set(a.stage)) {
      if (!blueprint) {
        err('automation-target', doc, ['stage'], `stage ${quote(a.stage)} needs a blueprint`, 'Add a blueprint.');
      } else if (typeof a.stage !== 'string' || !stageNames.has(a.stage)) {
        err('automation-target', doc, ['stage'], `stage ${quote(a.stage)} is not in the blueprint`, 'Name a stage.');
      }
      for (const k of STAGE_TARGET_FORBIDS) {
        if (set(a[k])) {
          err(
            'automation-stage-overrides',
            doc,
            [k],
            `a stage-targeted automation takes its settings from the stage's worker; ${k} is not allowed`,
            `Remove ${k}.`,
          );
        }
      }
    }
    checkTriggers(doc, a.triggers, err);
  }

  // ---- Webhooks
  for (const [name, doc] of tree.webhooks) {
    const w = doc.value;
    if ((w.authMode === 'signature') !== set(w.signatureScheme)) {
      err(
        'signature-scheme',
        doc,
        [set(w.signatureScheme) ? 'signatureScheme' : 'authMode'],
        w.authMode === 'signature'
          ? `webhook ${quote(name)} uses authMode: signature without signatureScheme`
          : `webhook ${quote(name)} sets signatureScheme without authMode: signature`,
        'Set signatureScheme exactly when authMode is signature.',
      );
    }
    const h = w.deliveryIdHeader;
    if (set(h) && (typeof h !== 'string' || !HEADER_TOKEN.test(h) || CREDENTIAL_HEADERS.test(h))) {
      err(
        'delivery-id-header',
        doc,
        ['deliveryIdHeader'],
        `deliveryIdHeader ${quote(h)} must be a header name that carries no credential`,
        'Name a delivery id header such as X-Delivery-Id.',
      );
    }
  }
  return out;
}

type Err = (code: Diagnostic['code'], doc: OfsDoc, path: DocPath, message: string, fix: string) => void;

function checkTriggers(doc: OfsDoc, triggers: unknown, err: Err): void {
  if (!Array.isArray(triggers) || triggers.length === 0) {
    err('triggers-required', doc, ['triggers'], 'an automation needs at least one trigger', 'Add a trigger.');
    return;
  }
  const names = new Set<string>();
  let unnamed = 0;
  triggers.forEach((t, i) => {
    if (!isRec(t)) return;
    const cron = t.provider === 'schedule' && t.event === 'cron_fired';
    if (!cron) {
      if (set(t.schedule)) {
        err(
          'schedule-misuse',
          doc,
          ['triggers', i, 'schedule'],
          'schedule is allowed only on the schedule/cron_fired trigger',
          'Remove schedule.',
        );
      }
      return;
    }
    const s = t.schedule;
    if (!isRec(s) || typeof s.cron !== 'string' || s.cron.trim() === '') {
      err(
        'schedule-misuse',
        doc,
        ['triggers', i],
        'schedule/cron_fired needs schedule.cron',
        'Add schedule: {cron: "..."} (UTC).',
      );
      return;
    }
    const name = s.name;
    if (name === undefined || name === null || (typeof name === 'string' && name.trim() === '')) {
      unnamed++;
      if (unnamed === 2) {
        err(
          'unnamed-schedules',
          doc,
          ['triggers', i, 'schedule'],
          'more than one schedule has no name',
          'Name the schedules.',
        );
      }
      return;
    }
    const key = String(name);
    if (names.has(key)) {
      err(
        'schedule-name-duplicate',
        doc,
        ['triggers', i, 'schedule', 'name'],
        `schedule name ${quote(key)} is used twice`,
        'Give each schedule its own name.',
      );
    }
    names.add(key);
  });
}

function checkBlueprint(tree: OfsTree, factory: OfsDoc, blueprint: Rec, foreman: string | undefined, err: Err): void {
  if (blueprint.worker !== foreman || foreman === undefined) {
    err(
      'blueprint-root-worker',
      factory,
      ['blueprint', 'worker'],
      `blueprint.worker ${quote(blueprint.worker)} must be the foreman${foreman ? ` (${quote(foreman)})` : ''}`,
      'Set blueprint.worker to the foreman worker.',
    );
  }
  const seen = new Set<string>();
  const workerNames = new Set(tree.workers.keys());

  const promptFile = (prompt: unknown, path: DocPath) => {
    if (!isRec(prompt) || !('file' in prompt)) return;
    const file = prompt.file;
    const p = [...path, 'file'];
    if (
      typeof file !== 'string' ||
      file === '' ||
      file.startsWith('/') ||
      /^[A-Za-z]:/.test(file) ||
      file.includes('\\') ||
      file.split('/').some((s) => s === '..')
    ) {
      err(
        'prompt-file-outside-root',
        factory,
        p,
        `prompt.file ${quote(file)} must be inside the root`,
        'Use a path like stages/<name>.md.',
      );
      return;
    }
    const norm = file
      .split('/')
      .filter((s) => s !== '' && s !== '.')
      .join('/');
    // SPEC §5.3: any file inside the root. Layout files were read already; any other path is read on
    // demand, folder by folder with exact case, and a symbolic link on the way is refused.
    const found = tree.files.has(norm) ? 'file' : tree.lookup(norm).kind;
    if (found === 'symlink') {
      err('prompt-file-outside-root', factory, p, `prompt.file ${quote(file)} is a symbolic link`, 'Use a plain file.');
    } else if (found === 'missing') {
      err(
        'prompt-file-missing',
        factory,
        p,
        `prompt.file ${quote(file)} does not exist (paths are case-sensitive)`,
        'Add the file.',
      );
    } else if (found !== 'file') {
      err(
        'prompt-file-missing',
        factory,
        p,
        `prompt.file ${quote(file)} is not a readable prompt (${found === 'too-large' ? 'too large' : 'not UTF-8 text'})`,
        'Save it as a UTF-8 text file within the size limit.',
      );
    }
  };

  const scope = (
    start: unknown,
    stagesV: unknown,
    driver: unknown,
    ancestors: readonly unknown[],
    path: DocPath,
    depth: number,
  ) => {
    const stages = isRec(stagesV) ? stagesV : {};
    const siblings = new Set(Object.keys(stages));
    const graph = new Map<string, string[]>();

    // start.to targets siblings, never end.
    const startTo = isRec(start) ? start.to : undefined;
    const entry: string[] = [];
    const startTargets = edgeTargets(startTo);
    if (startTargets.length === 0) {
      err('edge-target', factory, [...path, 'start'], 'start.to must name a stage', 'Set start.to.');
    }
    for (const { target, index } of startTargets) {
      const p = index === null ? [...path, 'start', 'to'] : [...path, 'start', 'to', index];
      if (typeof target !== 'string' || !siblings.has(target)) {
        err(
          'edge-target',
          factory,
          p,
          `start.to ${quote(target)} must name a stage of this scope (not end)`,
          'Point start.to at a sibling stage.',
        );
      } else {
        entry.push(target);
      }
    }

    for (const [name, raw] of Object.entries(stages)) {
      const sp = [...path, 'stages', name];
      if (seen.has(name)) {
        err('stage-name', factory, sp, `stage name ${quote(name)} is used twice; names are global`, 'Rename one.');
      }
      seen.add(name);
      if (name.includes('/') || (RESERVED_STAGE_NAMES as readonly string[]).includes(name)) {
        err('stage-name', factory, sp, `stage name ${quote(name)} is reserved or holds a /`, 'Rename the stage.');
      }
      if (!isRec(raw)) {
        err('stage-shape', factory, sp, `stage ${quote(name)} must be a mapping`, 'Write the stage.');
        continue;
      }
      const w = raw.worker;
      if (typeof w !== 'string' || !workerNames.has(w)) {
        err(
          'stage-worker-missing',
          factory,
          [...sp, 'worker'],
          `stage ${quote(name)} worker ${quote(w)} does not exist`,
          'Name a worker.',
        );
      }
      if (depth >= 1 && foreman !== undefined && w === foreman) {
        err(
          'foreman-nested',
          factory,
          [...sp, 'worker'],
          `the foreman cannot staff stage ${quote(name)} in a nested scope`,
          'Staff it with another worker.',
        );
      }
      const leaf = set(raw.prompt);
      const nested = set(raw.start) || set(raw.stages);
      if (leaf === nested || (nested && !(isRec(raw.start) && isRec(raw.stages)))) {
        err(
          'stage-shape',
          factory,
          sp,
          `stage ${quote(name)} must have either a prompt or a nested start and stages`,
          'Keep prompt, or start + stages.',
        );
      }
      promptFile(raw.prompt, [...sp, 'prompt']);
      if (isRec(raw.gates)) {
        for (const [g, gate] of Object.entries(raw.gates)) {
          if (isRec(gate)) promptFile(gate.prompt, [...sp, 'gates', g, 'prompt']);
        }
      }
      const targets: string[] = [];
      edgeTargets(raw.to).forEach(({ target, index }) => {
        const p = index === null ? [...sp, 'to'] : [...sp, 'to', index];
        if (typeof target !== 'string' || (target !== 'end' && !siblings.has(target))) {
          err(
            'edge-target',
            factory,
            p,
            `stage ${quote(name)} edge ${quote(target)} must name a sibling stage or end`,
            'Point it at a sibling or end.',
          );
        } else {
          targets.push(target);
        }
      });
      graph.set(name, targets);
      if (nested && isRec(raw.stages)) {
        if ([...ancestors, driver].includes(w)) {
          err(
            'containment-cycle',
            factory,
            [...sp, 'worker'],
            `nested stage ${quote(name)} is staffed by ${quote(w)}, which already drives an enclosing scope`,
            'Staff the nested scope with a worker that drives no enclosing scope.',
          );
        } else {
          scope(raw.start, raw.stages, w, [...ancestors, driver], sp, depth + 1);
        }
      }
    }

    // end is reachable from start.
    const reached = new Set<string>();
    const queue = [...entry];
    let end = false;
    while (queue.length > 0) {
      const n = queue.shift() as string;
      if (n === 'end') {
        end = true;
        continue;
      }
      if (reached.has(n)) continue;
      reached.add(n);
      queue.push(...(graph.get(n) ?? []));
    }
    if (!end) {
      err(
        'end-unreachable',
        factory,
        path.length === 1 ? path : [...path, 'start'],
        'end cannot be reached from start in this scope',
        'Add an edge to end.',
      );
    }
  };

  scope(blueprint.start, blueprint.stages, blueprint.worker, [], ['blueprint'], 0);
}
