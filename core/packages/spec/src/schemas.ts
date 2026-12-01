// Layer 2, schema: each file against its full v1alpha1 JSON Schema (WP-0c), strict, unknown keys
// refused. The schemas are read once from the package's `schemas/` folder (beside src/ and dist/).
import { readFileSync } from 'node:fs';
import type { SpecProblem } from '@asf/api';
import type { ErrorObject, ValidateFunction } from 'ajv/dist/2020.js';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { withModelMapV07 } from './model-map-schema.js';
import type { DocPath, ParsedYaml } from './parse.js';
import { problem, quote } from './problems.js';

export type SchemaName = 'factory' | 'agent' | 'policy' | 'pack' | 'lock' | 'models';

export const SCHEMA_FILES: Readonly<Record<SchemaName, string>> = {
  factory: 'asf.dev/v1alpha1/factory.schema.json',
  agent: 'asf.dev/v1alpha1/agent.schema.json',
  policy: 'asf.dev/v1alpha1/policy.schema.json',
  pack: 'asf.dev/v1alpha1/pack.schema.json',
  lock: 'asf.dev/v1alpha1/lock.schema.json',
  models: 'deployment/models.schema.json',
};

export const SCHEMA_NAMES = Object.keys(SCHEMA_FILES) as SchemaName[];

/** A JSON Schema node, as far as this package reads one. */
export interface SchemaNode {
  readonly $ref?: string;
  readonly $defs?: Readonly<Record<string, SchemaNode>>;
  readonly type?: string | readonly string[];
  readonly description?: string;
  readonly properties?: Readonly<Record<string, SchemaNode>>;
  readonly additionalProperties?: SchemaNode | boolean;
  readonly items?: SchemaNode;
  readonly anyOf?: readonly SchemaNode[];
  readonly enum?: readonly unknown[];
  readonly const?: unknown;
}

const loaded = new Map<SchemaName, SchemaNode>();

export function schemaOf(name: SchemaName): SchemaNode {
  let schema = loaded.get(name);
  if (!schema) {
    const url = new URL(`../schemas/${SCHEMA_FILES[name]}`, import.meta.url);
    schema = JSON.parse(readFileSync(url, 'utf8')) as SchemaNode;
    // v0.7: the model map's prices and monthly cap (a stub until request V7-2 §1 lands in the file).
    if (name === 'models') schema = withModelMapV07(schema);
    loaded.set(name, schema);
  }
  return schema;
}

let ajv: Ajv2020 | null = null;
const validators = new Map<SchemaName, ValidateFunction>();

function validatorOf(name: SchemaName): ValidateFunction {
  let v = validators.get(name);
  if (!v) {
    ajv ??= new Ajv2020({ strict: true, allErrors: true, verbose: true });
    v = ajv.compile(schemaOf(name) as object);
    validators.set(name, v);
  }
  return v;
}

function pointerToPath(pointer: string, value: unknown): (string | number)[] {
  if (pointer === '') return [];
  const out: (string | number)[] = [];
  let cur: unknown = value;
  for (const raw of pointer.slice(1).split('/')) {
    const seg = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    if (Array.isArray(cur)) {
      const i = Number(seg);
      out.push(i);
      cur = cur[i];
    } else {
      out.push(seg);
      cur = cur && typeof cur === 'object' ? (cur as Record<string, unknown>)[seg] : undefined;
    }
  }
  return out;
}

function where(path: DocPath): string {
  return path.length === 0 ? 'the document' : `'${path.join('.')}'`;
}

function describe(e: ErrorObject): string {
  const desc = (e.parentSchema as SchemaNode | undefined)?.description;
  return desc ? ` (${desc.replace(/\.$/, '')})` : '';
}

