// The command that answers a request's open questions, in one place. Two commands exist: the questions of a
// run that stopped to ask go to `factory answer`; those of a plan nobody accepted yet are answered by
// accepting it with the answers (`factory adjust --answer`), and `factory answer` refuses them.
import { type ActionOutput, acceptCommand, WorkItemKeySchema } from '@asf/api';

type ItemStatus = Extract<ActionOutput<'status'>, { kind: 'item' }>;

/** A parked run's questions. */
export function answerRunCommand(key: string): string {
  return `factory answer ${WorkItemKeySchema.parse(key)}`;
}

/** A draft's questions. `count` absent: how many there are is not known here. */
export function answerDraftCommand(key: string, count?: number): string {
  const pairs = count === undefined ? '1="<text>" ...' : Array.from({ length: count }, (_, i) => `${i + 1}="<text>"`);
  return `factory adjust ${WorkItemKeySchema.parse(key)} --answer ${typeof pairs === 'string' ? pairs : pairs.join(' ')}`;
}

/** What moves a draft on: its questions answered, or only the accept. */
export function draftNext(key: string, questions: number): { what: string; next: string } {
  return questions > 0
    ? { what: 'answer and accept', next: answerDraftCommand(key, questions) }
    : { what: 'accept', next: acceptCommand(key) };
}

/**
 * How many questions of the item's draft `adjust --answer` takes; 0: none. Only a first accept takes
 * answers (a run that waits for the accept of a changed plan holds its own).
 */
export function draftQuestions(s: ItemStatus): number {
  return s.item.state === 'triaged' && s.brief?.status === 'draft' ? s.brief.questions.length : 0;
}

/** Why `factory answer` does nothing for this item, and the command that does. */
export function notWaitingText(s: ItemStatus): string {
  const n = draftQuestions(s);
  const key = s.item.key;
  return n > 0
    ? `${key}'s plan has ${n === 1 ? 'an open question' : `${n} open questions`}, and no run waits yet. Answer and accept it: ${answerDraftCommand(key, n)}`
    : `${key} is not waiting for answers (state ${s.item.state})`;
}
