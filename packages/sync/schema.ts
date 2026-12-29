import { column, Schema, Table } from '@powersync/web';

export const schema = new Schema({
  product: new Table({ name: column.text, price_pesewas: column.integer }),
  sale: new Table({ till_id: column.text, receipt_no: column.text, total_pesewas: column.integer, device_time: column.text }),
  sale_line: new Table(
    { sale_id: column.text, product_id: column.text, name: column.text, qty: column.integer, unit_price_pesewas: column.integer, line_total_pesewas: column.integer },
    { indexes: { sale: ['sale_id'] } }),
  rejected_write: new Table({ till_id: column.text, sale_id: column.text, receipt_no: column.text, reason: column.text }),
  // never uploaded: the till's own receipt counter
  till_counter: new Table({ last_no: column.integer }, { localOnly: true }),
});
