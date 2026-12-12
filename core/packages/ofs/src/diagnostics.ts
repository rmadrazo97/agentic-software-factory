// Diagnostics (plan-ofs §6.1, §6.10). Internally a diagnostic is
// `{code, severity, layer, file, line, col?, path?, message, fix}`; the line comes from the YAML AST.
// `@asf/ofs` emits only the OFS codes of §6.10 (the O1–O5 layers); profile codes belong to `@asf/factory`.

export type Severity = 'error' | 'warning' | 'notice';

/** O1/O2 → `parse`, O3 → `schema`, O4/O5 → `resolve` (the served `SpecProblem.layer` values). */
export type Layer = 'parse' | 'schema' | 'resolve';

/** The OFS codes of §6.10 this package emits. */
export const OFS_CODES = [
  // parse (O1/O2)
  'duplicate-key',
  'bad-frontmatter',
  'non-string-key',
  'unquoted-version',
  'symlink-refused',
  'symlink-skipped',
  'gitlink-refused',
  'tree-too-large',
  'file-too-large',
  'hidden-character',
  'yaml-anchor-refused',
  'yaml-tag-refused',
  'yaml-syntax',
  'bad-encoding',
  // schema (O3)
  'unsupported-schema-version',
  'ofs-schema',
  // resolve (O4/O5)
  'foreman-count',
  'spawnable-by-unknown',
  'spawnable-by-with-blueprint',
  'missing-resource-file',
  'runner-missing',
  'forge-required',
  'forge-unknown',
  'duplicate-repository',
  'required-repo-unknown',
  'blueprint-root-worker',
  'stage-name',
  'stage-shape',
  'edge-target',
  'end-unreachable',
  'containment-cycle',
  'foreman-nested',
  'stage-worker-missing',
  'prompt-file-missing',
  'prompt-file-outside-root',
  'automation-target',
  'automation-stage-overrides',
  'triggers-required',
  'schedule-misuse',
  'schedule-name-duplicate',
  'unnamed-schedules',
  'signature-scheme',
  'delivery-id-header',
  'model-xor-harness',
] as const;

export type OfsCode = (typeof OFS_CODES)[number];

export interface Diagnostic {
  readonly code: OfsCode;
  readonly severity: Severity;
  readonly layer: Layer;
  /** Path relative to the tree root, `/`-separated. */
  readonly file: string;
  /** 1-based line, or null when the diagnostic is about the file or folder as a whole. */
  readonly line: number | null;
  readonly col?: number;
  /** The document path inside the file (keys and list indexes). */
  readonly path?: readonly (string | number)[];
  readonly message: string;
  /** The default fix; `''` when there is none. */
  readonly fix: string;
}

export function diag(
  code: OfsCode,
  severity: Severity,
  layer: Layer,
  file: string,
  line: number | null,
  message: string,
  fix: string,
  path?: readonly (string | number)[],
): Diagnostic {
  return path === undefined
    ? { code, severity, layer, file, line, message, fix }
    : { code, severity, layer, file, line, path, message, fix };
}

export function hasErrors(diagnostics: readonly Diagnostic[]): boolean {
  return diagnostics.some((d) => d.severity === 'error');
}

/** One line: `file:line severity code message (fix)`. Untrusted text is quoted by the caller. */
export function formatDiagnostic(d: Diagnostic): string {
  const fix = d.fix ? ` (${d.fix})` : '';
  return `${d.file}:${d.line ?? 0} ${d.severity} ${d.code} ${d.message}${fix}`;
}

/** Quotes a value from the tree for a message (JSON string form; control characters escaped). */
export function quote(v: unknown): string {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return JSON.stringify((s ?? String(v)).slice(0, 200));
}
