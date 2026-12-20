// The Agents screen (console `#app/<id>/agents`, CLI `factory agents`): the factory's agents as
// distinct workers, every fact from code, nothing editable. One read-only optional action
// (`OPTIONAL_ACTIONS.agents`), on the `cli` and `console` doors only (no MCP tool, no session door,
// no Slack), as the pipeline and skills screens'.
// - Who: the workers of the pinned packs only. OFS: the applied commit's vendored
//   `.factory/workers/<id>/worker.md` and `factory.yaml` `blueprint`. Legacy (`asf.dev/v1alpha1`): each
//   pinned pack's `ofs/blueprint.yaml` and `ofs/workers/<id>/worker.md` at the commit its lock pins. A
//   pack that is not pinned has no source: its workers are not listed, its alias is in `unpinnedPacks`.
// - What each is made of: its layers in the order a launch builds its kit (`AGENT_LAYER_KINDS`), each
//   from the table the launcher reads (the service module names each one), and the conditions under
//   which a launch adds one. Bodies are untrusted data, shown only: normalised, masked and cut.
// - Whether it is on (`status`): the launcher's own decision for this app, never a guess; `unknown`
//   where the factory does not report one. `statusReason` is the service's fixed copy.
// - How it runs: the effective runner, and per stage the tools, MCP tools, turns and write scope of the
//   stage's step kind on the harness host the route selects.
// - Bounded: `AGENTS_LIMITS`; past the total, bodies are '' and `truncated`.
// Per app: stats, live steps, the status of `sre`, the curator and the scan agents, and the app skills.
// Every other fact is factory-wide.
import { z } from 'zod';
import { HARNESS_HOSTS } from './harness.js';
import { AppNameSchema, ShaSchema, TimestampSchema, WorkItemKeySchema } from './ids.js';
import { DELIVERED_ISOLATION, EGRESS_ORDER, ISOLATION_ORDER } from './states.js';
import { STEP_KINDS } from './steps.js';

export const AGENTS_LIMITS = {
  agents: 64,
  stages: 50,
  layers: 50,
  tools: 20,
  lanes: 20,
  gates: 50,
  /** `from` and `next` of one agent, a layer's `apps` and `stages`, `unpinnedPacks`, `allowHosts`. */
  links: 100,
  /** Slots a factory may run at once (`SlotsView`): the agent's live steps. */
  live: 4,
  packs: 16,
  /** UTF-8 bytes of one body (a charter, a stage prompt, a kit part); a longer one is cut and `truncated`. */
  bodyBytes: 64 * 1024,
  /** UTF-8 bytes of every body together; past it, the rest are '' and `truncated`. */
  totalBytes: 2 * 1024 * 1024,
  text: 4096,
} as const;

/** `charter`: its own written card on top of the stage prompt; `composed`: stage prompt and skills; `engine`: no model. */
export const AGENT_KINDS = ['charter', 'composed', 'engine'] as const;
export type AgentKind = (typeof AGENT_KINDS)[number];
/** `unknown`: the factory does not report whether this agent runs. */
export const AGENT_STATUSES = ['active', 'off', 'unknown'] as const;
export type AgentStatus = (typeof AGENT_STATUSES)[number];
/** Which config mode the sources come from (the skills read's `CONFIG_MODES`). */
export const AGENTS_MODES = ['legacy', 'ofs'] as const;
export type AgentsMode = (typeof AGENTS_MODES)[number];
/**
 * A layer of what a launch sends, in kit order: `stage-prompt` (OFS) or `kit-text` (legacy) first,
 * then the `charter`, the composed `skill`s, the layers the launcher adds (`checks-rule`, `raise-skill`,
 * `pack-skill`), then the app's attached `app-skill`s.
 */
export const AGENT_LAYER_KINDS = [
  'stage-prompt',
  'kit-text',
  'charter',
  'skill',
  'checks-rule',
  'raise-skill',
  'pack-skill',
  'app-skill',
] as const;
export type AgentLayerKind = (typeof AGENT_LAYER_KINDS)[number];
/** `agent`, `intake`: the development lane; `session-review`: the attended lane; `scan`; `maintenance`: sre's events. */
export const AGENT_LANE_ROLES = ['agent', 'intake', 'session-review', 'scan', 'maintenance'] as const;
export type AgentLaneRole = (typeof AGENT_LANE_ROLES)[number];

const Text = z.string().max(AGENTS_LIMITS.text);
const Name = z.string().min(1).max(200);
const Names = z.array(Name).max(AGENTS_LIMITS.links);
const Path = z.string().min(1).max(AGENTS_LIMITS.text);
const Url = z.url().max(AGENTS_LIMITS.text);
const GithubRepo = z.string().regex(/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/);
const Count = z.number().int().nonnegative();
const Utf8Max = (n: number) =>
  z.string().refine((s) => new TextEncoder().encode(s).length <= n, `at most ${n} UTF-8 bytes`);
const Body = Utf8Max(AGENTS_LIMITS.bodyBytes);

