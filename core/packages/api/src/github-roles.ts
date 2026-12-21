// GitHub sign-in, plan item 3 (decision github-signin §5.5): GitHub's five repository roles. A leaf
// module, so the catalogue (`actions.ts`, `whoami`'s `roles`) and the role table (`roles.ts`) both
// read it without a cycle.
import { z } from 'zod';

/**
 * GitHub's repository roles, weakest first. A custom role counts as its base role. On a personal
 * account a collaborator is always `write` and the owner `admin`; `read`, `triage` and `maintain`
 * need an organisation. Not a role: no access at all, which is `null` wherever a role is held.
 * On a public repository GitHub answers `read` for any account (spike §1), so whoever reads a role
 * counts `read` only when the collaborator check answers 204, and `null` otherwise.
 */
export const GITHUB_ROLES = ['read', 'triage', 'write', 'maintain', 'admin'] as const;
export type GitHubRole = (typeof GITHUB_ROLES)[number];
export const GitHubRoleSchema = z.enum(GITHUB_ROLES);
