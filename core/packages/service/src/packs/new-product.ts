// v1.x NPR (plan-v1.x §4 "NPR", wave 3 wiring): the pinned `new-product` add-on pack, as a `spec`
// step reads it. Off unless the factory lock and `factory.yaml` both pin it (spec resolve layer:
// `EffectiveConfig.addOnPacks['new-product']`); a pin that does not load (allow, commit, tree hash,
// `loadAddOnPack`) refuses the version at apply, naming the pack (inv-X-4).
//
// What a `spec` step gets while it is pinned: the skill's text after the core `spec` kit, and the
// skill's own Markdown files (the stack references, the two checklists, the templates) beside the
// worktree in `kit/new-product/`, never in it, so nothing of them is exported. Text only: no file
// of the pack is executed, and the skill adds no right (no tool, trigger, route or credential).
import { type EffectiveConfig, findHiddenText, type LockedPack, pathSegments } from '@asf/api';
import { type NewProductContents, PackRefused, type PackSource } from '../context.js';
import { packsAllowOf } from './allow.js';

export const NEW_PRODUCT_ALIAS = 'new-product' as const;
/** The skill whose text joins the `spec` kit: `new-product:new-product`. */
export const NEW_PRODUCT_SKILL = 'new-product';
/** Where the skill's files land beside the worktree (under the executor's `kit/` folder). */
export const NEW_PRODUCT_KIT_DIR = 'new-product';

export type { NewProductContents };

const SKILL_FILE = /^skills\/new-product\/((?:references|checklists|templates)\/[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.md)$/u;
/** At most this many support files and bytes each *(ours)*: the pack ships seven. */
export const NEW_PRODUCT_FILE_CAPS = { files: 32, bytes: 64 * 1024 } as const;

/**
 * The skill's support files from the pinned tree: `references/`, `checklists/` and `templates/`
 * Markdown directly in the skill folder, strict UTF-8, no hidden text, within the caps. Any other
 * file is never read. Throws on a file that breaks a rule (the pack is refused, fail closed).
 */
export function newProductSkillFiles(files: ReadonlyMap<string, Buffer | null>): Record<string, string> {
  const out: Record<string, string> = {};
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  for (const [raw, bytes] of [...files.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const path = raw.startsWith('./') ? raw.slice(2) : raw;
    const m = SKILL_FILE.exec(path);
    if (!m || bytes === null) continue;
    const rel = m[1] as string;
    if (pathSegments(rel) === null) throw new Error(`new-product pack refused: ${path}: not a plain path`);
    if (bytes.length > NEW_PRODUCT_FILE_CAPS.bytes) throw new Error(`new-product pack refused: ${path}: too large`);
    let text: string;
    try {
      text = decoder.decode(bytes);
    } catch {
      throw new Error(`new-product pack refused: ${path}: not UTF-8`);
    }
    if (findHiddenText(text).length > 0) throw new Error(`new-product pack refused: ${path}: hidden text`);
    out[rel] = text;
    if (Object.keys(out).length > NEW_PRODUCT_FILE_CAPS.files)
      throw new Error('new-product pack refused: too many skill files');
  }
  return out;
}

/** The pinned new-product pack of `config`, the rule that refused it, or null when not pinned. */
export async function newProductPackOf(
  ctx: { packSource?: Pick<PackSource, 'loadNewProduct'> },
  config: EffectiveConfig,
): Promise<{ pack: NewProductContents } | { rules: string[] } | null> {
  const lock: LockedPack<'new-product'> | undefined = config.addOnPacks?.[NEW_PRODUCT_ALIAS];
  if (!lock) return null;
  if (!ctx.packSource?.loadNewProduct) return { rules: ['pack-unavailable'] };
  try {
    return { pack: await ctx.packSource.loadNewProduct(lock, packsAllowOf(config)) };
  } catch (err) {
    return { rules: [err instanceof PackRefused ? `pack-${err.check}` : 'pack-unavailable'] };
  }
}

/**
 * The `spec` kit with the new-product skill after it, and a fixed line naming where its files are
 * (`../kit/new-product/` from the worktree). Null when the pack ships no such skill (refused).
 */
export function withNewProductSkill(kitText: string, np: NewProductContents, kitDirFromCwd: string): string | null {
  const skill = Object.hasOwn(np.pack.skills, NEW_PRODUCT_SKILL) ? np.pack.skills[NEW_PRODUCT_SKILL] : undefined;
  if (!skill || skill.name !== `${NEW_PRODUCT_ALIAS}:${NEW_PRODUCT_SKILL}`) return null;
  const where = `The new-product skill's files (references/, checklists/, templates/) are read-only in ${kitDirFromCwd}/${NEW_PRODUCT_KIT_DIR}/.`;
  const block = (t: string) => t.replace(/\n+$/u, '');
  return `${[kitText, skill.body, where].map(block).join('\n\n')}\n`;
}

/** The kit files of a `spec` step while the pack is pinned (`kit/new-product/<path>`, read-only). */
export function newProductKitFiles(np: NewProductContents): { pathRel: string; content: string; mode: number }[] {
  return Object.entries(np.files).map(([rel, content]) => ({
    pathRel: `${NEW_PRODUCT_KIT_DIR}/${rel}`,
    content,
    mode: 0o444,
  }));
}
