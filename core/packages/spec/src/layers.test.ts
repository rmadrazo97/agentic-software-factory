// The layers on variants of the v0.1 files: schema, resolve, guardrails and the subset rows.
import { chatHistoryOn, formatSpecProblem } from '@asf/api';
import { describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import type { Lane } from './generated/factory.js';
import { validateFactory } from './loader.js';
import { filesOf, readDirFiles, V01_FIXTURE_DIR } from './testing/tree-files.js';
import type { V01Docs } from './testing/v01.js';
import { v01Docs, v01Files } from './testing/v01.js';

const target = { commit: 'b'.repeat(40), controlRepo: { owner: 'octocat', name: 'control' } };

function run(files: Map<string, Buffer | null>) {
  return validateFactory(files, target);
}
const rulesOf = (files: Map<string, Buffer | null>) => run(files).problems.map((p) => p.rule);
const briefs = (files: Map<string, Buffer | null>) => run(files).problems.map((p) => `${p.file}:${p.line} ${p.rule}`);

function agentFile(spec: Record<string, unknown>, body = 'Do the work.\n', name = 'helper'): string {
  return `---\n${stringify({ apiVersion: 'asf.dev/v1alpha1', kind: 'Agent', metadata: { name }, spec })}---\n${body}`;
}

describe('schema layer', () => {
  const factoryText = (extra: string) =>
    `apiVersion: asf.dev/v1alpha1\nkind: Factory\nmetadata: { name: owner }\nspec:\n${extra}`;

  it('refuses an unknown key at its line, and stops before later layers', () => {
    const files = v01Files(undefined, {
      '.factory/factory.yaml': factoryText(
        '  runners:\n    default:\n      harness: { type: claude-code, version: "1" }\n      model: tier/coding-mid\n      cpu: 2\n  lanes:\n    x: { triggers: [session] }\n',
      ),
    });
    expect(briefs(files)).toEqual(['.factory/factory.yaml:9 schema.unknown-key']);
  });

  it('maps the main ajv keywords to rules', () => {
    const cases: [string, string][] = [
      [
        'apiVersion: asf.dev/v2\nkind: Factory\nmetadata: { name: o }\nspec: { runners: { default: { harness: { type: claude-code, version: "1" }, model: tier/a } }, lanes: { a: { triggers: [session] } } }\n',
        'schema.const',
      ],
      [
        'apiVersion: asf.dev/v1alpha1\nkind: Factory\nmetadata: { name: o }\nspec: { lanes: { a: { triggers: [session] } } }\n',
        'schema.required',
      ],
      [
        factoryText(
          '  runners: { default: { harness: { type: claude-code, version: "1" }, model: tier/a }, Deep: { harness: { type: x, version: "1" }, model: tier/a } }\n  lanes: { a: { triggers: [session] } }\n',
        ),
        'schema.name',
      ],
      [
        factoryText(
          '  runners: { default: { harness: { type: claude-code, version: "^1" }, model: tier/a } }\n  lanes: { a: { triggers: [session] } }\n',
        ),
        'schema.pattern',
      ],
      [
        factoryText(
          '  runners: { default: { harness: { type: claude-code, version: "1" }, model: tier/a } }\n  lanes: { a: { triggers: [request] } }\n',
        ),
        'schema.required',
      ],
      [
        factoryText(
          '  runners: { default: { harness: { type: claude-code, version: "1" }, model: tier/a } }\n  lanes: { a: { triggers: [session] } }\n  apps: { a: { repo: "git@github.com:o/r" } }\n',
        ),
        'schema.any-of',
      ],
      [
        factoryText(
          '  runners: { default: { harness: { type: claude-code, version: "1" }, model: tier/a, limits: { maxTurns: 0 } } }\n  lanes: { a: { triggers: [session] } }\n',
        ),
        'schema.range',
      ],
      [
        factoryText(
          '  runners: { default: { harness: { type: claude-code, version: "1" }, model: tier/a } }\n  lanes: { a: { triggers: [nightly], agent: core:implementer } }\n',
        ),
        'schema.enum',
      ],
    ];
    for (const [text, rule] of cases) {
      expect(rulesOf(v01Files(undefined, { '.factory/factory.yaml': text })), text).toEqual([rule]);
    }
  });

  it('masks a secret quoted from a manifest value', () => {
    const token = `ghp_${'A'.repeat(36)}`;
    const files = v01Files((d) => {
      d.factory.spec.apps = { 'my-app': { repo: `https://github.com/o/r?t=${token}` } };
    });
    const out = run(files).problems.map(formatSpecProblem).join('\n');
    expect(out).toContain('schema.any-of');
    expect(out).not.toContain(token);
  });

  it('refuses hidden characters in a manifest', () => {
    const files = v01Files(undefined, {
      '.factory/models.yaml': 'provider: anthropic\nplan: seat\ntiers: { tier/coding-mid: "model\u202e-a" }\n',
    });
    expect(briefs(files)).toEqual(['.factory/models.yaml:3 parse.hidden-text']);
  });

  it('refuses an agent file without frontmatter', () => {
    const files = v01Files(undefined, { '.factory/agents/helper.md': 'just text' });
    expect(briefs(files)).toEqual(['.factory/agents/helper.md:1 parse.frontmatter']);
  });
});

describe('resolve layer', () => {
  it('refuses a missing factory.yaml and a listed policy with no file', () => {
    expect(rulesOf(v01Files(undefined, { '.factory/factory.yaml': null }))).toContain('resolve.missing-file');
    expect(rulesOf(v01Files(undefined, { '.factory/policies/local.yaml': null }))).toContain('resolve.ref-dangling');
  });

  it('checks references against the built-in core pack and declared packs', () => {
    expect(
      rulesOf(
        v01Files((d) => {
          (d.factory.spec.lanes.development as Lane).intake = 'core:triager';
        }),
      ),
    ).toContain('resolve.ref-dangling');
    expect(
      rulesOf(
        v01Files((d) => {
          (d.factory.spec.lanes.development as Lane).intake = 'tools:triage';
        }),
      ),
    ).toContain('resolve.pack-unknown');
    expect(
      rulesOf(
        v01Files((d) => {
          d.factory.spec.packs = {};
        }),
      ),
    ).toEqual(['resolve.pack-unknown', 'resolve.pack-unknown']);
  });

  it('checks names, listed policies and agent files', () => {
    expect(
      rulesOf(
        v01Files((d) => {
          d.policy.metadata.name = 'other';
        }),
      ),
    ).toEqual(['resolve.name-mismatch']);
    const extra = stringify({ ...v01Docs().policy, metadata: { name: 'extra' } });
    expect(rulesOf(v01Files(undefined, { '.factory/policies/extra.yaml': extra }))).toContain(
      'resolve.policy-unlisted',
    );
    const agentRules = rulesOf(
      v01Files(undefined, { '.factory/agents/helper.md': agentFile({ runner: 'fast', skills: ['missing'] }, '\n') }),
    );
    expect(agentRules).toEqual(
      expect.arrayContaining(['resolve.agent-body', 'resolve.runner-unknown', 'resolve.ref-dangling']),
    );
    const extending = rulesOf(
      v01Files(undefined, { '.factory/agents/helper.md': agentFile({ extends: 'core:implementer' }, '') }),
    );
    expect(extending).not.toContain('resolve.agent-body');
  });

  it('refuses files that break the layout and notes files outside it', () => {
    const report = run(v01Files(undefined, { '.factory/policies/local.yml': 'x: 1', '.factory/README.md': '# hi' }));
    expect(report.problems.map((p) => p.rule)).toEqual(['resolve.unexpected-file']);
    expect(report.notices.map((n) => `${n.file} ${n.rule}`)).toContain('.factory/README.md ignored-file');
  });
});

describe('guardrails layer', () => {
  it('accepts settings equal to their ceilings', () => {
    const files = v01Files((d) => {
      d.factory.spec.runners.default.limits = { maxTurns: 80, timeoutMinutes: 60 };
      (d.factory.spec.lanes.development as Lane).maxOpenPRs = 3;
    });
    expect(run(files).problems).toEqual([]);
  });

  it('refuses settings above a ceiling (checked, never clamped)', () => {
    const files = v01Files((d) => {
      d.factory.spec.runners.default.limits = { maxTurns: 81, timeoutMinutes: 61 };
      (d.factory.spec.lanes.development as Lane).maxOpenPRs = 4;
      (d.factory.spec.lanes.attended as Lane).maxOpenPRs = 5;
    });
    expect(rulesOf(files)).toEqual([
      'guardrail.ceiling-max-turns',
      'guardrail.ceiling-timeout',
      'guardrail.ceiling-max-open-prs',
      'guardrail.ceiling-max-open-prs',
    ]);
    expect(run(files).problems.every((p) => p.file === '.factory/factory.yaml' && p.line !== null)).toBe(true);
    expect(run(files).config).toBeNull();
  });

  it('refuses a model tier outside ceilings.models or missing from the model map', () => {
    expect(
      rulesOf(
        v01Files((d) => {
          d.factory.spec.runners.default.model = 'tier/coding-high';
          d.models.tiers['tier/coding-high'] = 'model-b';
        }),
      ),
    ).toEqual(['guardrail.ceiling-models']);
    expect(
      rulesOf(
        v01Files((d) => {
          d.models.tiers = { 'tier/other': 'model-b' };
        }),
      ),
    ).toEqual(['guardrail.model-unmapped']);
  });

  it('gates every app in a local policy and only listed apps', () => {
    expect(
      rulesOf(
        v01Files((d) => {
          d.factory.spec.apps = { 'my-app': { repo: '.' }, web: { repo: 'https://github.com/octocat/web' } };
        }),
      ),
    ).toEqual(['guardrail.app-ungated']);
    expect(
      rulesOf(
        v01Files((d) => {
          d.policy.spec.apps = { 'my-app': { triggers: ['request'] }, ghost: { triggers: ['request'] } };
          d.policy.spec.areas = [{ apps: ['phantom'], paths: ['db/**'], maxTier: 'full-review' }];
        }),
      ),
    ).toEqual(['guardrail.app-unknown', 'guardrail.app-unknown']);
  });

  it('refuses two apps on the same repo', () => {
    const files = v01Files((d) => {
      d.factory.spec.apps = {
        a: { repo: 'https://github.com/octocat/web' },
        b: { repo: 'https://github.com/Octocat/web.git' },
      };
      d.policy.spec.apps = { a: { triggers: ['request'] }, b: { triggers: ['request'] } };
    });
    expect(rulesOf(files)).toEqual(['guardrail.app-repo-duplicate']);
  });
});

type Edit = (d: V01Docs) => void;
const lanes = (d: V01Docs) => d.factory.spec.lanes as Record<string, Lane>;

// One case per §9 "Refused" entry: the edit, then a fragment of the refusal message.
const REFUSED: [string, Edit, string][] = [
  [
    'other runners',
    (d) => {
      d.factory.spec.runners.fast = { harness: { type: 'claude-code', version: '1' }, model: 'tier/coding-mid' };
    },
    'runs default and next only',
  ],
  // v0.7: limits.maxBudgetUsd and ceilings.maxBudgetUsd are enforced (budget.test.ts).
  [
    'ceilings.tools beyond raise',
    (d) => void Object.assign(d.policy.spec.ceilings ?? {}, { tools: ['raise', 'github'] }),
    'tool github: v0.5 registers only raise',
  ],
  [
    'another lane trigger',
    (d) => {
      lanes(d).development = { ...(lanes(d).development as Lane), triggers: ['request', 'backlog'] };
    },
    'trigger backlog',
  ],
  [
    'request and session in one lane',
    (d) => {
      lanes(d).development = { ...(lanes(d).development as Lane), triggers: ['request', 'session'] };
      delete lanes(d).attended;
    },
    'separate lanes',
  ],
  [
    // v0.8 agentic defence admits `alert`; `schedule` stays refused (it needs a clock).
    'another policy trigger',
    (d) => {
      d.policy.spec.apps = { 'my-app': { triggers: ['request', 'backlog'] } };
    },
    'trigger backlog',
  ],
  // v1.x TRG: scan lanes have one trigger each, a schedules-key name and no intake.
  [
    'a lane with schedule and alert',
    (d) => {
      lanes(d).scan = { triggers: ['schedule', 'alert'], agent: 'core:implementer', maxOpenPRs: 1 } as Lane;
    },
    'one trigger per lane',
  ],
  [
    'a scan lane with intake',
    (d) => {
      lanes(d).scan = {
        triggers: ['schedule'],
        agent: 'core:implementer',
        intake: 'core:triage',
        maxOpenPRs: 1,
      } as Lane;
    },
    'a scan lane has no intake',
  ],
  [
    'a second request lane',
    (d) => {
      lanes(d).more = structuredClone(lanes(d).development as Lane);
    },
    'a second request lane',
  ],
  [
    'a request lane not named development',
    (d) => {
      lanes(d).work = structuredClone(lanes(d).development as Lane);
      delete lanes(d).development;
    },
    'named work',
  ],
  [
    'another agent',
    (d) => {
      (lanes(d).development as Lane).agent = 'core:reviewer';
    },
    'uses core:implementer',
  ],
  [
    'a session lane with an agent',
    (d) => {
      (lanes(d).attended as Lane).agent = 'core:implementer';
    },
    "owner's own agent",
  ],
  [
    'a second policies entry',
    (d) => {
      d.factory.spec.policies = ['local', 'team'];
    },
    'reads only',
  ],
  [
    'a policy of another pack',
    (d) => {
      d.factory.spec.policies = ['extra:baseline', 'local'];
    },
    'policies of the core pack only',
  ],
  [
    'another pack',
    (d) => {
      d.factory.spec.packs = { ...d.factory.spec.packs, extra: { git: 'https://github.com/x/extra', ref: 'v1.0.0' } };
    },
    'loads one pack, core',
  ],
  [
    // v1.x MAP (wave 2 wiring): refused until a sandbox adapter boots an app's devcontainer.
    'apps.*.environment',
    (d) => {
      d.factory.spec.apps = { 'my-app': { repo: '.', environment: '.devcontainer/devcontainer.json' } };
    },
    'no sandbox adapter boots',
  ],
  [
    'a repo off GitHub',
    (d) => {
      d.factory.spec.apps = { 'my-app': { repo: 'https://gitlab.com/o/r' } };
    },
    'GitHub repos only',
  ],
  [
    'areas[].ship',
    (d) => {
      d.policy.spec.areas = [{ paths: ['a/**'], ship: ['@o/t'] }];
    },
    'reads levels per factory',
  ],
  [
    'areas[].build',
    (d) => {
      d.policy.spec.areas = [{ paths: ['a/**'], build: ['@o/t'] }];
    },
    'reads levels per factory',
  ],
  [
    'history: full',
    (d) => {
      d.policy.spec.dataBoundaries = { history: 'full' };
    },
    'never query git history',
  ],
  [
    'another harness',
    (d) => {
      d.factory.spec.runners.default.harness.type = 'opencode';
    },
    'only claude-code',
  ],
  [
    'another provider',
    (d) => {
      d.models.provider = 'other';
    },
    'only anthropic',
  ],
  [
    'another plan',
    (d) => {
      d.models.plan = 'api-key';
    },
    'the plans are api and seat',
  ],
];

describe('v0.2: the session lane number (review budget, plan-v0.2 §3.2 step 2)', () => {
  const fixture = (number: string, ceiling = 'maxOpenPRs: 3, ') => {
    const all = readDirFiles(V01_FIXTURE_DIR);
    const text = (f: string) => (all.get(f) ?? Buffer.from('')).toString('utf8');
    const factory = text('.factory/factory.yaml').replace(
      'attended: { triggers: [session], maxOpenPRs: 2 }',
      `attended: { triggers: [session]${number} }`,
    );
    const policy = text('.factory/policies/local.yaml').replace('maxOpenPRs: 3, ', ceiling);
    return new Map([
      ...all,
      ['.factory/factory.yaml', Buffer.from(factory)],
      ['.factory/policies/local.yaml', Buffer.from(policy)],
    ]);
  };

  it('is enforced: no inert notice for it, and it reaches the effective configuration', () => {
    const report = run(fixture(', maxOpenPRs: 3'));
    expect(report.problems).toEqual([]);
    expect(report.notices.filter((n) => n.message.includes('maxOpenPRs'))).toEqual([]);
    expect(report.config?.attended).toEqual({ maxOpenPRs: 3 });
  });

  it('above the ceiling is refused at its line with rule and fix, and gives no configuration', () => {
    const report = run(fixture(', maxOpenPRs: 4'));
    expect(report.problems.map(formatSpecProblem)).toEqual([
      ".factory/factory.yaml:15 guardrail.ceiling-max-open-prs lane 'attended' maxOpenPRs is 4, above the ceiling 3 " +
        'set by .factory/policies/local.yaml Lower it to 3 or less, or raise the ceiling in a local policy.',
    ]);
    expect(report.config).toBeNull();
  });

  it('0 is accepted: no slot, no review brief', () => {
    const report = run(fixture(', maxOpenPRs: 0'));
    expect(report.problems).toEqual([]);
    expect(report.config?.attended).toEqual({ maxOpenPRs: 0 });
  });

  it('a session lane with no number is accepted and gives no attended number (the service reads 0)', () => {
    const report = run(fixture(''));
    expect(report.problems).toEqual([]);
    expect(report.config?.attended).toBeNull();
  });

  it('with no ceiling set, the effective ceiling never clamps an accepted session number', () => {
    const report = run(fixture(', maxOpenPRs: 5', ''));
    expect(report.problems).toEqual([]);
    expect(report.config?.attended).toEqual({ maxOpenPRs: 5 });
    expect(report.config?.lane.maxOpenPRs).toBe(2);
    expect(report.config?.policy.ceilings.maxOpenPRs).toBe(5);
  });

  it('with no ceiling set and no session lane, the effective ceiling is the request lane number', () => {
    const report = run(
      v01Files((d) => {
        delete lanes(d).attended;
        delete d.policy.spec.ceilings?.maxOpenPRs;
      }),
    );
    expect(report.problems).toEqual([]);
    expect(report.config?.attended).toBeNull();
    expect(report.config?.policy.ceilings.maxOpenPRs).toBe(2);
  });
});

describe('v1.x TRG: schedule and alert validate (and switch nothing on: inv-X-1, X-3)', () => {
  it('any number of scan lanes, and schedule and alert in an app’s triggers', () => {
    const files = v01Files((d) => {
      lanes(d)['dead-code'] = { triggers: ['schedule'], agent: 'core:implementer', maxOpenPRs: 1 } as Lane;
      lanes(d)['script-alerts'] = { triggers: ['alert'], agent: 'core:implementer', maxOpenPRs: 1 } as Lane;
      d.policy.spec.apps = { 'my-app': { triggers: ['request', 'schedule', 'alert'] } };
    });
    expect(run(files).problems.filter((p) => p.rule === 'unsupported-in-v0.1')).toEqual([]);
  });

  it('wave 1 wiring: the scan lanes reach the configuration by name (absent without one, X1)', () => {
    const report = run(
      v01Files((d) => {
        lanes(d).nightly = { triggers: ['schedule'], agent: 'core:implementer', maxOpenPRs: 1 } as Lane;
        d.policy.spec.apps = { 'my-app': { triggers: ['request', 'schedule'] } };
      }),
    );
    expect(report.problems).toEqual([]);
    expect(report.config?.scanLanes).toEqual({ nightly: { trigger: 'schedule', agent: 'core:implementer' } });
    expect(run(v01Files()).config).not.toHaveProperty('scanLanes');
  });
});

describe('v1.x MAP wired (wave 2): roots and readers are enforced; environment stays refused', () => {
  const monorepo = (env?: string, readers: string[] = ['*']) =>
    v01Files((d) => {
      d.factory.spec.apps = {
        'my-app': { repo: '.', path: 'apps/web' },
        admin: { repo: '.', path: 'apps/admin', ...(env ? { environment: env } : {}) },
      };
      d.policy.spec.apps = {
        'my-app': { triggers: ['request'], readers },
        admin: { triggers: ['request'] },
      };
    });

  it('two apps of one monorepo with roots and readers reach the configuration', () => {
    const report = run(monorepo());
    expect(report.problems).toEqual([]);
    expect(report.config?.apps['my-app']?.path).toBe('apps/web');
    expect(report.config?.apps.admin?.path).toBe('apps/admin');
    expect(report.config?.policy.apps['my-app']?.readers).toEqual(['*']);
    expect(report.config?.policy.apps.admin).not.toHaveProperty('readers');
  });

  it('an environment is still refused (no adapter boots a devcontainer), and nothing applies', () => {
    const report = run(monorepo('.devcontainer/devcontainer.json'));
    expect(report.problems.map((p) => p.rule)).toContain('unsupported-in-v0.1');
    expect(report.config).toBeNull();
  });

  it.each([
    ['"*" with other names', ['*', 'admin']],
    ['an app reading itself', ['my-app']],
    ['an unknown reader', ['nobody']],
  ])('readers: %s is refused', (_name, readers) => {
    const report = run(monorepo(undefined, readers));
    expect(report.problems.length).toBeGreaterThan(0);
    expect(report.config).toBeNull();
  });

  it.each([['../web'], ['.github/web'], ['.factory']])('a root %s outside a plain app folder is refused', (path) => {
    const report = run(
      v01Files((d) => {
        d.factory.spec.apps = { 'my-app': { repo: '.', path } };
      }),
    );
    // The schema's path pattern or MAP's row refuses it; either way nothing applies.
    expect(report.problems.map((p) => p.rule).some((r) => r === 'unsupported-in-v0.1' || r === 'schema.pattern')).toBe(
      true,
    );
    expect(report.config).toBeNull();
  });

  // Fix round `fix-map-cur` (security review w23 finding 1): policy paths are app-relative once an
  // app has a root, so a path written repo-relative (starting with the root) would silently stop
  // matching. Validate refuses it at its line, naming the fix; an app-relative path applies.
  it('an area or auto-merge path that starts with its app root is refused; app-relative applies', () => {
    const rooted = (paths: [string, ...string[]], auto: string[]) =>
      run(
        v01Files((d) => {
          d.factory.spec.apps = { 'my-app': { repo: '.', path: 'apps/web' } };
          d.policy.spec.areas = [{ paths, maxTier: 'full-review' }];
          d.policy.spec.mergeTiers = {
            ...d.policy.spec.mergeTiers,
            autoMerge: { paths: auto, maxLines: 10, require: [] },
          } as never;
        }),
      );
    const bad = rooted(['apps/web/payments/**'], ['./apps/web/docs/**']);
    expect(bad.problems.filter((p) => p.rule === 'guardrail.policy-path-app-root')).toHaveLength(2);
    expect(bad.problems.find((p) => p.rule === 'guardrail.policy-path-app-root')?.message).toContain(
      'policy paths are relative to the app root',
    );
    expect(bad.config).toBeNull();
    const good = rooted(['payments/**'], ['docs/**']);
    expect(good.problems.map((p) => p.rule)).not.toContain('guardrail.policy-path-app-root');
  });

  it('the same repo and root twice is a duplicate (a trailing / does not hide it)', () => {
    const report = run(
      v01Files((d) => {
        d.factory.spec.apps = { 'my-app': { repo: '.', path: 'apps/web' }, admin: { repo: '.', path: 'apps/web/' } };
        d.policy.spec.apps = { 'my-app': { triggers: ['request'] }, admin: { triggers: ['request'] } };
      }),
    );
    expect(report.problems.map((p) => p.rule)).toContain('guardrail.app-repo-duplicate');
    expect(report.config).toBeNull();
  });

  it('one repo named by two apps without a path is a duplicate (the v0.8 key)', () => {
    const report = run(
      v01Files((d) => {
        d.factory.spec.apps = { 'my-app': { repo: '.' }, admin: { repo: '.' } };
        d.policy.spec.apps = { 'my-app': { triggers: ['request'] }, admin: { triggers: ['request'] } };
      }),
    );
    expect(report.problems.map((p) => p.rule)).toContain('guardrail.app-repo-duplicate');
  });
});

describe('v1.x CHT: chat.history is set in the factory code (decision 65; absent: off, inv-X-1)', () => {
  it('absent: the configuration carries no chat block, so history reads off', () => {
    const report = run(v01Files());
    expect(report.problems).toEqual([]);
    expect(report.config).not.toHaveProperty('chat');
    expect(chatHistoryOn(report.config)).toBe(false);
  });

  it.each([
    [{ history: true }, true],
    [{ history: false }, false],
    [{}, false],
  ])('chat: %j validates, with no notice, and reads history %s', (chat, on) => {
    const report = run(
      v01Files((d) => {
        (d.factory.spec as { chat?: object }).chat = chat;
      }),
    );
    expect(report.problems).toEqual([]);
    expect(report.config?.chat).toEqual({ history: on });
    expect(chatHistoryOn(report.config)).toBe(on);
  });

  it.each([
    ['a string', { history: 'yes' }, 'schema.type'],
    ['an unknown key', { history: true, channels: ['C0TEAMCH1'] }, 'schema.unknown-key'],
  ])('refuses %s', (_n, chat, rule) => {
    const files = v01Files((d) => {
      (d.factory.spec as { chat?: object }).chat = chat;
    });
    expect(rulesOf(files)).toEqual([rule]);
  });
});

describe('subset layer: refused (unsupported-in-v0.1)', () => {
  it.each(REFUSED)('%s', (_name, edit, fragment) => {
    const problems = run(v01Files(edit)).problems;
    const subset = problems.filter((p) => p.rule === 'unsupported-in-v0.1');
    expect(subset.length, JSON.stringify(problems)).toBeGreaterThan(0);
    expect(subset.map((p) => p.message).join('\n')).toContain(fragment);
    expect(subset.every((p) => p.layer === 'subset' && p.line !== null)).toBe(true);
  });

  // AU-8 (issue 29): a local skill no app lists is no longer refused; it is noted as not loaded.
  it('refuses local agents (and extends) and reports the agent once; a local skill no app lists is not loaded', () => {
    const files = v01Files(undefined, {
      '.factory/agents/helper.md': agentFile({ extends: 'core:implementer', tools: ['github'] }, ''),
      '.factory/skills/deploy/SKILL.md': '---\nname: deploy\ndescription: x\n---\nbody\n',
      '.factory/skills/deploy/notes.txt': 'kept with the skill',
    });
    expect(briefs(files)).toEqual(['.factory/agents/helper.md:2 unsupported-in-v0.1']);
    expect(run(files).notices.map((n) => `${n.file}:${n.line} ${n.rule}`)).toContain(
      '.factory/skills/deploy/SKILL.md:1 skill-not-loaded',
    );
  });
});

describe('subset layer: v0.5 moves', () => {
  it('enforces the raise caps (no inert notice) and carries them', () => {
    const report = run(
      v01Files((d) => {
        Object.assign(d.policy.spec.ceilings ?? {}, { maxRaisedPerDay: 0, maxOpenRaised: 5 });
      }),
    );
    expect(report.problems).toEqual([]);
    expect(report.notices.filter((n) => n.message.includes('Raised'))).toEqual([]);
    expect(report.config?.policy.ceilings).toMatchObject({ maxRaisedPerDay: 0, maxOpenRaised: 5 });
  });

  it('with no policy setting them, the caps are the built-in default (2 and 3) and no tool is allowed', () => {
    const c = run(v01Files()).config?.policy.ceilings;
    expect(c).toMatchObject({ maxRaisedPerDay: 2, maxOpenRaised: 3, tools: null });
  });

  it('ceilings.tools: [raise] is enforced; an empty list allows nothing', () => {
    const one = run(v01Files((d) => void Object.assign(d.policy.spec.ceilings ?? {}, { tools: ['raise'] })));
    expect(one.problems).toEqual([]);
    expect(one.config?.policy.ceilings.tools).toEqual(['raise']);
    const none = run(v01Files((d) => void Object.assign(d.policy.spec.ceilings ?? {}, { tools: [] })));
    expect(none.config?.policy.ceilings.tools).toEqual([]);
  });

  it('refuses any other tool at its own line', () => {
    const files = v01Files((d) => void Object.assign(d.policy.spec.ceilings ?? {}, { tools: ['raise', 'github'] }));
    const text = (files.get('.factory/policies/local.yaml') as Buffer).toString('utf8').split('\n');
    const line = text.findIndex((l) => l.trim() === '- github') + 1;
    expect(briefs(files)).toEqual([`.factory/policies/local.yaml:${line} unsupported-in-v0.1`]);
  });

  const autoMerge = (d: V01Docs) => {
    d.policy.spec.mergeTiers = {
      ...d.policy.spec.mergeTiers,
      autoMerge: { paths: ['docs/**'], maxLines: 50, require: ['code-health'] },
    };
  };

  it('mergeTiers.autoMerge is accepted, noted once as report-only, and read with apps null (every app)', () => {
    const report = run(v01Files(autoMerge));
    expect(report.problems).toEqual([]);
    const notes = report.notices.filter((n) => n.rule === 'report-only');
    expect(notes).toHaveLength(1);
    expect(notes[0]?.message).toContain('report-only');
    expect(notes[0]?.message).toContain("nothing merges without the owner's approval");
    expect(report.config?.policy.autoMerge).toEqual({
      apps: null,
      paths: ['docs/**'],
      maxLines: 50,
      require: ['code-health'],
    });
  });

  it('no auto-merge tier: autoMerge is null', () => {
    expect(run(v01Files()).config?.policy.autoMerge).toBeNull();
  });

  it('autoMerge.apps naming an unlisted app is refused (guardrail), a listed one is kept', () => {
    const unknown = v01Files((d) => {
      autoMerge(d);
      Object.assign(d.policy.spec.mergeTiers?.autoMerge ?? {}, { apps: ['nope'] });
    });
    expect(rulesOf(unknown)).toEqual(['guardrail.app-unknown']);
    const listed = run(
      v01Files((d) => {
        autoMerge(d);
        Object.assign(d.policy.spec.mergeTiers?.autoMerge ?? {}, { apps: ['my-app'] });
      }),
    );
    expect(listed.config?.policy.autoMerge?.apps).toEqual(['my-app']);
  });

  it.each(['paths', 'maxLines'] as const)('autoMerge needs %s (an unset bound is not every path or size)', (k) => {
    const files = v01Files((d) => {
      autoMerge(d);
      delete d.policy.spec.mergeTiers?.autoMerge?.[k];
    });
    const report = run(files);
    expect(report.problems.map((p) => [p.rule, p.message])).toEqual([
      ['required-in-v0.1', `autoMerge needs ${k} in v0.5`],
    ]);
    expect(report.config).toBeNull();
  });

  it('a pack Agent is not read from a factory tree: lane.agentTools only from the loaded pack', () => {
    expect(run(v01Files()).config?.lane.agentTools).toBeUndefined();
    const withTools = validateFactory(
      v01Files(),
      { commit: 'c'.repeat(40), controlRepo: { owner: 'octocat', name: 'control' } },
      { packAgentTools: ['raise', 'raise', 'github'] },
    );
    expect(withTools.config?.lane.agentTools).toEqual(['raise']);
  });
});

describe('subset layer: inert', () => {
  it('reads the lock (v0.3) and accepts', () => {
    const lock = stringify({
      lockVersion: 1,
      packs: {
        core: {
          git: 'https://github.com/asf-packs/core',
          ref: 'v0.1.0',
          commit: 'a'.repeat(40),
          contentHash: `sha256:${'b'.repeat(64)}`,
        },
      },
    });
    const report = run(
      v01Files(
        (d) => {
          Object.assign(d.policy.spec.ceilings ?? {}, { maxRaisedPerDay: 0, maxOpenRaised: 3 });
        },
        { '.factory/factory.lock': lock },
      ),
    );
    expect(report.problems).toEqual([]);
    expect(report.notices.filter((n) => n.rule === 'inert-in-v0.1')).toEqual([]);
    expect(report.config?.pack).toEqual({
      alias: 'core',
      git: 'https://github.com/asf-packs/core',
      ref: 'v0.1.0',
      commit: 'a'.repeat(40),
      contentHash: `sha256:${'b'.repeat(64)}`,
    });
  });
});

describe('subset layer: required in v0.1', () => {
  const REQUIRED: [string, Edit | null, Record<string, string | null>][] = [
    ['the model map', null, { '.factory/models.yaml': null }],
    [
      'the local policy',
      (d) => {
        delete d.factory.spec.policies;
      },
      { '.factory/policies/local.yaml': null },
    ],
    [
      'limits',
      (d) => {
        delete d.factory.spec.runners.default.limits;
      },
      {},
    ],
    [
      'a request lane',
      (d) => {
        delete lanes(d).development;
      },
      {},
    ],
    [
      'intake and maxOpenPRs on it',
      (d) => {
        lanes(d).development = { triggers: ['request'], agent: 'core:implementer' };
      },
      {},
    ],
    [
      'apps',
      (d) => {
        delete d.factory.spec.apps;
        delete d.policy.spec.apps;
      },
      {},
    ],
    [
      'approveMerge.maxLines',
      (d) => {
        d.policy.spec.mergeTiers = { approveMerge: { require: ['factory/verify'] } };
      },
      {},
    ],
  ];
  it.each(REQUIRED)('%s', (_name, edit, extra) => {
    const rules = rulesOf(v01Files(edit ?? undefined, extra));
    expect(rules).toContain('required-in-v0.1');
    // Only requirements (and, with no policy, the ungated app); nothing refused as unsupported.
    expect(rules.filter((r) => r !== 'required-in-v0.1' && r !== 'guardrail.app-ungated')).toEqual([]);
  });
});

describe('effective configuration', () => {
  it('resolves repos, fills unset ceilings from the settings, keeps areas with a tier', () => {
    const report = run(
      v01Files((d) => {
        d.factory.spec.apps = { 'my-app': { repo: '.' }, web: { repo: 'https://github.com/octocat/web.git' } };
        delete lanes(d).attended;
        d.policy.spec = {
          apps: { 'my-app': { triggers: ['request'] }, web: {} },
          areas: [
            { paths: ['db/**'], maxTier: 'full-review' },
            { apps: ['web'], paths: ['docs/**'] },
          ],
        };
      }),
    );
    expect(report.problems).toEqual([]);
    const config = report.config;
    expect(config?.apps).toEqual({
      'my-app': { repo: { owner: 'octocat', name: 'control' }, triggers: ['request'] },
      web: { repo: { owner: 'octocat', name: 'web' }, triggers: ['request'] },
    });
    expect(config?.attended).toBeNull();
    expect(config?.policy).toEqual({
      name: 'local',
      apps: { 'my-app': { triggers: ['request'] }, web: { triggers: ['request'] } },
      areas: [{ apps: null, paths: ['db/**'], maxTier: 'full-review' }],
      approveMerge: null,
      autoMerge: null,
      ceilings: {
        maxTurns: 60,
        timeoutMinutes: 45,
        maxOpenPRs: 2,
        models: ['tier/coding-mid'],
        maxRaisedPerDay: 2,
        maxOpenRaised: 3,
        tools: null,
        // v0.6: the built-in floor and egress; no policy sets allowHosts, so none.
        isolation: 'vm',
        egress: 'package-mirrors',
        allowHosts: [],
      },
      // GH-115 part 1: the default decision doors.
      decisionDoors: ['cli', 'console'],
      deny: [],
      // v0.8: the built-in default history.
      history: 'aggregates',
      packsAllow: ['https://github.com/asf-packs/'],
    });
    expect(config?.pack).toBeNull();
  });

  it('has no config without a target, and none when refused', () => {
    expect(validateFactory(v01Files()).config).toBeNull();
    expect(
      run(
        v01Files((d) => {
          d.models.plan = 'x';
        }),
      ).config,
    ).toBeNull();
  });

  it('formats problems as file:line rule-id message fix', () => {
    const [p] = run(
      v01Files((d) => {
        d.models.plan = 'x';
      }),
    ).problems;
    expect(p && formatSpecProblem(p)).toMatch(
      /^\.factory\/models\.yaml:\d+ unsupported-in-v0\.1 'plan': .+ Set plan: api \(prices and monthlyBudgetUsd optional\)\.$/,
    );
  });

  it('reads a pack repo as a pack: only core is loaded (v0.3), and a pack agent cannot extend', () => {
    const files = filesOf({
      'pack.yaml': stringify({
        apiVersion: 'asf.dev/v1alpha1',
        kind: 'Pack',
        metadata: { name: 'kit' },
        spec: { requires: { api: 'asf.dev/v1alpha1' } },
      }),
      'agents/a.md': agentFile({ extends: 'core:implementer' }, '', 'a'),
    });
    expect(rulesOf(files)).toEqual(['resolve.pack-extends', 'unsupported-in-v0.1']);
    const core = filesOf({
      'pack.yaml': stringify({
        apiVersion: 'asf.dev/v1alpha1',
        kind: 'Pack',
        metadata: { name: 'core' },
        spec: { requires: { api: 'asf.dev/v1alpha1' } },
      }),
    });
    expect(rulesOf(core)).toEqual([]);
  });
});
