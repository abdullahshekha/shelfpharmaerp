// Pure storage helpers for list-page memory (sessionStorage in the browser, a stub in tests).
export interface StoreLike { getItem(k: string): string | null; setItem(k: string, v: string): void }
export interface Saved<S> { state: S; scrollY: number }

const PREFIX = 'sp:list:'

export function readSaved<S>(store: StoreLike | null, key: string): Saved<S> | null {
  if (!store) return null
  try {
    const raw = store.getItem(PREFIX + key)
    if (!raw) return null
    const v = JSON.parse(raw)
    if (!v || typeof v !== 'object' || !('state' in v)) return null
    return { state: v.state as S, scrollY: typeof v.scrollY === 'number' && v.scrollY > 0 ? v.scrollY : 0 }
  } catch { return null }
}

export function writeSaved<S>(store: StoreLike | null, key: string, saved: Saved<S>): void {
  if (!store) return
  try { store.setItem(PREFIX + key, JSON.stringify(saved)) } catch { /* storage full or blocked: memory is best effort */ }
}
