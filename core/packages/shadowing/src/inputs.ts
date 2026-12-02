// Input kinds (shadowing design, "Inputs") and what each fallback level allows ("If the works
// council or the DPO says no").

/** What a take may hold. Anything else is refused. */
export const INPUT_KINDS = [
  'session',
  'video',
  'recorder-export',
  'terminal-cast',
  'document',
  'screenshot',
  'transcript',
  'typed-description',
] as const;
export type InputKind = (typeof INPUT_KINDS)[number];

/** The design's "Never" row, as kinds a manifest might name. Each is refused with its reason. */
export const NEVER_INPUTS: Readonly<Record<string, string>> = {
  'background-capture': 'all-day or background capture is never an input',
  'continuous-capture': 'all-day or background capture is never an input',
  'admin-started': 'admin-started recording is never an input; the person starts the take',
  'keystroke-log': 'keystroke or typed-value logs are never an input',
  'typed-values': 'keystroke or typed-value logs are never an input',
  webcam: 'webcam capture is never an input',
  audio: "audio beyond the person's narration is never an input",
  'other-person-session': "another person's sessions are never an input",
  'exit-recording': '"record before you leave" is never an input',
};

/** Media: frames a person must pick. Text: scanned before any model sees it. */
export const MEDIA_KINDS: ReadonlySet<InputKind> = new Set(['video', 'recorder-export', 'screenshot']);

/**
 * Fallback levels, strongest first. A refusal or no answer from the works council or the DPO
 * moves a client down one step at a time; the sheet records the level.
 */
export const LEVELS = ['media', 'session-only', 'self-shadowing', 'documents-only'] as const;
export type Level = (typeof LEVELS)[number];

export const LEVEL_INPUTS: Readonly<Record<Level, ReadonlySet<InputKind>>> = {
  media: new Set(INPUT_KINDS),
  // "Session only: no recorder, video or screenshots."
  'session-only': new Set(['session', 'terminal-cast', 'document', 'transcript', 'typed-description']),
  // "Self-shadowing: a person drafts from their own session; nobody else appears in it."
  'self-shadowing': new Set(['session', 'terminal-cast', 'document', 'transcript', 'typed-description']),
  // "Documents only: existing runbooks, a typed description and pairing."
  'documents-only': new Set(['document', 'typed-description']),
};

/** Longest recording a take may hold: 15 minutes (design, "ours"). */
export const MAX_TAKE_SECONDS = 15 * 60;
