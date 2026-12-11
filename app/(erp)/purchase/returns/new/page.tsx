'use client'

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { formatPKR, formatDate } from '@/lib/utils/format'
import { ArrowLeft, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { InvoicePicker } from '@/components/returns/InvoicePicker'
import { ReturnChecklist } from '@/components/returns/ReturnChecklist'
import { checklistToItems, type ChecklistLine, type ChecklistValue } from '@/components/returns/checklist-state'

interface PurchaseInvoiceRow {
  id: string
  invoiceNumber: string
  invoiceDate: string
  supplierId: string
  supplierName: string
  total: number
}

interface PurchaseInvoiceHeader extends PurchaseInvoiceRow {
  lines: {
    purchaseInvoiceItemId: string
    medicineId: string
    medicineName: string
    batchId: string | null
    batchNumber: string
    invoicedQty: number
    returnableQty: number
    purchasePrice: number
    blockedReason?: string
  }[]
}

function NewPurchaseReturnForm() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const presetId = searchParams.get('invoice')
  const supplierFilter = searchParams.get('supplier') ?? ''

  const [header, setHeader] = useState<PurchaseInvoiceHeader | null>(null)
  const [loadingInvoice, setLoadingInvoice] = useState(false)
  const [value, setValue] = useState<ChecklistValue>({})
  const [notes, setNotes] = useState('')
  const [saving, setSaving] = useState(false)
  const headerRef = useRef<HTMLDivElement>(null)
  // The kit's Input/Button do not forward refs (React 18), so focus moves by element id
  const focusById = (id: string) => document.getElementById(id)?.focus()

  const loadInvoice = useCallback(async (id: string) => {
    setLoadingInvoice(true)
    setHeader(null)
    setValue({})
    try {
      const res = await fetch(`/api/returns/purchase/invoices/${encodeURIComponent(id)}`)
      const j = await res.json().catch(() => ({}))
      if (!res.ok) { toast.error(j.error ?? 'Could not load the purchase invoice'); return }
      setHeader(j.data as PurchaseInvoiceHeader)
    } catch {
      toast.error('Could not load the purchase invoice')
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
  }, [header?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const lines: ChecklistLine[] = useMemo(() => (header?.lines ?? []).map(l => ({
    id: l.purchaseInvoiceItemId,
    medicineId: l.medicineId,
    medicineName: l.medicineName,
    detail: `Batch ${l.batchNumber}`,
    invoicedQty: l.invoicedQty,
    returnableQty: l.returnableQty,
    blockedReason: l.blockedReason,
    unitPrice: l.purchasePrice,
  })), [header])

  const items = checklistToItems(value, lines)
  const total = items.reduce((s, it) => s + (lines.find(l => l.id === it.id)?.unitPrice ?? 0) * it.qty, 0)

  const changeInvoice = () => {
    setHeader(null)
    setValue({})
    if (presetId) router.replace(supplierFilter ? `/purchase/returns/new?supplier=${encodeURIComponent(supplierFilter)}` : '/purchase/returns/new')
  }

  const submit = async () => {
    if (!header) return
    if (items.length === 0) { toast.error('Tick at least one line and enter a quantity'); return }
    setSaving(true)
    try {
      const res = await fetch(`/api/suppliers/${encodeURIComponent(header.supplierId)}/returns`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          purchaseInvoiceId: header.id,
          notes: notes.trim() || undefined,
          items: items.map(it => ({
            purchaseInvoiceItemId: it.id,
            quantity: it.qty,
            ...(it.reason ? { reason: it.reason } : {}),
          })),
        }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) { toast.error(j.error ?? 'Failed to save return'); return }
      toast.success(`Return ${j.data?.returnNumber ?? ''} recorded`)
      router.push('/purchase/returns')
    } catch {
      toast.error('Failed to save return')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <Link href="/purchase/returns"><Button variant="ghost" size="icon" aria-label="Back"><ArrowLeft size={18} /></Button></Link>
        <h1 className="text-2xl font-bold">New Purchase Return</h1>
      </div>

      {!header && !loadingInvoice && (
        <Card className="overflow-visible">
          <CardHeader><CardTitle className="text-base">Choose the purchase invoice to return against</CardTitle></CardHeader>
          <CardContent>
            <InvoicePicker<PurchaseInvoiceRow>
              autoFocus
              placeholder="Search by invoice number or supplier… (↑ ↓ to move, Enter to pick)"
              fetchUrl={q => {
                const p = new URLSearchParams({ q })
                if (supplierFilter) p.set('supplierId', supplierFilter)
                return `/api/returns/purchase/invoices?${p.toString()}`
              }}
              getKey={r => r.id}
              onPick={r => loadInvoice(r.id)}
              render={r => (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-x-4 gap-y-0.5">
                  <span className="font-medium">{r.invoiceNumber}</span>
                  <span className="truncate">{r.supplierName}</span>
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
                  <p className="text-xs uppercase tracking-wide text-blue-700">Returning against purchase invoice</p>
                  <p className="text-lg font-bold text-slate-900">{header.invoiceNumber}</p>
                </div>
                <div>
                  <p className="text-xs uppercase tracking-wide text-blue-700">Supplier</p>
                  <p className="font-medium">{header.supplierName}</p>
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
          </div>

          <Card>
            <CardHeader><CardTitle className="text-base">Tick the lines being returned</CardTitle></CardHeader>
            <CardContent>
              <ReturnChecklist
                mode="purchase"
                lines={lines}
                value={value}
                onChange={setValue}
                priceEditable={false}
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
                  <p className="text-xs text-slate-500">Deducted from the supplier&apos;s balance</p>
                  <p className="text-lg font-bold">{formatPKR(total)}</p>
                  <p className="text-xs text-slate-400">Estimate; the server credits each batch&apos;s purchase price.</p>
                </div>
                <div className="flex gap-2 justify-end">
                  <Link href="/purchase/returns"><Button variant="outline">Cancel</Button></Link>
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

export default function NewPurchaseReturnPage() {
  return (
    <Suspense>
      <NewPurchaseReturnForm />
    </Suspense>
  )
}
