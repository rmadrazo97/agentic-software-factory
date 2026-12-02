// Checks every skill text file gets. Beyond the core pack's rules (hidden text, control
// characters, vendor names, placeholders, a size cap) this pack's text must never tell an agent
// to run a vendor installer or register a tool server (design: "Vendor knowledge"), and
// `SKILL.md` must name no stack (NPR-1, decision 29).
import { findHiddenText } from '@asf/api';
import {
  FORGE_VENDOR_NAMES,
  PLACEHOLDER_MARKERS,
  STACK_NAMES,
  STACK_NAMES_CASED,
  TEXT_FILE_MAX_BYTES,
  VENDOR_NAMES,
} from './layout.js';
import type { PackProblem } from './problems.js';

export interface TextCheck {
  /** Also refuse forge vendor names (`SKILL.md`: it must work on any forge). */
  readonly forgeNeutral: boolean;
  /** Also refuse framework, language, database, platform and bought-service names (NPR-1). */
  readonly stackNeutral: boolean;
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const namePattern = (names: readonly string[], flags: string) =>
  new RegExp(`(?<![A-Za-z0-9.])(${names.map(escapeRegExp).join('|')})(?![A-Za-z0-9])`, flags);

const MODEL_VENDORS = namePattern(VENDOR_NAMES, 'i');
const ALL_VENDORS = namePattern([...VENDOR_NAMES, ...FORGE_VENDOR_NAMES], 'i');
const STACK = namePattern(STACK_NAMES, 'i');
const STACK_CASED = namePattern(STACK_NAMES_CASED, '');

/** A package runner (`npx`, `pnpm dlx`, ...) running a skills, wizard or tool-server package. */
const RUNNER = String.raw`(?:npx|bunx|pnpx|pnpm\s+dlx|yarn\s+dlx|npm\s+exec)`;
/**
 * Vendor installer commands. A command is refused wherever it appears, even in a "do not run"
 * sentence: skill text describes the ban in words and never carries the command itself.
 */
export const INSTALLER_PATTERNS: readonly (readonly [RegExp, string])[] = [
  [
    new RegExp(
      String.raw`\b${RUNNER}\s+(?:(?:-y|--yes)\s+)?(?:@[\w.-]+/)?(?:skills?|[\w.-]*wizard|[\w.-]*mcp[\w.-]*)(?![\w-])`,
      'i',
    ),
    'a skills, setup-wizard or tool-server package run through a package runner',
  ],
  [/\b[\w.-]+\s+agents?\s+(?:setup|install|init)\b/i, 'a vendor agent setup command'],
  [/\bskills?\s+(?:add|install)\b/i, 'a skill installer command'],
  [/\bplugins?\s+(?:add|install)\b/i, 'a plugin installer command'],
  [/\b(?:curl|wget)\b[^|\n]*\|\s*(?:sudo\s+)?(?:ba|z)?sh\b/i, 'a download piped into a shell'],
  [/\b(?:irm|iwr|invoke-webrequest|invoke-restmethod)\b[^|\n]*\|\s*iex\b/i, 'a download piped into a shell'],
];

/**
 * Tool-server registration (MCP). The skill text never needs the word: no vendor tool server is
 * registered in v1, and registration is service configuration, not pack text.
 */
export const TOOL_SERVER_PATTERNS: readonly RegExp[] = [
  /(?<![A-Za-z0-9])mcp(?:[-_]?servers?)?(?![A-Za-z0-9])/i,
  /model[\s-]+context[\s-]+protocol/i,
  /\bcontext_servers\b/i,
];

// C0 controls other than tab and newline, DEL, and C1 controls.
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the point.
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/;

/** `firstLine` is the file line of `text`'s first line (frontmatter bodies start later). */
export function checkText(file: string, text: string, check: TextCheck, firstLine = 1): PackProblem[] {
  const problems: PackProblem[] = [];
  const add = (line: number, rule: PackProblem['rule'], message: string) =>
    problems.push({ file, line, rule, message });

  if (Buffer.byteLength(text, 'utf8') > TEXT_FILE_MAX_BYTES)
    add(0, 'too-large', `larger than ${TEXT_FILE_MAX_BYTES} bytes`);
  if (text.trim().length === 0) add(0, 'empty', 'the text is empty');

  for (const hit of findHiddenText(text)) {
    const what = hit.codePoint ? `${hit.kind} character ${hit.codePoint}` : 'an HTML comment';
    add(hit.line + firstLine - 1, 'hidden-text', `${what} at column ${hit.column}`);
  }
  const vendors = check.forgeNeutral ? ALL_VENDORS : MODEL_VENDORS;
  text.split('\n').forEach((lineText, i) => {
    const line = i + firstLine;
    if (CONTROL.test(lineText)) add(line, 'control-char', 'a control character (carriage returns included)');
    const vendor = vendors.exec(lineText);
    if (vendor)
      add(line, 'vendor-name', `names a vendor, model or harness ("${vendor[1]}"); pack text is vendor-neutral`);
    if (check.stackNeutral) {
      const stack = STACK.exec(lineText) ?? STACK_CASED.exec(lineText);
      if (stack) {
        add(line, 'stack-name', `names a stack or platform ("${stack[1]}"); only a stack reference file may (NPR-1)`);
      }
    }
    for (const [pattern, what] of INSTALLER_PATTERNS) {
      const m = pattern.exec(lineText);
      if (m) add(line, 'vendor-installer', `holds ${what} ("${m[0]}"); no run executes a vendor installer`);
    }
    for (const pattern of TOOL_SERVER_PATTERNS) {
      const m = pattern.exec(lineText);
      if (m) add(line, 'tool-server', `mentions tool-server registration ("${m[0]}"); none is registered in v1`);
    }
    for (const marker of PLACEHOLDER_MARKERS) {
      if (lineText.includes(marker))
        add(line, 'placeholder', `holds "${marker}"; template prompts are written <like this>`);
    }
  });
  return problems;
}
