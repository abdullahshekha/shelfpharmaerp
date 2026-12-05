import test from 'node:test'
import assert from 'node:assert/strict'
import { capCredit, computeReturnCredits, isOverReturnError } from '../../lib/returns/sales-return-service'

test('capCredit: under the cap leaves lines unchanged', () => {
  assert.deepEqual(capCredit([{ lineTotal: 100 }, { lineTotal: 50.5 }], 1000, 200), [100, 50.5])
})

test('capCredit: over the cap trims the last lines first', () => {
  // room = 300 - 120 = 180 -> 100 + 80 + 0
  assert.deepEqual(capCredit([{ lineTotal: 100 }, { lineTotal: 90 }, { lineTotal: 40 }], 300, 120), [100, 80, 0])
})

test('capCredit: already at (or past) the cap gives all zero', () => {
  assert.deepEqual(capCredit([{ lineTotal: 10 }, { lineTotal: 20 }], 500, 500), [0, 0])
  assert.deepEqual(capCredit([{ lineTotal: 10 }], 500, 650), [0])
})

test('capCredit: works in paisa (no float drift)', () => {
  // room = 0.3 - 0.1 = 0.2 exactly
  assert.deepEqual(capCredit([{ lineTotal: 0.1 }, { lineTotal: 0.2 }], 0.3, 0.1), [0.1, 0.1])
})

test('isOverReturnError tells a quantity conflict apart from a malformed line', () => {
  assert.equal(isOverReturnError('Quantity exceeds returnable quantity (3)'), true)
  assert.equal(isOverReturnError('Duplicate line in return'), false)
  assert.equal(isOverReturnError('Unknown invoice line'), false)
})

// ---- credit per line (fix round 1): proportional share of stored lineTotal + salesTaxAmount ----
const taxed = { quantity: 10, lineTotal: 1000, salesTaxAmount: 170 }

test('computeReturnCredits: whole-line return credits lineTotal + sales tax exactly', () => {
  assert.deepEqual(computeReturnCredits([{ item: taxed, qty: 10 }], 5000, 0), [{ unitPrice: 117, lineTotal: 1170 }])
})

test('computeReturnCredits: partial quantity is proportional (tax included)', () => {
  // 1000 x 3/10 + 170 x 3/10 = 300 + 51
  assert.deepEqual(computeReturnCredits([{ item: taxed, qty: 3 }], 5000, 0), [{ unitPrice: 117, lineTotal: 351 }])
})

test('computeReturnCredits: no per-unit rounding drift (net 30.83025 x 100 credits the stored 3083.03)', () => {
  const item = { quantity: 100, lineTotal: 3083.03, salesTaxAmount: 0 }
  const [line] = computeReturnCredits([{ item, qty: 100 }], 10000, 0)
  assert.equal(line.lineTotal, 3083.03)
  assert.equal(line.unitPrice, 30.83)
})

test('computeReturnCredits: ADMIN/MANAGER override credits unitPrice x qty and keeps the entered price', () => {
  assert.deepEqual(computeReturnCredits([{ item: taxed, qty: 4, overrideUnitPrice: 90.5 }], 5000, 0), [{ unitPrice: 90.5, lineTotal: 362 }])
})

test('computeReturnCredits: the cap trims the last line and its unit price follows the trimmed total', () => {
  // room = 1500 - 200 = 1300 -> 1170 then 130 of 351 (3 units -> 43.33 per unit)
  assert.deepEqual(
    computeReturnCredits([{ item: taxed, qty: 10 }, { item: taxed, qty: 3 }], 1500, 200),
    [{ unitPrice: 117, lineTotal: 1170 }, { unitPrice: 43.33, lineTotal: 130 }],
  )
})
