import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { guessColumns, parseCsv, planImport, readPrice, toImportRows } from './index.ts';

describe('parseCsv', () => {
  test('reads quotes, commas inside quotes, line breaks and a byte order mark', () => {
    assert.deepEqual(parseCsv('\uFEFFName,Price\r\n"Rice, 5kg",115\n"Say ""hi""","1\n2"\n\n'),
      [['Name', 'Price'], ['Rice, 5kg', '115'], ['Say "hi"', '1\n2']]);
  });
  test('reads files separated by semicolons or tabs', () => {
    assert.deepEqual(parseCsv('a;b\n1,5;2'), [['a', 'b'], ['1,5', '2']]);
    assert.deepEqual(parseCsv('a\tb\n1\t2'), [['a', 'b'], ['1', '2']]);
  });
});

describe('readPrice', () => {
  test('reads prices as shops write them', () => {
    assert.deepEqual(['12', '12.5', 'GH₵ 1,200.00', 'GHS 9', '¢4'].map(readPrice), [1200, 1250, 120000, 900, 400]);
  });
  test('refuses what could mean something else', () => {
    assert.deepEqual(['', '1,5', '12.345', '-4', 'ten'].map(readPrice), [null, null, null, null, null]);
  });
});

test('columns are guessed from their headings', () => {
  assert.deepEqual(guessColumns(['Item', 'Cost', 'Selling price', 'Group', 'Code']), ['name', null, 'price', 'category', 'barcode']);
});

describe('planImport', () => {
  const existing = [
    { id: 'oil', name: 'Cooking oil 1L', price: 3800, category: 'Food', barcode: '111' },
    { id: 'soap', name: 'Bath soap', price: 1600, category: 'Care', barcode: null },
  ];
  const rows = (table: string[][]) => toImportRows(table, ['name', 'price', 'category', 'barcode']);
  test('separates new products, changes and rows it cannot take', () => {
    const plan = planImport(rows([
      ['New thing', '5', 'Food', ''],
      ['bath  SOAP ', '17', '', ''], // matched by name
      ['Oil renamed', '40', '', '111'], // matched by barcode
      ['', '2', '', ''],
      ['Matches', '', '', ''],
      ['Milk', '3', '', '222'],
      ['Milk tin', '4', '', '222'],
      ['New thing', '6', '', ''],
    ]), existing);
    assert.deepEqual(plan.create.map(r => r.name), ['New thing', 'Milk']);
    assert.deepEqual(plan.update.map(u => [u.id, u.price, u.was]), [['soap', 1700, 1600], ['oil', 4000, 3800]]);
    assert.deepEqual(plan.skipped.map(s => [s.row, s.reason]), [
      [5, 'No name.'], [6, 'No price.'], [8, 'Same barcode as row 7.'], [9, 'Same product as row 2.'],
    ]);
  });
  test('importing the same file again changes nothing', () => {
    const plan = planImport(rows([['Cooking oil 1L', '38', 'Food', '111']]), existing);
    assert.deepEqual([plan.create, plan.update, plan.skipped], [[], [], []]);
  });
});
