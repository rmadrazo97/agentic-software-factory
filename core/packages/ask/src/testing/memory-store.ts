// The in-memory `AskLogStore`: the reference the contract suite runs beside Postgres. Its
// `admit` is atomic within one event-loop turn (no await between count and insert), which is
// what the Postgres store gets from `ASK_LOCK`.
import { ASK_LIMITS, type AskAdmission, type AskLogRow, type AskLogStore } from '../contract.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export class MemoryAskLogStore implements AskLogStore {
  readonly rowsAll: AskLogRow[] = [];
  private next = 1;

  async countSince(personId: string, since: Date): Promise<number> {
    return this.rowsAll.filter((r) => r.personId === personId && r.at.getTime() > since.getTime()).length;
  }

  async admit(i: {
    runId: string;
    personId: string;
    maskedQuestion: string;
    at: Date;
    perDay: number;
  }): Promise<AskAdmission> {
    const since = i.at.getTime() - DAY_MS;
    const n = this.rowsAll.filter((r) => r.personId === i.personId && r.at.getTime() > since).length;
    if (n >= i.perDay) return { refused: 'cap-per-day' };
    const id = String(this.next++);
    this.rowsAll.push({
      id,
      runId: i.runId,
      personId: i.personId,
      at: i.at,
      maskedQuestion: i.maskedQuestion,
      paths: [],
    });
    return { admitted: { id } };
  }

  async cited(id: string, paths: readonly string[]): Promise<void> {
    const r = this.rowsAll.find((x) => x.id === id);
    if (r && r.paths.length === 0) r.paths = [...paths].slice(0, ASK_LIMITS.claimsMax);
  }

  async withdraw(id: string): Promise<void> {
    const i = this.rowsAll.findIndex((r) => r.id === id);
    if (i >= 0) this.rowsAll.splice(i, 1);
  }

  async expire(now: Date): Promise<number> {
    const cut = now.getTime() - ASK_LIMITS.logDays * DAY_MS;
    const before = this.rowsAll.length;
    for (let i = this.rowsAll.length - 1; i >= 0; i--) {
      if ((this.rowsAll[i] as AskLogRow).at.getTime() <= cut) this.rowsAll.splice(i, 1);
    }
    return before - this.rowsAll.length;
  }

  async rows(personId: string): Promise<AskLogRow[]> {
    return this.rowsAll.filter((r) => r.personId === personId);
  }
}
