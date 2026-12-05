import test from 'node:test'
import assert from 'node:assert/strict'
import { checklistToItems, clampQty } from '../../components/returns/checklist-state'

const lines = [
  { id: 'a', medicineName: 'A', invoicedQty: 10, returnableQty: 10 },
  { id: 'b', medicineName: 'B', invoicedQty: 5, returnableQty: 5 },
  { id: 'c', medicineName: 'C', invoicedQty: 3, returnableQty: 3 },
  { id: 'd', medicineName: 'D', invoicedQty: 2, returnableQty: 2 },
]

test('checklistToItems keeps only checked lines with qty > 0, in line order, reason trimmed', () => {
  const value = {
    d: { checked: true, qty: 1, reason: '' },
    c: { checked: true, qty: 0, reason: 'zero' },
    b: { checked: false, qty: 4, reason: 'unchecked' },
    a: { checked: true, qty: 2, reason: '  damaged  ' },
  }
  assert.deepEqual(checklistToItems(value, lines), [
    { id: 'a', qty: 2, reason: 'damaged' },
    { id: 'd', qty: 1 },
  ])
})

test('checklistToItems ignores lines missing from value and values for unknown lines', () => {
  const value = { zz: { checked: true, qty: 3, reason: '' }, b: { checked: true, qty: 5, reason: '   ' } }
  assert.deepEqual(checklistToItems(value, lines), [{ id: 'b', qty: 5 }])
})

test('checklistToItems returns empty when nothing checked', () => {
  assert.deepEqual(checklistToItems({}, lines), [])
})

test('clampQty clamps to 0..returnable as an integer', () => {
  assert.equal(clampQty(3, 5), 3)
  assert.equal(clampQty(9, 5), 5)
  assert.equal(clampQty(-2, 5), 0)
  assert.equal(clampQty(2.7, 5), 2)
  assert.equal(clampQty(Number.NaN, 5), 0)
  assert.equal(clampQty(Infinity, 5), 5)
  assert.equal(clampQty(4, 0), 0)
})
