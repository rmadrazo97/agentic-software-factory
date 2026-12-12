// O3 OFS schemas (plan-ofs §2.1, §6.1): the 9 vendored schemas of upstream commit a2e08ab, Ajv 2020.
// The schemas have no `$id`, so each is registered under its file name and their relative `$ref`s
// resolve; `strict: false` because of the `examples` keyword. The schemas are this package's own files
// (`vendor/ofs-a2e08ab/schemas/`), read once; the tree itself is read only through its `ReadonlyTreeFs`.
import { existsSync, readFileSync } from 'node:fs';
import type { ErrorObject, ValidateFunction } from 'ajv/dist/2020.js';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import { type Diagnostic, diag, quote } from './diagnostics.js';
import type { OfsDoc, OfsTree } from './parse.js';

/** The pinned upstream commit (docs/ofs/README.md). */
export const OFS_UPSTREAM_COMMIT = 'a2e08ab586c0c962b19a74cec89781c8bd6f88fa';
export const OFS_SCHEMA_VERSION = '0.1';

export const OFS_SCHEMA_FILES = [
  'automation.schema.json',
  'benchmark-suite.schema.json',
  'benchmark-task.schema.json',
  'common.schema.json',
  'factory.schema.json',
  'runner.schema.json',
  'scorer.schema.json',
  'webhook.schema.json',
  'worker.schema.json',
] as const;

export type OfsSchemaFile = (typeof OFS_SCHEMA_FILES)[number];

/** The vendor folder, beside src/ and dist/. */
export const VENDOR_DIR = new URL('../vendor/ofs-a2e08ab/', import.meta.url);

type AddFormats = (ajv: Ajv2020) => Ajv2020;
const addFormats = ((addFormatsModule as unknown as { default?: AddFormats }).default ??
  (addFormatsModule as unknown as AddFormats)) satisfies AddFormats;

type Loaded = { ok: true; ajv: Ajv2020 } | { ok: false; missing: string[] };
let loaded: Loaded | null = null;

/** Reads and registers the vendored schemas once. */
export function loadVendoredSchemas(dir: URL = VENDOR_DIR): Loaded {
  if (dir === VENDOR_DIR && loaded) return loaded;
  const missing = OFS_SCHEMA_FILES.filter((f) => !existsSync(new URL(`schemas/${f}`, dir)));
  let result: Loaded;
  if (missing.length > 0) {
    result = { ok: false, missing };
  } else {
    const ajv = new Ajv2020({ strict: false, allErrors: true });
    addFormats(ajv);
    for (const f of OFS_SCHEMA_FILES) {
      ajv.addSchema(JSON.parse(readFileSync(new URL(`schemas/${f}`, dir), 'utf8')) as object, f);
    }
    result = { ok: true, ajv };
  }
  if (dir === VENDOR_DIR) loaded = result;
  return result;
}

function pointerToPath(pointer: string): (string | number)[] {
  if (pointer === '') return [];
  return pointer
    .slice(1)
    .split('/')
    .map((raw) => raw.replace(/~1/g, '/').replace(/~0/g, '~'))
    .map((seg) => (/^\d+$/.test(seg) ? Number(seg) : seg));
}

function schemaDiagnostics(doc: OfsDoc, errors: readonly ErrorObject[]): Diagnostic[] {
  return errors.map((e) => {
    const path = pointerToPath(e.instancePath);
    const extra =
      e.keyword === 'additionalProperties'
        ? ` ${quote((e.params as { additionalProperty?: string }).additionalProperty)}`
        : e.keyword === 'enum'
          ? ` ${quote((e.params as { allowedValues?: unknown }).allowedValues)}`
          : '';
    return diag(
      'ofs-schema',
      'error',
      'schema',
      doc.file,
      doc.locate(path),
      `[${e.keyword}] ${e.instancePath || '/'} ${e.message ?? 'is invalid'}${extra}`,
      '',
      path,
    );
  });
}

/** O3: `schemaVersion` first (a different version is not checked further), then every resource. */
export function checkSchemas(tree: OfsTree, dir: URL = VENDOR_DIR): Diagnostic[] {
  const factory = tree.factory;
  if (!factory) return [];
  const version = factory.value.schemaVersion;
  if (version !== OFS_SCHEMA_VERSION) {
    return [
      diag(
        'unsupported-schema-version',
        'error',
        'schema',
        factory.file,
        factory.locate(['schemaVersion']),
        version === undefined
          ? 'factory.yaml has no schemaVersion'
          : `schemaVersion ${quote(version)} is not supported; this validator reads OFS "0.1"`,
        'schemaVersion: "0.1"',
        ['schemaVersion'],
      ),
    ];
  }
  const schemas = loadVendoredSchemas(dir);
  if (!schemas.ok) {
    return [
      diag(
        'ofs-schema',
        'error',
        'schema',
        factory.file,
        null,
        `the vendored OFS schemas are missing (${schemas.missing.join(', ')}); the tree cannot be checked`,
        `Vendor the schemas of upstream commit ${OFS_UPSTREAM_COMMIT} into vendor/ofs-a2e08ab/schemas/.`,
      ),
    ];
  }
  const validator = (f: OfsSchemaFile): ValidateFunction => {
    const v = schemas.ajv.getSchema(f);
    if (!v) throw new Error(`schema ${f} is not registered`);
    return v;
  };
  const out: Diagnostic[] = [];
  const check = (f: OfsSchemaFile, doc: OfsDoc) => {
    const v = validator(f);
    if (!v(doc.value)) out.push(...schemaDiagnostics(doc, v.errors ?? []));
  };
  check('factory.schema.json', factory);
  for (const d of tree.workers.values()) check('worker.schema.json', d);
  for (const d of tree.automations.values()) check('automation.schema.json', d);
  for (const d of tree.runners.values()) check('runner.schema.json', d);
  for (const d of tree.webhooks.values()) check('webhook.schema.json', d);
  for (const d of tree.scorers.values()) check('scorer.schema.json', d);
  for (const s of tree.suites.values()) {
    if (s.suite) check('benchmark-suite.schema.json', s.suite);
    for (const t of s.tasks.values()) check('benchmark-task.schema.json', t);
  }
  return out;
}
