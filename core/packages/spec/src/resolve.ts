// Layer 3, resolve: references, `extends`, name equals path, every local policy listed, agent
// bodies. `core:` agent and skill names are checked against the CorePack shape (core-pack.ts);
// other packs are refused by the subset layer. The lock and `packs.allow` are resolve/packs.ts.
import type { SpecProblem } from '@asf/api';
import type { RefKind } from './core-pack.js';
import { BUILT_IN_CORE_PACK, builtInHas, CORE_PACK_ALIAS, splitRef } from './core-pack.js';
import type { Agent } from './generated/agent.js';
import type { Factory } from './generated/factory.js';
import type { Pack } from './generated/pack.js';
import type { Policy } from './generated/policy.js';
import type { DocPath } from './parse.js';
import { problem, quote } from './problems.js';
import type { ManifestFile, Tree } from './tree.js';

interface Ctx {
  readonly tree: Tree;
  readonly out: SpecProblem[];
  /** Pack aliases in scope; the current pack's own name inside a pack repo. */
  readonly aliases: ReadonlySet<string>;
  /** Inside a pack repo, the pack's own alias (bare names mean the same pack). */
  readonly ownPack: string | null;
}

function at(f: ManifestFile, path: DocPath): number {
  return f.parsed.locate(path);
}

function localExists(tree: Tree, kind: RefKind, name: string): boolean {
  if (kind === 'agent') return tree.agents.has(name);
  if (kind === 'skill') return tree.skills.has(name);
  return tree.policies.has(name);
}

function localPath(tree: Tree, kind: RefKind, name: string): string {
  if (kind === 'agent') return `${tree.base}agents/${name}.md`;
  if (kind === 'skill') return `${tree.base}skills/${name}/SKILL.md`;
  return `${tree.base}policies/${name}.yaml`;
}

function checkRef(ctx: Ctx, f: ManifestFile, path: DocPath, kind: RefKind, ref: string): void {
  const { alias, name } = splitRef(ref);
  const line = at(f, path);
  if (alias === null || alias === ctx.ownPack) {
    if (!localExists(ctx.tree, kind, name)) {
      ctx.out.push(
        problem(
          'resolve',
          'resolve.ref-dangling',
          f.path,
          line,
          `${kind} reference ${quote(ref)} names no file ${localPath(ctx.tree, kind, name)}`,
          `Add the ${kind} file or reference a pack ${kind} as <pack>:<name>.`,
        ),
      );
    }
    return;
  }
  if (!ctx.aliases.has(alias)) {
    ctx.out.push(
      problem(
        'resolve',
        'resolve.pack-unknown',
        f.path,
        line,
        ctx.ownPack === null
          ? `reference ${quote(ref)} names pack ${quote(alias)}, which spec.packs does not declare`
          : `reference ${quote(ref)} names another pack; packs cannot depend on packs`,
        ctx.ownPack === null
          ? 'Declare the pack under spec.packs or fix the alias.'
          : 'Use a bare name from this pack.',
      ),
    );
    return;
  }
  // Pack policies are refused by the subset layer; the built-in pack is checked for agents and skills.
  if (alias === CORE_PACK_ALIAS && ctx.ownPack === null && kind !== 'policy' && !builtInHas(kind, name)) {
    ctx.out.push(
      problem(
        'resolve',
        'resolve.ref-dangling',
        f.path,
        line,
        `the core pack has no ${kind} ${quote(name)}`,
        kind === 'agent'
          ? 'Use core:implementer.'
          : `Use one of the core skills: ${BUILT_IN_CORE_PACK.skills.join(', ')}.`,
      ),
    );
  }
}

function checkName(ctx: Ctx, f: ManifestFile, name: string): void {
  if (f.fileName !== null && f.fileName !== name) {
    ctx.out.push(
      problem(
        'resolve',
        'resolve.name-mismatch',
        f.path,
        at(f, ['metadata', 'name']),
        `metadata.name ${quote(name)} differs from the file name ${quote(f.fileName)}`,
        'Make metadata.name equal the file name.',
      ),
    );
  }
}