/** The app is validated (an unknown one is `not-found`); the per-app facts are this app's. */
export const AgentsInputSchema = z.object({ app: AppNameSchema }).strict();
export type AgentsInput = z.infer<typeof AgentsInputSchema>;

/**
 * Where something is defined: `repo` `owner/name` (null: not a GitHub repo), `ref` the commit read,
 * `path` the file in that repo, `url` the file on GitHub at that commit (null when unknown).
 */
export const AgentSourceSchema = z
  .object({ repo: GithubRepo.nullable(), ref: ShaSchema, path: Path, url: Url.nullable() })
  .strict();
export type AgentSource = z.infer<typeof AgentSourceSchema>;

/**
 * A step's turns: `fixed`, a `min`..`max` range the service picks from per step (triage by the request's
 * length, verify by the diff's), `runner` (the runner's `maxTurns`), or null (no model step).
 */
export const AgentTurnsSchema = z.union([
  z.object({ fixed: z.number().int().positive() }).strict(),
  z.object({ min: z.number().int().positive(), max: z.number().int().positive() }).strict(),
  z.literal('runner'),
  z.null(),
]);
export type AgentTurns = z.infer<typeof AgentTurnsSchema>;

/**
 * One stage the agent works. `stepKind`: the step kind it runs (null: no model step, an engine stage).
 * `steps30d`, `medianMs`: the pipeline read's stats for this app (null: not counted separately);
 * `countedWith`: the stage whose count holds this one's. Tools as the launch gives them on the
 * runner's harness host: `builtinTools` (`--tools`), `mcpTools` (the factory MCP door's tools by
 * name, the per-launch `raise` not included: see `tools`), `mcp` (the door is configured).
 * `writeScope`: `repo` (any path but the forbidden ones), the only globs it may change, or null
 * (it publishes nothing).
 */
export const AgentStageSchema = z
  .object({
    id: Name,
    name: Text,
    stepKind: z.enum(STEP_KINDS).nullable(),
    steps30d: Count.nullable(),
    medianMs: z.number().nonnegative().nullable(),
    countedWith: Name.nullable(),
    builtinTools: Names,
    mcpTools: Names,
    mcp: z.boolean(),
    turns: AgentTurnsSchema,
    writeScope: z.union([z.literal('repo'), z.array(Path).max(AGENTS_LIMITS.links)]).nullable(),
  })
  .strict();
export type AgentStage = z.infer<typeof AgentStageSchema>;

/** A gate on one of the agent's stages; `when`: the raw `asf:` predicate key (null: it always waits). */
export const AgentGateSchema = z.object({ stage: Name, id: Name, when: Text.nullable() }).strict();
export type AgentGate = z.infer<typeof AgentGateSchema>;

/**
 * One layer. `ref`: a skill's config name (`core:verify`, `visual:explain`), a file's path, or the
 * fixed id of a launch-added rule. `description`: a skill's frontmatter description ('' otherwise: the
 * door prints its own copy). `condition`: when the launcher adds it (null: always). `stages`: the
 * agent's stages it joins. `body`: the text, masked and cut (null: not served for this kind).
 * `problem`: why the text is not shown (hidden text, unreadable, over its size). `apps`: an app skill's
 * apps that attach it.
 */
export const AgentLayerSchema = z
  .object({
    kind: z.enum(AGENT_LAYER_KINDS),
    ref: Name,
    path: Path.nullable(),
    url: Url.nullable(),
    description: Text,
    condition: Text.nullable(),
    stages: Names,
    body: Body.nullable(),
    truncated: z.boolean(),
    problem: Text.nullable(),
    apps: Names,
  })
  .strict();
export type AgentLayer = z.infer<typeof AgentLayerSchema>;

/**
 * The agent's own card. `path`: the file the launch reads it from (OFS: the vendored `worker.md`;
 * legacy: the pack's `agents/<n>.md`); `sourcePath`: where it is edited (the pack's `agents/<n>.md`;
 * `worker.md` is generated from it), null when unknown; `url` the file read on GitHub.
 */
export const AgentCharterSchema = z
  .object({
    path: Path,
    sourcePath: Path.nullable(),
    url: Url.nullable(),
    body: Body,
    truncated: z.boolean(),
    problem: Text.nullable(),
  })
  .strict();
export type AgentCharter = z.infer<typeof AgentCharterSchema>;

/** A tool the agent's file lists, and whether a launch of it carries the tool (null: not reported). */
export const AgentToolSchema = z
  .object({ name: Name, allowed: z.boolean().nullable(), reason: Text.nullable() })
  .strict();
export type AgentTool = z.infer<typeof AgentToolSchema>;

/**
 * Its autonomy settings, each null where it does not apply or is not set: fix and conflict-fix steps
 * per run, the review agent's `fixOn` severities, and the raise caps beside the raise tool.
 */
