'use client'

import { useEffect, useRef } from 'react'
import { Input } from '@/components/ui/input'
import { formatPKR, formatDate } from '@/lib/utils/format'
import { clampQty, type ChecklistLine, type ChecklistRow, type ChecklistValue } from './checklist-state'

export type { ChecklistLine, ChecklistRow, ChecklistValue } from './checklist-state'

export interface BatchOption {
  id: string
  batchNumber: string
  expiryDate: string
  currentQty: number
}

interface ReturnChecklistProps {
  lines: ChecklistLine[]
  value: ChecklistValue
  onChange: (next: ChecklistValue) => void
  /** ADMIN/MANAGER may override the per-unit credit (sales mode only). */
  priceEditable: boolean
  mode: 'sales' | 'purchase'
  /** Sales mode: batches per line id (undefined = still loading). */
  batches?: Record<string, BatchOption[] | undefined>
  /** Called when Enter is pressed in the last row (move focus to notes/submit). */
  onDone?: () => void
  /** Focus the first returnable line's quantity on mount (keyboard flow after picking an invoice). */
  autoFocusFirst?: boolean
}

const EMPTY_ROW: ChecklistRow = { checked: false, qty: 0, reason: '' }
const qtyInputCls =
  'h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50'
const selectCls ='h-8 rounded-md border border-input bg-background px-2 text-sm w-full min-w-40 disabled:opacity-50'

