// O5 OFS resolution (plan-ofs §2.1 "Inheritance", §6.8 "Resolution"): the SPEC §4 chains resolved per
// worker, automation and scorer. The chain is `workerDefaults` → worker → automation; a stage-targeted
// automation resolves from its stage's worker, and one with no worker from the foreman (SPEC §5.4);
// scorers resolve from `scorerDefaults` only. The default harness type for the `model:` shorthand is a
// parameter, never hard-coded.
import { blueprintStages, isRec } from './invariants.js';
import type { OfsTree } from './parse.js';

type Rec = Readonly<Record<string, unknown>>;

/** A resolved harness: `type` always; `model: ''` means the harness's own default. */
export type ResolvedHarness = Readonly<Record<string, unknown>> & { readonly type: string };

export interface ResolvedSettings {
  readonly harness: ResolvedHarness | null;
  readonly runner: string | null;
  readonly secrets: unknown;
  readonly mcpServers: unknown;
  readonly networkPolicy: unknown;
  readonly requiredRepos: readonly unknown[];
}

export interface ResolvedAutomation extends ResolvedSettings {
  /** The worker whose settings the automation runs with (the stage's worker for a stage target). */
  readonly worker: string | null;
  readonly stage: string | null;
}

export interface ResolvedScorer {
  readonly model: unknown;
  readonly runner: string | null;
  readonly [key: string]: unknown;
}

export interface OfsResolved {
  readonly workers: Readonly<Record<string, ResolvedSettings>>;
  readonly automations: Readonly<Record<string, ResolvedAutomation>>;
  readonly scorers: Readonly<Record<string, ResolvedScorer>>;
}

/** Keys that reset when `type` changes or `model:` replaces a harness. */
const TYPE_BOUND = ['auth', 'reasoningLevel'] as const;

/**
 * One harness step of the chain.
 * - `model: X` → `{type: defaultHarnessType, model: X}`: it resets the inherited harness (auth,
 *   reasoningLevel and `x-*` dropped).
 * - `harness: {...}` is a sparse override: `type: null`/omitted inherits; a changed `type` drops the
 *   inherited `auth` and `reasoningLevel` unless restated; `model: null`/omitted inherits, `''` is the
 *   harness default; `reasoningLevel` and `auth` `null` or `''` clear.
 * - neither (or `model: null`): inherits.
 */
export function stepHarness(
  inherited: ResolvedHarness | null,
  level: Rec,
  defaultHarnessType: string,
): ResolvedHarness | null {
  if (typeof level.model === 'string') return { type: defaultHarnessType, model: level.model };
  const h = level.harness;
  if (!isRec(h)) return inherited;
  const type = typeof h.type === 'string' ? h.type : (inherited?.type ?? defaultHarnessType);
  const out: Record<string, unknown> = { ...(inherited ?? {}) };
  if (inherited && inherited.type !== type) for (const k of TYPE_BOUND) delete out[k];
  out.type = type;
  for (const [k, v] of Object.entries(h)) {
    if (k === 'type') continue;
    if (k === 'model') {
      if (v !== null && v !== undefined) out.model = v;
    } else if ((TYPE_BOUND as readonly string[]).includes(k)) {
      if (v === null || v === '') delete out[k];
      else if (v !== undefined) out[k] = v;
    } else if (v === null) {
      delete out[k];
    } else if (v !== undefined) {
      out[k] = v;
    }
  }
  return out as ResolvedHarness;
}

/** `secrets` and `mcpServers` replace the inherited value; `[]` or `{}` clears it; null or omitted inherits. */
function replace(inherited: unknown, v: unknown): unknown {
  return v === undefined || v === null ? inherited : v;
}

function union(a: readonly unknown[], b: unknown): unknown[] {
  const out = [...a];
  const keys = new Set(out.map((x) => JSON.stringify(x)));
  if (Array.isArray(b)) {
    for (const x of b) {
      const k = JSON.stringify(x);
      if (!keys.has(k)) {
        keys.add(k);
        out.push(x);
      }
    }
  }
  return out;
}

function step(inherited: ResolvedSettings, level: Rec, defaultHarnessType: string): ResolvedSettings {
  return {
    harness: stepHarness(inherited.harness, level, defaultHarnessType),
    runner: typeof level.runner === 'string' ? level.runner : inherited.runner,
    secrets: replace(inherited.secrets, level.secrets),
    mcpServers: replace(inherited.mcpServers, level.mcpServers),
    networkPolicy: inherited.networkPolicy,
    requiredRepos: union(inherited.requiredRepos, level.requiredRepos),
  };
}

export function resolveTree(tree: OfsTree, defaultHarnessType: string): OfsResolved {
  const f: Rec = tree.factory?.value ?? {};
  const wd: Rec = isRec(f.workerDefaults) ? f.workerDefaults : {};
  const empty: ResolvedSettings = {
    harness: null,
    runner: null,
    secrets: undefined,
    mcpServers: undefined,
    networkPolicy: f.networkPolicy ?? null,
    requiredRepos: [],
  };
  const defaults = step(empty, wd, defaultHarnessType);

  const workers: [string, ResolvedSettings][] = [...tree.workers].map(([name, doc]) => {
    const r = step(defaults, doc.value, defaultHarnessType);
    // networkPolicy: factory → worker only; a non-null worker value replaces the factory one.
    const np = doc.value.networkPolicy;
    return [name, { ...r, networkPolicy: np === undefined || np === null ? r.networkPolicy : np }];
  });
  const byWorker = new Map(workers);
  const foreman = [...tree.workers].find(([, doc]) => doc.value.workerRole === 'foreman')?.[0];
  const stageWorker = new Map<string, unknown>();
  for (const s of blueprintStages(f.blueprint)) if (!stageWorker.has(s.name)) stageWorker.set(s.name, s.stage.worker);

  const automations: [string, ResolvedAutomation][] = [];
  for (const [name, doc] of tree.automations) {
    const a = doc.value;
    if (typeof a.stage === 'string') {
      // A stage-targeted automation takes its settings from the stage's worker.
      const w = stageWorker.get(a.stage);
      const base = typeof w === 'string' ? byWorker.get(w) : undefined;
      if (base) automations.push([name, { ...base, worker: w as string, stage: a.stage }]);
    } else {
      // An omitted (or null) worker targets the foreman (SPEC §5.4).
      const w = a.worker === undefined || a.worker === null ? foreman : a.worker;
      const base = typeof w === 'string' ? byWorker.get(w) : undefined;
      if (base) automations.push([name, { ...step(base, a, defaultHarnessType), worker: w as string, stage: null }]);
    }
  }

  // Scorers inherit only from scorerDefaults.
  const sd: Rec = isRec(f.scorerDefaults) ? f.scorerDefaults : {};
  const scorers: [string, ResolvedScorer][] = [...tree.scorers].map(([name, doc]) => {
    const out: Record<string, unknown> = { ...sd };
    for (const [k, v] of Object.entries(doc.value)) if (v !== undefined && v !== null) out[k] = v;
    return [
      name,
      {
        ...out,
        model: out.model ?? null,
        runner: typeof out.runner === 'string' ? out.runner : null,
      } as ResolvedScorer,
    ];
  });

  return {
    workers: Object.fromEntries(workers),
    automations: Object.fromEntries(automations),
    scorers: Object.fromEntries(scorers),
  };
}
