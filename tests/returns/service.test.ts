import test from 'node:test'
import assert from 'node:assert/strict'
import { capCredit, isOverReturnError } from '../../lib/returns/sales-return-service'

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
