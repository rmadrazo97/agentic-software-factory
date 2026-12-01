// Release versions and image digests. A release is `MAJOR.MINOR.PATCH` only: no pre-release or
// build suffix, so a preview can never be ordered past a release (ours).

import { z } from 'zod';

const PART = '(0|[1-9][0-9]{0,5})';
export const ReleaseVersionSchema = z.string().regex(new RegExp(`^${PART}\\.${PART}\\.${PART}$`));
export type ReleaseVersion = z.infer<typeof ReleaseVersionSchema>;

/** An image pinned by digest (plan-v0.8 3.1, 3.6). A tag is never a release. */
export const ImageDigestSchema = z.string().regex(/^sha256:[0-9a-f]{64}$/);

/** The three numeric parts, or null when `v` is not a release version. */
export function parseVersion(v: string): readonly [number, number, number] | null {
  if (!ReleaseVersionSchema.safeParse(v).success) return null;
  const [a, b, c] = v.split('.').map(Number) as [number, number, number];
  return [a, b, c];
}

/** Negative, zero or positive as `a` is older than, equal to or newer than `b`. Throws on a non-version. */
export function compareVersions(a: string, b: string): number {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) throw new Error('compareVersions: not a release version');
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] as number) - (pb[i] as number);
    if (d !== 0) return d;
  }
  return 0;
}
