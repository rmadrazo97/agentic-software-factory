// `@asf/pack-security`: the security add-on pack (plan-v1.x SEC; security README, "Security pack"
// and "Proactive defence"; decision 39). Off unless the factory lock pins it; nothing loads at import.
export { lintPack } from './check.js';
export { readGoldens, triageProblems, triageTitle, triageVerdict, VERDICTS, type Verdict } from './golden.js';
export { PACK_NAME } from './layout.js';
export {
  type LogGoldenCase,
  type LogRule,
  logTriageForced,
  logTriageProblems,
  logTriageTitle,
  readLogGoldens,
  ruleEntry,
} from './log-golden.js';
export { isPinned, type LockLike, loadSecurityPack, type SecurityPack, securityPackFor } from './pack.js';
export { formatPackProblem, PACK_RULES, PackError, type PackProblem, type PackRule, PinError } from './problems.js';
export { PACK_ROOT } from './root.js';
