// Shared test fixtures: a filled sheet block, a written consent, and temp folders.

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type OpenGate, openGate } from '../gate.js';
import type { InputKind } from '../inputs.js';
import { SHADOWING_PURPOSE } from '../purpose.js';

export const NOW = new Date('2026-12-01T10:00:00Z');
export const SUBJECT = 'person-7f3a';
export const OWNER = 'owner-b21c';
export const TASK = 'Rotate the staging TLS certificate';

export function sheet(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: 1,
    client: 'client-acme',
    size: 'startup',
    level: 'session-only',
    purposeLimitTerm: { signed: true, signedOn: '2026-11-01', documentRef: 'contract-2026-11#purpose' },
    worksCouncil: { exists: false },
    factoryOwners: [SUBJECT, OWNER],
    ...over,
  };
}

export function consent(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: 1,
    subjectRef: SUBJECT,
    task: TASK,
    form: 'written',
    signedOn: '2026-11-20',
    documentRef: 'consent-0042',
    purpose: SHADOWING_PURPOSE,
    inputs: ['session', 'document', 'transcript', 'typed-description', 'video', 'screenshot', 'terminal-cast'],
    ...over,
  };
}

/** Media level with both spikes passed. */
export function mediaSheet(over: Record<string, unknown> = {}): Record<string, unknown> {
  return sheet({ level: 'media', spikes: { localTranscriber: true, frameOcr: true }, ...over });
}

export function gate(sheetOver: Record<string, unknown> = {}, consentOver: Record<string, unknown> = {}): OpenGate {
  const r = openGate({
    sheet: sheet(sheetOver),
    consent: consent(consentOver),
    startedBy: SUBJECT,
    task: TASK,
    now: NOW,
  });
  if (!r.ok) throw new Error(`fixture gate refused: ${r.refusals.map((x) => x.code).join(', ')}`);
  return r.value;
}

export function mediaGate(inputs?: InputKind[]): OpenGate {
  return gate(mediaSheet(), inputs ? { inputs } : {});
}

export async function tempRoot(): Promise<{ dir: string; cleanup: () => Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), 'asf-shadowing-'));
  return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) };
}
