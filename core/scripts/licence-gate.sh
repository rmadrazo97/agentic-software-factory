#!/usr/bin/env bash
# Licence gate (plan §15): every production dependency of the shipped core must carry an
# allowed licence. license-checker-rseidelsohn cannot follow pnpm's symlinked layout, so this
# script installs the production dependencies from the frozen lockfile into a temporary,
# npm-style (hoisted) copy of the workspace and scans that.
set -euo pipefail

ALLOWED='MIT;ISC;Apache-2.0;BSD-2-Clause;BSD-3-Clause;Unlicense'

# Named exceptions, exact name@version, so any version change fails the gate until reviewed.
# BlueOak-1.0.0 (permissive, OSI-approved) via node-pg-migrate -> glob. See core/.build/notes/0a.md.
# 0BSD (public-domain equivalent, OSI-approved) via @peculiar/x509 -> tsyringe -> tslib (v0.6, the
# per-sandbox CA in @asf/proxy). See core/.build/notes/V6-0.md.
EXCEPTIONS='glob@13.0.7;lru-cache@11.5.4;minimatch@10.2.6;minipass@7.1.3;path-scurry@2.0.2;tslib@1.14.1'

core_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
repo_dir="$(cd "$core_dir/.." && pwd)"
checker="$core_dir/node_modules/.bin/license-checker-rseidelsohn"
[ -x "$checker" ] || { echo "licence-gate: run pnpm install first" >&2; exit 2; }

work="$(mktemp -d "${TMPDIR:-/tmp}/asf-licence.XXXXXX")"
trap 'rm -rf "$work"' EXIT

# Mirror the manifests only (no sources): core/ root, workspace packages, the packs the image copies.
mkdir -p "$work/core" "$work/packs"
cp "$core_dir/package.json" "$core_dir/pnpm-workspace.yaml" "$core_dir/pnpm-lock.yaml" "$work/core/"
manifests=()
for dir in "$core_dir"/packages/*/ "$core_dir/e2e/" "$repo_dir/packs/core/" "$repo_dir/packs/security/" \
  "$repo_dir/packs/new-product/"; do
  [ -f "$dir/package.json" ] || continue
  rel="${dir#"$repo_dir"/}"
  mkdir -p "$work/$rel"
  cp "$dir/package.json" "$work/$rel/package.json"
  manifests+=("$work/$rel/package.json")
done

(cd "$work/core" && pnpm install --frozen-lockfile --prod --ignore-scripts \
  --config.node-linker=hoisted --reporter=silent)

# Point the root manifest at the union of the packages' npm production dependencies, so the
# checker walks exactly the shipped tree from one root.
node - "$work/core/package.json" "${manifests[@]}" <<'NODE'
const fs = require('node:fs');
const [rootPath, ...manifests] = process.argv.slice(2);
const deps = {};
for (const file of manifests) {
  const pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const [name, spec] of Object.entries(pkg.dependencies ?? {})) {
    if (!String(spec).startsWith('workspace:')) deps[name] = '*';
  }
}
const root = JSON.parse(fs.readFileSync(rootPath, 'utf8'));
root.dependencies = deps;
delete root.devDependencies;
fs.writeFileSync(rootPath, JSON.stringify(root, null, 2));
NODE

"$checker" --start "$work/core" --production --excludePrivatePackages \
  --excludePackages "$EXCEPTIONS" --onlyAllow "$ALLOWED" --summary
echo "licence-gate: ok (allowed: $ALLOWED; named exceptions: $EXCEPTIONS)"
