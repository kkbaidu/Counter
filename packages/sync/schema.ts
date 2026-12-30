import { column, Schema, Table } from '@powersync/web';

export const schema = new Schema({
  // the till's copy of its own business's settings, and the national rates
  business: new Table({ name: column.text, tin: column.text, vat_registered: column.integer, prices_include_tax: column.integer }),
  tax_rate: new Table({ tax_class: column.text, code: column.text, bps: column.integer, starts_on: column.text }),
  branch: new Table({ code: column.text, name: column.text }),
  product: new Table({ name: column.text, price_pesewas: column.integer, tax_class: column.text, category: column.text, photo: column.text, unit_name: column.text, barcode: column.text, active: column.integer }),
  product_size: new Table({ product_id: column.text, name: column.text, pieces: column.integer, price_pesewas: column.integer, barcode: column.text, active: column.integer }),
  payment: new Table({ sale_id: column.text, method: column.text, amount_pesewas: column.integer }),
  sale: new Table({
    till_id: column.text, receipt_no: column.text, device_time: column.text,
    total_pesewas: column.integer, base_pesewas: column.integer, discount_pesewas: column.integer,
    nhil_pesewas: column.integer, getfund_pesewas: column.integer, vat_pesewas: column.integer,
    vat_registered: column.integer, prices_include_tax: column.integer,
  }),
  sale_line: new Table({
    sale_id: column.text, line_no: column.integer, product_id: column.text, size_id: column.text, pieces: column.integer, name: column.text, tax_class: column.text,
    qty: column.integer, unit_price_pesewas: column.integer, line_discount_pesewas: column.integer,
    sale_discount_pesewas: column.integer, base_pesewas: column.integer, nhil_pesewas: column.integer,
    getfund_pesewas: column.integer, vat_pesewas: column.integer, line_total_pesewas: column.integer,
  }, { indexes: { sale: ['sale_id'] } }),
  rejected_write: new Table({ till_id: column.text, sale_id: column.text, receipt_no: column.text, reason: column.text }),
  // never uploaded: which till this is, and its own receipt counter
  device: new Table(
    { till_id: column.text, code: column.text, credential: column.text, last_receipt_no: column.integer, revoked: column.integer },
    { localOnly: true }),
  till_counter: new Table({ last_no: column.integer }, { localOnly: true }),
});
