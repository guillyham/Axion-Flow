import { ciChar as char, ciVarchar as varchar } from './columns.js';
import { sql } from 'drizzle-orm';
import { check, jsonb as json, pgEnum, pgTable } from 'drizzle-orm/pg-core';
import { at, id, timestamps, ulid } from './columns.js';
import { companyId, users } from './org.js';

export const sessions = pgTable('sessions', {
  id: id(),
  companyId: companyId(),
  userId: ulid('user_id')
    .notNull()
    .references(() => users.id),
  /** SHA-256 of the session cookie token, as 64 hex characters. The token itself is never stored. */
  tokenHash: char('token_hash', { length: 64 }).notNull().unique(),
  expiresAt: at('expires_at').notNull(),
  revokedAt: at('revoked_at'),
  ...timestamps(),
});

export const apiTokenKinds = ['personal', 'service'] as const;

export const apiTokensKindEnum = pgEnum('api_tokens_kind', apiTokenKinds);

export const apiTokens = pgTable(
  'api_tokens',
  {
    id: id(),
    companyId: companyId(),
    kind: apiTokensKindEnum('kind').notNull(),
    /** Set for personal tokens; null for service tokens. */
    userId: ulid('user_id').references(() => users.id),
    name: varchar('name', { length: 255 }).notNull(),
    /** SHA-256 of the token, as 64 hex characters. */
    tokenHash: char('token_hash', { length: 64 }).notNull().unique(),
    scopes: json('scopes').$type<string[]>().notNull(),
    lastUsedAt: at('last_used_at'),
    revokedAt: at('revoked_at'),
    ...timestamps(),
  },
  // A personal token belongs to a person; a service token to nobody.
  (t) => [
    check('api_tokens_kind_user_check', sql`(${t.kind} = 'personal') = (${t.userId} is not null)`),
  ],
);
