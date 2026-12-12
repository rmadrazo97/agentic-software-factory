// A1 x-asf schemas (plan-ofs §6.3): JSON Schema 2020-12 files under `schemas/x-asf/`, each
// `additionalProperties: false` with no nested `x-` key. Like the vendored OFS schemas they have no
// `$id`: each is registered with Ajv 2020 under its file name, so `factory.x-asf.schema.json` reaches
// `operations.schema.json` by a relative `$ref`. `x-asf.deployment` is NOT validated by A1 yet: its
// slot is a bare `{type: object}`. The zod `DeploySchema` in `@asf/api` (`deploy.ts`) is the host-era
// shape (required `sandbox` and `proxy`, credential files), which the profile table refuses, so it
// cannot check the code half (plan-ofs §7.1 rows 11-12). `deployment.schema.json` is its generated
// JSON Schema, for docs and the profile table's schema walk only, and is not registered here.
// TODO(plan-ofs WP6a): write the code-half deployment schema and validate `x-asf.deployment` in A1.
import { readFileSync } from 'node:fs';
import type { ErrorObject, ValidateFunction } from 'ajv/dist/2020.js';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import { diag, type FactoryDiagnostic } from './diagnostics.js';

/** Every x-asf schema file, by the slot it validates (§6.3 table). */
export const X_ASF_SCHEMA_FILES = [
  'factory.x-asf.schema.json',
  'repository.x-asf.schema.json',
  'harness.x-asf.schema.json',
  'worker-defaults.x-asf.schema.json',
  'network.x-asf.schema.json',
  'integration.x-asf.schema.json',
  'worker.x-asf.schema.json',
  'stage.x-asf.schema.json',
  'automation.x-asf.schema.json',
  'runner.x-asf.schema.json',
  'webhook.x-asf.schema.json',
  'operations.schema.json',
] as const;
export type XAsfSchemaFile = (typeof X_ASF_SCHEMA_FILES)[number];

/** The host-era `DeploySchema`'s generated JSON Schema (docs and the schema walk only; it validates nothing). */
export const DEPLOYMENT_SCHEMA_FILE = 'deployment.schema.json';

/** The schema folder, beside src/ and dist/. */
export const X_ASF_SCHEMA_DIR = new URL('../schemas/x-asf/', import.meta.url);

type AddFormats = (ajv: Ajv2020) => Ajv2020;
const addFormats = ((addFormatsModule as unknown as { default?: AddFormats }).default ??
  (addFormatsModule as unknown as AddFormats)) satisfies AddFormats;

/** Reads one schema file of this package (an x-asf schema or the deployment doc). */
export function readXAsfSchema(file: XAsfSchemaFile | typeof DEPLOYMENT_SCHEMA_FILE): Record<string, unknown> {
  return JSON.parse(readFileSync(new URL(file, X_ASF_SCHEMA_DIR), 'utf8')) as Record<string, unknown>;
}

let ajv: Ajv2020 | null = null;

/** Registers every x-asf schema once, under its file name. */
export function xAsfAjv(): Ajv2020 {
  if (ajv) return ajv;
  const a = new Ajv2020({ strict: false, allErrors: true });
  addFormats(a);
  for (const f of X_ASF_SCHEMA_FILES) a.addSchema(readXAsfSchema(f), f);
  ajv = a;
  return a;
}

function errorText(e: ErrorObject): string {
  const at = e.instancePath === '' ? '(root)' : e.instancePath;
  return `${at}: ${e.keyword}${e.message ? ` (${e.message})` : ''}`;
}

/**
 * Validates one x-asf block against its schema (A1). `file` is the tree file holding it and `at` the
 * block's place in it (`x-asf`, `workerDefaults.harness.x-asf`), for the diagnostics only.
 */
export function checkXAsf(schema: XAsfSchemaFile, value: unknown, file: string, at: string): FactoryDiagnostic[] {
  const validate = xAsfAjv().getSchema(schema) as ValidateFunction | undefined;
  if (!validate) throw new Error(`x-asf schema not registered: ${schema}`);
  if (validate(value)) return [];
  return (validate.errors ?? []).map((e) =>
    diag('x-asf-schema', file, `${at} does not match ${schema}: ${errorText(e)}`, 'per message', {
      path: `${at}${e.instancePath.replace(/\//g, '.')}`,
    }),
  );
}
