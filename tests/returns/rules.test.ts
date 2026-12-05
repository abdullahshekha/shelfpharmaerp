import test from 'node:test'
import assert from 'node:assert/strict'
import { returnableQty, salesReturnStatus, validateReturnLines } from '../../lib/returns/rules'

const DAY = 86_400_000
const now = new Date('2026-12-05T10:00:00Z')
const ago = (ms: number) => new Date(now.getTime() - ms)

test('returnableQty', () => {
  assert.equal(returnableQty(10, [3, 2]), 5)
  assert.equal(returnableQty(5, [7]), 0)
})

test('salesReturnStatus', () => {
  assert.equal(salesReturnStatus('SALESMAN', ago(15 * DAY), true, now), 'APPROVED')
  assert.equal(salesReturnStatus('SALESMAN', ago(15 * DAY + 1), true, now), 'PENDING_APPROVAL')
  assert.equal(salesReturnStatus('SALESMAN', ago(DAY), false, now), 'PENDING_APPROVAL')
  assert.equal(salesReturnStatus('ADMIN', ago(400 * DAY), false, now), 'APPROVED')
  assert.equal(salesReturnStatus('MANAGER', ago(400 * DAY), true, now), 'APPROVED')
})

test('validateReturnLines', () => {
  const ret = new Map([['a', 5], ['b', 2]])
  assert.equal(validateReturnLines([{ id: 'a', qty: 5 }, { id: 'b', qty: 1 }], ret), null)
  for (const bad of [
    [{ id: 'a', qty: 0 }], [{ id: 'a', qty: 1.5 }], [{ id: 'a', qty: -1 }],
    [{ id: 'a', qty: 1 }, { id: 'a', qty: 1 }], [{ id: 'z', qty: 1 }], [{ id: 'b', qty: 3 }],
  ]) assert.notEqual(validateReturnLines(bad, ret), null)
})
