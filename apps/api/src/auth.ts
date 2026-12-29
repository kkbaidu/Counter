// Owner sign-in: email, password and an authenticator app.
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { twoFactor } from 'better-auth/plugins';
import { drizzle } from 'drizzle-orm/node-postgres';
import type pg from 'pg';
import * as schema from '@counter/db/schema';
import { env } from './database.ts';

export const makeAuth = (pool: pg.Pool, { allowSignUp = false } = {}) => betterAuth({
  appName: 'Counter',
  secret: env('BETTER_AUTH_SECRET'),
  baseURL: 'http://127.0.0.1:56060',
  // the owner's screens reach the API through the web server, so the cookie is same-origin
  trustedOrigins: ['http://localhost:5190', 'http://localhost:5180'],
  database: drizzleAdapter(drizzle(pool), { provider: 'pg', schema }),
  // accounts are made by `pnpm owner:create`, never by a visitor
  emailAndPassword: { enabled: true, disableSignUp: !allowSignUp, autoSignIn: false, minPasswordLength: 12 },
  plugins: [twoFactor()],
  rateLimit: { enabled: true },
  // Nothing sits in front of the API yet, so an address header is whatever the caller says it is.
  // With none trusted, everyone shares one limit. Name the proxy's header when there is a proxy.
  advanced: { ipAddress: { ipAddressHeaders: [] } },
});
