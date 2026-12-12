// plan-ofs WP2a, P3 (§6.2): the schema walk. It visits every leaf of every vendored OFS schema and
// every x-asf schema (and the zod-backed deployment block's generated JSON Schema), and passes only
// if each leaf is classified enforced, inert or refused by a row of the profile table. It ports
// `S/subset-table.test.ts`.
import { readFileSync } from 'node:fs';
import { OFS_SCHEMA_FILES, VENDOR_DIR } from '@asf/ofs';
import { describe, expect, it } from 'vitest';
import { classify, PROFILE_DOCS, PROFILE_TABLE, type ProfileDocId } from './profile-table.js';
import { formatPath, parsePath, walkSchema } from './schema-walk.js';
import { DEPLOYMENT_SCHEMA_FILE, readXAsfSchema, X_ASF_SCHEMA_FILES, type XAsfSchemaFile } from './schemas.js';

const OFS = OFS_SCHEMA_FILES as readonly string[];
const source = (f: string): unknown => {
  if (OFS.includes(f)) return JSON.parse(readFileSync(new URL(`schemas/${f}`, VENDOR_DIR), 'utf8'));
  if ((X_ASF_SCHEMA_FILES as readonly string[]).includes(f) || f === DEPLOYMENT_SCHEMA_FILE)
    return readXAsfSchema(f as XAsfSchemaFile);
  return undefined;
};

describe('plan-ofs §6.2: the schema walk classifies every leaf', () => {
  for (const doc of PROFILE_DOCS) {
    it(`${doc}: every leaf has a row (enforced, inert or refused)`, () => {
      const walk = walkSchema(doc, source);
      expect(walk.leaves.length).toBeGreaterThan(0);
      const unclassified = walk.leaves.filter((leaf) => classify(doc, leaf).unclassified);
      expect(unclassified).toEqual([]);
      for (const leaf of walk.leaves) expect(['enforced', 'inert', 'refused']).toContain(classify(doc, leaf).class);
    });

    it(`${doc}: every row names a real leaf or subtree, and only refused rows cover subtrees`, () => {
      const walk = walkSchema(doc, source);
      const real = new Set([...walk.leaves, ...walk.inner]);
      for (const row of PROFILE_TABLE[doc].rows) {
        expect(real.has(row.path), `${doc}: row ${row.path} has no leaf`).toBe(true);
        if (row.subtree) expect(row.class, `${doc}: subtree row ${row.path}`).toBe('refused');
      }
      const paths = PROFILE_TABLE[doc].rows.map((r) => r.path);
      expect(new Set(paths).size).toBe(paths.length);
    });

    it(`${doc}: the recursion aliases are the schema's`, () => {
      expect(PROFILE_TABLE[doc].aliases ?? {}).toEqual(walkSchema(doc, source).aliases);
    });
  }

  it('every x-asf attachment point is an OFS extension slot, or a leaf for a zod-backed block', () => {
    for (const doc of PROFILE_DOCS) {
      const walk = walkSchema(doc, source);
      for (const [at, target] of Object.entries(PROFILE_TABLE[doc].attach ?? {})) {
        const segs = parsePath(at);
        if (segs[segs.length - 1] === 'x-asf') {
          expect(walk.extensionSlots, `${doc}: ${at}`).toContain(formatPath(segs.slice(0, -1)));
        } else {
          expect(walk.leaves, `${doc}: ${at}`).toContain(at);
        }
        expect(PROFILE_DOCS).toContain(target);
      }
    }
  });

  it('covers every OFS document schema and every x-asf schema', () => {
    const docs = new Set<string>(PROFILE_DOCS);
    for (const f of OFS) if (f !== 'common.schema.json') expect(docs.has(f), f).toBe(true);
    // An x-asf file is a document of its own or reached by $ref from one (operations from factory.x-asf).
    const reached = new Set<string>(docs);
    for (const d of PROFILE_DOCS) {
      const text = JSON.stringify(source(d));
      for (const m of text.matchAll(/"\$ref":"([^"#]+)/g)) if (m[1]) reached.add(m[1]);
    }
    for (const f of X_ASF_SCHEMA_FILES) expect(reached.has(f), f).toBe(true);
    expect(walkSchema('factory.x-asf.schema.json', source).leaves).toContain('operations.liveSteps');
  });

  it('the x-asf schemas have no extension slot of their own (no nested x- keys)', () => {
    for (const f of [...X_ASF_SCHEMA_FILES, DEPLOYMENT_SCHEMA_FILE])
      expect(walkSchema(f, source).extensionSlots, f).toEqual([]);
  });

  it('the plan §6.2 summary rows hold', () => {
    const cls = (d: ProfileDocId, p: string) => classify(d, p).class;
    expect(cls('factory.schema.json', 'repositories[].deferred')).toBe('refused');
    expect(cls('factory.schema.json', 'networkPolicy.deniedHosts[]')).toBe('refused');
    expect(cls('factory.schema.json', 'mcpServers.*.command')).toBe('refused');
    expect(cls('factory.schema.json', 'cloudProviders.aws.roleArn')).toBe('refused');
    expect(cls('factory.schema.json', 'workerDefaults.model')).toBe('refused');
    expect(cls('factory.schema.json', 'workerDefaults.harness.reasoningLevel')).toBe('refused');
    expect(cls('factory.schema.json', 'scorerDefaults.model')).toBe('refused');
    expect(cls('factory.schema.json', 'blueprint.stages.*.gates.*.prompt')).toBe('inert');
    expect(cls('factory.schema.json', 'blueprint.stages.*.to[].when')).toBe('enforced');
    expect(cls('worker.schema.json', 'spawnableBy[]')).toBe('refused');
    expect(cls('automation.schema.json', 'worker')).toBe('refused');
    expect(cls('runner.schema.json', 'setupCommands[]')).toBe('refused');
    expect(cls('runner.schema.json', 'platform.arch')).toBe('inert');
    expect(cls('scorer.schema.json', 'labels[].value')).toBe('refused');
    expect(cls('benchmark-suite.schema.json', '')).toBe('refused');
    expect(PROFILE_TABLE['harness.x-asf.schema.json'].rows.find((r) => r.path === 'digests.*')?.ps).toBe(true);
  });
});
