// v0.8 agentic defence (plan-v0.8-security §5 VS-1; security README "Production log watch"; inv-90):
// the checks only the service can make on an authentic log-watch alert. The intake has already
// checked the token or signature, the size, the six declared fields and that `app` is the source's
// own app. Here: `rule` must be a rule ID in the app's `.github/log-watch/rules.yaml` at the
// protected commit, so only a person-merged rule can start a run (review A1), and the run reads the
// same commit. A file that is missing, too large, not plain YAML or not `LogRulesSchema` accepts no
// rule (fail closed). The file's text never leaves this module: only the rule IDs and the commit.
import { type AlertFieldValue, type LogRules, LogRulesSchema, type Repo } from '@asf/api';
import type { Forge } from '@asf/seams';
import { isAlias, isNode, parseAllDocuments, visit } from 'yaml';

/** Where an app keeps its rules (`.github/**` is always-human: no lane can rewrite it). */
export const LOG_RULES_PATH = '.github/log-watch/rules.yaml';
/** The file is read whole only up to this size *(ours)*: 10 rules of 2000-character runbooks fit. */
export const LOG_RULES_MAX_BYTES = 64 * 1024;

/**
 * The rules of one `rules.yaml`, or null when it is not exactly the kit's shape: one document of
 * plain YAML (no anchors, aliases, tags or duplicate keys), then `LogRulesSchema` (strict, at most
 * `LOG_RULES_MAX` rules, unique IDs).
 */
export function parseLogRules(file: Buffer | null): LogRules | null {
  if (file === null || file.length === 0 || file.length > LOG_RULES_MAX_BYTES) return null;
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(file);
  } catch {
    return null;
  }
  try {
    const docs = parseAllDocuments(text, { schema: 'core', uniqueKeys: true, merge: false });
    if (!Array.isArray(docs) || docs.length !== 1) return null;
    const doc = docs[0];
    if (!doc || doc.errors.length > 0) return null;
    let plain = true;
    visit(doc, (_key, node) => {
      if (isAlias(node) || (isNode(node) && (node.anchor !== undefined || node.tag !== undefined))) {
        plain = false;
        return visit.BREAK;
      }
      return undefined;
    });
    if (!plain) return null;
    const parsed = LogRulesSchema.safeParse(doc.toJS({ maxAliasCount: 0 }));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** The app's rule IDs at its protected head, and that head. A forge error throws (the caller answers 500). */
export async function readLogRuleIds(
  forge: Pick<Forge, 'readProtected'>,
  repo: Repo,
): Promise<{ commit: string; ruleIds: ReadonlySet<string> }> {
  const read = await forge.readProtected(repo, [LOG_RULES_PATH]);
  const rules = parseLogRules(read.files.get(LOG_RULES_PATH) ?? null);
  return { commit: read.commit, ruleIds: new Set(rules?.rules.map((r) => r.id) ?? []) };
}

/** The checks on a log alert's fields (inv-90): its app is the source's, its rule a merged rule. */
export function logAlertAdmitted(
  fields: Readonly<Record<string, AlertFieldValue>>,
  sourceApp: string,
  ruleIds: ReadonlySet<string>,
): boolean {
  const { app, rule } = fields;
  return app === sourceApp && typeof rule === 'string' && ruleIds.has(rule);
}

/** VS-6: the fired rule's `dashboard` at the app's protected head (person-merged), or null. */
export async function ruleDashboard(
  forge: Pick<Forge, 'readProtected'>,
  repo: Repo,
  rule: string,
): Promise<string | null> {
  const read = await forge.readProtected(repo, [LOG_RULES_PATH]);
  const rules = parseLogRules(read.files.get(LOG_RULES_PATH) ?? null);
  return rules?.rules.find((r) => r.id === rule)?.dashboard ?? null;
}
