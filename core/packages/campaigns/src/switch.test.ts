import { describe, expect, it } from 'vitest';
import { type CampaignDefinition, parseCampaignDefinition } from './definition.js';
import { campaignSwitch, prepareCampaign } from './switch.js';
import { deadCodeFixture } from './testing/fixtures.js';

function fixtureDefinition(): CampaignDefinition {
  const r = parseCampaignDefinition(deadCodeFixture().campaign);
  if (!r.ok) throw new Error(r.problems.join('; '));
  return r.value;
}

const on = { approveMerge: { maxLines: 40 }, ceilingMaxOpenPRs: 5 };

describe('off unless configured (inv-X-1, X-4)', () => {
  it('is off with no input, and off with neither the skill nor a scan', () => {
    expect(campaignSwitch(undefined)).toEqual({ state: 'off' });
    expect(campaignSwitch({ ...on, migrateAttached: false, scanSchedule: undefined })).toEqual({ state: 'off' });
  });

  it('is on with the skill attached, with or without a scan', () => {
    expect(campaignSwitch({ ...on, migrateAttached: true, scanSchedule: undefined })).toMatchObject({
      state: 'on',
      scan: false,
    });
    expect(campaignSwitch({ ...on, migrateAttached: true, scanSchedule: '17 3 * * 1' })).toMatchObject({
      state: 'on',
      scan: true,
      settings: on,
    });
  });

  it.each([
    ['a scan with no migrate skill', { ...on, migrateAttached: false, scanSchedule: '17 3 * * 1' }],
    ['an empty schedule', { ...on, migrateAttached: true, scanSchedule: ' ' }],
    [
      'a non-positive maxLines',
      { ...on, migrateAttached: true, scanSchedule: undefined, approveMerge: { maxLines: 0 } },
    ],
    ['a negative ceiling', { ...on, migrateAttached: true, scanSchedule: undefined, ceilingMaxOpenPRs: -1 }],
  ])('a half-on switch fails closed and names itself: %s', (_name, input) => {
    const s = campaignSwitch(input);
    expect(s.state).toBe('misconfigured');
    if (s.state === 'misconfigured') {
      expect(s.module).toBe('campaigns');
      expect(s.problems.length).toBeGreaterThan(0);
    }
  });
});

describe('prepareCampaign: size cap (CMP-3) and licences (L2)', () => {
  it('uses approveMerge.maxLines by default', () => {
    expect(prepareCampaign(fixtureDefinition(), on)).toEqual({
      ok: true,
      cap: { maxLines: 40, maxFiles: null, approveMergeMaxLines: 40 },
    });
  });

  it('lets a definition lower the cap but never raise it', () => {
    const d = fixtureDefinition();
    const lower = prepareCampaign({ ...d, limits: { maxLinesPerItem: 25, maxFilesPerItem: 3 } }, on);
    expect(lower).toMatchObject({ ok: true, cap: { maxLines: 25, maxFiles: 3 } });
    const higher = prepareCampaign({ ...d, limits: { maxLinesPerItem: 400 } }, on);
    expect(higher).toMatchObject({ ok: true, cap: { maxLines: 40 } });
  });

  it('without an approve-merge tier, needs an explicit cap or fails closed', () => {
    const d = fixtureDefinition();
    const none = { ...on, approveMerge: null };
    const r = prepareCampaign(d, none);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.module).toBe('campaigns');
    expect(prepareCampaign({ ...d, limits: { maxLinesPerItem: 60 } }, none)).toMatchObject({
      ok: true,
      cap: { maxLines: 60, approveMergeMaxLines: null },
    });
  });

  it('refuses a Moderne-licensed recipe before anything runs', () => {
    const d: CampaignDefinition = {
      ...fixtureDefinition(),
      source: {
        kind: 'openrewrite',
        recipes: [
          {
            module: 'org.openrewrite.recipe:rewrite-static-analysis',
            version: '2.20.0',
            recipe: 'org.openrewrite.staticanalysis.CommonStaticAnalysis',
          },
        ],
      },
    };
    const r = prepareCampaign(d, on);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problems.join()).toMatch(/rewrite-static-analysis.*moderne-source-available.*L2/);
  });
});
