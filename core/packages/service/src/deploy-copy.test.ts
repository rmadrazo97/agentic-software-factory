// plan-ofs WP2a (§6.3): `@asf/api` holds a verbatim copy of the service's zod `DeploySchema`
// (`config.ts`), which WP6a switches to. Until then both exist, and this test proves they agree: the
// same JSON Schema, and the same verdict and issue paths on a set of good and bad deploy blocks.
// `config.ts` itself is not changed by WP2a.
import { DeploySchema as ApiDeploySchema } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ServiceConfigSchema } from './config.js';

/** The service's own `DeploySchema`: `deploy` is `preprocess(localDeployDefaults, DeploySchema).optional()`. */
function serviceDeploySchema(): z.ZodType {
  const deploy = ServiceConfigSchema.shape.deploy;
  const inner = deploy.unwrap() as unknown as { out: z.ZodType };
  return inner.out;
}

const json = (s: z.ZodType) => z.toJSONSchema(s, { unrepresentable: 'any', io: 'input' });

const SANDBOX = {
  adapter: 'e2b',
  e2bUrl: 'http://127.0.0.1:3000',
  templateId: 'asf-runner',
  templateDigest: 'build-1',
  maxConcurrent: 1,
  mirrors: ['registry.npmjs.org'],
};
const PROXY = {
  envoyBin: '/opt/asf/envoy/envoy',
  envoyDigest: `sha256:${'a'.repeat(64)}`,
  listenHost: '10.0.0.1',
  seatPort: 7470,
  envoyUser: { uid: 990, gid: 990 },
  runRoot: '/var/lib/asf/envoy',
};
const SEAT = { sshTarget: 'asf-seat@lima-asf', sshKeyPath: '/home/octo/.config/asf/seat-key' };

const SAMPLES: readonly unknown[] = [
  { sandbox: null, proxy: null },
  { mode: 'local', clientWork: false, sandbox: null, proxy: null },
  { sandbox: SANDBOX, proxy: PROXY, seatBox: SEAT },
  { sandbox: SANDBOX, proxy: null, seatBox: SEAT },
  { sandbox: SANDBOX, proxy: PROXY },
  { sandbox: { ...SANDBOX, e2bUrl: 'http://k:secret@127.0.0.1:3000' }, proxy: PROXY, seatBox: SEAT },
  { sandbox: { ...SANDBOX, mirrors: ['10.0.0.5'] }, proxy: PROXY, seatBox: SEAT },
  { sandbox: SANDBOX, proxy: { ...PROXY, listenHost: '0.0.0.0' }, seatBox: SEAT },
  { sandbox: null, proxy: null, harness: { digests: { '2.1.3': `sha256:${'b'.repeat(64)}` } } },
  { sandbox: null, proxy: null, harness: { digests: { '2.1.3': 'abc' } } },
  { sandbox: null, proxy: null, organisation: 'acme', channel: 'stable' },
  { sandbox: null, proxy: null, mode: 'elsewhere' },
  { sandbox: null, proxy: null, unknown: true },
  { sandbox: null, proxy: null, ask: {}, schedules: { nightly: '0 3 * * *' } },
  // `ask`: `false` and the older shapes pass; anything else does not.
  ...[false, { model: 'big' }, { enabled: true }, true, null, 'off'].map((ask) => ({
    sandbox: null,
    proxy: null,
    ask,
  })),
];

describe('plan-ofs WP2a: the @asf/api copy of DeploySchema matches the service one', () => {
  it('has the same JSON Schema', () => {
    expect(json(ApiDeploySchema)).toEqual(json(serviceDeploySchema()));
  });

  it('gives the same verdict and issue paths on good and bad deploy blocks', () => {
    const svc = serviceDeploySchema();
    const verdicts = SAMPLES.map((raw) => {
      const a = ApiDeploySchema.safeParse(raw);
      const s = svc.safeParse(raw);
      expect(a.success, JSON.stringify(raw)).toBe(s.success);
      if (!a.success && !s.success) {
        expect(a.error.issues.map((i) => i.path.join('.'))).toEqual(s.error.issues.map((i) => i.path.join('.')));
      }
      return a.success;
    });
    // The samples exercise both outcomes.
    expect(verdicts).toContain(true);
    expect(verdicts).toContain(false);
  });
});
