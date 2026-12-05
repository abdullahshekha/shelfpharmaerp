import test from 'node:test'
import assert from 'node:assert/strict'
import { loadReceivableOutstanding } from '../../lib/utils/outstanding'
import { salesReturnRebuildWhere } from '../../lib/accounting/sync'

test('receivable outstanding only counts APPROVED returns', async () => {
  let seen: any = null
  const db: any = {
    invoice: { findMany: async () => [] },
    salesReturn: { aggregate: async (args: any) => { seen = args; return { _sum: { totalAmount: 0 } } } },
  }
  await loadReceivableOutstanding(db, 'r1')
  assert.equal(seen.where.status, 'APPROVED')
  assert.equal(seen.where.retailerId, 'r1')
  await loadReceivableOutstanding(db)
  assert.equal(seen.where.status, 'APPROVED')
})

test('SALES_RETURN rebuild where requires APPROVED', () => {
  const from = new Date('2026-10-11')
  const w = salesReturnRebuildWhere(from)
  assert.equal(w.status, 'APPROVED')
  assert.deepEqual(w.returnDate, { gte: from })
})