function kebab(keyword: string): string {
  return keyword.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`).replace(/[^a-z0-9-]/g, '');
}

interface Mapped {
  rule: string;
  path: DocPath;
  message: string;
  fix: string;
}

function mapError(e: ErrorObject, path: (string | number)[]): Mapped {
  const at = where(path);
  if (e.propertyName !== undefined) {
    return {
      rule: 'schema.name',
      path: [...path, e.propertyName],
      message: `invalid name ${quote(e.propertyName)} under ${at}`,
      fix: 'Use a lowercase DNS label (a-z, 0-9, -) or the form the field documents.',
    };
  }
  const p = e.params as Record<string, unknown>;
  switch (e.keyword) {
    case 'additionalProperties':
      return {
        rule: 'schema.unknown-key',
        path: [...path, String(p.additionalProperty)],
        message: `unknown key ${quote(p.additionalProperty)} under ${at}`,
        fix: 'Remove the key; unknown keys are errors in v1alpha1.',
      };
    case 'required':
      return {
        rule: 'schema.required',
        path,
        message: `${at} is missing required key ${quote(p.missingProperty)}`,
        fix: `Add ${quote(p.missingProperty)}.`,
      };
    case 'const':
      return {
        rule: 'schema.const',
        path,
        message: `${at} must be ${quote(p.allowedValue)}`,
        fix: `Set it to ${quote(p.allowedValue)}.`,
      };
    case 'enum':
      return {
        rule: 'schema.enum',
        path,
        message: `${at} must be one of ${(p.allowedValues as unknown[]).join(', ')}`,
        fix: 'Use one of the listed values.',
      };
    case 'type':
      return {
        rule: 'schema.type',
        path,
        message: `${at} must be ${String(p.type)}`,
        fix: `Write a ${String(p.type)}.`,
      };
    case 'pattern':
      return {
        rule: 'schema.pattern',
        path,
        message: `${at} has the wrong form: ${quote(e.data)}${describe(e)}`,
        fix: 'Write the value in the documented form.',
      };
    case 'anyOf':
      return {
        rule: 'schema.any-of',
        path,
        message: `${at} matches none of its allowed forms: ${quote(e.data)}${describe(e)}`,
        fix: 'Write the value in one of the documented forms.',
      };
    case 'uniqueItems':
      return { rule: 'schema.unique-items', path, message: `${at} lists an entry twice`, fix: 'Remove the duplicate.' };
    case 'minimum':
    case 'exclusiveMinimum':
    case 'maximum':
    case 'exclusiveMaximum':
      return {
        rule: 'schema.range',
        path,
        message: `${at} must be ${String(p.comparison)} ${String(p.limit)}`,
        fix: 'Use a value in range.',
      };
    case 'minItems':
    case 'minProperties':
    case 'minLength':
    case 'maxLength':
    case 'maxItems':
    case 'maxProperties':
      return {
        rule: 'schema.size',
        path,
        message: `${at} ${e.message ?? 'has the wrong size'}`,
        fix: 'Adjust its size.',
      };
    default:
      return {
        rule: `schema.${kebab(e.keyword)}`,
        path,
        message: `${at} ${e.message ?? 'is invalid'}`,
        fix: 'See the schema.',
      };
  }
}

/** Validates one parsed document; problems carry the line of the offending key. */
export function validateSchema(name: SchemaName, file: string, parsed: ParsedYaml): SpecProblem[] {
  const validate = validatorOf(name);
  if (validate(parsed.value)) return [];
  const errors = validate.errors ?? [];
  // `if` only says which branch applied; the branch's own error is reported. An `anyOf`
  // failure stands for the errors of its branches (same instance path), which are dropped.
  const anyOfAt = new Set(errors.filter((e) => e.keyword === 'anyOf').map((e) => e.instancePath));
  const kept = errors.filter(
    (e) =>
      e.keyword !== 'if' &&
      e.keyword !== 'propertyNames' &&
      (e.keyword === 'anyOf' || !anyOfAt.has(e.instancePath) || e.propertyName !== undefined),
  );
  return kept.map((e) => {
    const m = mapError(e, pointerToPath(e.instancePath, parsed.value));
    return problem('schema', m.rule, file, parsed.locate(m.path), m.message, m.fix);
  });
}
