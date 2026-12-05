import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isRetryableConflict } from '../../lib/returns/conflict'
import { badgeCount } from '../../lib/returns/notification-count'
import { aggregateRestock } from '../../lib/returns/restock-order'

test('isRetryableConflict maps deadlock / serialization shapes', () => {
  assert.equal(isRetryableConflict({ code: 'P2034', message: 'x' }), true)
  assert.equal(isRetryableConflict({ code: '40P01' }), true)
  assert.equal(isRetryableConflict({ code: '40001' }), true)
  assert.equal(isRetryableConflict({ code: 'P2010', meta: { code: '40P01' } }), true)
  assert.equal(isRetryableConflict(new Error('ERROR: deadlock detected')), true)
  assert.equal(isRetryableConflict(new Error('Transaction failed due to a write conflict')), true)
  assert.equal(isRetryableConflict(new Error('boom')), false)
  assert.equal(isRetryableConflict({ code: 'P2028' }), false)
  assert.equal(isRetryableConflict(null), false)
})

test('badgeCount: delete approvals ADMIN-only, sales returns ADMIN + MANAGER', () => {
  const p = { ownUnread: 2, deleteApprovalsPending: 3, salesReturnsPending: 4 }
  assert.equal(badgeCount('ADMIN', p), 9)
  assert.equal(badgeCount('MANAGER', p), 6)
  assert.equal(badgeCount('SALESMAN', p), 2)
  assert.equal(badgeCount('ADMIN', { ownUnread: 0, deleteApprovalsPending: 1, salesReturnsPending: 1 }), 2)
})

test('aggregateRestock sums per batch and sorts by (medicineId, batchId)', () => {
  const out = aggregateRestock([
    { medicineId: 'm2', batchId: 'b1', quantity: 1 },
    { medicineId: 'm1', batchId: 'b9', quantity: 2 },
    { medicineId: 'm1', batchId: 'b3', quantity: 5 },
    { medicineId: 'm1', batchId: 'b9', quantity: 3 },
  ])
  assert.deepEqual(out, [
    { medicineId: 'm1', batchId: 'b3', quantity: 5 },
    { medicineId: 'm1', batchId: 'b9', quantity: 5 },
    { medicineId: 'm2', batchId: 'b1', quantity: 1 },
  ])
})
