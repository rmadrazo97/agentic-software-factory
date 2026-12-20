# Skills & tools screen: spec (owner approved the mock on 2026-12-20)

Mock: `/private/tmp/claude-501/s/277496461711/scratchpad/mock/index.html`, route `#app/<id>/skills`
(open http://127.0.0.1:5180/#app/factory/skills). Mock data: `scratchpad/mock/skills-data.js`.
Pattern to copy end to end: the Pipeline work (factory #252 api, #254 service+CLI; console #99).

## Goal

A read-only page, under Context in the app nav, that shows every skill and tool the factory gives its
agents, where each one is defined in code, and who uses it. **Nothing is edited here.** A small pill
on the page says: "Read-only here. Edit them in the factory's code." Every item links to its file
on GitHub.

## Rule: only facts the factory knows

The mock *guessed* some "used by" links. The build must use only what the factory itself resolves:

| Link | Source of truth |
|---|---|
| stage → skill | the blueprint stage's `x-asf.compose` entries `skill:<name>` (the pipeline read already parses these) |
| worker → kit skill | `packs/<pack>/ofs/workers/<worker>/skills/<name>/` folders |
| app → skill | the effective config: `spec.skills` (every app) + `apps.<app>.skills`, i.e. `appSkillRefsFor` / `EffectiveAppSkill`; the step kinds are `APP_SKILL_STEP_KINDS` (spec, build, fix, verify, review) |
| worker → tool | the worker's `x-asf.tools` in `worker.md` |
| `get_step_input` | every run step (the MCP door serves it to step and session tokens) |
| tool allowed | a worker tool runs only when the agent's `tools` **and** the effective `ceilings.tools` both hold it (`spec/src/effective.ts`); report `allowed` |

**Which pack text is live.** Do not rebuild paths. The core pack has two trees (`packs/core/skills/*`
and `packs/core/ofs/skills` + `ofs/workers/*/skills`), and the control repo is still legacy
(`asf.dev/v1alpha1`). Report skills exactly as the launcher resolves them for the current config mode
and the locked pack commit: find and cite the resolver (`ctx.pack.kitText` in `run/executor.ts`,
`skillsFor` / `stepSkills` / `addOnSkillPacks` in `service/src/skills/app-skills.ts`,
`packs/visual.ts`, `spec/src/pack/addon.ts`) and go through it. If legacy and OFS differ, the output
says which mode is live (`mode: 'legacy' | 'ofs'`) and uses that one's sources.

Consequences, verified 2026-12-20:
- `.factory/skills/conventions` and `verify-<app>` (drafted by onboarding) are listed by **no** app in
  `.factory/factory.yaml`, so the factory does **not** load them. The screen must say
  "Not loaded: no app lists it" (as `factory validate`'s notice), not "used by <app>".
- Pack skills that nothing attaches or composes show "Available, not attached".
- Verified in code: `verifySkillPath` / `CONVENTIONS_SKILL_PATH` are only used by onboarding drafts;
  runs get local skills only through `readFactoryFilesAt` → `withListedSkills` (listed ones).

## The read: `skills` (factory repo)

- Optional API action `skills`, `POST /v1/skills`, doors `['cli','console']`, `mcpTool: null`,
  `mutates: false`, at the read level of `pipeline`. Input `{ app: string }` (validates the app; the
  catalogue is factory-wide, `apps` lists every app that uses a skill).
- New file `core/packages/api/src/skills-catalogue.ts` (zod input/output schemas, strict input).
- Output:

```ts
{
  pin: { pack: string; ref: string }[]          // each loaded pack alias and the commit it is pinned at
  control: { repo: string | null; ref: string } // the control repo and applied commit
  skills: Array<{
    id: string                     // folder name, e.g. 'core-kit-triage', 'verify', 'conventions'
    ref: string                    // how config names it: 'core:verify', 'visual:explain', or the local name
    source: 'local' | 'pack'
    pack: string | null            // pack alias for pack skills
    kind: 'skill' | 'kit'          // kit = a worker's fixed kit (workers/<w>/skills/)
    path: string                   // file path in its repo, e.g. '.factory/skills/conventions/SKILL.md'
    url: string | null             // https://github.com/<repo>/blob/<ref>/<path>, null when unknown
    description: string            // frontmatter description, masked
    body: string                   // SKILL.md without frontmatter, masked, ≤ 64 KiB
    truncated: boolean
    bytes: number | null           // stored size; null when the skill's pack could not be read
    loaded: boolean                // false: a local folder no app lists, or a pack skill nothing uses
    usedBy: { stages: string[]; workers: string[]; apps: string[] }
    problem: string | null         // e.g. hidden text found, unreadable, over the size limit (from the spec rules)
  }>
  tools: Array<{
    name: string                   // 'get_step_input', 'raise', 'request', 'status', ...
    group: 'run' | 'mcp'           // run: agents in a run call it; mcp: the factory MCP door for the owner's agents
    description: string            // the action's `summary`, or fixed text for run tools
    workers: string[]              // run tools: workers whose x-asf.tools lists it ('*' for get_step_input)
    path: string | null            // where it is declared (worker.md for run tools, api/src/actions.ts for mcp)
    allowed: boolean | null        // raise only: agent tools ∩ ceilings.tools; null = not gated by ceilings.tools
  }>
  skillsTruncated: boolean         // more than 500 skills were found; the first 500 are listed
  mode: 'legacy' | 'ofs'           // which config mode the sources above come from
}
// `allowed` is a boolean only for a tool `ceilings.tools` gates (today `raise`); `get_step_input` and every
// MCP door tool are `allowed: null` (no claim). On legacy, `workers` holds pack agent refs
// (`core:implementer`, `security:scanner`), since legacy has no workers.
```

- Service: `core/packages/service/src/skills-catalogue/` (index.ts + tests). Reuse the pipeline
  service's OFS/pack reading (`pipeline/blueprint.ts`, the pinned-pack read), `skills/read.ts`
  (`readPathsAt`, size first), the spec module's frontmatter split and `findHiddenText`, and the same
  masking as `pipeline` (normalise then mask). Read failure → `unavailable`, unknown app → `not-found`.
  Null-prototype maps for ids. **Unlisted local skills** need their own enumeration (`git ls-tree`
  of `.factory/skills/` at the applied commit, size asked first, then `readPathsAt` with `maxBytes`).
  Do **not** touch `withListedSkills` / `readFactoryFilesAt`: the apply path must still never read an
  unlisted folder (X-1). Read `context/security.md` first: skill text is untrusted data, shown only. Bounded: at most 500 skills, body cap 64 KiB each, 4 MiB total (then
  `truncated` / body ''), stated in the output.
- CLI: `factory skills <app>` prints the two lists (skills grouped by source with used-by, then tools).
- OWNERS row, `docs/api` vendoring in the console.
- Tests: every link type above, an unlisted local skill (`loaded:false`), a pack skill unattached, a
  skill with hidden text, an oversized skill, a secret-looking string masked, `__proto__` ids, a missing
  pack, the real core/security/visual packs. Postgres not needed.
- Split: **K1** api contract (full review, own PR) → **K2** service + CLI + OWNERS.

## The screen (console repo, PUBLIC)

- Route `#app/<id>/skills`, nav entry "Skills & tools" with a wrench icon directly under Context.
- Everything in the approved mock:
  - top switch Skills (n) / Tools (n) + the read-only pill (title text: "The console only shows
    skills and tools. Change them with a pull request to the factory's code.");
  - Skills: tabs All / This factory / one per pack (from the data, not hard-coded), search over names
    and text, Tree / List toggle; tree = "This factory .factory/skills" and "Packs pinned @<ref>" →
    pack → "Worker kits" + general skills; list with sortable Name / Source / Used by;
  - viewer: path, source, pin, size, Open in GitHub, the description lead, "Used by" chips
    (stages, workers, apps), the body rendered with the Context screen's markdown renderer, a
    "Not loaded: no app lists it" / "Available, not attached" / problem line when it applies;
  - Tools: "In runs" (with the workers that get each) and "For your agents" (the MCP door's tools),
    a gated tool (`allowed` true/false) with Allowed / "Not allowed by ceilings.tools", a tool with
    `allowed: null` with no allowed claim at all (every MCP door tool, `get_step_input`); no claim
    about MCP servers unless the factory reports it;
  - footer: "Add or change a skill with a pull request to `.factory/skills/`".
- Reuse the Context screen components and CSS classes (`src/components/context/*`), `ScreenBoundary`.
- Proxy allows `/v1/skills` with the read key; `readSkills` in `src/live.ts`; `src/skillsApi.ts`.
- Fixture `src/fixtures/v1-skills.ts` in own words (PUBLIC repo: no private text from the factory's
  skill bodies; illustrative names and short invented bodies), checked against the vendored schema
  in `src/api.test.ts` (regenerate `docs/api/v1-schemas.json` after K1 merges).
- Tests: unit (grouping, search, sort, used-by, not-loaded, empty catalogue, 500 skills, unknown
  pack, markdown with HTML is escaped), e2e at 1440 and 390 px with no console errors or overflow.
- 390 px: viewer opens as its own view with "‹ Back", as Context does.

## Out of scope

Editing anything; tool examples the owner may share later (the Tools tab gets redesigned then);
stats on skill use.
