import { test } from 'node:test';
import assert from 'node:assert/strict';
import { receiptNo, saleProblem, saleTotal } from './index.ts';

const line = { qty: 3, unit_price_pesewas: 1500, line_total_pesewas: 4500 };

test('totals are whole pesewas', () => assert.equal(saleTotal([line, line]), 9000));
test('a correct sale passes', () => assert.equal(saleProblem({ total_pesewas: 4500 }, [line]), null));
test('a wrong total is refused', () => assert.match(saleProblem({ total_pesewas: 1 }, [line])!, /sale total/));
test('a wrong line total is refused', () => assert.match(saleProblem({ total_pesewas: 1 }, [{ ...line, line_total_pesewas: 1 }])!, /line total/));
test('fractions are refused', () => assert.match(saleProblem({ total_pesewas: 4500 }, [{ ...line, qty: 1.5 }])!, /quantity/));
test('receipt numbers', () => assert.equal(receiptNo('MAD-1', 42), 'MAD-1-000042'));
