import { test } from 'vitest';
import assert from 'node:assert/strict';
import { receiptNo } from './index.ts';

test('receipt numbers', () => assert.equal(receiptNo('MAD-1', 42), 'MAD-1-000042'));
