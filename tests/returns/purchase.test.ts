import { test } from 'node:test'
import assert from 'node:assert/strict'
import { purchaseLineLimit } from '../../lib/returns/purchase-lines'

test('purchaseLineLimit', () => {
  assert.equal(purchaseLineLimit(10, 3, 50), 7)
  assert.equal(purchaseLineLimit(10, 3, 4), 4)
  assert.equal(purchaseLineLimit(10, 12, 50), 0)
})
