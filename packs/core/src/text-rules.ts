// Checks every pack text file gets: no hidden text, no control characters, no vendor names, no
// template placeholders, a size cap. The pack's text reaches every run, so it is held to the same
// hidden-text rule the service applies to instruction and skill files (invariant 12).
import { findHiddenText } from '@asf/api';
import { FORGE_VENDOR_NAMES, PLACEHOLDER_MARKERS, TEXT_FILE_MAX_BYTES, VENDOR_NAMES } from './layout.js';
import type { PackProblem } from './problems.js';

export interface TextCheck {
  /** Also refuse forge vendor names (role card and skills: they must work on any forge). */
  readonly forgeNeutral: boolean;
}

const vendorPattern = (names: readonly string[]) =>
  new RegExp(`(?<![A-Za-z0-9])(${names.join('|')})(?![A-Za-z0-9])`, 'i');
const MODEL_VENDORS = vendorPattern(VENDOR_NAMES);
const ALL_VENDORS = vendorPattern([...VENDOR_NAMES, ...FORGE_VENDOR_NAMES]);
// C0 controls other than tab and newline, DEL, and C1 controls.
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the point.
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/;

/** `firstLine` is the file line of `text`'s first line (frontmatter bodies start later). */
export function checkText(file: string, text: string, check: TextCheck, firstLine = 1): PackProblem[] {
  const problems: PackProblem[] = [];
  const add = (line: number, rule: PackProblem['rule'], message: string) =>
    problems.push({ file, line, rule, message });

  if (Buffer.byteLength(text, 'utf8') > TEXT_FILE_MAX_BYTES) {
    add(0, 'too-large', `larger than ${TEXT_FILE_MAX_BYTES} bytes`);
  }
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
    for (const marker of PLACEHOLDER_MARKERS) {
      if (lineText.includes(marker)) add(line, 'placeholder', `holds "${marker}"; kit text is fixed, never a template`);
    }
  });
  return problems;
}

/**
 * The rules for an onboard script (v0.3 §3.4): size, no hidden text, no control characters other
 * than tab and newline. A script is never prompt text, so it may name forges and CI vendors (it
 * looks for their files) and hold shell `${...}`; it reaches the sandbox only, never a prompt.
 */
export function checkScriptText(file: string, text: string): PackProblem[] {
  const problems: PackProblem[] = [];
  const add = (line: number, rule: PackProblem['rule'], message: string) =>
    problems.push({ file, line, rule, message });
  if (Buffer.byteLength(text, 'utf8') > TEXT_FILE_MAX_BYTES)
    add(0, 'too-large', `larger than ${TEXT_FILE_MAX_BYTES} bytes`);
  if (text.trim().length === 0) add(0, 'empty', 'the script is empty');
  for (const hit of findHiddenText(text)) {
    const what = hit.codePoint ? `${hit.kind} character ${hit.codePoint}` : 'an HTML comment';
    add(hit.line, 'hidden-text', `${what} at column ${hit.column}`);
  }
  text.split('\n').forEach((lineText, i) => {
    if (CONTROL.test(lineText)) add(i + 1, 'control-char', 'a control character (carriage returns included)');
  });
  return problems;
}

/** True when `text` names no model, harness or model vendor. */
export function isVendorNeutral(text: string): boolean {
  return !MODEL_VENDORS.test(text);
}
