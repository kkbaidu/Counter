import { column, Schema, Table } from '@powersync/web';

export const schema = new Schema({
  // the till's copy of its own business's settings, and the national rates
  business: new Table({ name: column.text, tin: column.text, vat_registered: column.integer, prices_include_tax: column.integer }),
  tax_rate: new Table({ tax_class: column.text, code: column.text, bps: column.integer, starts_on: column.text }),
  branch: new Table({ code: column.text, name: column.text }),
  product: new Table({ name: column.text, price_pesewas: column.integer, tax_class: column.text, category: column.text, photo: column.text, unit_name: column.text, barcode: column.text, active: column.integer, low_at: column.integer }),
  product_size: new Table({ product_id: column.text, name: column.text, pieces: column.integer, price_pesewas: column.integer, barcode: column.text, active: column.integer }),
  payment: new Table({ sale_id: column.text, method: column.text, amount_pesewas: column.integer, reference: column.text, confirmed: column.integer }, { indexes: { sale: ['sale_id'] } }),
  sale: new Table({
    till_id: column.text, receipt_no: column.text, device_time: column.text,
    total_pesewas: column.integer, base_pesewas: column.integer, discount_pesewas: column.integer,
    nhil_pesewas: column.integer, getfund_pesewas: column.integer, vat_pesewas: column.integer,
    vat_registered: column.integer, prices_include_tax: column.integer,
    staff_id: column.text, shift_id: column.text, approved_by: column.text, customer_id: column.text,
  }),
  staff: new Table({ name: column.text, role: column.text, pin_hash: column.text, active: column.integer }),
  shift: new Table({ till_id: column.text, staff_id: column.text, float_pesewas: column.integer, device_time: column.text }),
  cash_movement: new Table({ shift_id: column.text, staff_id: column.text, direction: column.text, amount_pesewas: column.integer, reason: column.text, device_time: column.text }),
  shift_close: new Table({ shift_id: column.text, closed_by: column.text, counted_pesewas: column.integer, expected_pesewas: column.integer, note: column.text, device_time: column.text }),
  // sent, never sent back
  till_event: new Table({ till_id: column.text, kind: column.text, staff_id: column.text, by_staff_id: column.text, amount_pesewas: column.integer, device_time: column.text }),
  sale_return: new Table({ till_id: column.text, sale_id: column.text, return_no: column.text, reason: column.text, refund_pesewas: column.integer, staff_id: column.text, shift_id: column.text, approved_by: column.text, credit_pesewas: column.integer, device_time: column.text }),
  sale_return_line: new Table({ return_id: column.text, sale_line_id: column.text, qty: column.integer, restock: column.integer, amount_pesewas: column.integer, base_pesewas: column.integer, nhil_pesewas: column.integer, getfund_pesewas: column.integer, vat_pesewas: column.integer }, { indexes: { line: ['sale_line_id'] } }),
  customer: new Table({ name: column.text, phone: column.text, limit_pesewas: column.integer, days: column.integer }),
  debt_entry: new Table({ customer_id: column.text, kind: column.text, method: column.text, amount_pesewas: column.integer, reference: column.text, till_id: column.text, staff_id: column.text, shift_id: column.text, device_time: column.text }),
  stock_movement: new Table({ product_id: column.text, qty: column.integer, kind: column.text }),
  stock_doc: new Table({ kind: column.text, till_id: column.text, staff_id: column.text, supplier: column.text, note_no: column.text, reason: column.text, device_time: column.text }),
  stock_doc_line: new Table({ doc_id: column.text, product_id: column.text, qty: column.integer, expires: column.text }),
  stock_count_decision: new Table({ doc_id: column.text, decision: column.text }),
  sale_line: new Table({
    sale_id: column.text, line_no: column.integer, product_id: column.text, size_id: column.text, pieces: column.integer, name: column.text, tax_class: column.text,
    qty: column.integer, unit_price_pesewas: column.integer, line_discount_pesewas: column.integer,
    sale_discount_pesewas: column.integer, base_pesewas: column.integer, nhil_pesewas: column.integer,
    getfund_pesewas: column.integer, vat_pesewas: column.integer, line_total_pesewas: column.integer,
  }, { indexes: { sale: ['sale_id'] } }),
  rejected_write: new Table({ till_id: column.text, sale_id: column.text, receipt_no: column.text, reason: column.text }),
  // never uploaded: which till this is, and its own receipt counter
  device: new Table(
    { till_id: column.text, code: column.text, credential: column.text, last_receipt_no: column.integer, last_return_no: column.integer, revoked: column.integer },
    { localOnly: true }),
  till_counter: new Table({ last_no: column.integer }, { localOnly: true }),
});