function checkAgent(ctx: Ctx, f: ManifestFile, runners: ReadonlySet<string> | null): void {
  const agent = f.parsed.value as Agent;
  checkName(ctx, f, agent.metadata.name);
  const spec = agent.spec;
  if (spec.extends !== undefined) {
    if (ctx.ownPack !== null) {
      ctx.out.push(
        problem(
          'resolve',
          'resolve.pack-extends',
          f.path,
          at(f, ['spec', 'extends']),
          'a pack agent cannot extend another agent',
          'Remove extends; copy what you need into this agent.',
        ),
      );
    } else {
      checkRef(ctx, f, ['spec', 'extends'], 'agent', spec.extends);
    }
  } else if ((f.body ?? '').trim() === '') {
    ctx.out.push(
      problem(
        'resolve',
        'resolve.agent-body',
        f.path,
        1,
        'the agent has no prompt: its Markdown body is empty and it extends nothing',
        'Write the prompt below the frontmatter, or set spec.extends.',
      ),
    );
  }
  if (spec.runner !== undefined && runners !== null && !runners.has(spec.runner)) {
    ctx.out.push(
      problem(
        'resolve',
        'resolve.runner-unknown',
        f.path,
        at(f, ['spec', 'runner']),
        `runner ${quote(spec.runner)} is not in factory.yaml spec.runners`,
        'Name a runner that factory.yaml declares.',
      ),
    );
  }
  (spec.skills ?? []).forEach((s, i) => {
    checkRef(ctx, f, ['spec', 'skills', i], 'skill', s);
  });
}

function missing(path: string, what: string, fix: string): SpecProblem {
  return problem('resolve', 'resolve.missing-file', path, null, `${what} is missing`, fix);
}

function resolveFactoryTree(tree: Tree, out: SpecProblem[]): void {
  const f = tree.factory;
  if (!f) {
    out.push(missing(`${tree.base}factory.yaml`, 'the Factory manifest', 'Add .factory/factory.yaml.'));
    return;
  }
  const factory = f.parsed.value as Factory;
  const spec = factory.spec;
  const ctx: Ctx = { tree, out, aliases: new Set(Object.keys(spec.packs ?? {})), ownPack: null };

  const listed = new Set<string>();
  (spec.policies ?? []).forEach((ref, i) => {
    checkRef(ctx, f, ['spec', 'policies', i], 'policy', ref);
    if (!ref.includes(':')) listed.add(ref);
  });
  for (const [name, p] of tree.policies) {
    if (!listed.has(name)) {
      out.push(
        problem(
          'resolve',
          'resolve.policy-unlisted',
          p.path,
          1,
          `local policy ${quote(name)} is not listed in factory.yaml spec.policies`,
          `Add ${quote(name)} to spec.policies, or delete the file.`,
        ),
      );
    }
  }
  for (const [laneName, lane] of Object.entries(spec.lanes)) {
    if (lane.agent !== undefined) checkRef(ctx, f, ['spec', 'lanes', laneName, 'agent'], 'agent', lane.agent);
    if (lane.intake !== undefined) checkRef(ctx, f, ['spec', 'lanes', laneName, 'intake'], 'skill', lane.intake);
  }
  const runners = new Set(Object.keys(spec.runners));
  for (const a of tree.agents.values()) checkAgent(ctx, a, runners);
  for (const p of tree.policies.values()) checkName(ctx, p, (p.parsed.value as Policy).metadata.name);
}

function resolvePackTree(tree: Tree, out: SpecProblem[]): void {
  const packFile = tree.pack as ManifestFile;
  const own = (packFile.parsed.value as Pack).metadata.name;
  const ctx: Ctx = { tree, out, aliases: new Set([own]), ownPack: own };
  for (const a of tree.agents.values()) checkAgent(ctx, a, null);
  for (const p of tree.policies.values()) checkName(ctx, p, (p.parsed.value as Policy).metadata.name);
}

/** Layer 3 over a tree that passed layers 1 and 2. */
export function resolveTree(tree: Tree): SpecProblem[] {
  const out: SpecProblem[] = [];
  if (tree.mode === 'pack') resolvePackTree(tree, out);
  else resolveFactoryTree(tree, out);
  return out;
}
