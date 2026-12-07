'use client'

import { useEffect, useState, type KeyboardEvent } from 'react'

/**
 * Keyboard control for a search box with a result dropdown: ArrowDown/ArrowUp move the highlight, Enter picks it,
 * Escape closes. Enter is only claimed while the list is open and non-empty, otherwise it keeps its normal meaning
 * (the global Enter-to-next-field behaviour skips events that were already handled).
 */
export function useResultNav<T>(items: T[], open: boolean, onPick: (item: T) => void, onClose?: () => void, canPick?: (item: T) => boolean) {
  const [active, setActive] = useState(0)
  useEffect(() => { setActive(0) }, [items])

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (!open || items.length === 0) return
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(i => Math.min(i + 1, items.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(i => Math.max(i - 1, 0)) }
    else if (e.key === 'Enter') {
      const item = items[active]
      if (item === undefined) return
      e.preventDefault()
      if (!canPick || canPick(item)) onPick(item)
    } else if (e.key === 'Escape') { onClose?.() }
  }

  /** Spread on each result row: highlight class helper + keeps the highlighted row in view. */
  const rowProps = (i: number) => ({
    'aria-selected': i === active,
    onMouseEnter: () => setActive(i),
    ref: (el: HTMLElement | null) => { if (el && i === active) el.scrollIntoView({ block: 'nearest' }) },
  })

  /** Spread on the search input: tells the global Enter/row handlers a dropdown is open and owns the keys. */
  const inputProps = { onKeyDown, 'data-result-open': open && items.length > 0 ? 'true' : 'false' } as const

  return { active, onKeyDown, inputProps, rowProps }
}
