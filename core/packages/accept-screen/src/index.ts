// @asf/accept-screen: the accept screen of plan-v1.x ACC (security 5, decision 24). Off unless
// `DeployConfig.accept` is present (`resolveAcceptScreen` returns null and nothing is bound).

export {
  type AcceptBackend,
  type AcceptBriefView,
  AcceptBriefViewSchema,
  type AcceptDeployConfig,
  AcceptDeployConfigSchema,
  type AcceptHandover,
  CredentialNameSchema,
  DEFAULT_ACCEPT_LISTEN,
} from './backend.js';
export {
  AcceptScreenConfigError,
  type AcceptScreenLimits,
  type AcceptScreenOptions,
  type ChatPageAnswer,
  type ChatPageSession,
  type ChatPagesPort,
  DEFAULT_LIMITS,
  type IdentityClientCredential,
  type IdentityClientKind,
  type ResolveDeps,
  resolveAcceptScreen,
} from './config.js';
export { type ForgeIdentity, GitHubWebFlow, type IdentityRefusal, IdentityRefused, pkceChallenge } from './idp.js';
export { escapeHtml, show } from './page.js';
export { type AcceptScreen, acceptLink, createAcceptScreen } from './routes.js';
export { type RunningAcceptScreen, startAcceptScreen } from './server.js';
