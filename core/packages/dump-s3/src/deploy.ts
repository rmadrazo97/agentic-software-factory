// The adapter as wiring builds it from `DeployConfig.dump` (plan v0.8 3.1; request ahead-v08-ops 5):
// bucket, prefix, region and the optional S3-compatible origin. The credential is always the host's
// instance role (IMDSv2), limited to put, get and list on the prefix: the config names none, and
// nothing here takes one. `recipients` and `at` are the service's (`ops/dump.ts`), not storage's.
import type { DumpStore } from '@asf/seams';
import { DumpStoreError } from '@asf/seams';
import { s3DumpStore } from './s3.js';

/** The storage fields of `DeployConfig.dump` (`@asf/api` `DeployDump`), structurally. */
export interface DeployDumpStorage {
  readonly adapter: string;
  readonly bucket: string;
  readonly prefix: string;
  readonly region: string;
  readonly endpoint?: string | undefined;
}

/** `wiring.ts`: `dumpStore: deploy.dump ? dumpStoreFromDeploy(deploy.dump) : undefined`. */
export function dumpStoreFromDeploy(dump: DeployDumpStorage): DumpStore {
  if (dump.adapter !== 's3') throw new DumpStoreError('refused', 'adapter');
  return s3DumpStore({
    bucket: dump.bucket,
    prefix: dump.prefix,
    region: dump.region,
    ...(dump.endpoint !== undefined ? { endpoint: dump.endpoint } : {}),
  });
}
