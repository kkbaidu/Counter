// What the shop sells: the owner's routes, and the product photos tills show.
import { Hono, type MiddlewareHandler } from 'hono';
import type pg from 'pg';
import { MAX_IMPORT, planImport, TAX_CLASSES, type ImportRow } from '@counter/domain';
import { asBusiness } from './database.ts';
import type { Pools } from './tills.ts';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
type Env = { Variables: { businessId: string; userId: string } };
class Refused extends Error {
  status: 400 | 404 | 409;
  constructor(status: 400 | 404 | 409, message: string) { super(message); this.status = status; }
}

type Size = { id?: string; name: string; pieces: number; price: number; barcode: string | null };
type Product = { name: string; category: string; taxClass: string; unitName: string; price: number; barcode: string | null; sizes: Size[]; photo?: string };

const text = (v: unknown, max: number, required = false) => {
  if (typeof v !== 'string' || v.trim().length > max || (required && !v.trim())) throw new Refused(400, 'bad request');
  return v.trim();
};
const whole = (v: unknown, min: number, max: number) => {
  if (!Number.isSafeInteger(v) || (v as number) < min || (v as number) > max) throw new Refused(400, 'bad request');
  return v as number;
};
const code = (v: unknown) => (v === null || v === undefined ? null : text(v, 40) || null);

function read(body: any): Product {
  if (!TAX_CLASSES.includes(body?.taxClass) || !Array.isArray(body.sizes) || body.sizes.length > 10) throw new Refused(400, 'bad request');
  return {
    name: text(body.name, 80, true), category: text(body.category, 40), taxClass: body.taxClass,
    unitName: text(body.unitName, 20, true), price: whole(body.price, 0, 1e11), barcode: code(body.barcode), photo: body.photo,
    sizes: body.sizes.map((s: any) => {
      if (s?.id !== undefined && !UUID.test(s.id)) throw new Refused(400, 'bad request');
      return { id: s.id, name: text(s.name, 20, true), pieces: whole(s.pieces, 1, 100_000), price: whole(s.price, 0, 1e11), barcode: code(s.barcode) };
    }),
  };
}

// what the file is, from its first bytes: what the sender calls it is not trusted
const KINDS: [string, (b: Buffer) => boolean][] = [
  ['image/jpeg', b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ['image/png', b => b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))],
  ['image/webp', b => b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP'],
];
async function keepPhoto(db: pg.PoolClient, businessId: string, dataUrl: unknown) {
  if (typeof dataUrl !== 'string' || dataUrl.length > 600_000) throw new Refused(400, 'That photo is too large.');
  const data = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
  const mime = KINDS.find(([, is]) => is(data))?.[0];
  if (!mime) throw new Refused(400, 'That is not a photo.');
  const { id } = (await db.query('INSERT INTO product_photo (business_id, mime, data) VALUES ($1,$2,$3) RETURNING id', [businessId, mime, data])).rows[0];
  return `/photos/${businessId}/${id}`;
}

const note = (db: pg.PoolClient, businessId: string, userId: string, action: string) =>
  db.query('INSERT INTO audit_event (business_id, user_id, action) VALUES ($1,$2,$3)', [businessId, userId, action]);
// one change to the catalogue at a time, so a barcode cannot be taken twice between looking and saving
const lock = (db: pg.PoolClient, businessId: string) => db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 1))', [businessId]);

async function save(db: pg.PoolClient, businessId: string, userId: string, id: string | null, p: Product) {
  await lock(db, businessId);
  const before = id ? (await db.query('SELECT name, price_pesewas::int AS price FROM product WHERE id = $1', [id])).rows[0] : null;
  if (id && !before) throw new Refused(404, 'no such product');
  const codes = [p.barcode, ...p.sizes.map(s => s.barcode)].filter(Boolean) as string[];
  if (new Set(codes).size !== codes.length) throw new Refused(409, 'Two sizes have the same barcode.');
  const taken = (await db.query(
    `SELECT name, barcode FROM product WHERE barcode = ANY($1) AND id IS DISTINCT FROM $2
     UNION ALL SELECT p.name, z.barcode FROM product_size z JOIN product p ON p.id = z.product_id WHERE z.barcode = ANY($1) AND p.id IS DISTINCT FROM $2`,
    [codes, id])).rows[0];
  if (taken) throw new Refused(409, `The barcode ${taken.barcode} is already on ${taken.name}.`);

  const photo = p.photo ? await keepPhoto(db, businessId, p.photo) : null;
  const values = [p.name, p.category, p.taxClass, p.unitName, p.price, p.barcode, photo];
  const productId: string = id
    ? (await db.query(`UPDATE product SET name=$1, category=$2, tax_class=$3, unit_name=$4, price_pesewas=$5, barcode=$6, photo=coalesce($7, photo)
        WHERE id = $8 RETURNING id`, [...values, id])).rows[0].id
    : (await db.query(`INSERT INTO product (id, business_id, name, category, tax_class, unit_name, price_pesewas, barcode, photo)
        VALUES (gen_random_uuid(), $8, $1,$2,$3,$4,$5,$6,$7) RETURNING id`, [...values, businessId])).rows[0].id;

  // a size that was removed is only hidden: past sales refer to it
  await db.query('UPDATE product_size SET active = false, barcode = NULL WHERE product_id = $1', [productId]);
  for (const s of p.sizes) {
    const row = [s.name, s.pieces, s.price, s.barcode, productId];
    if (!s.id) await db.query('INSERT INTO product_size (name, pieces, price_pesewas, barcode, product_id, business_id) VALUES ($1,$2,$3,$4,$5,$6)', [...row, businessId]);
    else if (!(await db.query('UPDATE product_size SET name=$1, pieces=$2, price_pesewas=$3, barcode=$4, active=true WHERE product_id=$5 AND id=$6', [...row, s.id])).rowCount) {
      throw new Refused(404, 'no such size');
    }
  }
  await note(db, businessId, userId, !before ? `product added: ${p.name}`
    : before.price !== p.price ? `price changed: ${p.name}, ${before.price} to ${p.price} pesewas` : `product changed: ${p.name}`);
  return { id: productId };
}

