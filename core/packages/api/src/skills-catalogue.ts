// The Skills & tools screen (console `#app/<id>/skills`, CLI `factory skills`): every skill and tool
// the factory gives its agents, where each is defined, and who uses it. Read only: nothing is edited
// here. One optional action (`OPTIONAL_ACTIONS.skills`), on the `cli` and `console` doors only (no MCP
// tool, no session door, no Slack), as the pipeline screen's.
// - Only facts the factory resolves: a skill is listed as the launcher loads it for the applied
//   config's mode (`mode`), and its links come from the same tables the launcher reads (the service
//   module names each one). A link the factory does not resolve is never guessed.
// - `mode: 'legacy'` (`asf.dev/v1alpha1`): pack skills are the pinned packs' `skills/<name>/SKILL.md`
//   at the locked commit (what `loadPack` and `loadAddOnPack` read), composed per step kind; there is
//   no worker kit, so `kind` is `skill`, and `usedBy.workers` names only the add-on agents that read a
//   skill (`security:scanner`). `mode: 'ofs'`: the applied commit's vendored
//   `.factory/skills/<pack>-<name>/` and `.factory/workers/<w>/skills/<name>/`.
// - Every name and path served is masked and cut, as the text is: a folder name is data too.
// - Local skills (`.factory/skills/<name>/`) are all listed; `loaded` is false for one no app lists
//   (the factory never reads it for a run).
// - Text is untrusted data, shown only: `description` and `body` are masked, and a skill with hidden
//   text carries a `problem`. Bounded: `SKILLS_CATALOGUE_LIMITS`; past the total, bodies are '' and
//   `truncated`.
import { z } from 'zod';
import { AppNameSchema, ShaSchema } from './ids.js';

export const SKILLS_CATALOGUE_LIMITS = {
  skills: 500,
  /** UTF-8 bytes of one `body`; a longer one is cut and `truncated`. */
  bodyBytes: 64 * 1024,
  /** UTF-8 bytes of every `body` together; past it, the rest are '' and `truncated`. */
  totalBytes: 4 * 1024 * 1024,
  tools: 200,
  pins: 16,
  /** Entries of one `usedBy` list, and of a tool's `workers`. */
  links: 200,
  text: 4096,
} as const;

export const SKILL_SOURCES = ['local', 'pack'] as const;
export type SkillSource = (typeof SKILL_SOURCES)[number];
/** `kit`: a worker's fixed kit (`workers/<w>/skills/<name>/`, OFS only); `skill`: every other. */
export const SKILL_KINDS = ['skill', 'kit'] as const;
export type SkillKind = (typeof SKILL_KINDS)[number];
/** `run`: agents in a run call it; `mcp`: the factory MCP door's tools for the owner's agents. */
export const TOOL_GROUPS = ['run', 'mcp'] as const;
export type ToolGroup = (typeof TOOL_GROUPS)[number];
export const CONFIG_MODES = ['legacy', 'ofs'] as const;
export type ConfigMode = (typeof CONFIG_MODES)[number];

const Text = z.string().max(SKILLS_CATALOGUE_LIMITS.text);
const Name = z.string().min(1).max(200);
const Names = z.array(Name).max(SKILLS_CATALOGUE_LIMITS.links);
const GithubRepo = z.string().regex(/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/);
const Utf8Max = (n: number) =>
  z.string().refine((s) => new TextEncoder().encode(s).length <= n, `at most ${n} UTF-8 bytes`);

/** The app is validated (an unknown one is `not-found`); the catalogue itself is factory-wide. */
export const SkillsCatalogueInputSchema = z.object({ app: AppNameSchema }).strict();
export type SkillsCatalogueInput = z.infer<typeof SkillsCatalogueInputSchema>;

/**
 * Who uses a skill: blueprint stages; workers (OFS: the worker whose kit folder holds it; legacy: the
 * add-on agent that reads it, `security:scanner`); apps (`spec.skills` and `apps.<app>.skills`).
 */
export const SkillUsedBySchema = z.object({ stages: Names, workers: Names, apps: Names }).strict();
export type SkillUsedBy = z.infer<typeof SkillUsedBySchema>;

