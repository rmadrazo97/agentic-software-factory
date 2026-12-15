// The pack build's synthetic-tree check (plan-ofs §8.2, WP4): a fixture `factory.yaml` with the
// union of the vendored blueprint fragments, one runner, and the packs' vendored files, read through
// the layers that exist so far: O1–O5 (`@asf/ofs`, strict `asf` reading), A1 (the x-asf schemas of
// the workers, the stages and the fixture), A2 (the profile table) and A3 (layout and path rules
// with every vendored file lock-listed, and the blueprint against its fragments). So an invalid
// vendored file fails when the pack is built, not at the owner's apply.
import { type Diagnostic, loadOfsTree, memoryTreeFs, parseMarkdownResource, parseYamlResource } from '@asf/ofs';
import { type BlueprintFragment, blueprintUnion, checkBlueprint } from './blueprint.js';
import type { FactoryDiagnostic } from './diagnostics.js';
import { checkLayout } from './fixed.js';
import { checkProfile } from './profile-table.js';
import { checkXAsf } from './schemas.js';

export interface PackCheckProblem {
  readonly code: string;
  readonly file: string;
  readonly path?: string;
  readonly message: string;
}

type Rec = Record<string, unknown>;
const isRecord = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The fixture's runner: the local VM (§6.2 `platform.linux.dockerImage`). */
export const SYNTHETIC_RUNNER = 'runners/sandbox.yaml';
const RUNNER = 'platform:\n  os: linux\n  linux:\n    dockerImage: asf-local-vm\nx-asf:\n  isolation: vm\n';

/** The fixture `factory.yaml` around a blueprint: profile 1, no repositories, no automation. */
export function syntheticFactory(blueprint: unknown, packs: readonly string[]): Rec {
  return {
    schemaVersion: '0.1',
    name: 'pack-build',
    description: 'The pack build check: the vendored packs in a minimal profile 1 tree.',
    repositories: [],
    networkPolicy: null,
    workerDefaults: {
      harness: { type: 'claude-code', model: 'tier/standard', 'x-asf': { version: '0.0.0' } },
      runner: 'sandbox',
    },
    blueprint,
    'x-asf': {
      profile: 1,
      packs: Object.fromEntries(packs.map((p) => [p, { git: `https://github.com/asf-packs/${p}`, ref: 'v0.0.0' }])),
    },
  };
}

const fromOfs = (d: Diagnostic): PackCheckProblem => ({
  code: d.code,
  file: d.file,
  ...(d.path ? { path: d.path.join('.') } : {}),
  message: d.message,
});
const fromFactory = (d: FactoryDiagnostic): PackCheckProblem => ({
  code: d.code,
  file: d.file,
  ...(d.path ? { path: d.path } : {}),
  message: d.message,
});

/**
 * Checks the vendored files of `packs` (`.factory/`-relative paths → text, as `vendorPack` maps
 * them) in a synthetic profile 1 tree. Errors only; an empty list means the fragments are valid.
 */
export function checkVendoredPacks(
  vendored: Readonly<Record<string, string>>,
  packs: readonly string[],
): PackCheckProblem[] {
  const out: PackCheckProblem[] = [];
  const fragments: BlueprintFragment[] = [];
  for (const pack of packs) {
    const file = `x-asf/packs/${pack}/blueprint.yaml`;
    const text = vendored[file];
    if (text === undefined) continue;
    const ds: Diagnostic[] = [];
    const doc = parseYamlResource(file, text, 'asf', ds);
    out.push(...ds.filter((d) => d.severity === 'error').map(fromOfs));
    if (doc) fragments.push({ pack, blueprint: doc.value });
  }
  const union = blueprintUnion(fragments);
  out.push(...union.diagnostics.map(fromFactory));
  if (!union.blueprint) return out;

  const factory = syntheticFactory(union.blueprint, packs);
  const tree: Record<string, string> = {
    ...vendored,
    'factory.yaml': JSON.stringify(factory, null, 2),
    [SYNTHETIC_RUNNER]: RUNNER,
  };
  // O1–O5.
  const ofs = loadOfsTree(memoryTreeFs(tree), { strictness: 'asf', defaultHarnessType: 'claude-code' });
  out.push(...ofs.diagnostics.filter((d) => d.severity === 'error').map(fromOfs));

  // A1 and A2: the fixture, every worker, every stage's x-asf.
  const a: FactoryDiagnostic[] = [];
  a.push(...checkXAsf('factory.x-asf.schema.json', factory['x-asf'], 'factory.yaml', 'x-asf'));
  a.push(...checkProfile('factory.schema.json', factory, 'factory.yaml'));
  const stages = isRecord(union.blueprint.stages) ? union.blueprint.stages : {};
  for (const [name, stage] of Object.entries(stages)) {
    const x = isRecord(stage) ? stage['x-asf'] : undefined;
    a.push(...checkXAsf('stage.x-asf.schema.json', x, 'factory.yaml', `blueprint.stages.${name}.x-asf`));
  }
  for (const [file, text] of Object.entries(vendored)) {
    if (!/^workers\/[^/]+\/worker\.md$/.test(file)) continue;
    const ds: Diagnostic[] = [];
    const doc = parseMarkdownResource(file, text, 'asf', ds);
    if (!doc) continue; // O2 reported it.
    a.push(...checkXAsf('worker.x-asf.schema.json', doc.value['x-asf'], file, 'x-asf'));
    a.push(...checkProfile('worker.schema.json', doc.value, file));
  }
  // A3: every vendored file is lock-listed; the fixture's own files are local.
  a.push(...checkLayout({ paths: Object.keys(tree).sort(), lockListed: new Set(Object.keys(vendored)) }));
  a.push(...checkBlueprint({ blueprint: union.blueprint, fragments }));
  out.push(...a.filter((d) => d.severity === 'error').map(fromFactory));
  return out;
}
