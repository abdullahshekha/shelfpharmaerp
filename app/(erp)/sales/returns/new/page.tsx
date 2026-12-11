'use client'

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { formatPKR, formatDate } from '@/lib/utils/format'
import { ArrowLeft, AlertTriangle, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { useCurrentUser } from '@/lib/hooks/useCurrentUser'
import { salesReturnStatus } from '@/lib/returns/rules'
import { InvoicePicker } from '@/components/returns/InvoicePicker'
import { ReturnChecklist, type BatchOption } from '@/components/returns/ReturnChecklist'
import { checklistToItems, type ChecklistLine, type ChecklistValue } from '@/components/returns/checklist-state'

interface InvoiceRow {
  orderId: string
  invoiceNumber: string
  invoiceDate: string
  retailerName: string
  total: number
  ownDelivery: boolean
}

interface InvoiceHeader extends InvoiceRow {
  retailerId: string
  lines: {
    orderItemId: string
    medicineId: string
    medicineName: string
    invoicedQty: number
    returnableQty: number
    netUnitPrice: number
  }[]
}

/** Default batch: earliest-expiring batch with stock, else the earliest-expiring batch at all (list is expiry-ascending). */
function defaultBatch(batches: BatchOption[]): string | undefined {
  const sorted = [...batches].sort((a, b) => new Date(a.expiryDate).getTime() - new Date(b.expiryDate).getTime())
  return (sorted.find(b => b.currentQty > 0) ?? sorted[0])?.id
}

function NewSalesReturnForm() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const presetId = searchParams.get('invoice')
  const { user } = useCurrentUser()
  const role = user?.role ?? ''
  const priceEditable = role === 'ADMIN' || role === 'MANAGER'

  const [header, setHeader] = useState<InvoiceHeader | null>(null)
  const [loadingInvoice, setLoadingInvoice] = useState(false)
  const [value, setValue] = useState<ChecklistValue>({})
  const [batches, setBatches] = useState<Record<string, BatchOption[] | undefined>>({})
  const [notes, setNotes] = useState('')
  const [saving, setSaving] = useState(false)
  const headerRef = useRef<HTMLDivElement>(null)
  // The kit's Input/Button do not forward refs (React 18), so focus moves by element id
  const focusById = (id: string) => document.getElementById(id)?.focus()

  const loadInvoice = useCallback(async (orderId: string) => {
    setLoadingInvoice(true)
    setHeader(null)
    setValue({})
    setBatches({})
    try {
      const res = await fetch(`/api/returns/sales/invoices/${encodeURIComponent(orderId)}`)
      const j = await res.json().catch(() => ({}))
      if (!res.ok) { toast.error(j.error ?? 'Could not load the invoice'); return }
      const h = j.data as InvoiceHeader
      setHeader(h)

      // Batches per medicine (one request per distinct medicine), then default each line's batch.
      const medIds = Array.from(new Set(h.lines.map(l => l.medicineId)))
      const byMed = new Map<string, BatchOption[]>()
      await Promise.all(medIds.map(async id => {
        try {
          const r = await fetch(`/api/inventory/${encodeURIComponent(id)}`)
          const mj = await r.json()
          byMed.set(id, r.ok ? (mj.data?.batches ?? []).map((b: BatchOption) => ({
            id: b.id, batchNumber: b.batchNumber, expiryDate: b.expiryDate, currentQty: b.currentQty,
          })) : [])
        } catch {
          byMed.set(id, [])
        }
      }))
      const nextBatches: Record<string, BatchOption[]> = {}
      for (const l of h.lines) nextBatches[l.orderItemId] = byMed.get(l.medicineId) ?? []
      setBatches(nextBatches)
      setValue(prev => {
        const next = { ...prev }
        for (const l of h.lines) {
          const list = nextBatches[l.orderItemId]
          const row = next[l.orderItemId] ?? { checked: false, qty: 0, reason: '' }
          next[l.orderItemId] = {
            ...row,
            batchId: row.batchId ?? defaultBatch(list),
            restocked: list.length === 0 ? false : row.restocked ?? true,
          }
        }
        return next
      })
    } finally {
      setLoadingInvoice(false)
    }
  }, [])

  useEffect(() => {
    if (presetId) loadInvoice(presetId)
  }, [presetId, loadInvoice])

  // Make the return form stand out: bring its header card to the top when it appears
  useEffect(() => {
    if (header) headerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [header?.orderId]) // eslint-disable-line react-hooks/exhaustive-deps

  const lines: ChecklistLine[] = useMemo(() => (header?.lines ?? []).map(l => ({
    id: l.orderItemId,
    medicineId: l.medicineId,
    medicineName: l.medicineName,
    invoicedQty: l.invoicedQty,
    returnableQty: l.returnableQty,
    unitPrice: l.netUnitPrice,
  })), [header])

  const needsApproval = !!header && role === 'SALESMAN'
    && salesReturnStatus('SALESMAN', new Date(header.invoiceDate), header.ownDelivery) === 'PENDING_APPROVAL'

  const items = checklistToItems(value, lines)
  const expected = items.reduce((s, it) => {
    const line = lines.find(l => l.id === it.id)
    const row = value[it.id]
    const override = priceEditable && row?.unitPrice !== undefined && row.unitPrice !== '' ? Number(row.unitPrice) : NaN
    return s + (Number.isFinite(override) ? override : line?.unitPrice ?? 0) * it.qty
  }, 0)

  const changeInvoice = () => {
    setHeader(null)
    setValue({})
    setBatches({})
    if (presetId) router.replace('/sales/returns/new')
  }

  const submit = async () => {
    if (!header) return
    if (items.length === 0) { toast.error('Tick at least one line and enter a quantity'); return }
    for (const it of items) {
      const row = value[it.id]
      if (row.restocked !== false && !row.batchId) {
        const name = lines.find(l => l.id === it.id)?.medicineName ?? 'Item'
        toast.error(`${name}: choose a batch or tick "Not restocked"`)
        return
      }
      if (priceEditable && row.unitPrice !== undefined && row.unitPrice !== '' && !(Number(row.unitPrice) >= 0)) {
        const name = lines.find(l => l.id === it.id)?.medicineName ?? 'Item'
        toast.error(`${name}: enter a valid credit per unit or leave it blank`)
        return
      }
    }
    setSaving(true)
    try {
      const res = await fetch('/api/sales-returns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: header.orderId,
          notes: notes.trim() || undefined,
          items: items.map(it => {
            const row = value[it.id]
            const restocked = row.restocked !== false
            return {
              orderItemId: it.id,
              quantity: it.qty,
              restocked,
              ...(restocked && row.batchId ? { batchId: row.batchId } : {}),
              ...(it.reason ? { reason: it.reason } : {}),
              ...(priceEditable && row.unitPrice !== undefined && row.unitPrice !== '' ? { unitPrice: Number(row.unitPrice) } : {}),
            }
          }),
        }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) { toast.error(j.error ?? 'Failed to save return'); return }
      if (j.data?.status === 'PENDING_APPROVAL') toast.success('Sent to a manager for approval')
      else toast.success(`Return ${j.data?.returnNumber ?? ''} recorded`)
      router.push('/sales/returns')
    } catch {
      toast.error('Failed to save return')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <Link href="/sales/returns"><Button variant="ghost" size="icon" aria-label="Back"><ArrowLeft size={18} /></Button></Link>
        <h1 className="text-2xl font-bold">New Sales Return</h1>
      </div>

      {!header && !loadingInvoice && (
        <Card className="overflow-visible">
          <CardHeader><CardTitle className="text-base">Choose the delivered invoice to return against</CardTitle></CardHeader>
          <CardContent>
            <InvoicePicker<InvoiceRow>
              autoFocus
              placeholder="Search by invoice number or customer… (↑ ↓ to move, Enter to pick)"
              fetchUrl={q => `/api/returns/sales/invoices?q=${encodeURIComponent(q)}`}
              getKey={r => r.orderId}
              onPick={r => loadInvoice(r.orderId)}
              render={r => (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-x-4 gap-y-0.5">
                  <span className="font-medium">{r.invoiceNumber}</span>
                  <span className="truncate">{r.retailerName}</span>
                  <span className="text-slate-500">{formatDate(r.invoiceDate)}</span>
                  <span className="md:text-right">{formatPKR(r.total)}</span>
                </div>
              )}
            />
          </CardContent>
        </Card>
      )}

      {loadingInvoice && (
        <div className="flex items-center gap-2 text-sm text-slate-500 p-4"><Loader2 size={16} className="animate-spin" /> Loading invoice…</div>
      )}

      {header && (
        <>
          <div ref={headerRef} className="scroll-mt-4 rounded-lg border-l-4 border-blue-600 bg-blue-50 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-x-8 gap-y-2 flex-1">
                <div>
                  <p className="text-xs uppercase tracking-wide text-blue-700">Returning against invoice</p>
                  <p className="text-lg font-bold text-slate-900">{header.invoiceNumber}</p>
                </div>
                <div>
                  <p className="text-xs uppercase tracking-wide text-blue-700">Customer</p>
                  <p className="font-medium">{header.retailerName}</p>
                </div>
                <div>
                  <p className="text-xs uppercase tracking-wide text-blue-700">Invoice date</p>
                  <p className="font-medium">{formatDate(header.invoiceDate)}</p>
                </div>
                <div>
                  <p className="text-xs uppercase tracking-wide text-blue-700">Invoice total</p>
                  <p className="font-medium">{formatPKR(header.total)}</p>
                </div>
              </div>
              <Button variant="outline" size="sm" onClick={changeInvoice}>Change invoice</Button>
            </div>
            {needsApproval && (
              <div className="mt-3 flex items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                <AlertTriangle size={16} /> This return needs manager approval before it takes effect
              </div>
            )}
          </div>

          <Card>
            <CardHeader><CardTitle className="text-base">Tick the lines being returned</CardTitle></CardHeader>
            <CardContent>
              <ReturnChecklist
                mode="sales"
                lines={lines}
                value={value}
                onChange={setValue}
                priceEditable={priceEditable}
                batches={batches}
                autoFocusFirst
                onDone={() => focusById('return-notes')}
              />
            </CardContent>
          </Card>

          <Card>
            <CardContent className="pt-4" data-grid-enter>
              <div className="grid grid-cols-1 lg:grid-cols-[1fr_auto_auto] gap-4 items-end">
                <div>
                  <label className="text-xs text-slate-500" htmlFor="return-notes">Notes (optional)</label>
                  <Input
                    id="return-notes"
                    value={notes}
                    onChange={e => setNotes(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); focusById('return-submit') } }}
                  />
                </div>
                <div className="lg:text-right">
                  <p className="text-xs text-slate-500">Expected credit (informational)</p>
                  <p className="text-lg font-bold">{formatPKR(expected)}</p>
                  <p className="text-xs text-slate-400">The final credit is computed on the server and includes sales tax.</p>
                </div>
                <div className="flex gap-2 justify-end">
                  <Link href="/sales/returns"><Button variant="outline">Cancel</Button></Link>
                  <Button id="return-submit" onClick={submit} disabled={saving || items.length === 0}>
                    {saving ? 'Saving…' : `Record Return${items.length ? ` (${items.length})` : ''}`}
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  )
}

export default function NewSalesReturnPage() {
  return (
    <Suspense>
      <NewSalesReturnForm />
    </Suspense>
  )
}
