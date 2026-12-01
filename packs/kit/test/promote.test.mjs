// core/scripts/promote.sh (plan-v0.8 3.6, V8-12 acceptance: it refuses a 3-day-old release).
// The real script, the built @asf/release, a scratch pack repo with a bare `origin`, and a fake
// `crane` on the PATH that only records its arguments.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { commit, git, initRepo, REPO_ROOT, releaseDist, tempDir } from './helpers.mjs';

const SCRIPT = join(REPO_ROOT, 'core', 'scripts', 'promote.sh');
const DIST = releaseDist();
const DAY = 86_400_000;
const CUTTER = '11111111-1111-4111-8111-111111111111';
const SECOND = '22222222-2222-4222-8222-222222222222';
const DIGEST = `sha256:${'ab'.repeat(32)}`;
const IMAGE = 'ghcr.io/our-org/factory';

const cleanups = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
});

function setup({ ageDays, kind = 'regular', errorPages = 0, failedRuns = 0, totalRuns = 20 }) {
  const dir = tempDir(cleanups);
  const pack = initRepo(tempDir(cleanups));
  const packCommit = commit(pack, { 'pack.yaml': 'name: core\n' }, 'pack 1.4.0');
  const origin = tempDir(cleanups);
  git(origin, ['init', '-q', '--bare']);
  git(pack, ['remote', 'add', 'origin', origin]);
  const deployed = new Date(Date.now() - ageDays * DAY);
  const rec = {
    schema: 1,
    version: '1.4.0',
    kind,
    image: { digest: DIGEST },
    packCommit,
    publishedAt: new Date(deployed.getTime() - 3_600_000).toISOString(),
    cutBy: CUTTER,
    state: 'ring0',
    ring0: { deployedAt: deployed.toISOString() },
    soak: null,
    promotion: null,
    halt: null,
  };
  const files = {
    record: join(dir, '1.4.0.json'),
    channel: join(dir, 'stable.json'),
    signals: join(dir, 'signals.json'),
    operators: join(dir, 'operators.json'),
    notes: join(dir, '1.4.0.notes.txt'),
  };
  writeFileSync(files.record, `${JSON.stringify(rec, null, 2)}\n`);
  writeFileSync(
    files.signals,
    JSON.stringify({
      from: rec.ring0.deployedAt,
      to: new Date(Date.now() - 60_000).toISOString(),
      errorPages,
      failedRuns,
      totalRuns,
    }),
  );
  writeFileSync(files.operators, JSON.stringify([CUTTER, SECOND]));
  const bin = tempDir(cleanups);
  const craneLog = join(dir, 'crane.log');
  writeFileSync(join(bin, 'crane'), `#!/usr/bin/env bash\necho "$*" >> "${craneLog}"\n`, { mode: 0o755 });
  return { dir, pack, origin, packCommit, files, bin, craneLog, before: readFileSync(files.record, 'utf8') };
}

