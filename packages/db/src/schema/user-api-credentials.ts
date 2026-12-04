import { ciChar as char, ciVarchar as varchar } from './columns.js';
// One profile API pair per user. The token is encrypted for its owner and hashed for authentication.
import { pgTable } from 'drizzle-orm/pg-core';
import { at, ulid } from './columns.js';
import { companyId, users } from './org.js';

export const userApiCredentials = pgTable('user_api_credentials', {
  userId: ulid('user_id')
    .primaryKey()
    .references(() => users.id),
  companyId: companyId(),
  appKey: char('app_key', { length: 32 }).notNull().unique(),
  userTokenHash: char('user_token_hash', { length: 64 }).notNull().unique(),
  userTokenEncrypted: varchar('user_token_encrypted', { length: 512 }).notNull(),
  createdAt: at('created_at').notNull(),
});
