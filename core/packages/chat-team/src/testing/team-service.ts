// A stand-in for the service side of `TeamApi`: it resolves the chat account through `ChatLinks`
// (the real `chat_links` rules) and refuses every action for an unlinked account, as the proposed
// service does (CHT-1 held at the service too). It records each call with the person it resolved
// to, and keeps items per requester. Test code only.
import { ApiError } from '@asf/api';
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

  /** Action calls (everything but the link bookkeeping). */
  actionCalls(): ServiceCall[] {
    return this.calls.filter((c) => !['whoami', 'linkCode', 'unlink'].includes(c.action));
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
