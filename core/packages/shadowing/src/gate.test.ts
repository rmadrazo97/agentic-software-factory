import { describe, expect, it } from 'vitest';
import { type GateRequest, isOpenGate, openGate } from './gate.js';
import { consent, mediaSheet, NOW, OWNER, SUBJECT, sheet, TASK } from './testing/fixtures.js';

function req(over: Partial<GateRequest> = {}): GateRequest {
  return { sheet: sheet(), consent: consent(), startedBy: SUBJECT, task: TASK, now: NOW, ...over };
}

function codes(r: ReturnType<typeof openGate>): string[] {
  return r.ok ? [] : r.refusals.map((x) => x.code);
}

describe('off unless configured', () => {
  it('is off with no sheet block', () => {
    expect(codes(openGate(req({ sheet: undefined })))).toEqual(['off']);
    expect(codes(openGate(req({ sheet: null })))).toEqual(['off']);
  });

  it('opens with a filled sheet and a written consent', () => {
    const r = openGate(req());
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(isOpenGate(r.value)).toBe(true);
      expect(r.value.certifiersRequired).toBe(2);
    }
  });

  it('does not accept a forged gate object', () => {
    const r = openGate(req());
    if (!r.ok) throw new Error('fixture');
    expect(isOpenGate({ ...r.value })).toBe(false);
  });

  it('refuses unknown sheet fields (strict)', () => {
    expect(codes(openGate(req({ sheet: sheet({ shadowEveryone: true }) })))).toContain('sheet-invalid');
  });
});

describe('K6: purpose limit, works council, DPO', () => {
  it('is off without the signed purpose-limit term', () => {
    expect(codes(openGate(req({ sheet: sheet({ purposeLimitTerm: undefined }) })))).toContain('purpose-term-missing');
    expect(
      codes(
        openGate(
          req({ sheet: sheet({ purposeLimitTerm: { signed: false, signedOn: '2026-11-01', documentRef: 'x' } }) }),
        ),
      ),
    ).toContain('sheet-invalid');
  });

  it('treats an unknown works-council answer as a refusal', () => {
    expect(codes(openGate(req({ sheet: sheet({ worksCouncil: undefined }) })))).toContain('works-council-unknown');
  });

  it('needs the works council written agreement where one exists, before the consent', () => {
    expect(codes(openGate(req({ sheet: sheet({ worksCouncil: { exists: true } }) })))).toContain(
      'works-council-agreement-missing',
    );
    const late = { exists: true, agreement: { writtenOn: '2026-11-25', documentRef: 'bv-7' } };
    expect(codes(openGate(req({ sheet: sheet({ worksCouncil: late }) })))).toContain('works-council-after-consent');
    const first = { exists: true, agreement: { writtenOn: '2026-11-10', documentRef: 'bv-7' } };
    expect(openGate(req({ sheet: sheet({ worksCouncil: first }) })).ok).toBe(true);
  });

  it('needs the DPO agreement at SMB size', () => {
    expect(codes(openGate(req({ sheet: sheet({ size: 'smb' }) })))).toContain('dpo-agreement-missing');
    expect(
      openGate(req({ sheet: sheet({ size: 'smb', dpo: { agreedOn: '2026-11-05', documentRef: 'dpo-1' } }) })).ok,
    ).toBe(true);
  });

  it('refuses agreements dated in the future', () => {
    const term = { signed: true, signedOn: '2027-01-01', documentRef: 'c' };
    expect(codes(openGate(req({ sheet: sheet({ purposeLimitTerm: term }) })))).toContain('purpose-term-future');
  });
});

describe('the person’s written consent', () => {
  it('refuses with no consent', () => {
    expect(codes(openGate(req({ consent: undefined })))).toEqual(['consent-missing']);
  });

  it('refuses an oral consent', () => {
    expect(codes(openGate(req({ consent: consent({ form: 'oral' }) })))).toContain('consent-not-written');
  });

  it('refuses any purpose but describing one named task', () => {
    for (const purpose of ['performance-scoring', 'appraisal', 'ranking', 'training-data']) {
      expect(codes(openGate(req({ consent: consent({ purpose }) })))).toContain('consent-purpose');
    }
  });

  it('refuses extra consent fields that could widen it', () => {
    expect(codes(openGate(req({ consent: consent({ alsoFor: 'appraisal' }) })))).toContain('consent-invalid');
  });

  it('refuses a withdrawn, expired or future consent', () => {
    expect(codes(openGate(req({ consent: consent({ withdrawnOn: '2026-11-30' }) })))).toContain('consent-withdrawn');
    expect(codes(openGate(req({ consent: consent({ expiresOn: '2026-11-30' }) })))).toContain('consent-expired');
    expect(codes(openGate(req({ consent: consent({ signedOn: '2026-12-02' }) })))).toContain('consent-future');
  });

  it('covers one named task only', () => {
    expect(codes(openGate(req({ task: 'Deploy production' })))).toContain('consent-task-mismatch');
    expect(openGate(req({ task: '  rotate the STAGING tls certificate ' })).ok).toBe(true);
  });

  it('is started by the person shadowed, nobody else', () => {
    expect(codes(openGate(req({ startedBy: OWNER })))).toContain('not-started-by-subject');
  });

  it('refuses a display name as subject reference', () => {
    expect(codes(openGate(req({ consent: consent({ subjectRef: 'Ana Silva' }) })))).toContain('consent-invalid');
  });
});

describe('two people certify', () => {
  it('refuses when no owner but the person shadowed can merge', () => {
    expect(codes(openGate(req({ sheet: sheet({ factoryOwners: [SUBJECT] }) })))).toContain('second-owner-missing');
  });

  it('lets a solo founder certify alone, flagged', () => {
    const r = openGate(req({ sheet: sheet({ size: 'solo', factoryOwners: [SUBJECT] }) }));
    expect(r.ok && r.value.certifiersRequired).toBe(1);
  });
});

describe('allowed inputs', () => {
  it('allows no media until both spikes pass (plan call 7)', () => {
    const r = openGate(req({ sheet: sheet({ level: 'media' }) }));
    if (!r.ok) throw new Error('fixture');
    expect(r.value.allowedInputs.has('video')).toBe(false);
    expect(r.value.allowedInputs.has('screenshot')).toBe(false);
    expect(r.value.allowedInputs.has('session')).toBe(true);
  });

  it('allows media at media level with both spikes and consent', () => {
    const r = openGate(req({ sheet: mediaSheet() }));
    if (!r.ok) throw new Error('fixture');
    expect(r.value.allowedInputs.has('video')).toBe(true);
    expect(r.value.allowedInputs.has('recorder-export')).toBe(false); // not in the consent
  });

  it('falls back by level: session only has no video, documents only has no session', () => {
    const s = openGate(
      req({ sheet: sheet({ level: 'session-only', spikes: { localTranscriber: true, frameOcr: true } }) }),
    );
    if (!s.ok) throw new Error('fixture');
    expect(s.value.allowedInputs.has('video')).toBe(false);
    const d = openGate(req({ sheet: sheet({ level: 'documents-only' }) }));
    if (!d.ok) throw new Error('fixture');
    expect([...d.value.allowedInputs].sort()).toEqual(['document', 'typed-description']);
  });

  it('refuses when the level and the consent share no input', () => {
    const r = openGate(req({ sheet: sheet({ level: 'documents-only' }), consent: consent({ inputs: ['session'] }) }));
    expect(codes(r)).toEqual(['no-allowed-inputs']);
  });
});
