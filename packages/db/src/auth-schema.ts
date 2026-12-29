// Better Auth's tables. The property names are the field names it expects.
import { boolean, index, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

const id = () => text('id').primaryKey();
const time = (name: string) => timestamp(name, { withTimezone: true });
const created = () => ({ createdAt: time('created_at').notNull().defaultNow(), updatedAt: time('updated_at').notNull().defaultNow() });

export const user = pgTable('user', {
  id: id(), name: text('name').notNull(), email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false), image: text('image'),
  twoFactorEnabled: boolean('two_factor_enabled').default(false), ...created(),
});
const userId = () => text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' });

export const session = pgTable('session', {
  id: id(), userId: userId(), token: text('token').notNull().unique(), expiresAt: time('expires_at').notNull(),
  ipAddress: text('ip_address'), userAgent: text('user_agent'), ...created(),
}, t => [index().on(t.userId)]);

export const account = pgTable('account', {
  id: id(), userId: userId(), accountId: text('account_id').notNull(), providerId: text('provider_id').notNull(),
  accessToken: text('access_token'), refreshToken: text('refresh_token'), idToken: text('id_token'),
  accessTokenExpiresAt: time('access_token_expires_at'), refreshTokenExpiresAt: time('refresh_token_expires_at'),
  scope: text('scope'), password: text('password'), ...created(),
}, t => [index().on(t.userId)]);

export const verification = pgTable('verification', {
  id: id(), identifier: text('identifier').notNull(), value: text('value').notNull(),
  expiresAt: time('expires_at').notNull(), ...created(),
}, t => [index().on(t.identifier)]);

export const twoFactor = pgTable('two_factor', {
  id: id(), userId: userId(), secret: text('secret').notNull(), backupCodes: text('backup_codes').notNull(),
  verified: boolean('verified').default(true), failedVerificationCount: integer('failed_verification_count').default(0),
  lockedUntil: time('locked_until'),
}, t => [index().on(t.userId), index().on(t.secret)]);