export function ReturnChecklist({ lines, value, onChange, priceEditable, mode, batches, onDone, autoFocusFirst }: ReturnChecklistProps) {
  const qtyRefs = useRef<Record<string, HTMLInputElement | null>>({})
  const enabled = lines.filter(l => l.returnableQty > 0)
  const rowOf = (id: string): ChecklistRow => value[id] ?? EMPTY_ROW
  const showPrice = mode === 'sales' && priceEditable

  const setRow = (id: string, patch: Partial<ChecklistRow>) => {
    onChange({ ...value, [id]: { ...rowOf(id), ...patch } })
  }

  const focusQty = (id: string, preventScroll = false) => {
    requestAnimationFrame(() => {
      const el = qtyRefs.current[id]
      el?.focus({ preventScroll })
      el?.select()
    })
  }

  const firstEnabledId = enabled[0]?.id
  useEffect(() => {
    // preventScroll: the page scrolls the header card into view itself
    if (autoFocusFirst && firstEnabledId) focusQty(firstEnabledId, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoFocusFirst, firstEnabledId])

  const toggle = (line: ChecklistLine, checked: boolean) => {
    const row = rowOf(line.id)
    setRow(line.id, { checked, qty: checked && row.qty === 0 ? line.returnableQty : row.qty })
    if (checked) focusQty(line.id)
  }

  const allChecked = enabled.length > 0 && enabled.every(l => rowOf(l.id).checked)
  const toggleAll = (checked: boolean) => {
    const next = { ...value }
    for (const l of enabled) {
      const row = rowOf(l.id)
      next[l.id] = { ...row, checked, qty: checked && row.qty === 0 ? l.returnableQty : row.qty }
    }
    onChange(next)
  }

  // Enter in a row moves to the next returnable row's quantity; after the last row, to notes/submit.
  const onRowEnter = (e: React.KeyboardEvent<HTMLElement>, lineId: string) => {
    if (e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return
    e.preventDefault()
    const idx = enabled.findIndex(l => l.id === lineId)
    const next = enabled[idx + 1]
    if (next) focusQty(next.id)
    else onDone?.()
  }

  const unitFor = (line: ChecklistLine, row: ChecklistRow): number => {
    if (showPrice && row.unitPrice !== undefined && row.unitPrice !== '' && Number.isFinite(Number(row.unitPrice))) {
      return Number(row.unitPrice)
    }
    return line.unitPrice ?? 0
  }

  return (
    <div className="overflow-x-auto" data-grid-enter>
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
            <th className="p-2 w-10">
              <input
                type="checkbox"
                aria-label="Select all"
                title="Select all"
                className="h-4 w-4"
                checked={allChecked}
                disabled={enabled.length === 0}
                onChange={e => toggleAll(e.target.checked)}
              />
            </th>
            <th className="p-2">Medicine</th>
            <th className="p-2 text-right">Invoiced</th>
            <th className="p-2 text-right">Returnable</th>
            <th className="p-2 w-28">Return qty</th>
            {mode === 'sales' && <th className="p-2">Batch</th>}
            {mode === 'sales' && <th className="p-2">Stock</th>}
            {showPrice && <th className="p-2 w-32">Credit / unit</th>}
            <th className="p-2">Reason</th>
            <th className="p-2 text-right">{mode === 'sales' ? 'Expected credit' : 'Value'}</th>
          </tr>
        </thead>
        <tbody>
          {lines.map(line => {
            const row = rowOf(line.id)
            const disabled = line.returnableQty <= 0
            const lineBatches = batches?.[line.id]
            const rowCls = disabled ? 'opacity-60 bg-slate-50' : row.checked ? 'bg-blue-50/50' : ''
            return (
              <tr key={line.id} className={`border-b align-top ${rowCls}`}>
                <td className="p-2">
                  <input
                    type="checkbox"
                    aria-label={`Return ${line.medicineName}`}
                    className="h-4 w-4 mt-2"
                    checked={!disabled && row.checked}
                    disabled={disabled}
                    onChange={e => toggle(line, e.target.checked)}
                  />
                </td>
                <td className="p-2">
                  <p className="font-medium pt-1.5">{line.medicineName}</p>
                  {line.detail && <p className="text-xs text-slate-400">{line.detail}</p>}
                  {disabled && (
                    <p className="text-xs text-amber-700">{line.blockedReason ?? 'Fully returned'}</p>
                  )}
                </td>
                <td className="p-2 text-right pt-3.5">{line.invoicedQty}</td>
                <td className="p-2 text-right pt-3.5">{line.returnableQty}</td>
                <td className="p-2">
                  {/* Plain <input>: the kit's Input is not a forwardRef component in React 18, and focus needs a ref */}
                  <input
                    ref={el => { qtyRefs.current[line.id] = el }}
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={line.returnableQty}
                    step={1}
                    aria-label={`Return quantity for ${line.medicineName}`}
                    className={qtyInputCls}
                    disabled={disabled}
                    value={row.checked || row.qty ? String(row.qty) : ''}
                    placeholder={disabled ? '' : `max ${line.returnableQty}`}
                    onChange={e => {
                      const qty = e.target.value === '' ? 0 : clampQty(Number(e.target.value), line.returnableQty)
                      setRow(line.id, { qty, checked: qty > 0 })
                    }}
                    onKeyDown={e => onRowEnter(e, line.id)}
                  />
                </td>
                {mode === 'sales' && (
                  <td className="p-2">
                    <select
                      className={selectCls}
                      aria-label={`Batch for ${line.medicineName}`}
                      disabled={disabled || row.restocked === false || !lineBatches || lineBatches.length === 0}
                      value={row.batchId ?? ''}
                      onChange={e => setRow(line.id, { batchId: e.target.value || undefined })}
                    >
                      {!lineBatches && <option value="">Loading batches…</option>}
                      {lineBatches && lineBatches.length === 0 && <option value="">No batches (credit only)</option>}
                      {lineBatches && lineBatches.length > 0 && <option value="">Choose batch…</option>}
                      {lineBatches?.map(b => (
                        <option key={b.id} value={b.id}>
                          {b.batchNumber} · exp {formatDate(b.expiryDate)} · {b.currentQty} in stock
                        </option>
                      ))}
                    </select>
                  </td>
                )}
                {mode === 'sales' && (
                  <td className="p-2">
                    <label className="flex items-center gap-1.5 text-xs text-slate-600 pt-2 whitespace-nowrap">
                      <input
                        type="checkbox"
                        className="h-4 w-4"
                        disabled={disabled || (lineBatches !== undefined && lineBatches.length === 0)}
                        checked={row.restocked === false}
                        onChange={e => setRow(line.id, { restocked: !e.target.checked })}
                      />
                      Not restocked (damaged/expired)
                    </label>
                  </td>
                )}
                {showPrice && (
                  <td className="p-2">
                    <Input
                      type="number"
                      min={0}
                      step="0.01"
                      aria-label={`Credit per unit for ${line.medicineName}`}
                      className="h-8 text-sm"
                      disabled={disabled}
                      placeholder="Default"
                      title="Leave blank to credit the invoiced price incl. sales tax"
                      value={row.unitPrice ?? ''}
                      onChange={e => setRow(line.id, { unitPrice: e.target.value })}
                      onKeyDown={e => onRowEnter(e, line.id)}
                    />
                  </td>
                )}
                <td className="p-2">
                  <Input
                    aria-label={`Reason for ${line.medicineName}`}
                    className="h-8 text-sm min-w-40"
                    disabled={disabled}
                    placeholder="Reason (optional)"
                    value={row.reason}
                    onChange={e => setRow(line.id, { reason: e.target.value })}
                    onKeyDown={e => onRowEnter(e, line.id)}
                  />
                </td>
                <td className="p-2 text-right pt-3.5 whitespace-nowrap">
                  {row.checked && row.qty > 0 ? formatPKR(unitFor(line, row) * row.qty) : '—'}
                  {line.unitPrice !== undefined && (
                    <p className="text-xs text-slate-400">@ {formatPKR(unitFor(line, row))}</p>
                  )}
                </td>
              </tr>
            )
          })}
          {lines.length === 0 && (
            <tr><td colSpan={10} className="p-4 text-center text-slate-400">This invoice has no lines</td></tr>
          )}
        </tbody>
      </table>
    </div>
  )
}
