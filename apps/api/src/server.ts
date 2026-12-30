import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { makeAuth } from './auth.ts';
import { momoRoutes, webhookRoutes } from './momo.ts';
import { connect, env } from './database.ts';
import { photoRoutes } from './products.ts';
import { ownerRoutes, tillFromToken, tillRoutes } from './tills.ts';
import { applyTransaction, type Op } from './upload.ts';

const pools = { app: connect('counter_app', env('PG_APP_PASSWORD')), auth: connect('counter_auth', env('PG_AUTH_PASSWORD')) };
const auth = makeAuth(pools.auth);

const app = new Hono();
app.use('*', cors({ origin: ['http://localhost:5190'] }));
// the largest real request is a spreadsheet of products
app.use('*', bodyLimit({ maxSize: 4 * 1024 * 1024, onError: c => c.json({ error: 'too large' }, 413) }));
app.on(['GET', 'POST'], '/api/auth/*', c => auth.handler(c.req.raw));
app.route('/owner', ownerRoutes(pools, auth));
app.route('/till/momo', momoRoutes(pools));
app.route('/till', tillRoutes(pools));
app.route('/paystack', webhookRoutes(pools));
app.route('/photos', photoRoutes(pools));

app.post('/upload', async c => {
  const who = await tillFromToken(pools.app, c.req.header('authorization'));
  // 401, not "rejected": a till that is turned off keeps its sales
  if (!who) return c.json({ error: 'not signed in' }, 401);
  const body = (await c.req.json().catch(() => null)) as { ops?: Op[] } | null;
  if (!Array.isArray(body?.ops) || !body.ops?.length) return c.json({ error: 'no operations' }, 400);
  return c.json(await applyTransaction(pools.app, who, body.ops));
});

serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 56060 }, () => console.log('api on 127.0.0.1:56060'));
