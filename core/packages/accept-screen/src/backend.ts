// The service side of the accept page, and the ACC contract names this package implements. The
// schemas (`AcceptDeployConfigSchema`, `AcceptBriefViewSchema`, `DEFAULT_ACCEPT_LISTEN`,
// `CredentialNameSchema`, `AcceptHandover.url`) live in `@asf/api` since the v1.x wave 1 contracts
// (V1x contracts design §3) and are re-exported here for this package's callers.
import type { AcceptBriefView, ActionInput, ActionOutput } from '@asf/api';

export {
  type AcceptBriefView,
  AcceptBriefViewSchema,
  type AcceptDeployConfig,
  AcceptDeployConfigSchema,
  type AcceptHandover,
  CredentialNameSchema,
  DEFAULT_ACCEPT_LISTEN,
} from '@asf/api';

/**
 * The service side of the page. In the service it is the intake module, called in-process
 * (`accept/routes.ts` in the plan); the page never holds an API token. Not a contract: the wave 1
 * wiring builds it (V1x contracts design §3, ACC).
 *
 * `accept` is the catalogue's `accept` action, unchanged: the service still checks the typed key,
 * the version and hash against the stored draft, and the user token with one `GET /user`
 * (`Forge.verifyUserSession`). It throws `ApiError` to refuse. The page passes the token of its own
 * forge session; it never stores, logs or renders it.
 */
export interface AcceptBackend {
  /** The item and its latest brief; null when there is no such item. Read-only. */
  brief(key: string): Promise<AcceptBriefView | null>;
  accept(input: ActionInput<'accept'>): Promise<ActionOutput<'accept'>>;
}