async function importRows(db: pg.PoolClient, businessId: string, userId: string, rows: ImportRow[]) {
  await lock(db, businessId);
  const existing = (await db.query('SELECT id, name, price_pesewas::int AS price, category, barcode FROM product')).rows;
  const other = (await db.query('SELECT barcode FROM product_size WHERE barcode IS NOT NULL')).rows.map(r => r.barcode);
  const plan = planImport(rows, existing, other);
  for (const p of plan.create) {
    await db.query('INSERT INTO product (id, business_id, name, price_pesewas, category, barcode) VALUES (gen_random_uuid(),$1,$2,$3,$4,$5)',
      [businessId, p.name, p.price, p.category, p.barcode]);
  }
  for (const u of plan.update) {
    await db.query('UPDATE product SET price_pesewas=$1, category=$2, barcode=$3 WHERE id=$4', [u.price, u.category, u.barcode, u.id]);
    if (u.price !== u.was) await note(db, businessId, userId, `price changed: ${u.name}, ${u.was} to ${u.price} pesewas`);
  }
  await note(db, businessId, userId, `spreadsheet imported: ${plan.create.length} added, ${plan.update.length} updated`);
  return { added: plan.create.length, updated: plan.update.length, skipped: plan.skipped.length };
}

export function productRoutes(routes: Hono<Env>, pools: Pools, ownerOnly: MiddlewareHandler<Env>) {
  /** Runs one change and turns a refusal into its answer. */
  const change = async (c: any, work: (db: pg.PoolClient, body: any) => Promise<object>) => {
    const body = await c.req.json();
    try {
      return c.json(await asBusiness(pools.app, c.var.businessId, db => work(db, body)));
    } catch (e) {
      if (e instanceof Refused) return c.json({ error: e.message }, e.status);
      throw e;
    }
  };

  routes.get('/products', ownerOnly, async c => c.json(await asBusiness(pools.app, c.var.businessId, async db => ({
    vatRegistered: (await db.query('SELECT vat_registered FROM business WHERE id = $1', [c.var.businessId])).rows[0].vat_registered,
    products: (await db.query(
      `SELECT p.id, p.name, p.category, p.tax_class AS "taxClass", p.unit_name AS "unitName", p.price_pesewas::int AS price, p.barcode, p.photo, p.active,
         coalesce((SELECT json_agg(json_build_object('id', z.id, 'name', z.name, 'pieces', z.pieces, 'price', z.price_pesewas, 'barcode', z.barcode) ORDER BY z.pieces, z.name)
                   FROM product_size z WHERE z.product_id = p.id AND z.active), '[]') AS sizes
       FROM product p ORDER BY p.name`)).rows,
  }))));

  routes.post('/products', ownerOnly, c => change(c, (db, body) => save(db, c.var.businessId, c.var.userId, null, read(body))));
  routes.post('/products/import', ownerOnly, c => change(c, (db, body) => {
    const rows = body.rows;
    if (!Array.isArray(rows) || rows.length > MAX_IMPORT || !rows.every((r: any) =>
      Number.isSafeInteger(r?.row) && ['name', 'price', 'category', 'barcode'].every(k => typeof r[k] === 'string'))) throw new Refused(400, 'bad request');
    return importRows(db, c.var.businessId, c.var.userId, rows);
  }));
  routes.post('/products/:id', ownerOnly, c => change(c, (db, body) => {
    const id = c.req.param('id');
    if (!UUID.test(id)) throw new Refused(404, 'no such product');
    return save(db, c.var.businessId, c.var.userId, id, read(body));
  }));
  routes.post('/products/:id/active', ownerOnly, c => change(c, async (db, body) => {
    const id = c.req.param('id');
    const done = UUID.test(id) && typeof body.active === 'boolean'
      && (await db.query('UPDATE product SET active = $1 WHERE id = $2 RETURNING name', [body.active, id])).rows[0];
    if (!done) throw new Refused(404, 'no such product');
    await note(db, c.var.businessId, c.var.userId, `product ${body.active ? 'put back on' : 'taken off'} tills: ${done.name}`);
    return {};
  }));
}

/** Product photos are not secret. Their address cannot be guessed, and a till's <img> sends no sign-in. */
export function photoRoutes(pools: Pools) {
  return new Hono().get('/:businessId/:id', async c => {
    const { businessId, id } = c.req.param();
    const photo = UUID.test(businessId) && UUID.test(id)
      && (await asBusiness(pools.app, businessId, db => db.query('SELECT mime, data FROM product_photo WHERE id = $1', [id]))).rows[0];
    if (!photo) return c.json({ error: 'no such photo' }, 404);
    return c.body(photo.data, 200, { 'content-type': photo.mime, 'x-content-type-options': 'nosniff', 'cache-control': 'public, max-age=31536000, immutable' });
  });
}
