// A writable copy of the pack for planting problems. Laid out as `<tmp>/packs/security` with
// `<tmp>/core/packages/script-monitor/src/sensor` linked to the real sensor, so the bundle's
// freshness check runs on the copy as it does in the repository.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { sensorSourceDir } from '../check.js';
import { PACK_ROOT } from '../root.js';

export class PackCopy {
  readonly base = mkdtempSync(join(tmpdir(), 'asf-pack-sec-'));
  readonly root = join(this.base, 'packs', 'security');

  constructor() {
    mkdirSync(this.root, { recursive: true });
    for (const d of ['agents', 'skills', 'templates', 'golden', 'pack.yaml', 'package.json']) {
      cpSync(join(PACK_ROOT, d), join(this.root, d), { recursive: true });
    }
    const sensor = sensorSourceDir(this.root);
    mkdirSync(dirname(sensor), { recursive: true });
    symlinkSync(sensorSourceDir(PACK_ROOT), sensor);
  }

  read(rel: string): string {
    return readFileSync(join(this.root, rel), 'utf8');
  }

  write(rel: string, text: string): void {
    mkdirSync(dirname(join(this.root, rel)), { recursive: true });
    writeFileSync(join(this.root, rel), text);
  }

  edit(rel: string, from: string | RegExp, to: string): void {
    const before = this.read(rel);
    const after = before.replace(from, to);
    if (after === before) throw new Error(`PackCopy.edit: ${String(from)} not found in ${rel}`);
    this.write(rel, after);
  }

  remove(): void {
    rmSync(this.base, { recursive: true, force: true });
  }
}
