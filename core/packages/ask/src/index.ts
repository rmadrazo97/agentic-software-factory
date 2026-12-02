// Module ASK (plan-v1.x §4): the read-only `ask` action, off unless `DeployConfig.ask` is present
// and the locked core pack holds `core:answer`. The service wires `createAsk` in only then.
export { commitsBehind } from './behind.js';
export * from './contract.js';
export { type Frontmatter, isOverdue, parseInstant, readFrontmatter } from './frontmatter.js';
export { type AskDeps, type AskModule, askRefusal, createAsk } from './handler.js';
export {
  buildMount,
  type Mount,
  MountError,
  type MountForge,
  type MountRepo,
  type MountSource,
  mountFiles,
  mountSources,
  mountTar,
} from './mount.js';
export {
  CONTEXT_DIR,
  CONTEXT_FILE,
  isMountable,
  type MountRefusal,
  mountRefusal,
  NOT_CONTEXT_SEGMENTS,
} from './paths.js';
export { PgAskLogStore, type PgClientLike, type PgPoolLike } from './pg-store.js';
export { type CheckedQuote, checkQuotes, type DropReason, parseAnswer, quoteWeakness, toClaims } from './quotes.js';
export {
  ASK_SWITCH_WRITERS,
  AskConfigError,
  type AskSwitch,
  askSwitch,
  parseDeployAsk,
  servedActions,
} from './switch.js';
