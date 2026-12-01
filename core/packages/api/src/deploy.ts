// v0.8 (plan-v0.8 3.1, 3.2, 3.6, §5 `config.ts`): the install's own deployment fields: the
// credential registry, the dump, the two page destinations, the tracker, the listener and the
// release channel. `DeployConfig` (config.ts) holds them, each optional so a v0.7 deploy file still
// types; an absent field fails closed where it is read. Schemas are strict: inv-82's "no field for
// an `age` identity" and inv-84's "no endpoint the service reads from" hold because no such key
// parses. Values (keys, tokens, webhook secrets) never sit here: files and Compose secrets only.
import { z } from 'zod';
import { AGE_IDENTITY_MARK, AGE_RECIPIENT_RE } from './dump.js';
import { KEY_PREFIX_RE, RepoSchema } from './ids.js';

/** A credential's registry name: what `Policy.apps.<app>.credentials` lists. */
export const CredentialNameSchema = z.string().regex(/^[a-z][a-z0-9-]{0,62}$/);

/** An absolute path to a 0600 file or a Compose secret (`/run/secrets/<name>`). */
const SecretFileSchema = z
  .string()
  .regex(/^\/[A-Za-z0-9._/-]+$/)
  .refine((p) => !p.split('/').includes('..'), { message: 'no `..` segment' });

const HostSchema = z
  .string()
  .max(253)
  .regex(/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/);

/**
 * One entry of the credential registry (3.1; identity 5, decision 7). A run gets only the names its
 * app lists, each bound to `host`, `methods` and `pathPrefixes` at the proxy (inv-79). The value
 * stays in `file`. `production` is always false: a production credential fails start, as does a
 * key with a known live prefix (identity's fixed check). v0.7's `modelKey.file` becomes `model`.
 */
export const DeployCredentialSchema = z
  .object({
    name: CredentialNameSchema,
    file: SecretFileSchema,
    host: HostSchema,
    methods: z.array(z.enum(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'])).min(1),
    pathPrefixes: z.array(z.string().regex(/^\/[A-Za-z0-9._~/-]*$/)).min(1),
    /** The header the proxy sets, e.g. `authorization` or `x-api-key` (lower case). */
    header: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),
    /** Who answers for the credential at the client: a role, never a person's name. */
    owner: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),
    /** When it rotates, as the client's own words for it: a date or `on-departure`. */
    rotatesOn: z.string().regex(/^(?:\d{4}-\d{2}-\d{2}|on-departure)$/),
    production: z.literal(false),
  })
  .strict();
export type DeployCredential = z.infer<typeof DeployCredentialSchema>;

const BUCKET_RE = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
const PREFIX_RE = /^[a-z0-9][a-z0-9._-]{0,62}(\/[a-z0-9][a-z0-9._-]{0,62}){0,3}$/;
const REGION_RE = /^[a-z]{2}(-[a-z0-9]+){1,3}$/;

/**
 * `DeployConfig.dump` (plan v0.8 3.1, inv-82; request ahead-v08-ops 3). Strict: there is no field
 * for an `age` identity, a key, a token or a secret, and no string in it may hold an identity. The credential is the host's
 * instance role (limited to put, get and list on `prefix`), so the config names none. `at` is the
 * nightly time in UTC. `endpoint` is for S3-compatible storage; absent means AWS S3 in `region`.
 */
export const DeployDumpSchema = z
  .object({
    adapter: z.literal('s3'),
    bucket: z.string().regex(BUCKET_RE),
    prefix: z.string().regex(PREFIX_RE),
    region: z.string().regex(REGION_RE),
    endpoint: z
      .url({ protocol: /^https$/ })
      .refine((u) => {
        const p = new URL(u);
        return !p.username && !p.password && !p.search && !p.hash && (p.pathname === '/' || p.pathname === '');
      }, 'an origin only: no credentials, path, query or fragment')
      .optional(),
    recipients: z.array(z.string().regex(AGE_RECIPIENT_RE)).min(1).max(4),
    at: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/),
  })
  .strict()
  .superRefine((c, ctx) => {
    if (JSON.stringify(c).toUpperCase().includes(AGE_IDENTITY_MARK)) {
      ctx.addIssue({ code: 'custom', message: 'an age identity never belongs in the host config (inv-82)' });
    }
  });
