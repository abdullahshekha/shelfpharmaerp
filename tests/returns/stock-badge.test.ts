import test from 'node:test'
import assert from 'node:assert/strict'
import { showStockAckBadge, showStockReceivedBadge } from '../../lib/returns/stock-badge'

test('stock not-acknowledged badge', () => {
  assert.equal(showStockAckBadge({ deliveryId: 'd', status: 'APPROVED', stockAcknowledgedAt: null }), true)
  assert.equal(showStockAckBadge({ deliveryId: 'd', status: 'APPROVED', stockAcknowledgedAt: '2026-01-01' }), false)
  assert.equal(showStockAckBadge({ deliveryId: null, status: 'APPROVED', stockAcknowledgedAt: null }), false)
  assert.equal(showStockAckBadge({ deliveryId: 'd', status: 'PENDING_APPROVAL', stockAcknowledgedAt: null }), false)
  assert.equal(showStockAckBadge({ deliveryId: 'd', status: 'REJECTED', stockAcknowledgedAt: null }), false)
})
test('stock received badge', () => {
  assert.equal(showStockReceivedBadge({ deliveryId: 'd', status: 'APPROVED', stockAcknowledgedAt: '2026-01-01' }), true)
  assert.equal(showStockReceivedBadge({ deliveryId: null, status: 'APPROVED', stockAcknowledgedAt: '2026-01-01' }), false)
  assert.equal(showStockReceivedBadge({ deliveryId: 'd', status: 'REJECTED', stockAcknowledgedAt: '2026-01-01' }), false)
})
