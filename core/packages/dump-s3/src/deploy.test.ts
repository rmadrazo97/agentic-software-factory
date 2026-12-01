// `dumpStoreFromDeploy` (plan v0.8 3.1): wiring's one call from `DeployConfig.dump`. No credential
// comes from the config (the instance role does), and only the `s3` adapter is built.
import { DumpStoreError } from '@asf/seams';
import { describe, expect, it } from 'vitest';
import { dumpStoreFromDeploy } from './deploy.js';
import { S3DumpStore } from './s3.js';

// `DeployConfig.dump` as wiring holds it (`@asf/api` `DeployDumpSchema`; api's tests pin its fields).
const dump = {
  adapter: 's3',
  bucket: 'acme-factory-dumps',
  prefix: 'asf/prod',
  region: 'eu-west-1',
  recipients: [`age1${'q'.repeat(58)}`],
  at: '02:30',
};

describe('dumpStoreFromDeploy', () => {
  it('builds the S3 adapter from the storage fields of DeployConfig.dump', () => {
    expect(dumpStoreFromDeploy(dump)).toBeInstanceOf(S3DumpStore);
    expect(dumpStoreFromDeploy({ ...dump, endpoint: 'https://s3.storage.example' })).toBeInstanceOf(S3DumpStore);
  });

  it('refuses another adapter and a bad bucket before any request', () => {
    expect(() => dumpStoreFromDeploy({ ...dump, adapter: 'gcs' })).toThrow(DumpStoreError);
    expect(() => dumpStoreFromDeploy({ ...dump, bucket: 'Bad_Bucket' })).toThrow(/refused/);
  });
});
