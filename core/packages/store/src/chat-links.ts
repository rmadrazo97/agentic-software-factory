// v1.x CHT (wave 2 wiring; plan-v1.x §4 "CHT", CHT-2): the Postgres `LinkStore` over `chat_links`
// (`20261208000000006_cht.sql`). One row per linked chat account: its `T…:U…` key and the person's
// opaque ID (v0.8's `person_ids`), never a forge ID, login or name. Both columns are unique; a
// unique violation is `LinkConflict` naming the column. Empty until a person confirms a link on the
// accept page while `DeployConfig.chat` is set (inv-X-1). Codes, nonces and install states are
// never stored (they live in the service's memory: a restart spends them, which is safe).
import {
  type ChatLinkRow,
  type ChatUserKey,
  ChatUserKeySchema,
  LinkConflict,
  type LinkStore,
  StoreConflictError,
} from '@asf/api';
import type { Db } from './db.js';
import { StoreInputError } from './errors.js';
import { isUuid } from './items.js';

function checkChatUser(chatUser: string): void {
  if (!ChatUserKeySchema.safeParse(chatUser).success) throw new StoreInputError('person', 'not a chat account key');
}

function rowOf(r: { chat_user: string; person: string; linked_at: Date }): ChatLinkRow {
  return { chatUser: r.chat_user as ChatUserKey, person: String(r.person), linkedAt: new Date(r.linked_at) };
}

export function chatLinkStore(db: Db): LinkStore {
  return {
    async get(chatUser) {
      if (!ChatUserKeySchema.safeParse(chatUser).success) return null;
      const rows = await db.query<{ chat_user: string; person: string; linked_at: Date }>(
        'SELECT chat_user, person, linked_at FROM chat_links WHERE chat_user = $1',
        [chatUser],
      );
      return rows[0] ? rowOf(rows[0]) : null;
    },
    async byPerson(person) {
      if (!isUuid(person)) return null;
      const rows = await db.query<{ chat_user: string; person: string; linked_at: Date }>(
        'SELECT chat_user, person, linked_at FROM chat_links WHERE person = $1',
        [person],
      );
      return rows[0] ? rowOf(rows[0]) : null;
    },
    async insert(row) {
      checkChatUser(row.chatUser);
      if (!isUuid(row.person)) throw new StoreInputError('person', 'a link names a person by opaque ID');
      try {
        await db.query('INSERT INTO chat_links (chat_user, person, linked_at) VALUES ($1, $2, $3)', [
          row.chatUser,
          row.person,
          row.linkedAt,
        ]);
      } catch (e) {
        // `mapPgError` turns 23505 into `StoreConflictError('unique', 'unique constraint <name>')`.
        if (e instanceof StoreConflictError && e.code === 'unique') {
          throw new LinkConflict(e.message.includes('chat_links_person') ? 'person' : 'chat_user');
        }
        throw e;
      }
    },
    async delete(chatUser) {
      if (!ChatUserKeySchema.safeParse(chatUser).success) return false;
      const rows = await db.query<{ chat_user: string }>(
        'DELETE FROM chat_links WHERE chat_user = $1 RETURNING chat_user',
        [chatUser],
      );
      return rows.length > 0;
    },
  };
}
