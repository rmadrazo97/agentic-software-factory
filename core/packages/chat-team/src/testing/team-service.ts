// A stand-in for the service side of `TeamApi`: it resolves the chat account through `ChatLinks`
// (the real `chat_links` rules) and refuses every action for an unlinked account, as the proposed
// service does (CHT-1 held at the service too). It records each call with the person it resolved
// to, and keeps items per requester. Test code only.
import { ApiError, type ChatBriefView, type TeamChatDecisionOutput } from '@asf/api';
import type { AskReply, ChatCaller, LinkLabels, TeamApi, TeamItemView, TeamNeedsYou, TeamStatus } from '../contract.js';
import type { ChatLinks } from '../link.js';

export interface ServiceCall {
  action: keyof TeamApi;
  chatUser: string;
  person: string | null;
  input: unknown;
}

export class StubTeamService implements TeamApi {
  readonly calls: ServiceCall[] = [];
  readonly items = new Map<string, TeamItemView & { requester: string }>();
  private next = 1;
  askAnswer: AskReply = { claims: [], notFound: true };
  /** The persons who are the owner (only they are offered `accept`: the accept page is owner-only). */
  readonly ownerPersons = new Set<string>();

  constructor(private readonly links: ChatLinks) {}

  private async person(action: keyof TeamApi, as: ChatCaller, input: unknown): Promise<string> {
    const person = await this.links.resolve(as.chatUser);
    this.calls.push({ action, chatUser: as.chatUser, person, input });
    if (person === null) throw new ApiError('forbidden', 'this chat account is not linked', 'unlinked');
    return person;
  }

  /** Action calls (everything but the link bookkeeping and the decision-door read). */
  actionCalls(): ServiceCall[] {
    return this.calls.filter((c) => !['whoami', 'linkCode', 'unlink', 'decisionDoor'].includes(c.action));
  }

  // ---- GH-115 part 5: the owner's decisions, as the service answers them (no item is changed here) ----
  /** `chat` in the decision doors. Off by default, as the service's default doors. */
  decisionOn = false;
  /** Keys whose item is not a person's request (the service hands them over to the CLI). */
  readonly notPersonRequests = new Set<string>();
  /** The brief `accept` posts (untrusted text, as triage's). */
  brief: Omit<ChatBriefView, 'key'> = {
    version: 2,
    route: 'direct',
    title: 'Add a --json flag',
    intent: 'The export prints JSON.',
    acceptance: ['`export --json` prints JSON'],
    questions: ['Lines or one array?'],
  };

  private async decider(action: keyof TeamApi, as: ChatCaller, input: unknown): Promise<string> {
    const person = await this.person(action, as, input);
    if (!this.decisionOn) throw new ApiError('forbidden', 'decisions are turned off in chat', 'door-off');
    return person;
  }

  private ownerOnly(person: string): void {
    if (!this.ownerPersons.has(person)) throw new ApiError('refused', 'only the configured owner decides', 'not-owner');
  }

  private handover(key: string, action: string) {
    return { kind: 'handover' as const, key, to: 'cli' as const, command: `factory ${action} ${key}` };
  }

  async decisionDoor(as: ChatCaller): Promise<TeamChatDecisionOutput<'decisionDoor'>> {
    const person = await this.links.resolve(as.chatUser);
    this.calls.push({ action: 'decisionDoor', chatUser: as.chatUser, person, input: null });
    if (person === null) throw new ApiError('forbidden', 'this chat account is not linked', 'unlinked');
    return { on: this.decisionOn, owner: this.ownerPersons.has(person) };
  }

  async accept(as: ChatCaller, input: { key: string }): Promise<TeamChatDecisionOutput<'accept'>> {
    const person = await this.decider('accept', as, input);
    if (!this.ownerPersons.has(person)) return { kind: 'handover', key: input.key, to: 'page' };
    if (this.notPersonRequests.has(input.key)) return this.handover(input.key, 'accept');
    return { kind: 'brief', brief: { key: input.key, ...this.brief } };
  }

