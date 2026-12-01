// v0.8 agentic defence (plan-v0.8-security §4): contract suites for the watch's two seams. An
// adapter (`@asf/advisory-osv`, VS-4) passes these against recorded fixtures; the fakes pass them
// in `fakes/advisory.test.ts`. What every adapter must hold: nothing free-form crosses the seam
// (IDs and versions shape-checked), a down source throws `AdvisoryUnavailable` rather than answering
// empty, and a hostile row is rejected and counted, never returned.
import { ADVISORY_ALIASES_MAX, ADVISORY_ID_RE, ADVISORY_SEVERITIES, PACKAGE_TOKEN_RE } from '@asf/api';
import { describe, expect, it } from 'vitest';
import type { AdvisorySource, DependencyScanner, DepRow, LockfileText } from '../advisory.js';
import { AdvisoryUnavailable } from '../errors.js';

export interface AdvisorySourceContractEnv {
  make(): Promise<AdvisorySource>;
  /** A row the source knows one advisory for (a recorded fixture). */
  vulnerable: DepRow;
  /** A row it knows none for. */
  clean: DepRow;
  /** Makes the next `query` fail at the transport (the adapter must throw `AdvisoryUnavailable`). */
  takeDown(source: AdvisorySource): Promise<void>;
}

export function advisorySourceContract(name: string, env: AdvisorySourceContractEnv): void {
  describe(`advisorySourceContract: ${name}`, () => {
    it('answers a known row with shape-checked fields only, and a clean row with nothing', async () => {
      const src = await env.make();
      const hits = await src.query([env.vulnerable, env.clean]);
      expect(hits.length).toBeGreaterThan(0);
      for (const h of hits) {
        expect(h.row).toEqual(env.vulnerable);
        expect(h.id).toMatch(ADVISORY_ID_RE);
        expect(h.aliases.length).toBeLessThanOrEqual(ADVISORY_ALIASES_MAX);
        for (const a of h.aliases) expect(a).toMatch(ADVISORY_ID_RE);
        expect(ADVISORY_SEVERITIES).toContain(h.severity);
        for (const f of h.fixed) expect(f.version).toMatch(PACKAGE_TOKEN_RE);
        if (h.malicious) expect(h.fixed).toEqual([]);
        expect(Object.keys(h).sort()).toEqual(['aliases', 'fixed', 'id', 'malicious', 'published', 'row', 'severity']);
      }
    });

    it('an empty query answers empty', async () => {
      expect(await (await env.make()).query([])).toEqual([]);
    });

    it('a source that is down throws AdvisoryUnavailable, never an empty answer', async () => {
      const src = await env.make();
      await env.takeDown(src);
      await expect(src.query([env.vulnerable])).rejects.toBeInstanceOf(AdvisoryUnavailable);
    });
  });
}

export interface DependencyScannerContractEnv {
  make(): Promise<DependencyScanner>;
  /** A lockfile the scanner parses into `rows` (a recorded fixture). */
  lockfile: LockfileText;
  rows: DepRow[];
  /** A lockfile with one hostile name or version among good rows: rejected and counted. */
  hostile: { lockfile: LockfileText; good: DepRow[]; rejected: number };
  /** A file the scanner cannot parse: `unparsed`, never a throw. */
  garbage: LockfileText;
}

export function dependencyScannerContract(name: string, env: DependencyScannerContractEnv): void {
  describe(`dependencyScannerContract: ${name}`, () => {
    it('turns a lockfile into its rows, each shape-checked', async () => {
      const scan = await (await env.make()).scan([env.lockfile]);
      expect(scan.rows).toEqual(env.rows);
      expect(scan.rejected).toBe(0);
      expect(scan.unparsed).toEqual([]);
      for (const r of scan.rows) {
        expect(r.name).toMatch(PACKAGE_TOKEN_RE);
        expect(r.version).toMatch(PACKAGE_TOKEN_RE);
      }
    });

    it('rejects a hostile row and counts it; the rest stand', async () => {
      const scan = await (await env.make()).scan([env.hostile.lockfile]);
      expect(scan.rows).toEqual(env.hostile.good);
      expect(scan.rejected).toBe(env.hostile.rejected);
    });

    it('names a file it cannot parse as unparsed', async () => {
      const scan = await (await env.make()).scan([env.garbage]);
      expect(scan.rows).toEqual([]);
      expect(scan.unparsed).toEqual([env.garbage.path]);
    });
  });
}
