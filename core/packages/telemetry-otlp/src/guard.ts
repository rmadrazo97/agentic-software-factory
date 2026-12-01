// The allow-list guard (plan inv-29, telemetry invariant 2). Every attribute, resource attributes
// included, passes through here: a key outside the list, a value of the wrong type, a value that
// fails its class, or a string that `mask` would change is dropped and counted. Nothing is
// rewritten: a masked value is still a value we did not mean to send.
import { ATTRIBUTE_ALLOW_LIST, checkValue, RESOURCE_ALLOW_LIST, type ValueClass } from '@asf/seams';

/** The one value check, in `@asf/api` since wave A (request ahead-v04-otlp item 5). */
export { checkValue };

export type AttrValue = string | number | boolean;
export type Attributes = Record<string, AttrValue>;

/** Why an attribute was dropped. Only the class is counted: a dropped key may itself be text. */
export type DropReason = 'unknown-key' | 'bad-type' | 'bad-value' | 'masked';

export interface DropCounts {
  'unknown-key': number;
  'bad-type': number;
  'bad-value': number;
  masked: number;
  /** Whole spans dropped: an unknown event name, an unusable ID. */
  span: number;
}

export function emptyDropCounts(): DropCounts {
  return { 'unknown-key': 0, 'bad-type': 0, 'bad-value': 0, masked: 0, span: 0 };
}

function filterWith(
  list: Readonly<Record<string, ValueClass>>,
  attrs: Readonly<Record<string, unknown>>,
  counts: DropCounts,
): Attributes {
  const out: Attributes = {};
  for (const key of Object.keys(attrs)) {
    const value = attrs[key];
    if (value === undefined) continue;
    const cls = Object.hasOwn(list, key) ? list[key] : undefined;
    if (cls === undefined) {
      counts['unknown-key'] += 1;
      continue;
    }
    const reason = checkValue(cls, value);
    if (reason !== null) {
      counts[reason] += 1;
      continue;
    }
    out[key] = value as AttrValue;
  }
  return out;
}

/** The span attributes that may leave; the rest are counted in `counts`. */
export function guardAttributes(attrs: Readonly<Record<string, unknown>>, counts: DropCounts): Attributes {
  return filterWith(ATTRIBUTE_ALLOW_LIST, attrs, counts);
}

/** The resource attributes that may leave: `service.name` and `deployment.environment.name` only. */
export function guardResource(attrs: Readonly<Record<string, unknown>>, counts: DropCounts): Attributes {
  return filterWith(RESOURCE_ALLOW_LIST, attrs, counts);
}
