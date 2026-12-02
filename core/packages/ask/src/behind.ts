// "How many commits behind each cited file is" (design "Asking" 4). Plain git on the service's
// mirror, like the staleness script: the number of commits on the protected branch since the
// file's `source` commit, or, when the file has no usable `source`, since the last commit that
// changed the file (ours). A count git cannot give is reported as 0 (ours): "behind" is a hint
// beside a checked quote, never a gate.
import { git } from '@asf/seams';
import { readFrontmatter } from './frontmatter.js';

const SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

async function isAncestor(gitDir: string, a: string, b: string): Promise<boolean> {
  const r = await git(['merge-base', '--is-ancestor', a, b], { gitDir, check: false });
  return r.code === 0;
}

async function lastChange(gitDir: string, commit: string, path: string): Promise<string | null> {
  const r = await git(['log', '-1', '--format=%H', commit, '--', path], {
    gitDir,
    check: false,
    // The path is data: no pathspec magic (`:(glob)`, `*`), the literal name only.
    env: { GIT_LITERAL_PATHSPECS: '1' },
  });
  const sha = r.stdout.trim();
  return r.code === 0 && SHA.test(sha) ? sha : null;
}

export async function commitsBehind(i: {
  gitDir: string;
  commit: string;
  path: string;
  text: string;
}): Promise<number> {
  const fm = readFrontmatter(i.text);
  let base: string | null = null;
  if (fm.source && (await isAncestor(i.gitDir, fm.source, i.commit))) base = fm.source;
  if (!base) base = await lastChange(i.gitDir, i.commit, i.path);
  if (!base) return 0;
  const r = await git(['rev-list', '--count', `${base}..${i.commit}`], { gitDir: i.gitDir, check: false });
  const n = Number(r.stdout.trim());
  return r.code === 0 && Number.isInteger(n) && n >= 0 ? n : 0;
}