export const CatalogueSkillSchema = z
  .object({
    /** The folder name: `triage`, `core-kit-triage`, `conventions`. */
    id: Name,
    /**
     * How config names it: `core:verify`, `visual:explain`, or the local name. A worker kit skill
     * (which config cannot attach) is `<pack>:<folder without the pack prefix>` (`core:kit-verify`).
     */
    ref: Name,
    source: z.enum(SKILL_SOURCES),
    /** The pack alias of a pack skill; null for a local one. */
    pack: Name.nullable(),
    kind: z.enum(SKILL_KINDS),
    /** The file's path in its repo (`.factory/skills/conventions/SKILL.md`, `packs/core/skills/verify/SKILL.md`). */
    path: z.string().min(1).max(SKILLS_CATALOGUE_LIMITS.text),
    /** The file on GitHub at the commit read; null when the repo is not a GitHub one. */
    url: z.url().max(SKILLS_CATALOGUE_LIMITS.text).nullable(),
    /** The frontmatter `description`, masked; '' when there is none or it is unread. */
    description: Text,
    /** The file without its frontmatter, masked, at most `bodyBytes`. */
    body: Utf8Max(SKILLS_CATALOGUE_LIMITS.bodyBytes),
    /** `body` was cut (its own cap, or the total's: then it is ''). */
    truncated: z.boolean(),
    /** The file's size in bytes, as stored; null when unknown (its pack could not be read). */
    bytes: z.number().int().nonnegative().nullable(),
    /** False: a local folder no app lists, or a pack skill nothing attaches or composes. */
    loaded: z.boolean(),
    usedBy: SkillUsedBySchema,
    /** Why the text is not shown or would be refused (hidden text, unreadable, over the size limit). */
    problem: Text.nullable(),
  })
  .strict();
export type CatalogueSkill = z.infer<typeof CatalogueSkillSchema>;

export const CatalogueToolSchema = z
  .object({
    /** The tool's name as the MCP door lists it: `get_step_input`, `raise`, `status`. */
    name: Name,
    group: z.enum(TOOL_GROUPS),
    /** The action's `summary`, or the service's fixed text for a run tool. */
    description: Text,
    /**
     * Run tools: who may be given it. On OFS, workers whose `x-asf.tools` lists it; on legacy, the
     * pack agents (`core:implementer`) whose `spec.tools` lists it. `*` for `get_step_input` (every
     * run step). Empty for an MCP door tool.
     */
    workers: Names,
    /** Where it is declared: a `worker.md` or agent file for a run tool, `api/src/actions.ts` for an MCP tool. */
    path: z.string().min(1).max(SKILLS_CATALOGUE_LIMITS.text).nullable(),
    /**
     * A tool `ceilings.tools` gates (`raise`): true when the effective `ceilings.tools` and at least one
     * listed holder's tools both hold it. Null: not gated by `ceilings.tools` (`get_step_input`, the MCP door's).
     */
    allowed: z.boolean().nullable(),
  })
  .strict();
export type CatalogueTool = z.infer<typeof CatalogueToolSchema>;

/** A loaded pack alias and the commit its lock pins. */
export const CataloguePinSchema = z.object({ pack: Name, ref: ShaSchema }).strict();
export type CataloguePin = z.infer<typeof CataloguePinSchema>;

export const SkillsCatalogueOutputSchema = z
  .object({
    /** Which config mode the sources come from. */
    mode: z.enum(CONFIG_MODES),
    pin: z.array(CataloguePinSchema).max(SKILLS_CATALOGUE_LIMITS.pins),
    /** The control repo (`owner/name`; null: not a GitHub repo) and the applied commit. */
    control: z.object({ repo: GithubRepo.nullable(), ref: ShaSchema }).strict(),
    skills: z.array(CatalogueSkillSchema).max(SKILLS_CATALOGUE_LIMITS.skills),
    /** More than `SKILLS_CATALOGUE_LIMITS.skills` skills were found: the first ones are listed. */
    skillsTruncated: z.boolean(),
    tools: z.array(CatalogueToolSchema).max(SKILLS_CATALOGUE_LIMITS.tools),
  })
  .strict();
export type SkillsCatalogueOutput = z.infer<typeof SkillsCatalogueOutputSchema>;
