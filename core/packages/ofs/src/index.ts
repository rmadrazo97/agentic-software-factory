// @asf/ofs (plan-ofs WP1): a pure Open Factory Spec v0.1 validator. It reads a tree only through the
// `ReadonlyTreeFs` it is given and runs the layers in order (§6.1): O1 read, O2 parse, O3 schemas,
// O4 invariants, O5 resolution. A layer runs only if the previous one produced no error. It imports
// no `@asf/*` package (dependency-cruiser rule `ofs-imports-no-workspace-package`).
import { z } from 'zod';
import { type Diagnostic, hasErrors } from './diagnostics.js';
import { checkInvariants } from './invariants.js';
import { type OfsTree, parseTree } from './parse.js';
import { DEFAULT_LIMITS, type OfsLimits, type ReadonlyTreeFs, readTree, type Strictness } from './read.js';
import { type OfsResolved, resolveTree } from './resolve.js';
import { checkSchemas } from './schema.js';

export type { Diagnostic, Layer, OfsCode, Severity } from './diagnostics.js';
export { formatDiagnostic, hasErrors, OFS_CODES } from './diagnostics.js';
export { checkInvariants, RESERVED_STAGE_NAMES } from './invariants.js';
export { nodeTreeFs } from './node-fs.js';
export type { DocPath, OfsDoc, OfsSuite, OfsTree } from './parse.js';
export { parseMarkdownResource, parseTree, parseYamlResource } from './parse.js';
export type { EntryKind, MemoryEntry, OfsLimits, ReadonlyTreeFs, ReadTree, Strictness, TreeEntry } from './read.js';
export { DEFAULT_LIMITS, LAYOUT_ROOTS, memoryTreeFs, normalise, readTree } from './read.js';
export type { OfsResolved, ResolvedAutomation, ResolvedHarness, ResolvedScorer, ResolvedSettings } from './resolve.js';
export { resolveTree, stepHarness } from './resolve.js';
export {
  checkSchemas,
  loadVendoredSchemas,
  OFS_SCHEMA_FILES,
  OFS_SCHEMA_VERSION,
  OFS_UPSTREAM_COMMIT,
  VENDOR_DIR,
} from './schema.js';
export type { ChecksumReport } from './vendor.js';
export { sha256, VENDORED_FILES, verifyChecksums } from './vendor.js';

export interface LoadOfsOptions {
  /** `ofs`: warn on symlinks, limits and hidden characters, resolve anchors. `asf`: refuse them (A0). */
  readonly strictness: Strictness;
  /** The harness `type` the `model:` shorthand expands to. */
  readonly defaultHarnessType: string;
  readonly limits?: Partial<OfsLimits>;
}

export interface LoadOfsResult {
  /** The parsed tree; null when it could not be parsed. */
  readonly tree: OfsTree | null;
  /** The O5 resolution; null when an earlier layer produced an error. */
  readonly resolved: OfsResolved | null;
  readonly diagnostics: readonly Diagnostic[];
}

const OptionsSchema = z.strictObject({
  strictness: z.enum(['ofs', 'asf']),
  defaultHarnessType: z.string().min(1),
  limits: z
    .strictObject({
      maxFiles: z.number().int().positive().optional(),
      maxTotalBytes: z.number().int().positive().optional(),
      maxFileBytes: z.number().int().positive().optional(),
    })
    .optional(),
});

export function loadOfsTree(fs: ReadonlyTreeFs, opts: LoadOfsOptions): LoadOfsResult {
  const o = OptionsSchema.parse(opts);
  const limits: OfsLimits = { ...DEFAULT_LIMITS, ...o.limits };
  const diagnostics: Diagnostic[] = [];

  const read = readTree(fs, o.strictness, limits);
  diagnostics.push(...read.diagnostics);
  if (hasErrors(diagnostics)) return { tree: null, resolved: null, diagnostics };

  const parsed = parseTree(read, o.strictness);
  diagnostics.push(...parsed.diagnostics);
  if (hasErrors(diagnostics)) return { tree: parsed.tree, resolved: null, diagnostics };

  diagnostics.push(...checkSchemas(parsed.tree));
  if (hasErrors(diagnostics)) return { tree: parsed.tree, resolved: null, diagnostics };

  diagnostics.push(...checkInvariants(parsed.tree));
  // No factory.yaml is a parse error already; never resolve without one, whatever the layers above said.
  if (hasErrors(diagnostics) || !parsed.tree.factory) return { tree: parsed.tree, resolved: null, diagnostics };

  return { tree: parsed.tree, resolved: resolveTree(parsed.tree, o.defaultHarnessType), diagnostics };
}
