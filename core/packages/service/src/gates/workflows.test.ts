// Rule 4 of the CI credential check (plan §11): one failing fixture per rule, plus the scope rules.
import { describe, expect, it } from 'vitest';
import { checkWorkflow, hasForeignSecret, isWorkflowPath } from './workflows.js';

const F = '.github/workflows/ci.yml';
const rules = (text: string) => checkWorkflow(F, text).map((f) => `${f.line}:${f.rule}`);

const GOOD = `name: ci
on:
  push:
  pull_request:
permissions:
  contents: read
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: pnpm test
        env:
          GH: \${{ secrets.GITHUB_TOKEN }}
`;

describe('checkWorkflow: in-scope rules', () => {
  it('passes a read-only push/pull_request workflow on a hosted runner', () => {
    expect(checkWorkflow(F, GOOD)).toEqual([]);
  });

  it('workflow-unparsable: bad YAML, no triggers, no jobs, aliases', () => {
    expect(rules('on: [push\njobs: {}')[0]).toMatch(/workflow-unparsable/);
    expect(rules('jobs:\n  a:\n    runs-on: ubuntu-latest\n')).toEqual(['1:workflow-unparsable']);
    expect(rules('on: push\npermissions: read-all\n')).toEqual(['1:workflow-unparsable']);
    expect(
      rules('on: push\npermissions: &p\n  contents: read\njobs:\n  a:\n    permissions: *p\n    runs-on: x\n'),
    ).toEqual(['3:workflow-unparsable']);
    expect(rules('- just a list\n')).toEqual(['1:workflow-unparsable']);
  });

  it('workflow-trigger: any trigger but push and pull_request', () => {
    const text = GOOD.replace('  pull_request:\n', '  pull_request_target:\n  workflow_dispatch:\n');
    expect(rules(text)).toEqual(['4:workflow-trigger', '5:workflow-trigger']);
    expect(rules(GOOD.replace('on:\n  push:\n  pull_request:\n', 'on: [push, issue_comment]\n'))).toEqual([
      '2:workflow-trigger',
    ]);
  });

  it('workflow-secret: a secret other than GITHUB_TOKEN, in an expression or an if', () => {
    expect(rules(GOOD.replace('secrets.GITHUB_TOKEN', 'secrets.NPM_TOKEN'))).toEqual(['14:workflow-secret']);
    expect(rules(GOOD.replace('secrets.GITHUB_TOKEN', 'toJSON(secrets)'))).toEqual(['14:workflow-secret']);
    expect(
      rules(GOOD.replace('      - run: pnpm test\n', "      - run: pnpm test\n        if: secrets.X != ''\n")),
    ).toEqual(['13:workflow-secret']);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, not a template
    expect(hasForeignSecret("${{ secrets['GITHUB_TOKEN'] }}", false)).toBe(false);
    expect(hasForeignSecret('echo no secrets here', false)).toBe(false);
    expect(hasForeignSecret('${{ secrets.DEPLOY', false)).toBe(true);
  });

  it('workflow-secrets-inherit', () => {
    const text = `on: pull_request
permissions: {}
jobs:
  call:
    uses: ./.github/workflows/build.yml
    secrets: inherit
`;
    expect(rules(text)).toEqual(['6:workflow-secrets-inherit']);
  });

  it('workflow-permissions-missing and workflow-permissions-write (top level and job level)', () => {
    expect(rules(GOOD.replace('permissions:\n  contents: read\n', ''))).toEqual(['1:workflow-permissions-missing']);
    expect(rules(GOOD.replace('contents: read', 'contents: write'))).toEqual(['5:workflow-permissions-write']);
    expect(rules(GOOD.replace('permissions:\n  contents: read', 'permissions: write-all'))).toEqual([
      '5:workflow-permissions-write',
    ]);
    const job = GOOD.replace(
      '    runs-on: ubuntu-latest\n',
      '    runs-on: ubuntu-latest\n    permissions:\n      id-token: write\n',
    );
    expect(rules(job)).toEqual(['10:workflow-permissions-write']);
    expect(rules(GOOD.replace('contents: read', 'contents: read\n  pull-requests: none'))).toEqual([]);
  });

  it('workflow-self-hosted: self-hosted labels, runner groups and expressions fail closed', () => {
    expect(rules(GOOD.replace('ubuntu-latest', '[self-hosted, linux]'))).toEqual(['9:workflow-self-hosted']);
    expect(rules(GOOD.replace('ubuntu-latest', '\n      group: big'))).toEqual(['9:workflow-self-hosted']);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, not a template
    expect(rules(GOOD.replace('ubuntu-latest', '${{ matrix.os }}'))).toEqual(['9:workflow-self-hosted']);
    expect(rules(GOOD.replace('    runs-on: ubuntu-latest\n', ''))).toEqual([]);
  });

  // AU-9 (plan-autonomy §1): a literal OS matrix is a hosted runner; anything else still fails closed.
  describe('AU-9: runs-on from a literal matrix', () => {
    const withMatrix = (matrix: string, runsOn = `\${{ matrix.os }}`) =>
      GOOD.replace('    runs-on: ubuntu-latest\n', `    strategy:\n      matrix:\n${matrix}    runs-on: ${runsOn}\n`);

    it('passes when every matrix value is a literal hosted label', () => {
      expect(rules(withMatrix('        os: [ubuntu-latest, macos-14, windows-latest]\n'))).toEqual([]);
      expect(rules(withMatrix('        os: [ubuntu-24.04]\n', `\${{matrix.os}}`))).toEqual([]);
      expect(
        rules(
          withMatrix(
            '        os: [ubuntu-latest]\n        include:\n          - os: macos-latest\n            extra: 1\n',
          ),
        ),
      ).toEqual([]);
      expect(rules(withMatrix('        include:\n          - os: macos-latest\n'))).toEqual([]);
    });

    it('fails a self-hosted value, an expression value or an expression matrix', () => {
      expect(rules(withMatrix('        os: [ubuntu-latest, self-hosted]\n'))).toEqual(['12:workflow-self-hosted']);
      expect(rules(withMatrix(`        os: [ubuntu-latest, "\${{ inputs.os }}"]\n`))).toEqual([
        '12:workflow-self-hosted',
      ]);
      expect(rules(withMatrix(`        os: \${{ fromJSON(vars.OSES) }}\n`))).toEqual(['12:workflow-self-hosted']);
      expect(rules(withMatrix('        os: [ubuntu-latest]\n        include:\n          - os: self-hosted\n'))).toEqual(
        ['14:workflow-self-hosted'],
      );
      expect(rules(withMatrix(`        include: \${{ fromJSON(vars.M) }}\n        os: [ubuntu-latest]\n`))).toEqual([
        '13:workflow-self-hosted',
      ]);
    });

    it('fails a key the matrix does not set, or an expression that is not a whole matrix key', () => {
      expect(rules(withMatrix('        node: [20, 22]\n'))).toEqual(['12:workflow-self-hosted']);
      expect(rules(withMatrix('        os: [ubuntu-latest]\n', `\${{ matrix.os }}-arm`))).toEqual([
        '12:workflow-self-hosted',
      ]);
      expect(rules(withMatrix('        os: [ubuntu-latest]\n', `\${{ github.event.inputs.os }}`))).toEqual([
        '12:workflow-self-hosted',
      ]);
    });
  });

  it('workflow-environment', () => {
    expect(
      rules(GOOD.replace('    runs-on: ubuntu-latest\n', '    runs-on: ubuntu-latest\n    environment: prod\n')),
    ).toEqual(['10:workflow-environment']);
  });

  it('workflow-external-reusable: only ./ reusable workflows', () => {
    const text = `on: push
permissions: {}
jobs:
  a:
    uses: octo/shared/.github/workflows/ci.yml@v1
  b:
    uses: ./.github/workflows/local.yml
`;
    expect(rules(text)).toEqual(['5:workflow-external-reusable']);
  });
});

