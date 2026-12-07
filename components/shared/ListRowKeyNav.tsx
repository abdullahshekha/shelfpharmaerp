'use client'

import { useEffect } from 'react'
import { stepRow } from '@/lib/ui/row-nav'

const TEXT_INPUT = new Set(['text', 'search', ''])

/**
 * List screens: ArrowDown/ArrowUp highlight a row, Enter opens it. Works while focus is on the page or in a plain text
 * search box, so a user can type a search, press Down, Enter. "/" focuses the page's search box. Rows opt in with data-nav-row (and open on click).
 * Stays out of the way of dialogs, open result dropdowns, selects, numeric/date inputs and textareas.
 */
export function ListRowKeyNav() {
  useEffect(() => {
    let active: HTMLElement | null = null
    const rows = () => Array.from(document.querySelectorAll<HTMLElement>('[data-nav-row]')).filter(r => r.offsetParent !== null)
    const clear = () => { active?.removeAttribute('data-nav-active'); active = null }

    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return
      // "/" jumps to the page's search box (like most web apps), but never while typing somewhere
      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && e.target === document.body) {
        const box = Array.from(document.querySelectorAll<HTMLInputElement>('main input[placeholder*="earch" i]')).find(i => i.offsetParent !== null && !i.disabled)
        if (box) { e.preventDefault(); box.focus(); box.select() }
        return
      }
      const isArrow = e.key === 'ArrowDown' || e.key === 'ArrowUp'
      if (!isArrow && e.key !== 'Enter') return
      if (e.shiftKey) return
      const t = e.target as HTMLElement | null
      if (!t) return
      if (t.closest('[role="dialog"], [role="listbox"], [data-result-open="true"], [data-grid-enter]')) return
      const isBody = t === document.body
      const isSearch = t.tagName === 'INPUT' && TEXT_INPUT.has((t as HTMLInputElement).type)
      if (!isBody && !isSearch) return

      const list = rows()
      if (list.length === 0) return
      if (active && !list.includes(active)) clear()

      if (isArrow) {
        e.preventDefault()
        const next = list[stepRow(active ? list.indexOf(active) : -1, list.length, e.key === 'ArrowDown' ? 1 : -1)]
        clear()
        active = next
        next.setAttribute('data-nav-active', 'true')
        next.scrollIntoView({ block: 'nearest' })
      } else if (active) {
        e.preventDefault()
        e.stopImmediatePropagation() // do not also move focus to the next field
        active.click()
      }
    }
    const onPage = () => clear()
    document.addEventListener('keydown', onKey, true)
    window.addEventListener('popstate', onPage)
    return () => { document.removeEventListener('keydown', onKey, true); window.removeEventListener('popstate', onPage) }
  }, [])
  return null
}