function promote(s, extra = [], env = {}) {
  const { CI: _ci, GITHUB_ACTIONS: _ga, ...rest } = process.env;
  const args = [
    SCRIPT,
    '--record',
    s.files.record,
    '--channel',
    s.files.channel,
    '--signals',
    s.files.signals,
    '--operators',
    s.files.operators,
    '--promoter',
    SECOND,
    '--notes',
    s.files.notes,
    '--image',
    IMAGE,
    '--pack-repo',
    s.pack,
    ...extra,
  ];
  const r = spawnSync('bash', args, {
    encoding: 'utf8',
    env: {
      ...rest,
      PATH: `${s.bin}:${process.env.PATH}`,
      ASF_RELEASE_DIST: DIST,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
      ...env,
    },
  });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

const stableTag = (s) =>
  spawnSync('git', ['-C', s.origin, 'rev-parse', '-q', '--verify', 'refs/tags/stable'], {
    encoding: 'utf8',
  }).stdout.trim();

/** Nothing moved and nothing written but (when halted) the record. */
function assertNothingMoved(s) {
  assert.equal(existsSync(s.craneLog), false, 'crane was called');
  assert.equal(stableTag(s), '', 'the pack tag moved');
  assert.equal(existsSync(s.files.channel), false, 'the channel was written');
  assert.equal(existsSync(s.files.notes), false, 'notes were written');
}

describe('promote.sh', { skip: DIST === null && '@asf/release is not built here' }, () => {
  it('refuses a 3-day-old release (V8-12 acceptance): nothing moves, nothing is written', () => {
    const s = setup({ ageDays: 3 });
    const r = promote(s);
    assert.equal(r.code, 3, r.err);
    assert.match(r.err, /refused: .*soak-too-short/);
    assertNothingMoved(s);
    assert.equal(readFileSync(s.files.record, 'utf8'), s.before);
  });

  it('--security on a regular release is refused, and never shortens its soak', () => {
    const s = setup({ ageDays: 3 });
    const r = promote(s, ['--security']);
    assert.equal(r.code, 3);
    assert.match(r.err, /security-flag-mismatch/);
    assert.match(r.err, /soak-too-short/);
    assertNothingMoved(s);
  });

  it('a security release keeps one day on ring 0: 12 hours is refused, 3 days with --security promotes', () => {
    const young = setup({ ageDays: 0.5, kind: 'security' });
    const r = promote(young, ['--security']);
    assert.equal(r.code, 3);
    assert.match(r.err, /soak-too-short/);
    assertNothingMoved(young);
    const noFlag = setup({ ageDays: 3, kind: 'security' });
    assert.equal(promote(noFlag).code, 3, 'without --security a security release soaks 7 days');
    const s = setup({ ageDays: 3, kind: 'security' });
    const ok = promote(s, ['--security']);
    assert.equal(ok.code, 0, ok.err);
  });

  it('an 8-day-old release with clean ring-0 counts moves stable and writes the counts into the notes', () => {
    const s = setup({ ageDays: 8 });
    const r = promote(s);
    assert.equal(r.code, 0, r.err);
    assert.equal(readFileSync(s.craneLog, 'utf8'), `tag ${IMAGE}@${DIGEST} stable\n`);
    assert.equal(stableTag(s), s.packCommit);
    const rec = JSON.parse(readFileSync(s.files.record, 'utf8'));
    assert.equal(rec.state, 'stable');
    assert.equal(rec.promotion.by, SECOND);
    assert.equal(rec.promotion.secondPerson, true);
    const channel = JSON.parse(readFileSync(s.files.channel, 'utf8'));
    assert.deepEqual(
      channel.history.map((e) => [e.version, e.digest]),
      [['1.4.0', DIGEST]],
    );
    const notes = readFileSync(s.files.notes, 'utf8');
    assert.match(notes, /^ERROR pages on ring 0: 0$/m);
    assert.match(notes, /^Failed runs on ring 0: 0 of 20; previous release: none \(first promotion\)$/m);
    // The next release is not newer than what is stable: refused.
    const again = promote(s);
    assert.equal(again.code, 3);
  });

  it('an ERROR page on ring 0 halts the release: the record says so and nothing moves', () => {
    const s = setup({ ageDays: 8, errorPages: 1 });
    const r = promote(s);
    assert.equal(r.code, 4, r.err);
    assert.match(r.err, /error-page/);
    const rec = JSON.parse(readFileSync(s.files.record, 'utf8'));
    assert.equal(rec.state, 'halted');
    assert.equal(rec.halt.reason, 'error-page');
    assertNothingMoved(s);
  });

  it('a rise in failed runs at soak end halts it too', () => {
    const s = setup({ ageDays: 8, failedRuns: 2 });
    const r = promote(s);
    assert.equal(r.code, 4, r.err);
    assert.equal(JSON.parse(readFileSync(s.files.record, 'utf8')).halt.reason, 'failed-runs-rose');
    assertNothingMoved(s);
  });

  it('a person promotes: refused in CI, and refused for the one who cut it when a second person exists', () => {
    const ci = setup({ ageDays: 8 });
    const r = promote(ci, [], { CI: 'true' });
    assert.equal(r.code, 3);
    assert.match(r.err, /promoter-not-person/);
    assertNothingMoved(ci);
    const self = setup({ ageDays: 8 });
    const args = ['--promoter', CUTTER];
    const t = promote(self, args);
    assert.equal(t.code, 3);
    assert.match(t.err, /second-person-required/);
    assertNothingMoved(self);
  });

  it('stale ring-0 counts promote nothing', () => {
    const s = setup({ ageDays: 8 });
    const sig = JSON.parse(readFileSync(s.files.signals, 'utf8'));
    writeFileSync(s.files.signals, JSON.stringify({ ...sig, to: new Date(Date.now() - 2 * 3_600_000).toISOString() }));
    const r = promote(s);
    assert.equal(r.code, 3);
    assert.match(r.err, /signals-stale/);
    assertNothingMoved(s);
  });

  it('--dry-run decides and prints, and moves and writes nothing', () => {
    const s = setup({ ageDays: 8 });
    const r = promote(s, ['--dry-run']);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /dry run: 1\.4\.0 would move stable/);
    assertNothingMoved(s);
    assert.equal(readFileSync(s.files.record, 'utf8'), s.before);
  });
});
