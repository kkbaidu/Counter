// The database schema (plan, section 6). Change this, then `pnpm db:generate`.
// Row-level security, grants and triggers are hand-written SQL in ../migrations.
import { sql } from 'drizzle-orm';
import { bigint, boolean, check, customType, date, foreignKey, integer, jsonb, pgTable, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { user } from './auth-schema.ts';

export * from './auth-schema.ts';

const id = () => uuid('id').primaryKey().defaultRandom();
const money = (name: string) => bigint(name, { mode: 'number' }).notNull();
const at = (name: string) => timestamp(name, { withTimezone: true }).notNull();
const businessId = () => uuid('business_id').notNull().references(() => business.id);
const TAX_CLASS = sql`tax_class IN ('standard', 'exempt', 'zero')`;

export const business = pgTable('business', {
  id: id(), name: text('name').notNull(), tin: text('tin'),
  vatRegistered: boolean('vat_registered').notNull().default(false),
  pricesIncludeTax: boolean('prices_include_tax').notNull().default(true),
});

// National rates, the same for every business. A change is a new row.
export const taxRate = pgTable('tax_rate', {
  id: id(), taxClass: text('tax_class').notNull(), code: text('code').notNull(),
  bps: integer('bps').notNull(), startsOn: date('starts_on').notNull(),
}, t => [
  unique().on(t.taxClass, t.code, t.startsOn),
  check('tax_rate_class', sql`tax_class IN ('standard', 'zero')`),
  check('tax_rate_code', sql`code IN ('NHIL', 'GETFUND', 'VAT')`),
  check('tax_rate_bps', sql`bps BETWEEN 0 AND 10000`),
]);

// The (business_id, id) keys let other tables refer to a row only within the same business.
export const branch = pgTable('branch', {
  id: id(), businessId: businessId(), code: text('code').notNull(), name: text('name').notNull().default(''),
}, t => [unique().on(t.businessId, t.code), unique().on(t.businessId, t.id)]);

export const till = pgTable('till', {
  id: id(), businessId: businessId(), branchId: uuid('branch_id').notNull(),
  code: text('code').notNull(), // branch-till, e.g. MAD-1
  name: text('name').notNull().default(''),
}, t => [
  unique().on(t.businessId, t.code), unique().on(t.businessId, t.id),
  foreignKey({ columns: [t.businessId, t.branchId], foreignColumns: [branch.businessId, branch.id] }),
]);

export const product = pgTable('product', {
  id: id(), businessId: businessId(), name: text('name').notNull(),
  pricePesewas: money('price_pesewas'),
  taxClass: text('tax_class').notNull().default('standard'),
  category: text('category').notNull().default(''),
  photo: text('photo'), // a web address; the till keeps its own copy
  unitName: text('unit_name').notNull().default('Each'), // what one piece is called
  barcode: text('barcode'),
  active: boolean('active').notNull().default(true), // off the tills; never deleted, as sales refer to it
  lowAt: integer('low_at').notNull().default(0), // pieces left at which to warn
}, t => [
  unique().on(t.businessId, t.id), uniqueIndex('product_barcode').on(t.businessId, t.barcode),
  check('product_price', sql`price_pesewas >= 0`),
  check('product_tax_class', TAX_CLASS),
]);

// Another way a product is sold, such as a carton: `pieces` of it at its own price.
export const productSize = pgTable('product_size', {
  id: id(), businessId: businessId(), productId: uuid('product_id').notNull(),
  name: text('name').notNull(), pieces: integer('pieces').notNull(), pricePesewas: money('price_pesewas'),
  barcode: text('barcode'), active: boolean('active').notNull().default(true),
}, t => [
  unique().on(t.businessId, t.id), uniqueIndex('product_size_barcode').on(t.businessId, t.barcode),
  foreignKey({ columns: [t.businessId, t.productId], foreignColumns: [product.businessId, product.id] }),
  check('product_size_pieces', sql`pieces > 0`),
  check('product_size_price', sql`price_pesewas >= 0`),
]);

const bytes = customType<{ data: Buffer }>({ dataType: () => 'bytea' });
export const productPhoto = pgTable('product_photo', {
  id: id(), businessId: businessId(), mime: text('mime').notNull(), data: bytes('data').notNull(),
});

// People who work a till. Never deleted: sales and shifts refer to them.
export const staff = pgTable('staff', {
  id: id(), businessId: businessId(), name: text('name').notNull(), role: text('role').notNull(),
  pinHash: text('pin_hash').notNull(), active: boolean('active').notNull().default(true),
}, t => [
  unique().on(t.businessId, t.id), unique().on(t.businessId, t.name),
  check('staff_role', sql`role IN ('cashier', 'manager', 'stock_keeper')`),
]);

export const sale = pgTable('sale', {
  id: uuid('id').primaryKey(), // UUIDv7 made on the till: the idempotency key
  businessId: businessId(), branchId: uuid('branch_id').notNull(), tillId: uuid('till_id').notNull(),
  receiptNo: text('receipt_no').notNull(),
  totalPesewas: money('total_pesewas'), basePesewas: money('base_pesewas'), discountPesewas: money('discount_pesewas'),
  nhilPesewas: money('nhil_pesewas'), getfundPesewas: money('getfund_pesewas'), vatPesewas: money('vat_pesewas'),
  vatRegistered: boolean('vat_registered').notNull(), pricesIncludeTax: boolean('prices_include_tax').notNull(),
  deviceTime: at('device_time'), receivedAt: at('received_at').defaultNow(),
  // no foreign keys: a sale that happened is kept, and flagged, whatever it names
  staffId: uuid('staff_id'), shiftId: uuid('shift_id'), approvedBy: uuid('approved_by'),
  customerId: uuid('customer_id'), // who owes, when any of it is on credit
}, t => [
  unique().on(t.businessId, t.receiptNo), unique().on(t.businessId, t.id),
  foreignKey({ columns: [t.businessId, t.branchId], foreignColumns: [branch.businessId, branch.id] }),
  foreignKey({ columns: [t.businessId, t.tillId], foreignColumns: [till.businessId, till.id] }),
  check('sale_adds_up', sql`total_pesewas = base_pesewas + nhil_pesewas + getfund_pesewas + vat_pesewas`),
  check('sale_not_negative', sql`least(total_pesewas, base_pesewas, discount_pesewas, nhil_pesewas, getfund_pesewas, vat_pesewas) >= 0`),
]);

export const saleLine = pgTable('sale_line', {
  id: uuid('id').primaryKey(), businessId: businessId(), saleId: uuid('sale_id').notNull(),
  lineNo: integer('line_no').notNull(), // tax is shared over lines in this order
  productId: uuid('product_id').notNull(), name: text('name').notNull(),
  taxClass: text('tax_class').notNull(), qty: integer('qty').notNull(),
  unitPricePesewas: money('unit_price_pesewas'),
  lineDiscountPesewas: money('line_discount_pesewas'), saleDiscountPesewas: money('sale_discount_pesewas'),
  basePesewas: money('base_pesewas'), nhilPesewas: money('nhil_pesewas'),
  getfundPesewas: money('getfund_pesewas'), vatPesewas: money('vat_pesewas'),
  lineTotalPesewas: money('line_total_pesewas'),
  sizeId: uuid('size_id'), pieces: integer('pieces').notNull().default(1), // pieces in one of `qty`
}, t => [
  foreignKey({ columns: [t.businessId, t.sizeId], foreignColumns: [productSize.businessId, productSize.id] }),
  check('sale_line_pieces', sql`pieces > 0`),
  unique().on(t.saleId, t.lineNo), unique().on(t.businessId, t.id),
  foreignKey({ columns: [t.businessId, t.saleId], foreignColumns: [sale.businessId, sale.id] }),
  foreignKey({ columns: [t.businessId, t.productId], foreignColumns: [product.businessId, product.id] }),
  check('sale_line_qty', sql`qty > 0`),
  check('sale_line_tax_class', TAX_CLASS),
  check('sale_line_adds_up', sql`line_total_pesewas = base_pesewas + nhil_pesewas + getfund_pesewas + vat_pesewas`),
  check('sale_line_not_negative', sql`least(unit_price_pesewas, line_discount_pesewas, sale_discount_pesewas, base_pesewas, nhil_pesewas, getfund_pesewas, vat_pesewas) >= 0`),
]);

// What the customer handed over. Change is what this comes to beyond the sale's total.
export const payment = pgTable('payment', {
  id: uuid('id').primaryKey(), businessId: businessId(), saleId: uuid('sale_id').notNull(),
  method: text('method').notNull(), amountPesewas: money('amount_pesewas'),
  reference: text('reference'), // the MoMo request, the transaction ID typed in, or the card slip
  confirmed: boolean('confirmed').notNull().default(false), // the provider said so; only the server sets it
}, t => [
  foreignKey({ columns: [t.businessId, t.saleId], foreignColumns: [sale.businessId, sale.id] }),
  check('payment_method', sql`method IN ('cash', 'momo', 'card', 'credit')`),
  check('payment_not_negative', sql`amount_pesewas >= 0`),
]);

// A sale that was kept but that a manager should look at.
export const saleFlag = pgTable('sale_flag', {
  id: id(), businessId: businessId(), saleId: uuid('sale_id').notNull(),
  reason: text('reason').notNull(), createdAt: at('created_at').defaultNow(),
}, t => [foreignKey({ columns: [t.businessId, t.saleId], foreignColumns: [sale.businessId, sale.id] })]);

export const stockMovement = pgTable('stock_movement', {
  id: id(), businessId: businessId(), productId: uuid('product_id').notNull(),
  qty: integer('qty').notNull(), kind: text('kind').notNull(), saleLineId: uuid('sale_line_id').unique(),
  at: at('at').defaultNow(), // when it happened, by the till's clock for a till's movements
  docId: uuid('doc_id'), returnId: uuid('return_id'), // the delivery, write-off, count or return behind it
}, t => [
  foreignKey({ columns: [t.businessId, t.productId], foreignColumns: [product.businessId, product.id] }),
  foreignKey({ columns: [t.businessId, t.saleLineId], foreignColumns: [saleLine.businessId, saleLine.id] }),
]);

export const rejectedWrite = pgTable('rejected_write', {
  id: id(), businessId: businessId(), tillId: uuid('till_id').notNull(),
  saleId: text('sale_id').notNull(), receiptNo: text('receipt_no'),
  reason: text('reason').notNull(), payload: jsonb('payload').notNull(), payloadHash: text('payload_hash').notNull(),
  createdAt: at('created_at').defaultNow(),
}, t => [
  unique().on(t.businessId, t.saleId, t.payloadHash),
  foreignKey({ columns: [t.businessId, t.tillId], foreignColumns: [till.businessId, till.id] }),
]);

export const membership = pgTable('membership', {
  id: id(), businessId: businessId(),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  role: text('role').notNull(),
}, t => [
  unique().on(t.businessId, t.userId),
  check('membership_role', sql`role IN ('owner', 'manager', 'cashier', 'stock_keeper')`),
]);

// What an enrolled till proves itself with. Only a hash of its secret is kept.
export const tillCredential = pgTable('till_credential', {
  tillId: uuid('till_id').primaryKey(), businessId: businessId(),
  secretHash: text('secret_hash').notNull(), generation: integer('generation').notNull().default(1),
  enrolledAt: at('enrolled_at').defaultNow(), revokedAt: timestamp('revoked_at', { withTimezone: true }),
}, t => [foreignKey({ columns: [t.businessId, t.tillId], foreignColumns: [till.businessId, till.id] })]);

export const enrolmentCode = pgTable('enrolment_code', {
  codeHash: text('code_hash').primaryKey(), businessId: businessId(), tillId: uuid('till_id').notNull(),
  expiresAt: at('expires_at'), usedAt: timestamp('used_at', { withTimezone: true }),
}, t => [foreignKey({ columns: [t.businessId, t.tillId], foreignColumns: [till.businessId, till.id] })]);

// Who did what. Append-only.
export const auditEvent = pgTable('audit_event', {
  id: id(), businessId: businessId(), userId: text('user_id'), tillId: uuid('till_id'),
  action: text('action').notNull(), at: at('at').defaultNow(),
});

// The cash drawer, as the till recorded it. Append-only: ids are made on the till.
export const shift = pgTable('shift', {
  id: uuid('id').primaryKey(), businessId: businessId(), tillId: uuid('till_id').notNull(), staffId: uuid('staff_id').notNull(),
  floatPesewas: money('float_pesewas'), deviceTime: at('device_time'),
}, t => [
  unique().on(t.businessId, t.id),
  foreignKey({ columns: [t.businessId, t.tillId], foreignColumns: [till.businessId, till.id] }),
  foreignKey({ columns: [t.businessId, t.staffId], foreignColumns: [staff.businessId, staff.id] }),
  check('shift_float', sql`float_pesewas >= 0`),
]);

export const cashMovement = pgTable('cash_movement', {
  id: uuid('id').primaryKey(), businessId: businessId(), shiftId: uuid('shift_id').notNull(), staffId: uuid('staff_id').notNull(),
  direction: text('direction').notNull(), amountPesewas: money('amount_pesewas'), reason: text('reason').notNull(), deviceTime: at('device_time'),
}, t => [
  foreignKey({ columns: [t.businessId, t.shiftId], foreignColumns: [shift.businessId, shift.id] }),
  foreignKey({ columns: [t.businessId, t.staffId], foreignColumns: [staff.businessId, staff.id] }),
  check('cash_direction', sql`direction IN ('in', 'out')`),
  check('cash_amount', sql`amount_pesewas > 0`),
]);

export const shiftClose = pgTable('shift_close', {
  id: uuid('id').primaryKey(), businessId: businessId(), shiftId: uuid('shift_id').notNull().unique(), closedBy: uuid('closed_by').notNull(),
  countedPesewas: money('counted_pesewas'), expectedPesewas: money('expected_pesewas'), note: text('note').notNull().default(''), deviceTime: at('device_time'),
}, t => [
  foreignKey({ columns: [t.businessId, t.shiftId], foreignColumns: [shift.businessId, shift.id] }),
  foreignKey({ columns: [t.businessId, t.closedBy], foreignColumns: [staff.businessId, staff.id] }),
  check('shift_close_not_negative', sql`counted_pesewas >= 0`),
]);

// Things done at a till that a manager or owner should be able to see.
export const tillEvent = pgTable('till_event', {
  id: uuid('id').primaryKey(), businessId: businessId(), tillId: uuid('till_id').notNull(), kind: text('kind').notNull(),
  staffId: uuid('staff_id').notNull(), byStaffId: uuid('by_staff_id'), amountPesewas: money('amount_pesewas'), deviceTime: at('device_time'),
}, t => [
  foreignKey({ columns: [t.businessId, t.tillId], foreignColumns: [till.businessId, till.id] }),
  foreignKey({ columns: [t.businessId, t.staffId], foreignColumns: [staff.businessId, staff.id] }),
  check('till_event_kind', sql`kind IN ('discount', 'sale_cleared', 'pin_locked', 'pin_unlocked')`),
]);

// Goods brought back. The sale it came from is never changed.
export const saleReturn = pgTable('sale_return', {
  id: uuid('id').primaryKey(), businessId: businessId(), tillId: uuid('till_id').notNull(), saleId: uuid('sale_id').notNull(),
  returnNo: text('return_no').notNull(), reason: text('reason').notNull(), refundPesewas: money('refund_pesewas'),
  // no foreign keys, as on a sale: the money has left the drawer whoever it names
  staffId: uuid('staff_id'), shiftId: uuid('shift_id'), approvedBy: uuid('approved_by'),
  creditPesewas: money('credit_pesewas').default(0), // taken off what the customer owes, not handed over
  deviceTime: at('device_time'), receivedAt: at('received_at').defaultNow(),
}, t => [
  unique().on(t.businessId, t.id), unique().on(t.businessId, t.returnNo),
  foreignKey({ columns: [t.businessId, t.tillId], foreignColumns: [till.businessId, till.id] }),
  foreignKey({ columns: [t.businessId, t.saleId], foreignColumns: [sale.businessId, sale.id] }),
  check('sale_return_refund', sql`refund_pesewas >= 0`),
  check('sale_return_credit', sql`credit_pesewas BETWEEN 0 AND refund_pesewas`),
]);

export const saleReturnLine = pgTable('sale_return_line', {
  id: uuid('id').primaryKey(), businessId: businessId(), returnId: uuid('return_id').notNull(), saleLineId: uuid('sale_line_id').notNull(),
  qty: integer('qty').notNull(), restock: boolean('restock').notNull(), amountPesewas: money('amount_pesewas'),
  basePesewas: money('base_pesewas'), nhilPesewas: money('nhil_pesewas'), getfundPesewas: money('getfund_pesewas'), vatPesewas: money('vat_pesewas'),
}, t => [
  foreignKey({ columns: [t.businessId, t.returnId], foreignColumns: [saleReturn.businessId, saleReturn.id] }),
  foreignKey({ columns: [t.businessId, t.saleLineId], foreignColumns: [saleLine.businessId, saleLine.id] }),
  check('sale_return_line_qty', sql`qty > 0`),
  check('sale_return_line_adds_up', sql`amount_pesewas = base_pesewas + nhil_pesewas + getfund_pesewas + vat_pesewas`),
  check('sale_return_line_not_negative', sql`least(base_pesewas, nhil_pesewas, getfund_pesewas, vat_pesewas) >= 0`),
]);

// A delivery, write-off, adjustment or count: who brought what, from a till or the owner's screens.
export const stockDoc = pgTable('stock_doc', {
  id: uuid('id').primaryKey(), businessId: businessId(), kind: text('kind').notNull(),
  tillId: uuid('till_id'), staffId: uuid('staff_id'), userId: text('user_id'),
  supplier: text('supplier').notNull().default(''), noteNo: text('note_no').notNull().default(''), reason: text('reason').notNull().default(''),
  deviceTime: at('device_time'), receivedAt: at('received_at').defaultNow(),
}, t => [
  unique().on(t.businessId, t.id),
  foreignKey({ columns: [t.businessId, t.tillId], foreignColumns: [till.businessId, till.id] }),
  check('stock_doc_kind', sql`kind IN ('delivery', 'writeoff', 'adjust', 'count')`),
]);

export const stockDocLine = pgTable('stock_doc_line', {
  id: uuid('id').primaryKey(), businessId: businessId(), docId: uuid('doc_id').notNull(), productId: uuid('product_id').notNull(),
  qty: integer('qty').notNull(), // pieces; for a count, what was seen
  costPesewas: bigint('cost_pesewas', { mode: 'number' }), expires: date('expires'), // owner's eyes only for cost
}, t => [
  foreignKey({ columns: [t.businessId, t.docId], foreignColumns: [stockDoc.businessId, stockDoc.id] }),
  foreignKey({ columns: [t.businessId, t.productId], foreignColumns: [product.businessId, product.id] }),
]);

// What the owner decided about a count. A count changes stock only once it is 'corrected'.
export const stockCountDecision = pgTable('stock_count_decision', {
  id: uuid('id').primaryKey().defaultRandom(), businessId: businessId(), docId: uuid('doc_id').notNull().unique(),
  decision: text('decision').notNull(), userId: text('user_id').notNull(), at: at('at').defaultNow(),
}, t => [
  foreignKey({ columns: [t.businessId, t.docId], foreignColumns: [stockDoc.businessId, stockDoc.id] }),
  check('stock_count_decision_kind', sql`decision IN ('corrected', 'recount')`),
]);

// People who may buy now and pay later. Never deleted: sales refer to them.
export const customer = pgTable('customer', {
  id: uuid('id').primaryKey(), businessId: businessId(), name: text('name').notNull(), phone: text('phone').notNull().default(''),
  limitPesewas: money('limit_pesewas').default(0), days: integer('days').notNull().default(30), // how long they have to pay
  createdAt: at('created_at').defaultNow(),
}, t => [
  unique().on(t.businessId, t.id),
  check('customer_limit', sql`limit_pesewas >= 0 AND days BETWEEN 1 AND 365`),
]);

// Repayments, and what was owed before Counter. Sales and returns on credit are read from their own records.
export const debtEntry = pgTable('debt_entry', {
  id: uuid('id').primaryKey(), businessId: businessId(), customerId: uuid('customer_id').notNull(),
  kind: text('kind').notNull(), method: text('method').notNull().default(''), amountPesewas: money('amount_pesewas'),
  reference: text('reference').notNull().default(''),
  tillId: uuid('till_id'), staffId: uuid('staff_id'), shiftId: uuid('shift_id'), userId: text('user_id'),
  deviceTime: at('device_time'),
}, t => [
  foreignKey({ columns: [t.businessId, t.customerId], foreignColumns: [customer.businessId, customer.id] }),
  check('debt_entry_amount', sql`amount_pesewas > 0`),
  check('debt_entry_kind', sql`(kind = 'opening' AND method = '') OR (kind = 'payment' AND method IN ('cash', 'momo', 'card'))`),
]);

// A request for money sent to a customer's phone. Kept by the server; tills only ask about it.
export const momoCharge = pgTable('momo_charge', {
  id: uuid('id').primaryKey(), businessId: businessId(), tillId: uuid('till_id').notNull(), amountPesewas: money('amount_pesewas'),
  phone: text('phone').notNull(), network: text('network').notNull(), status: text('status').notNull(), message: text('message').notNull().default(''),
  createdAt: at('created_at').defaultNow(), updatedAt: at('updated_at').defaultNow(),
}, t => [
  unique().on(t.businessId, t.id),
  foreignKey({ columns: [t.businessId, t.tillId], foreignColumns: [till.businessId, till.id] }),
  check('momo_charge_status', sql`status IN ('pending', 'code', 'paid', 'failed')`),
  check('momo_charge_amount', sql`amount_pesewas > 0`),
]);

// What the owner found when checking MoMo money against their own statement.
export const momoDecision = pgTable('momo_decision', {
  id: uuid('id').primaryKey().defaultRandom(), businessId: businessId(), refId: uuid('ref_id').notNull().unique(), // a payment, repayment or charge
  decision: text('decision').notNull(), userId: text('user_id').notNull(), at: at('at').defaultNow(),
}, () => [check('momo_decision_kind', sql`decision IN ('found', 'missing', 'refunded')`)]);

// The shop's own provider key, encrypted. Never sent to a till or back to a browser.
export const paymentAccount = pgTable('payment_account', {
  businessId: uuid('business_id').primaryKey().references(() => business.id),
  secretEnc: text('secret_enc').notNull(), last4: text('last4').notNull(), updatedAt: at('updated_at').defaultNow(),
});
