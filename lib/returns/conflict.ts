/** Pure: true for a deadlock / serialization / write-conflict failure that is safe to retry (surfaced as 409). */
export function isRetryableConflict(e: unknown): boolean {
  const err = e as { code?: string; message?: string; meta?: { code?: string } } | null
  if (!err) return false
  const msg = typeof err.message === 'string' ? err.message : ''
  return (
    err.code === 'P2034' ||
    err.code === '40P01' ||
    err.code === '40001' ||
    err.meta?.code === '40P01' ||
    err.meta?.code === '40001' ||
    /deadlock detected|write conflict/i.test(msg)
  )
}

export const CONFLICT_MESSAGE = 'Conflicting update, please retry'
