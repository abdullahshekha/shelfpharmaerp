import test from 'node:test'
import assert from 'node:assert/strict'
import { salesReturnedByLine } from '../../lib/returns/sales-lines'
import { purchaseReturnedByLine } from '../../lib/returns/purchase-lines'

const lines = [{ id: 'L1', medicineId: 'M1' }, { id: 'L2', medicineId: 'M2' }]

test('sales: matches by orderItemId', () => {
  const m = salesReturnedByLine(lines, [{ orderItemId: 'L1', medicineId: 'M1', quantity: 2, status: 'APPROVED' }])
  assert.equal(m.get('L1'), 2)
  assert.equal(m.get('L2'), 0)
})
test('sales: legacy null orderItemId matches by medicine', () => {
  const m = salesReturnedByLine(lines, [{ orderItemId: null, medicineId: 'M2', quantity: 3, status: 'APPROVED' }])
  assert.equal(m.get('L2'), 3)
  assert.equal(m.get('L1'), 0)
})
test('sales: REJECTED ignored, PENDING_APPROVAL counted', () => {
  const m = salesReturnedByLine(lines, [
    { orderItemId: 'L1', medicineId: 'M1', quantity: 5, status: 'REJECTED' },
    { orderItemId: 'L1', medicineId: 'M1', quantity: 1, status: 'PENDING_APPROVAL' },
  ])
  assert.equal(m.get('L1'), 1)
})
test('purchase: sums per line, skips null ids', () => {
  const m = purchaseReturnedByLine([
    { purchaseInvoiceItemId: 'P1', quantity: 2 },
    { purchaseInvoiceItemId: 'P1', quantity: 3 },
    { purchaseInvoiceItemId: null, quantity: 9 },
  ])
  assert.equal(m.get('P1'), 5)
  assert.equal(m.size, 1)
})
