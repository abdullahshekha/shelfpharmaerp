import test from 'node:test'
import assert from 'node:assert/strict'
import { stepRow } from '../../lib/ui/row-nav'

test('first press starts at the top (down) or bottom (up)', () => {
  assert.equal(stepRow(-1, 5, 1), 0)
  assert.equal(stepRow(-1, 5, -1), 4)
})
test('moves one row and stops at the ends', () => {
  assert.equal(stepRow(1, 5, 1), 2)
  assert.equal(stepRow(4, 5, 1), 4)
  assert.equal(stepRow(0, 5, -1), 0)
})
test('empty list has nothing to highlight', () => assert.equal(stepRow(-1, 0, 1), -1))
