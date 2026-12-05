'use client'

import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Input } from '@/components/ui/input'
import { Search, Loader2 } from 'lucide-react'
import { canPickOnEnter } from './picker-state'

interface InvoicePickerProps<T> {
  /** URL to fetch for a search string; the response is `{ data: T[] }`. */
  fetchUrl: (q: string) => string
  render: (row: T) => ReactNode
  onPick: (row: T) => void
  autoFocus?: boolean
  placeholder?: string
  /** Stable key per row (defaults to row.id / row.orderId / index). */
  getKey?: (row: T, index: number) => string
}

const DEBOUNCE_MS = 250

function defaultKey(row: unknown, index: number): string {
  const r = row as { id?: string; orderId?: string }
  return r.id ?? r.orderId ?? String(index)
}

/**
 * Keyboard-first invoice search: type to search (debounced), ArrowUp/ArrowDown move the highlight,
 * Enter picks the highlighted row, Escape closes the list.
 */
export function InvoicePicker<T>({ fetchUrl, render, onPick, autoFocus, placeholder, getKey = defaultKey }: InvoicePickerProps<T>) {
  const [q, setQ] = useState('')
  const [rows, setRows] = useState<T[]>([])
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // True from the moment the text changes until the response for the LATEST request arrives (ok or error):
  // until then the visible rows belong to an older query and Enter must not pick from them.
  const [pending, setPending] = useState(true)
  const reqId = useRef(0)
  const listRef = useRef<HTMLUListElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const listId = useId()
  // Keep the latest fetchUrl without re-triggering the search effect on every parent render
  const fetchUrlRef = useRef(fetchUrl)
  fetchUrlRef.current = fetchUrl

  useEffect(() => {
    const id = ++reqId.current
    setPending(true)
    const t = setTimeout(async () => {
      setLoading(true)
      setError(null)
      try {
        const res = await fetch(fetchUrlRef.current(q.trim()))
        const j = await res.json().catch(() => ({}))
        if (id !== reqId.current) return
        if (!res.ok) {
          setRows([])
          setActive(0)
          setError(j.error ?? 'Could not load invoices')
        } else {
          setRows(j.data ?? [])
          setActive(0)
        }
      } catch {
        if (id === reqId.current) { setRows([]); setError('Could not load invoices') }
      } finally {
        if (id === reqId.current) { setLoading(false); setPending(false) }
      }
    }, DEBOUNCE_MS)
    return () => clearTimeout(t)
  }, [q])

  // Keep the highlighted row visible
  useEffect(() => {
    if (!open) return
    const el = listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)
    el?.scrollIntoView({ block: 'nearest' })
  }, [active, open])

  // Close when focus/clicks go elsewhere
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [])

  const pick = (row: T | undefined) => {
    if (!row) return
    setOpen(false)
    onPick(row)
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (!open) { setOpen(true); return }
      setActive(i => (rows.length ? Math.min(rows.length - 1, i + 1) : 0))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setOpen(true)
      setActive(i => Math.max(0, i - 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (pending) return // stale rows from the previous query: wait for the current search
      if (canPickOnEnter({ pending, open, rowCount: rows.length, active })) pick(rows[active])
      else setOpen(true)
    } else if (e.key === 'Escape') {
      if (open) { e.preventDefault(); setOpen(false) }
    }
  }

  const showList = open && (rows.length > 0 || loading || !!error || q.trim() !== '')
  const activeId = showList && rows.length ? `${listId}-opt-${active}` : undefined

  return (
    <div ref={containerRef} className="relative" data-grid-enter>
      <div className="relative">
        <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
        <Input
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={activeId}
          autoFocus={autoFocus}
          autoComplete="off"
          className="pl-9 h-10"
          placeholder={placeholder ?? 'Search by invoice number or name…'}
          value={q}
          onChange={e => { setQ(e.target.value); setPending(true); setOpen(true) }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
        />
        {loading && <Loader2 size={16} className="absolute right-3 top-1/2 -translate-y-1/2 animate-spin text-slate-400" />}
      </div>
      {showList && (
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          aria-busy={pending}
          className="absolute z-20 mt-1 w-full bg-white border rounded-md shadow-lg max-h-80 overflow-auto"
        >
          {pending && (
            <li className="px-3 py-1.5 text-xs text-slate-500 bg-slate-50 border-b">Searching…</li>
          )}
          {rows.map((row, i) => (
            <li
              key={getKey(row, i)}
              id={`${listId}-opt-${i}`}
              data-index={i}
              role="option"
              aria-selected={i === active}
              className={`px-3 py-2 text-sm cursor-pointer border-b last:border-b-0 ${pending ? 'opacity-50 ' : ''}${i === active ? 'bg-blue-50 ring-1 ring-inset ring-blue-300' : 'hover:bg-slate-50'}`}
              onMouseEnter={() => setActive(i)}
              onMouseDown={e => e.preventDefault()}
              onClick={() => { if (pending) return; pick(row) }}
            >
              {render(row)}
            </li>
          ))}
          {!pending && !error && rows.length === 0 && (
            <li className="px-3 py-2 text-sm text-slate-400">No matching invoices</li>
          )}
          {error && <li className="px-3 py-2 text-sm text-red-600">{error}</li>}
        </ul>
      )}
    </div>
  )
}
