# Requests from ahead `v1x-accept` (plan-v1.x ACC, accept screen)

Built ahead as `packages/accept-screen` (`@asf/accept-screen`, deps: `@asf/api`, `zod`). Everything it needs and the tree lacks is in `src/proposed-contract.ts`; nothing outside the package imports it. Apply at v1.x wave 1 (contracts agent, then wiring agent). The plan's path is `packages/service/src/accept/{page,session,routes}.ts`; the files carry those names (plus `idp.ts`, `config.ts`, `server.ts`) so the coordinator can either move them under `service/src/accept/` or keep the package and treat it as an optional module (request 6).

## 1. api: `AcceptHandover` gains `url?` (plan-v1.x ACC "Paths")
- In this tree the hand-over type is `AcceptHandOver { key, command }` in `service/src/intake/accept.ts` (v0.3 moves it to `api/actions.ts` as `AcceptHandover`). Diff against the v0.3 shape:
```diff
 export const AcceptHandoverSchema = z.object({
   key: WorkItemKeySchema,
   command: z.string(),
+  /** The accept page link (`DeployConfig.accept.url` + `/accept/<key>`): the key only, no token, no brief text (ACC-3). */
+  url: z.url().optional(),
 }).strict();
```
- The link is built with `acceptLink(origin, key)` from this package (refuses anything that is not a key).

## 2. DeployConfig: `accept` (switch; plan-v1.x ACC "Seam, switch")
- `AcceptDeployConfigSchema` in `proposed-contract.ts`: `{ url, oauthClient, listen? }`, strict. `url` is the public origin (https, or http on loopback only; no path, query or credentials). `oauthClient` is a v0.8 credential-registry name (regex `^[a-z0-9][a-z0-9._-]{0,62}$`), never a value; the entry holds `kind` (`github-app` | `oauth-app`), client ID and the 0600 secret file. `listen` *(ours)* is `{ host: '127.0.0.1' | '::1', port }`, default `127.0.0.1:7463` (`DEFAULT_ACCEPT_LISTEN`); add `accept: 7463` to `DEFAULT_PORTS` if wanted.
- Absent: `resolveAcceptScreen(undefined, …)` returns null; wiring binds nothing (inv-X-1, X-2 hold: the default start never imports the package).
- Present and wrong: `AcceptScreenConfigError` (rule + field paths, `accept screen:` prefix) fails start (inv-X-4). Includes: identity client equal to the factory App's client ID (`factory-client`), missing registry entry, http off loopback.

## 3. service: the page's backend (in-process; no new door kind)
- Port `AcceptBackend { brief(key), accept(input) }` (`proposed-contract.ts`). The page never holds an API token.
- `brief(key)` → `AcceptBriefView { key, app, brief: BriefView | null, credentials: string[] }`: the `status` item view's `item.app` and `brief`, plus the credential names of `Policy.apps.<app>.credentials` (v0.8; names only). Proposed api addition: `AcceptBriefViewSchema` (or `credentials` on the `status` item output).
- `accept(input)` = the catalogue's `accept` action unchanged (`key, confirmKey, version, sha256, userToken`); the service keeps every check (typed key, version, hash, `verifyUserSession`, owner). Wiring calls the registered `accept` handler with a `Caller` for the page. Today `handleAccept` refuses every door but `cli` (`acceptDoorCheck`). Proposed, keeping `DOOR_KINDS` at three (ADR-0003):
```diff
 export interface Caller {
   door: Exclude<DoorKind, 'mcp'>;
+  /** v1.x ACC: the accept page calls `accept` in-process as the `cli` door's action; logs say so. */
+  via?: 'page';
   owner: { login: string; id: number };
   actor: Actor;
 }
```
  and `brief.accepted` data gains optional `via: 'page'` (an `api/events.ts` wave-0 change). Alternative with no type change: call with `door: 'cli'` and accept that the log does not tell page from terminal.
- `verifyUserSession` needs no change: the page signs in on the same identity-only client the CLI uses (`GitHubForgeOptions.identityClient`), so `accept` verifies the page's token exactly as the CLI's.

## 4. GitHub App setup (identity-only App)
- The page uses the web flow: the identity-only App needs a **callback URL** `<accept.url>/callback` and a **client secret** (the device flow needs neither). Its permissions stay none; "Expire user authorization tokens" stays on. The secret goes into the credential registry under the `oauthClient` name. Setup docs (`factory setup`, plan §2 step 4) should add both when `accept` is configured. PKCE (S256) is sent on every sign-in.

## 5. Doors (wiring agent)
- MCP `accept` tool and Slack `accept` command: when `accept` is configured, the hand-over carries `url` (request 1) next to the command. The page itself is the only place accept completes besides `factory accept`.

## 6. Build plumbing (only if the package is kept as a package)
- `core/tsconfig.json`: add `{ "path": "./packages/accept-screen" }` to `references` (today `pnpm build` skips it; `tsc -b packages/accept-screen` builds it).
- `.dependency-cruiser.cjs`: optional rule `accept-screen-imports-only-api` (`from ^packages/accept-screen/` to first-party other than `api`), and add it to whatever rule keeps optional modules out of the service core (inv-X-2: only `wiring.ts` may import it, by dynamic `import()`). Today the package passes the existing rules.
- `core/OWNERS`: an owner for `packages/accept-screen`.
- `pnpm-lock.yaml` already carries the importer (from `pnpm install` in the ahead worktree).
