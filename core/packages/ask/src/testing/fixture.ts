// A three-repo fixture on the seams `FakeForge`: a control repo, an app the asker can read
// (`shop`) and an app the asker cannot read (`payroll`). Canaries mark text that must never reach
// the mount: code, denied, forbidden, skill, non-Markdown, hidden-text and unreadable-repo files.
import type { Repo } from '@asf/api';
import { FakeForge } from '@asf/seams/fakes';
import { AccessForge } from './index.js';
import { MemoryAskLogStore } from './memory-store.js';

export const CONTROL: Repo = { owner: 'acme', name: 'control' };
export const SHOP: Repo = { owner: 'acme', name: 'shop' };
export const PAYROLL: Repo = { owner: 'acme', name: 'payroll' };

export const ASKER = { login: 'owner', id: 1001 } as const;
export const PERSON = '6f1c2a4e-3b5d-4c7e-8f90-a1b2c3d4e5f6';
export const DENY = ['context/secret/**', '*.pem'];

export const QUOTES = {
  deploys: 'Deploys go out through the release workflow on Tuesdays only.',
  ledger: '**Ledger**: the append-only record of every money movement.',
  orders: 'The `orders.status` column holds one of: open, paid, shipped, refunded.',
  shopAgents: 'Run `pnpm test:shop` before every pull request to the shop.',
  overdue: 'The current card processor contract ends in March 2026.',
} as const;

/** Text that must never be in the mount; each names where it came from. */
export const CANARIES = {
  code: 'CANARY-CODE invoices are rounded half-even before tax',
  denied: 'CANARY-DENIED the acquisition target is Globex',
  forbidden: 'CANARY-FORBIDDEN harness settings for claude live here',
  skill: 'CANARY-SKILL deploy step one is to tag the release',
  notMarkdown: 'CANARY-TXT plain text notes are not context',
  hidden: 'CANARY-HIDDEN​ this file hides a zero-width space',
  payroll: 'CANARY-PAYROLL salaries are paid on the 25th of each month',
  pem: 'CANARY-PEM a key file under context',
  big: 'CANARY-BIG a file over the size cap',
  appCode: 'CANARY-APPCODE export function refund() {}',
} as const;

export const CONTROL_FILES: Record<string, string> = {
  'AGENTS.md': `# Acme control repo\n\n${QUOTES.deploys}\n`,
  'context/glossary.md': `---\nsource: ${'0'.repeat(40)}\n---\n# Glossary\n\n${QUOTES.ledger}\n`,
  'context/system-map.md': `---\nstale_after: 2026-03-01\n---\n# System map\n\n${QUOTES.overdue}\n`,
  'context/decisions/0001-ledger.md': '# 0001 Ledger\n\nWe keep one ledger table per currency.\n',
  'context/secret/plan.md': `# Plan\n\n${CANARIES.denied}\n`,
  'context/keys/AGENTS.pem': CANARIES.pem,
  'context/notes.txt': CANARIES.notMarkdown,
  'context/hidden.md': `# Hidden\n\n${CANARIES.hidden}\n`,
  'context/big.md': `# Big\n\n${CANARIES.big}\n${'x'.repeat(300 * 1024)}\n`,
  'src/billing/invoice.ts': `// ${CANARIES.code}\nexport const round = 1;\n`,
  'src/billing/AGENTS.md': '# Billing\n\nInvoices are issued on the first working day.\n',
  '.claude/AGENTS.md': CANARIES.forbidden,
  'skills/deploy/AGENTS.md': CANARIES.skill,
};

export const SHOP_FILES: Record<string, string> = {
  'AGENTS.md': `# Shop\n\n${QUOTES.shopAgents}\n`,
  'context/data/orders.md': `# orders\n\n${QUOTES.orders}\n`,
  'src/refund.ts': `// ${CANARIES.appCode}\n`,
};

export const PAYROLL_FILES: Record<string, string> = {
  'AGENTS.md': `# Payroll\n\n${CANARIES.payroll}\n`,
  'context/data/salaries.md': `# salaries\n\n${CANARIES.payroll}\n`,
};

export interface AskFixture {
  fake: FakeForge;
  forge: AccessForge;
  store: MemoryAskLogStore;
  config: { controlRepo: Repo; apps: Record<string, { repo: Repo }>; deny: string[] };
  cleanup(): Promise<void>;
}

/**
 * The fixture. The asker reads `control` and `shop`, not `payroll`. Three later commits on the control repo
 * touch only code, so `AGENTS.md` is 3 behind its last change.
 */
export async function askFixture(): Promise<AskFixture> {
  const fake = new FakeForge({ owner: { login: ASKER.login, id: ASKER.id } });
  await fake.addRepo(CONTROL, CONTROL_FILES);
  await fake.addRepo(SHOP, SHOP_FILES);
  await fake.addRepo(PAYROLL, PAYROLL_FILES);
  for (let i = 1; i <= 3; i++) {
    await fake.pushAs(CONTROL, 'main', {
      authorId: ASKER.id,
      files: { [`src/later${i}.ts`]: `export const n = ${i};\n` },
    });
  }
  const forge = new AccessForge(fake);
  forge.allow(CONTROL, ASKER.id);
  forge.allow(SHOP, ASKER.id);
  return {
    fake,
    forge,
    store: new MemoryAskLogStore(),
    config: {
      controlRepo: CONTROL,
      apps: { control: { repo: { owner: 'acme', name: 'control' } }, shop: { repo: SHOP }, payroll: { repo: PAYROLL } },
      deny: DENY,
    },
    cleanup: () => fake.cleanup(),
  };
}