  async adjust(as: ChatCaller, input: Parameters<TeamApi['adjust']>[1]): Promise<TeamChatDecisionOutput<'adjust'>> {
    this.ownerOnly(await this.decider('adjust', as, input));
    if (this.notPersonRequests.has(input.key)) return this.handover(input.key, 'adjust');
    if (input.mode === 'triage') return { kind: 'triage', key: input.key, state: 'created' };
    return { kind: 'brief', brief: { key: input.key, ...this.brief, answers: input.answers } };
  }

  async confirm(as: ChatCaller, input: { key: string; version: number }): Promise<TeamChatDecisionOutput<'confirm'>> {
    this.ownerOnly(await this.decider('confirm', as, input));
    if (input.version !== this.brief.version) throw new ApiError('conflict', 'stale', 'stale-version');
    return { kind: 'decided', key: input.key, runId: '00000000-0000-4000-8000-000000000001', state: 'queued' };
  }

  async cancel(as: ChatCaller, input: Parameters<TeamApi['cancel']>[1]): Promise<TeamChatDecisionOutput<'cancel'>> {
    this.ownerOnly(await this.decider('cancel', as, input));
    if (this.notPersonRequests.has(input.key)) return this.handover(input.key, 'cancel');
    return { kind: 'decided', key: input.key, state: 'cancelled' };
  }

  async answer(as: ChatCaller, input: Parameters<TeamApi['answer']>[1]): Promise<TeamChatDecisionOutput<'answer'>> {
    this.ownerOnly(await this.decider('answer', as, input));
    return { kind: 'decided', key: input.key, runId: '00000000-0000-4000-8000-000000000002', state: 'queued' };
  }

  async whoami(as: ChatCaller): Promise<{ linked: boolean }> {
    const person = await this.links.resolve(as.chatUser);
    this.calls.push({ action: 'whoami', chatUser: as.chatUser, person, input: null });
    return { linked: person !== null };
  }

  async linkCode(as: ChatCaller, shown: LinkLabels): Promise<{ code: string; expiresAt: Date }> {
    this.calls.push({ action: 'linkCode', chatUser: as.chatUser, person: null, input: null });
    const [workspace, user] = as.chatUser.split(':') as [string, string];
    return this.links.issueCode({ workspace, user }, shown);
  }

  async unlink(as: ChatCaller): Promise<{ unlinked: boolean }> {
    this.calls.push({ action: 'unlink', chatUser: as.chatUser, person: null, input: null });
    return { unlinked: await this.links.unlink(as.chatUser) };
  }

  async request(as: ChatCaller, input: { app: string | null; text: string }): Promise<{ key: string }> {
    const person = await this.person('request', as, input);
    const key = `ASF-${this.next++}`;
    this.items.set(key, { key, app: input.app ?? 'shop', state: 'triaged', title: 'Draft title', requester: person });
    return { key };
  }

  async status(as: ChatCaller, input: { key: string | null }): Promise<TeamStatus> {
    const person = await this.person('status', as, input);
    if (input.key === null) {
      const mine = [...this.items.values()].filter((i) => i.requester === person);
      return { kind: 'mine', items: mine.map(({ requester: _, ...v }) => v) };
    }
    const item = this.items.get(input.key);
    if (!item || item.requester !== person) throw new ApiError('not-found', 'no such item');
    const { requester: _, ...view } = item;
    return { kind: 'item', item: view };
  }

  async needsYou(as: ChatCaller): Promise<TeamNeedsYou> {
    const person = await this.person('needsYou', as, null);
    return {
      items: [...this.items.values()]
        // As the service: a draft needs the owner (the accept page is owner-only); members see no `accept`.
        .filter((i) => i.requester === person && i.state === 'triaged' && this.ownerPersons.has(person))
        .map((i) => ({ key: i.key, what: 'accept' as const })),
    };
  }

  async ask(as: ChatCaller, input: { question: string }): Promise<AskReply> {
    await this.person('ask', as, input);
    return this.askAnswer;
  }
}
