// GH-115 part 1: the shared decision-doors names and the pure helper later changes call before they
// offer or run a decision. Every door kind maps to a setting name (`slack` is `chat`); `cli` is on
// whatever the config holds.
import { describe, expect, it } from 'vitest';
import {
  DECISION_DOORS,
  DEFAULT_DECISION_DOORS,
  type DecisionDoor,
  type DecisionDoorsConfig,
  decisionDoorOf,
  decisionDoorOn,
  decisionDoorsOf,
  decisionDoorsProblem,
} from './decision-doors.js';
import { DOOR_KINDS, type DoorKind } from './door.js';

const withDoors = (decisionDoors: DecisionDoor[]) => ({ policy: { decisionDoors } }) satisfies DecisionDoorsConfig;

describe('the names', () => {
  it('four doors, the default is cli and console', () => {
    expect(DECISION_DOORS).toEqual(['cli', 'console', 'mcp', 'chat']);
    expect(DEFAULT_DECISION_DOORS).toEqual(['cli', 'console']);
  });
});

describe('decisionDoorOf: door kind to setting name', () => {
  it('every door kind, slack is chat', () => {
    // Sign-in plan item 18: `cli-https` is no decision door (its decisions are confirmed in the browser).
    const want: Record<DoorKind, DecisionDoor | null> = {
      cli: 'cli',
      slack: 'chat',
      mcp: 'mcp',
      console: 'console',
      'cli-https': null,
    };
    for (const kind of DOOR_KINDS) expect(decisionDoorOf(kind), kind).toBe(want[kind]);
    expect(decisionDoorOf('console')).toBe('console');
  });
});

describe('decisionDoorOn', () => {
  const kinds = DOOR_KINDS;

  it('no config: the default (cli and console on, mcp and chat off)', () => {
    const on = Object.fromEntries(kinds.map((k) => [k, decisionDoorOn(null, k)]));
    expect(on).toEqual({ cli: true, console: true, mcp: false, slack: false, 'cli-https': false });
  });

  it('cli, console and mcp: mcp on, chat (slack) off', () => {
    const c = withDoors(['cli', 'console', 'mcp']);
    const on = Object.fromEntries(kinds.map((k) => [k, decisionDoorOn(c, k)]));
    expect(on).toEqual({ cli: true, console: true, mcp: true, slack: false, 'cli-https': false });
  });

  it('cli and chat: slack on, console and mcp off', () => {
    const c = withDoors(['cli', 'chat']);
    const on = Object.fromEntries(kinds.map((k) => [k, decisionDoorOn(c, k)]));
    expect(on).toEqual({ cli: true, console: false, mcp: false, slack: true, 'cli-https': false });
  });

  it('cli is on even if a config somehow left it out', () => {
    const c = withDoors(['mcp']);
    expect(decisionDoorOn(c, 'cli')).toBe(true);
    expect(decisionDoorsOf(c)).toEqual(['cli', 'mcp']);
  });

  it('cli-https is never on, whatever the setting lists (sign-in plan item 18)', () => {
    const c = withDoors(['cli', 'console', 'mcp', 'chat']);
    expect(decisionDoorOn(c, 'cli-https')).toBe(false);
    expect(decisionDoorOn(null, 'cli-https')).toBe(false);
    expect(decisionDoorsProblem(['cli', 'cli-https'])).toMatch(/unknown door 'cli-https'/);
  });

  it('decisionDoorsOf orders by DECISION_DOORS', () => {
    expect(decisionDoorsOf(withDoors(['chat', 'cli', 'console']))).toEqual(['cli', 'console', 'chat']);
    expect(decisionDoorsOf(undefined)).toEqual(['cli', 'console']);
  });
});

describe('decisionDoorsProblem', () => {
  it('valid lists', () => {
    for (const v of [['cli'], ['cli', 'console'], ['chat', 'mcp', 'console', 'cli']]) {
      expect(decisionDoorsProblem(v), JSON.stringify(v)).toBeNull();
    }
  });

  it('one reason for each refused value', () => {
    expect(decisionDoorsProblem(['console', 'mcp'])).toBe('decisionDoors must include cli');
    expect(decisionDoorsProblem(['cli', 'web'])).toBe(
      "decisionDoors: unknown door 'web'; the doors are cli, console, mcp, chat",
    );
    expect(decisionDoorsProblem(['cli', 'cli'])).toBe("decisionDoors: door 'cli' is listed twice");
    expect(decisionDoorsProblem([])).toBe('decisionDoors must not be empty: it must include cli');
    expect(decisionDoorsProblem('cli')).toBe('decisionDoors must be a list of doors');
  });
});
