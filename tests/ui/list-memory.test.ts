import test from 'node:test'
import assert from 'node:assert/strict'
import { readSaved, writeSaved, type StoreLike } from '../../lib/ui/list-memory-store'

const mem = (): StoreLike & { d: Record<string, string> } => {
  const d: Record<string, string> = {}
  return { d, getItem: k => (k in d ? d[k] : null), setItem: (k, v) => { d[k] = v } }
}

test('round trip keeps state and scroll', () => {
  const s = mem()
  writeSaved(s, 'orders', { state: { page: 3, status: 'DELIVERED' }, scrollY: 420 })
  assert.deepEqual(readSaved(s, 'orders'), { state: { page: 3, status: 'DELIVERED' }, scrollY: 420 })
})
test('missing, corrupt and no-storage cases return null', () => {
  const s = mem()
  assert.equal(readSaved(s, 'x'), null)
  s.setItem('sp:list:x', '{not json'); assert.equal(readSaved(s, 'x'), null)
  s.setItem('sp:list:y', '{"a":1}'); assert.equal(readSaved(s, 'y'), null)
  assert.equal(readSaved(null, 'x'), null)
})
test('negative or odd scroll becomes 0; failing storage does not throw', () => {
  const s = mem(); s.setItem('sp:list:z', JSON.stringify({ state: 1, scrollY: -5 }))
  assert.equal(readSaved(s, 'z')!.scrollY, 0)
  assert.doesNotThrow(() => writeSaved({ getItem: () => null, setItem: () => { throw new Error('full') } }, 'k', { state: 1, scrollY: 1 }))
})
