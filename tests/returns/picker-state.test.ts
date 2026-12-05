import test from 'node:test'
import assert from 'node:assert/strict'
import { canPickOnEnter } from '../../components/returns/picker-state'

test('canPickOnEnter refuses while a search for the current text is pending (stale rows)', () => {
  assert.equal(canPickOnEnter({ pending: true, open: true, rowCount: 3, active: 0 }), false)
})

test('canPickOnEnter allows a valid highlighted row once results are current', () => {
  assert.equal(canPickOnEnter({ pending: false, open: true, rowCount: 3, active: 2 }), true)
})

test('canPickOnEnter refuses when closed, empty or the highlight is out of range', () => {
  assert.equal(canPickOnEnter({ pending: false, open: false, rowCount: 3, active: 0 }), false)
  assert.equal(canPickOnEnter({ pending: false, open: true, rowCount: 0, active: 0 }), false)
  assert.equal(canPickOnEnter({ pending: false, open: true, rowCount: 2, active: 2 }), false)
  assert.equal(canPickOnEnter({ pending: false, open: true, rowCount: 2, active: -1 }), false)
})
