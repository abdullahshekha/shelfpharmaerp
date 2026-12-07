'use client'

import { useEffect, useRef, useState } from 'react'
import { readSaved, writeSaved, type Saved, type StoreLike } from './list-memory-store'

const store = (): StoreLike | null => {
  try { return typeof window !== 'undefined' ? window.sessionStorage : null } catch { return null }
}

/**
 * Remembers a list page's filters/page and scroll position so Back from a detail page returns to exactly where the
 * user was. Usage: pass the page's filter state as one object plus an `apply` that sets it back; gate the page's first
 * fetch on `ready`, and pass `loaded` = true once the list has rendered so the scroll can be restored.
 * `isRestore(current)` is true exactly once, for the effect run caused by the restore itself, so a "reset to page 1 when a
 * filter changes" effect (deps include `ready`) can tell the restore apart from a user edit.
 */
export function useListMemory<S>(key: string, state: S, apply: (s: S) => void, loaded: boolean) {
  const [ready, setReady] = useState(false)
  const saved = useRef<Saved<S> | null>(null)
  const restoredKey = useRef<string | null>(null)
  const applyRef = useRef(apply)
  applyRef.current = apply
  const stateRef = useRef(state)
  stateRef.current = state

  useEffect(() => {
    const s = readSaved<S>(store(), key)
    saved.current = s
    if (s) { restoredKey.current = JSON.stringify(s.state); applyRef.current(s.state) }
    setReady(true)
  }, [key])

  const json = JSON.stringify(state)
  useEffect(() => {
    if (ready) writeSaved(store(), key, { state: stateRef.current, scrollY: window.scrollY })
  }, [ready, key, json])

  // Scroll is captured when the user leaves (unmount = client navigation, pagehide = full page load); listening to scroll
  // events would record the reset to 0 that navigation itself causes.
  useEffect(() => {
    if (!ready) return
    const save = () => writeSaved(store(), key, { state: stateRef.current, scrollY: window.scrollY })
    window.addEventListener('pagehide', save)
    return () => { window.removeEventListener('pagehide', save); save() }
  }, [ready, key])

  const scrolled = useRef(false)
  useEffect(() => {
    if (!ready || !loaded || scrolled.current) return
    scrolled.current = true
    const y = saved.current?.scrollY ?? 0
    if (y > 0) requestAnimationFrame(() => window.scrollTo(0, y))
  }, [ready, loaded])

  const isRestore = (current: S) => {
    const r = restoredKey.current
    restoredKey.current = null
    return r !== null && r === JSON.stringify(current)
  }

  return { ready, isRestore }
}