export type DeployDump = z.infer<typeof DeployDumpSchema>;

/** One page destination: an outbound, write-only webhook (inv-84). The secret part stays in `file`. */
export const DeployPageSchema = z
  .object({ url: z.url({ protocol: /^https$/ }), file: SecretFileSchema.optional() })
  .strict();
/** `pages: [ours, client]`: every page goes to both (inv-83). */
export const DeployPagesSchema = z.object({ ours: DeployPageSchema, client: DeployPageSchema }).strict();
export type DeployPages = z.infer<typeof DeployPagesSchema>;

/** The tracker door (3.2): one tracker repo, polled on one label; keys `<keyPrefix>-<n>`. */
export const DeployTrackerSchema = z
  .object({
    adapter: z.literal('github-issues'),
    repo: RepoSchema,
    label: z.string().regex(/^[a-z][a-z0-9-]{0,49}$/),
    keyPrefix: z.string().regex(KEY_PREFIX_RE),
  })
  .strict();
export type DeployTracker = z.infer<typeof DeployTrackerSchema>;
export const DEFAULT_TRACKER_LABEL = 'factory';
export const DEFAULT_KEY_PREFIX = 'GH';

/**
 * Where the API and MCP doors bind (3.1; request ahead-v08-people 2): `host` an IP literal, loopback
 * or private (RFC 1918, RFC 6598, fc00::/7), never `0.0.0.0`, `::`, link-local or public (checked at
 * start by V8-8's `checkListen`); `names` the DNS names people use, allowed in `Host`. No public
 * listener *(ours)*. Absent: loopback only, as before v0.8.
 */
export const DeployListenSchema = z
  .object({
    host: z.union([z.ipv4(), z.ipv6()]),
    names: z.array(z.string().regex(/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/)).max(8),
  })
  .strict();
export type DeployListen = z.infer<typeof DeployListenSchema>;

/** The release channel the install follows (3.6): `stable` only until a canary ring exists. */
export const RELEASE_CHANNELS = ['stable'] as const;
export type ReleaseChannel = (typeof RELEASE_CHANNELS)[number];

/**
 * The image the install runs (3.1, 3.6; request ahead-v08-kit 4): the client's mirror of it and the
 * promoted digest, never a tag. `repository` is `<registry>/<name>` (the mirror job's
 * `FACTORY_MIRROR_IMAGE`, the same pattern: `packs/kit` tests the two agree); `digest` the one in the
 * client's `factory-release.yaml`, which only a merged pull request changes. The host runs
 * `<repository>@<digest>`.
 */
export const IMAGE_REPOSITORY_RE = /^[a-z0-9][a-z0-9.-]*(:[0-9]+)?(\/[a-z0-9][a-z0-9._-]*)+$/;
export const IMAGE_DIGEST_RE = /^sha256:[0-9a-f]{64}$/;
export const DeployImageSchema = z
  .object({
    repository: z.string().max(255).regex(IMAGE_REPOSITORY_RE),
    digest: z.string().regex(IMAGE_DIGEST_RE),
  })
  .strict();
export type DeployImage = z.infer<typeof DeployImageSchema>;

/** The v0.8 deployment fields, as `DeployConfig` holds them. Each absent: fails closed where read. */
export interface DeployLaunchFields {
  /** The one GitHub organisation this install serves (inv-84: nothing of ours reaches two clients). */
  organisation?: string;
  credentials?: DeployCredential[];
  dump?: DeployDump;
  pages?: DeployPages;
  tracker?: DeployTracker;
  listen?: DeployListen;
  channel?: ReleaseChannel;
  /** The image pin (`DeployImageSchema`); absent: no pin is known, so none can be checked (V8-11). */
  image?: DeployImage;
}
