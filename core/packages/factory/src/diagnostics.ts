// Diagnostics of the ASF profile layers (plan-ofs §6.1, §6.10). The shape follows `@asf/ofs`'s
// (`{code, severity, layer, file, path?, message, fix}`); this package has no YAML AST, so it carries
// no line. WP2a emits the A1 schema, A2 profile-table and A3 path-rule codes below; later work
// packages add theirs in the PR that adds the code.

export type Severity = 'error' | 'warning' | 'notice';

/** A1 → `schema`, A2 → `subset`, A3 → `resolve` (the served `SpecProblem.layer` values). */
export type FactoryLayer = 'schema' | 'subset' | 'resolve';

export const FACTORY_CODES = [
  // A1 x-asf schemas
  'x-asf-schema',
  // A2 profile table
  'foreign-extension',
  'unsupported-in-profile',
  // A3 layout and path rules (§4.1)
  'unexpected-path',
  'nested-factory-root',
  'case-duplicate',
  'unknown-stage-file',
  // A3 the fixed blueprint (§6.4, WP3)
  'blueprint-differs',
  // A3 the vendored packs (§8.4, §8.6, WP4)
  'vendored-file-changed',
  'vendored-pack-invalid',
  // A3 lock v2 and `factory install` (§8.3, §8.4, WP5; the `lock-*` row of §6.10)
  'lock-invalid',
  'lock-stale',
  'lock-pack-pin',
  'lock-pack-not-allowed',
  'lock-ref-not-pinned',
  'lock-pack-manifest',
  'pack-cannot-govern',
  'install-would-overwrite-local',
  'reserved-skill-prefix',
] as const;
export type FactoryCode = (typeof FACTORY_CODES)[number];

export interface FactoryDiagnostic {
  readonly code: FactoryCode;
  readonly severity: Severity;
  readonly layer: FactoryLayer;
  /** The tree path of the file, relative to the root (`factory.yaml`, `workers/x/worker.md`). */
  readonly file: string;
  /** The leaf inside the document (`networkPolicy.deniedHosts[]`), when there is one. */
  readonly path?: string;
  readonly message: string;
  /** The default fix; may be ''. */
  readonly fix: string;
}

const LAYER: Readonly<Record<FactoryCode, FactoryLayer>> = {
  'x-asf-schema': 'schema',
  'foreign-extension': 'subset',
  'unsupported-in-profile': 'subset',
  'unexpected-path': 'resolve',
  'nested-factory-root': 'resolve',
  'case-duplicate': 'resolve',
  'unknown-stage-file': 'resolve',
  'blueprint-differs': 'resolve',
  'vendored-file-changed': 'resolve',
  'vendored-pack-invalid': 'resolve',
  'lock-invalid': 'resolve',
  'lock-stale': 'resolve',
  'lock-pack-pin': 'resolve',
  'lock-pack-not-allowed': 'resolve',
  'lock-ref-not-pinned': 'resolve',
  'lock-pack-manifest': 'resolve',
  'pack-cannot-govern': 'resolve',
  'install-would-overwrite-local': 'resolve',
  'reserved-skill-prefix': 'resolve',
};

export function diag(
  code: FactoryCode,
  file: string,
  message: string,
  fix: string,
  extra: { path?: string; severity?: Severity } = {},
): FactoryDiagnostic {
  return {
    code,
    severity: extra.severity ?? 'error',
    layer: LAYER[code],
    file,
    ...(extra.path === undefined ? {} : { path: extra.path }),
    message,
    fix,
  };
}

export function hasErrors(ds: readonly FactoryDiagnostic[]): boolean {
  return ds.some((d) => d.severity === 'error');
}