export const AgentAutonomySchema = z
  .object({
    fixSteps: Count.nullable(),
    conflictSteps: Count.nullable(),
    reviewFixOn: z.array(Name).max(AGENTS_LIMITS.links).nullable(),
    raisedPerDay: Count.nullable(),
    openRaised: Count.nullable(),
  })
  .strict();
export type AgentAutonomy = z.infer<typeof AgentAutonomySchema>;

/** A lane that runs the agent. `maxOpenPRs` null: the lane has no such number (scan, maintenance). */
export const AgentLaneSchema = z
  .object({ name: Name, triggers: Names, role: z.enum(AGENT_LANE_ROLES), maxOpenPRs: Count.nullable() })
  .strict();
export type AgentLane = z.infer<typeof AgentLaneSchema>;

/** A step of the agent's running now for this app; `stage` null when it cannot be told; `startedAt` null when unknown. */
export const AgentLiveSchema = z
  .object({ key: WorkItemKeySchema, stage: Name.nullable(), startedAt: TimestampSchema.nullable() })
  .strict();
export type AgentLive = z.infer<typeof AgentLiveSchema>;

export const AgentSchema = z
  .object({
    /** The worker id (`implement`, `scanner`). */
    id: Name,
    /** The pack alias (`x-asf.pack`); null for a local worker with none. */
    pack: Name.nullable(),
    agentRef: Name.nullable(),
    workerRole: Name.nullable(),
    kind: z.enum(AGENT_KINDS),
    description: Text,
    definedIn: AgentSourceSchema,
    status: z.enum(AGENT_STATUSES),
    statusReason: Text,
    stages: z.array(AgentStageSchema).max(AGENTS_LIMITS.stages),
    /** Worker ids handing work to it, or `start`; worker ids it hands work to, or `end`. */
    from: Names,
    next: Names,
    gates: z.array(AgentGateSchema).max(AGENTS_LIMITS.gates),
    layers: z.array(AgentLayerSchema).max(AGENTS_LIMITS.layers),
    charter: AgentCharterSchema.nullable(),
    tools: z.array(AgentToolSchema).max(AGENTS_LIMITS.tools),
    autonomy: AgentAutonomySchema.nullable(),
    lanes: z.array(AgentLaneSchema).max(AGENTS_LIMITS.lanes),
    /** A fixed line for an agent no lane runs (how it starts); null when it has a lane. */
    startsWith: Text.nullable(),
    live: z.array(AgentLiveSchema).max(AGENTS_LIMITS.live),
  })
  .strict();
export type Agent = z.infer<typeof AgentSchema>;

/**
 * The effective runner. `modelId` null when the tier is not mapped; `route` (`seat`, a key route),
 * `plan` and `spendNote` (`seat, uncounted`) as the model map selects; `maxTurns` is the build, fix and
 * onboard steps' only; `host`: where the harness runs on that route (null: the route is not wired);
 * `sandbox`: the lane's request and what the adapter delivers (null: none configured); `next`: the
 * candidate runner `replay --runner next` measures.
 */
export const AgentsRunnerSchema = z
  .object({
    harness: Name,
    harnessVersion: Name,
    modelTier: Name,
    modelId: Name.nullable(),
    route: Name.nullable(),
    plan: Name.nullable(),
    spendNote: Text.nullable(),
    maxTurns: z.number().int().positive(),
    timeoutMinutes: z.number().int().positive(),
    maxBudgetUsd: z.number().nonnegative().nullable(),
    host: z.enum(HARNESS_HOSTS).nullable(),
    sandbox: z
      .object({
        isolation: z.enum(ISOLATION_ORDER),
        egress: z.enum(EGRESS_ORDER),
        allowHosts: z.array(z.string().min(1).max(253)).max(AGENTS_LIMITS.links),
        delivered: z
          .object({ isolation: z.enum(DELIVERED_ISOLATION), egress: z.enum(EGRESS_ORDER) })
          .strict()
          .nullable(),
      })
      .strict()
      .nullable(),
    next: z.object({ harness: Name, harnessVersion: Name, modelTier: Name }).strict().nullable(),
  })
  .strict();
export type AgentsRunner = z.infer<typeof AgentsRunnerSchema>;

/** A pinned pack alias and the commit its lock pins. */
export const AgentsPackSchema = z.object({ name: Name, pin: ShaSchema }).strict();
export type AgentsPack = z.infer<typeof AgentsPackSchema>;

export const AgentsOutputSchema = z
  .object({
    mode: z.enum(AGENTS_MODES),
    /** Pinned packs only, in lock order (core first). */
    packs: z.array(AgentsPackSchema).max(AGENTS_LIMITS.packs),
    /** Known add-on packs that are not pinned: their workers have no source and are not listed. */
    unpinnedPacks: Names,
    runner: AgentsRunnerSchema,
    /** More than `AGENTS_LIMITS.agents` agents were found: the first ones are listed. */
    agentsTruncated: z.boolean(),
    agents: z.array(AgentSchema).max(AGENTS_LIMITS.agents),
  })
  .strict();
export type AgentsOutput = z.infer<typeof AgentsOutputSchema>;