describe('checkWorkflow: scope', () => {
  const unsafe = `permissions: write-all
jobs:
  deploy:
    runs-on: self-hosted
    environment: prod
    steps:
      - run: deploy \${{ secrets.DEPLOY_KEY }}
`;
  it('skips workflows that run only on schedule, workflow_dispatch, release or tags', () => {
    expect(rules(`on: [schedule, workflow_dispatch, release]\n${unsafe}`)).toEqual([]);
    expect(rules(`on:\n  push:\n    tags: ['v*']\n${unsafe}`)).toEqual([]);
  });

  it('skips a push limited to literal branch names outside factory/**', () => {
    expect(rules(`on:\n  push:\n    branches: [main, release]\n${unsafe}`)).toEqual([]);
  });

  it('checks a push to a glob, to factory/**, with branches-ignore, or unfiltered', () => {
    for (const on of [
      "on:\n  push:\n    branches: ['release/*']\n",
      'on:\n  push:\n    branches: [factory/ASF-1-x]\n',
      'on:\n  push:\n    branches-ignore: [main]\n',
      'on: push\n',
    ]) {
      expect(rules(`${on}${unsafe}`).length, on).toBeGreaterThan(0);
    }
  });

  it('checks a workflow with one in-scope trigger among out-of-scope ones', () => {
    expect(rules(`on: [schedule, pull_request]\n${unsafe}`)).toContain('1:workflow-trigger');
  });

  it('knows which files are workflows', () => {
    expect(isWorkflowPath('.github/workflows/ci.yml')).toBe(true);
    expect(isWorkflowPath('.github/workflows/ci.yaml')).toBe(true);
    expect(isWorkflowPath('.github/workflows/sub/ci.yml')).toBe(false);
    expect(isWorkflowPath('.github/workflows/README.md')).toBe(false);
  });
});
