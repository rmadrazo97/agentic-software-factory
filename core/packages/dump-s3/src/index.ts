// @asf/dump-s3: the `DumpStore` adapter for S3-compatible storage (plan v0.8 3.1, owner call 2).
// Wiring builds it from `DeployConfig.dump` ({ bucket, prefix, region, endpoint? }); its credential
// is the host's instance role. The service half (`ops/dump.ts`, `ops/restore.ts`) encrypts with
// `age` before `put` and decrypts after `get`; this adapter refuses anything that is not `age`.
// The seam (`DumpStore`, `DumpStoreError`) and its rules are `@asf/seams`' (request ahead-v08-ops 1).
export { type CredentialSource, IMDS_URL, instanceRoleCredentials } from './credentials.js';
export { type DeployDumpStorage, dumpStoreFromDeploy } from './deploy.js';
export {
  DEFAULT_MAX_BYTES,
  DEFAULT_PART_SIZE,
  MAX_PARTS,
  MIN_PART_SIZE,
  S3DumpStore,
  type S3DumpStoreOptions,
  s3DumpStore,
} from './s3.js';
export type { AwsCredentials } from './sigv4.js';
