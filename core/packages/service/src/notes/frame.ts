// The lines that frame the app's notes in a planning step's input. The core pack's triage text
// (`kit/triage-stdin.txt`) names them; the golden case `golden/triage/notes` holds an example, and
// `notes.test.ts` holds the two together.

/** The line before one note that stays true. */
export const noteLine = (path: string): string => `----- NOTE ${path} -----`;
/** The line before one recent note: what the owner answered lately, a hint. */
export const recentLine = (path: string): string => `----- RECENT ANSWERS ${path} -----`;
/** The last line of the notes. */
export const NOTES_END = '----- END OF NOTES -----';

// Three dashes of any kind (hyphens, dashes, minus, equals signs, box-drawing lines), spaces allowed between them.
const DASH = '[=\\p{Pd}\\u2212\\u2500-\\u257f\\u23af\\u30fc][ \\t]{0,3}';
const NOTE_WORDS = 'recent\\s{1,9}answers?|end\\s{1,9}of\\s{1,9}(?:the\\s{1,9})?notes?|notes?';
const FRAME_IN_REQUEST = new RegExp(`(?:${DASH}){3}[ \\t]*(?:${NOTE_WORDS})\\b`, 'giu');
const FRAME_IN_NOTE = new RegExp(`(?:${DASH}){3}[ \\t]*(?:${NOTE_WORDS}|request)\\b`, 'giu');

/**
 * Text from outside (a request, an answer, a question) with anything that reads as one of the lines
 * above taken apart. Pure. Never longer than the text it replaces, as `neutraliseMarkers`.
 */
export function neutraliseNoteFrames(text: string): string {
  return text.replace(FRAME_IN_REQUEST, '[line]');
}

/** The same for a note's own text and path, where the line that starts the request is taken apart too. */
export function neutraliseInNote(text: string): string {
  return text.replace(FRAME_IN_NOTE, '[line]');
}
