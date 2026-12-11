# @asf/ofs

A pure validator for the Open Factory Spec (OFS) v0.1, built for WP1 of `docs/poc/plan-ofs.md`. It
reads a tree only through the `ReadonlyTreeFs` it is given and has no side effects. It imports no
`@asf/*` package; the dependency-cruiser rule `ofs-imports-no-workspace-package` enforces this. Its
runtime dependencies are `ajv`, `ajv-formats`, `yaml` and `zod`.

```ts
import { loadOfsTree, nodeTreeFs } from '@asf/ofs';

const { tree, resolved, diagnostics } = loadOfsTree(nodeTreeFs(dir), {
  strictness: 'ofs', // or 'asf' (A0: symlinks, gitlinks, limits, hidden characters, anchors and tags are errors)
  defaultHarnessType: 'claude-code', // the harness `type` that the `model:` shorthand expands to
  limits: { maxFiles: 1000 }, // optional; defaults: 1000 files, 4 MiB in total, 256 KiB per file
});
```

The CLI runs it as `factory validate --ofs-only <dir>`. Exit codes: 0 when there are no errors, 1 when
there is at least one error, 2 when the check could not run.

## Layers (§6.1)

The layers run in a fixed order. A layer runs only if the layers before it produced no error.

| Layer | File | What it checks |
|---|---|---|
| O1 read | `src/read.ts` | Reads the OFS layout with exact-case paths. Strips the BOM and turns CRLF/CR into LF. Handles symlinks and gitlinks, the size limits and hidden or bidi characters. YAML and Markdown files must be UTF-8; with `'ofs'` any other non-UTF-8 file (a skill's PNG) is skipped with a warning. A `prompt.file` outside the layout is read on demand. |
| O2 parse | `src/parse.ts` | Parses YAML 1.2 core: one document, no duplicate keys and no non-string keys. Reads `---` frontmatter and refuses an unquoted `schemaVersion`. |
| O3 schemas | `src/schema.ts` | Checks `schemaVersion: "0.1"`, then validates each file against the 9 vendored schemas with Ajv 2020. Each schema is registered under its file name. |
| O4 invariants | `src/invariants.ts` | Checks the invariants of §6.8. |
| O5 resolution | `src/resolve.ts` | Resolves the SPEC §4 inheritance chains for each worker, automation and scorer. |

The diagnostic codes are listed in `src/diagnostics.ts`. They match the list in §6.10.

## Vendored upstream files

The 9 schema files, `SPEC.md` and `LICENSE` from `warpdotdev/open-factory-spec` at commit
`a2e08ab586c0c962b19a74cec89781c8bd6f88fa` are in `vendor/ofs-a2e08ab/`, copied byte for byte. The
schemas go in `schemas/`. A `CHECKSUMS` file in `sha256sum` format lists every one of them, and
`verifyChecksums` checks it. Biome does not touch this folder. If the schemas are missing, the schema
layer fails closed: it reports an `ofs-schema` error and the tree is not passed.

## Known gaps (R1)

- **Scorer and benchmark invariants are deferred**, because profile 1 refuses scorers and benchmarks
  (§6.8). For now only their schemas, their runner references and the model/harness exclusivity are
  checked. Still to do:
  - Scorers: the rubric is not empty; names are unique; there are at least 2 labels with unique
    values, including a passing one and a failing one; there is exactly one target; and the model
    comes from the scorer or from `scorerDefaults`.
  - Suites: names are unique; there is exactly one target; tasks and files correspond 1:1;
    configuration names are unique and the workers they name exist; and `startingRepoRefs` are
    40 hex characters.
- Mappings are read as plain objects. A stage name that looks like an integer (for example `"1"`)
  is moved to the front when the stages are listed. The order of the stages has no meaning in OFS.
