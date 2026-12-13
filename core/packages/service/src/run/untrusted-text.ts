// Text an agent, a test or a person wrote, on its way into a step's input: masked whole first, cut after.
import { stripVTControlCharacters } from 'node:util';
import { mask } from '@asf/api';

/** Cut to `max` UTF-16 units without splitting a surrogate pair. */
export function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  const end = /[\uD800-\uDBFF]/.test(text.charAt(max - 1)) ? max - 1 : max;
  return text.slice(0, end);
}

/**
 * Masked without its terminal codes. A colour right before a token hides it from the mask, so the codes
 * go; the strip can take a token's first letter too, so the mask also runs before it.
 */
export const maskPlain = (text: string) => mask(stripVTControlCharacters(mask(text))).trim();
