// An app's colour, display name and related apps, as code (`apps.<app>.display.color`,
// `apps.<app>.display.name`, `apps.<app>.related`). The colour and the name are text for people:
// the doors show them, nothing decides on them. `related` names the other
// apps of the factory that share context with this one for planning. The relation is two-way:
// listing it on one side is enough, and every reader treats the pair as related both ways
// (`relatedApps`). Absent: no colour (the console picks one), no name (the doors show the app's id)
// and no related app (X-1).
import { z } from 'zod';

/** The colours an app may take (`apps.<app>.display.color`). */
export const APP_COLORS = ['blue', 'green', 'orange', 'violet', 'rose', 'slate', 'amber', 'teal'] as const;
export type AppColor = (typeof APP_COLORS)[number];

/** The longest display name, in code points (`apps.<app>.display.name`). */
export const APP_DISPLAY_NAME_MAX = 60;

/**
 * A display name's shape: no leading or trailing whitespace, no control character. Its `source` is
 * the `pattern` of both JSON schemas (`app-display.test.ts` in `spec` checks they agree).
 */
export const APP_DISPLAY_NAME_RE =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused.
  /^[^\s\u0000-\u001f\u007f-\u009f]([^\u0000-\u001f\u007f-\u009f]*[^\s\u0000-\u001f\u007f-\u009f])?$/u;

/**
 * `apps.<app>.display.name`: the app's name for people ("Get Rusty" for `getrusty`). Trimmed (no
 * leading or trailing space), 1 to 60 code points, no control character; the JSON schemas
 * (`factory.schema.json`, `repository.x-asf.schema.json`) say the same. `/v1/config` serves it
 * folded (NFKC, invisible characters removed) and masked: "™" becomes "TM", a phone number "[phone]".
 */
export const AppDisplayNameSchema = z
  .string()
  .regex(APP_DISPLAY_NAME_RE)
  .refine((s) => [...s].length <= APP_DISPLAY_NAME_MAX, `at most ${APP_DISPLAY_NAME_MAX} characters`);

/** `apps.<app>.display`: how people see the app. */
export interface AppDisplay {
  color?: AppColor;
  /** The app's name for people. Absent: the doors show the app's id. */
  name?: string;
}

/** `apps.<app>.display` as code and in `/v1/config`: the colour and the display name. */
export const AppDisplaySchema = z
  .object({ color: z.enum(APP_COLORS).optional(), name: AppDisplayNameSchema.optional() })
  .strict();

/**
 * What onboarding may set of `display` (the onboard action's input and the estimate's
 * `onboardApp`): the colour only. The display name is set as code, not by onboarding.
 */
export const AppOnboardDisplaySchema = z.object({ color: z.enum(APP_COLORS).optional() }).strict();

/** An app name as `factory.yaml` lists it: a DNS label. */
const APP_LABEL = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/;

/** `apps.<app>.related` on the wire: app names, each once. Whether each is listed is checked apart. */
export const AppRelatedSchema = z
  .array(z.string().regex(APP_LABEL))
  .max(64)
  .refine((l) => new Set(l).size === l.length, 'each related app once');

/**
 * Why `related` (of app `self`) is refused, or null: it must name listed apps (`apps`), never
 * `self`, each once. The first problem, with the index it is at.
 */
export function relatedAppsProblem(
  self: string,
  related: readonly string[],
  apps: ReadonlySet<string>,
): { index: number; message: string; fix: string } | null {
  const seen = new Set<string>();
  for (const [index, name] of related.entries()) {
    if (name === self) {
      return { index, message: `app ${self} lists itself as related`, fix: 'Remove it from related.' };
    }
    if (seen.has(name)) {
      return { index, message: `app ${self} lists ${name} as related twice`, fix: 'List each related app once.' };
    }
    seen.add(name);
    if (!apps.has(name)) {
      return {
        index,
        message: `app ${self} lists ${name} as related, which the factory does not list`,
        fix: 'Name an app of this factory, or remove it from related.',
      };
    }
  }
  return null;
}

/**
 * The apps related to `app`, both ways: those it lists, and those that list it. Sorted, each once,
 * never `app` itself. Empty when none.
 */
export function relatedApps(
  apps: Readonly<Record<string, { related?: readonly string[] } | undefined>>,
  app: string,
): string[] {
  const out = new Set<string>(apps[app]?.related ?? []);
  for (const [name, a] of Object.entries(apps)) {
    if (name !== app && a?.related?.includes(app)) out.add(name);
  }
  out.delete(app);
  return [...out].sort();
}
