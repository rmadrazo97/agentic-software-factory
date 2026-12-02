// A draft as the drafting session would hand it over, for bundle tests.

import type { DraftInput } from '../bundle.js';

export function draft(over: Partial<DraftInput> = {}): DraftInput {
  return {
    taskSlug: 'rotate-staging-tls-cert',
    skillBody: [
      '---',
      'name: rotate-staging-tls-cert',
      'description: Rotate the staging TLS certificate before it expires.',
      '---',
      '',
      '1. Request a new certificate for `{domain}`.',
      '2. Write it to `deploy/staging/tls.pem` and bump `deploy/staging/VERSION`.',
      '3. Hand off: a person with the staging credential applies it.',
    ].join('\n'),
    steps: [
      { text: 'Request a certificate for {domain}', source: { kind: 'tool-call', ref: 'toolu_01' } },
      { text: 'Write tls.pem and bump VERSION', source: { kind: 'frame', ref: 'f-002', atSec: 61 } },
      { text: 'Apply on staging', source: { kind: 'transcript', ref: 'input-1:3' }, handoff: 'production-credential' },
    ],
    struckSteps: 1,
    variants: [
      { label: 'A', summary: 'renew via the CLI' },
      { label: 'B', summary: 'renew via the console' },
    ],
    chosenVariant: 'A',
    answers: {
      skipsACheck: { answer: false },
      usesPersonalCredential: { answer: false },
      bypassesReview: { answer: false },
    },
    newCommands: [{ value: 'certtool renew {domain}', sourceRef: 'toolu_01' }],
    newHosts: [{ value: 'acme.staging.internal', sourceRef: 'input-2:4' }],
    outcomeCheck: {
      summary: 'staging carries a new certificate and a bumped version',
      assertions: [
        { kind: 'file-contains', path: 'deploy/staging/tls.pem', text: 'BEGIN CERTIFICATE' },
        { kind: 'file-contains', path: 'deploy/staging/VERSION', text: '2' },
        { kind: 'file-absent', path: 'deploy/staging/tls.pem.old' },
      ],
    },
    selfTest: {
      recorded: { 'deploy/staging/tls.pem': 'BEGIN CERTIFICATE new', 'deploy/staging/VERSION': '2\n' },
      untouched: { 'deploy/staging/VERSION': '1\n' },
    },
    takes: 2,
    ...over,
  };
}
