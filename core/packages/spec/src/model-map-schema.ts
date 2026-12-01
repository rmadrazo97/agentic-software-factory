// v0.7 (plan-v0.7 §5, 3.2): the model map's `prices` and `monthlyBudgetUsd`, as JSON Schema.
//
// STUB until request V7-2 §1 is applied: `schemas/deployment/models.schema.json` (not V7-2's path)
// gains exactly these two properties and the `priceRow` definition, and `pnpm --filter @asf/spec
// generate` regenerates `generated/models.ts`. Until then `schemaOf('models')` adds them here, so
// ajv, the leaf walk and the subset table see one schema. Once the file has them this is a no-op
// (the file wins), and the request's last step deletes this module.
//
// A price row is strict (no fee, markup, multiplier or discount key: decision 42, inv-61) and every
// figure is positive. Six decimals and the provider's model-ID form are checked by the subset rows
// with the api's `pricesSchemaFor` (one rule set with the service).

/** The part of a JSON Schema node this module touches (schemas.ts's `SchemaNode` has both). */
interface SchemaRoot {
  readonly properties?: Readonly<Record<string, unknown>>;
  readonly $defs?: Readonly<Record<string, unknown>>;
}

const USD = { type: 'number', exclusiveMinimum: 0, maximum: 1_000_000 } as const;

export const PRICE_ROW_SCHEMA = {
  title: 'PriceRow',
  description:
    "The provider's list or contract price in USD per million tokens, and maxCallUsd: the dearest single call a person expects of the model. No other key (decision 42).",
  type: 'object',
  additionalProperties: false,
  required: ['input', 'output', 'cacheRead', 'cacheWrite', 'maxCallUsd'],
  properties: {
    input: { ...USD, description: 'USD per million input tokens.' },
    output: { ...USD, description: 'USD per million output tokens.' },
    cacheRead: { ...USD, description: 'USD per million cache-read tokens.' },
    cacheWrite: { ...USD, description: 'USD per million cache-write tokens.' },
    maxCallUsd: { ...USD, description: 'The dearest single call, in USD: prices a call that lost its count.' },
  },
} as const;

export const MODEL_MAP_V07_PROPERTIES = {
  prices: {
    description:
      'Concrete model ID -> its price row. Required with plan api; ignored with plan seat. Prices hold the provider price only.',
    type: 'object',
    minProperties: 1,
    maxProperties: 50,
    propertyNames: { type: 'string', maxLength: 128, pattern: '^[a-z0-9][a-z0-9._-]*(/[a-z0-9][a-z0-9._-]*)?$' },
    additionalProperties: { $ref: '#/$defs/priceRow' },
  },
  monthlyBudgetUsd: {
    ...USD,
    description: "The factory's monthly cap in USD, summed per UTC month. Required with plan api; ignored with seat.",
  },
} as const;

/** The model map schema with the v0.7 fields: unchanged when the file already has them. */
export function withModelMapV07<T extends SchemaRoot>(schema: T): T {
  if (schema.properties?.prices !== undefined) return schema;
  return {
    ...schema,
    $defs: { ...(schema.$defs ?? {}), priceRow: PRICE_ROW_SCHEMA },
    properties: { ...(schema.properties ?? {}), ...MODEL_MAP_V07_PROPERTIES },
  };
}
