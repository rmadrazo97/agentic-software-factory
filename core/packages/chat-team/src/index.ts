// @asf/chat-team: the chat door for a team (plan-v1.x CHT), built ahead on fakes. Importing it
// starts nothing; wiring loads it by dynamic `import()` only when `DeployConfig.chat` is set
// (inv-X-2), and `resolveChat(undefined)` is null (inv-X-1).
export {
  addressedText,
  checkTeamMessage,
  type GateVerdict,
  SeenIds,
  TEAM_DROP_REASONS,
  TEAM_IGNORE_REASONS,
  type TeamDropReason,
  type TeamIgnoreReason,
} from './channels.js';
export { OWNER_ONLY_COMMANDS, parseTeamCommand, type TeamCommand } from './commands.js';
export { ChatConfigError, type ChatConfigRule, type ResolvedChat, resolveChat } from './config.js';
export * from './contract.js';
export {
  createSlackPoster,
  linkedNotifier,
  startTeamDoor,
  type TeamDoor,
  type TeamDoorOptions,
  type TeamOutcome,
  type TeamPoster,
} from './door.js';
export {
  type ExternalItemInput,
  type ExternalStatusRefusal,
  externalItem,
  externalStatus,
  FAILED_REASON_FALLBACK,
  FAILED_REASON_OF,
  failedReason,
  staticAgentRegistry,
  statusWord,
} from './external-status.js';
export { type TeamInbound, toTeamInbound } from './inbound.js';
export { INSTALL_STATE_TTL_MS, type InstallRefusal, type InstallResult, SlackInstall } from './install.js';
export {
  ChatLinks,
  type ConfirmRefusal,
  LINK_CODE_TTL_MS,
  LINK_MAX_FAILURES,
  type LinkPreview,
  MemoryLinkStore,
  type PreviewRefusal,
} from './link.js';
export { escapeHtml, handleLinkGet, handleLinkPost, type PageAnswer } from './link-page.js';
export {
  createSlackWeb,
  type OAuthAccess,
  SLACK_API_BASE,
  SLACK_AUTHORIZE_URL,
  type SlackUser,
  type SlackWeb,
  SlackWebError,
} from './slack-web.js';
