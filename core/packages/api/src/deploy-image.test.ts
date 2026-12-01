// `DeployConfig.image` (request ahead-v08-kit 4): the client's mirror and a digest, never a tag.
import { describe, expect, it } from 'vitest';
import { DeployImageSchema } from './deploy.js';

const DIGEST = `sha256:${'c'.repeat(64)}`;

describe('DeployImageSchema', () => {
  it('takes a registry path and a sha256 digest', () => {
    for (const repository of ['ghcr.io/acme/factory', 'registry.example:5000/a/b/factory'])
      expect(DeployImageSchema.safeParse({ repository, digest: DIGEST }).success).toBe(true);
  });

  it('refuses a tag, a digest in the path, a short digest, upper case, extra fields', () => {
    for (const bad of [
      { repository: 'ghcr.io/acme/factory:stable', digest: DIGEST },
      { repository: `ghcr.io/acme/factory@${DIGEST}`, digest: DIGEST },
      { repository: 'ghcr.io', digest: DIGEST },
      { repository: 'GHCR.io/acme/factory', digest: DIGEST },
      { repository: 'ghcr.io/acme/factory', digest: 'sha256:abc' },
      { repository: 'ghcr.io/acme/factory', digest: 'stable' },
      { repository: 'ghcr.io/acme/factory', digest: DIGEST, tag: 'stable' },
    ])
      expect(DeployImageSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });
});
