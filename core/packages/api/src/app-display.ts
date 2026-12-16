// An app's colour and its related apps, as code (`apps.<app>.display.color`, `apps.<app>.related`).
// The colour is text for people: the doors show it, nothing decides on it. `related` names the other
// apps of the factory that share context with this one for planning. The relation is two-way:
// listing it on one side is enough, and every reader treats the pair as related both ways
// (`relatedApps`). Absent: no colour (the console picks one) and no related app (X-1).
import { z } from 'zod';

/** The colours an app may take (`apps.<app>.display.color`). */
export const APP_COLORS = ['blue', 'green', 'orange', 'violet', 'rose', 'slate', 'amber', 'teal'] as const;
export type AppColor = (typeof APP_COLORS)[number];

/** `apps.<app>.display`: how people see the app. */
export interface AppDisplay {
  color?: AppColor;
}

export const AppDisplaySchema = z.object({ color: z.enum(APP_COLORS).optional() }).strict();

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
