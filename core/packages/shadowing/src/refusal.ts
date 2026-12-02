// Every check in this package fails closed and says why, with a stable code.

export interface Refusal {
  readonly code: string;
  readonly message: string;
}

export type Checked<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly refusals: Refusal[] };

export function refusal(code: string, message: string): Refusal {
  return { code, message };
}

/** Turns zod issues into refusals with one code; never echoes input values. */
export function schemaRefusals(
  code: string,
  issues: readonly { path: readonly PropertyKey[]; message: string }[],
): Refusal[] {
  return issues.map((i) =>
    refusal(code, `${i.path.length > 0 ? i.path.map(String).join('.') : '(root)'}: ${i.message}`),
  );
}

export class ShadowingRefused extends Error {
  readonly refusals: readonly Refusal[];
  constructor(refusals: readonly Refusal[]) {
    super(`shadowing refused: ${refusals.map((r) => r.code).join(', ')}`);
    this.name = 'ShadowingRefused';
    this.refusals = refusals;
  }
}
