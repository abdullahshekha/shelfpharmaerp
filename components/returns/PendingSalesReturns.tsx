'use client'

import { useState, useEffect, useCallback } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { formatPKR, formatDate } from '@/lib/utils/format'
import { CheckCircle, XCircle, Clock, Undo2 } from 'lucide-react'
import { toast } from 'sonner'

interface PendingReturn {
  id: string
  returnNumber: string
  returnDate: string
  createdAt: string
  totalAmount: number | string
  invoiceNumber: string | null
  requestedByName: string | null
  notes: string | null
  retailer: { name: string }
  items: { id: string; quantity: number; reason: string | null; medicine: { name: string } }[]
}

const ageDays = (iso: string) => Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86400000))

export function PendingSalesReturns() {
  const [rows, setRows] = useState<PendingReturn[]>([])
  const [loading, setLoading] = useState(true)
  const [rejectingId, setRejectingId] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/sales-returns?status=PENDING_APPROVAL&pageSize=50')
      const j = await res.json().catch(() => ({}))
      if (!res.ok) toast.error(j.error ?? 'Could not load pending sales returns')
      setRows(res.ok ? (j.data ?? []) : [])
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const review = async (id: string, action: 'approve' | 'reject') => {
    setBusyId(id)
    try {
      const res = await fetch(`/api/sales-returns/${id}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...(action === 'reject' && note.trim() ? { note: note.trim() } : {}) }),
      })
      const j = await res.json().catch(() => ({}))
      if (res.ok) {
        toast.success(action === 'approve' ? 'Sales return approved.' : 'Sales return rejected.')
        setRejectingId(null)
        setNote('')
      } else {
        toast.error(j.error ?? 'Failed')
      }
    } finally {
      setBusyId(null)
      load()
    }
  }

  return (
    <section className="space-y-3">
      <div className="flex items-center gap-2">
        <Undo2 size={18} className="text-amber-600" />
        <h2 className="text-lg font-semibold">Sales returns waiting for approval</h2>
        {rows.length > 0 && <Badge className="bg-amber-500 text-white">{rows.length}</Badge>}
      </div>

      {loading ? (
        <div className="h-16 bg-slate-100 rounded animate-pulse" />
      ) : rows.length === 0 ? (
        <Card><CardContent className="py-6 text-center text-slate-400 text-sm">No sales returns waiting for approval</CardContent></Card>
      ) : (
        rows.map(r => (
          <Card key={r.id} className="border-amber-200">
            <CardContent className="pt-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-medium">{r.returnNumber}</span>
                    <Badge className="bg-amber-100 text-amber-800">Pending approval</Badge>
                    <span className="text-xs text-slate-400 flex items-center gap-1">
                      <Clock size={11} /> {formatDate(r.createdAt ?? r.returnDate)} ({ageDays(r.createdAt ?? r.returnDate)} days ago)
                    </span>
                  </div>
                  <p className="text-sm">
                    <strong>{r.retailer.name}</strong>
                    {r.invoiceNumber && <> · Invoice <span className="font-mono">{r.invoiceNumber}</span></>}
                    {' '}· {formatPKR(Number(r.totalAmount))}
                  </p>
                  <p className="text-sm text-slate-500">Requested by {r.requestedByName ?? 'unknown'} · {r.items.length} line{r.items.length === 1 ? '' : 's'}</p>
                  <ul className="text-xs text-slate-600 list-disc ml-4">
                    {r.items.map(i => <li key={i.id}>{i.medicine.name} x {i.quantity}{i.reason ? ` (${i.reason})` : ''}</li>)}
                  </ul>
                  {r.notes && <p className="text-xs text-slate-400">Note: {r.notes}</p>}
                </div>
                <div className="flex gap-2 flex-shrink-0">
                  <Button size="sm" className="gap-1 bg-green-600 hover:bg-green-700" disabled={busyId === r.id}
                    onClick={() => review(r.id, 'approve')}>
                    <CheckCircle size={14} /> Approve
                  </Button>
                  <Button size="sm" variant="outline" className="gap-1 text-red-600 border-red-200 hover:bg-red-50" disabled={busyId === r.id}
                    onClick={() => { setRejectingId(rejectingId === r.id ? null : r.id); setNote('') }}>
                    <XCircle size={14} /> Reject
                  </Button>
                </div>
              </div>
              {rejectingId === r.id && (
                <div className="border-t pt-3 space-y-2">
                  <Input placeholder="Optional note..." className="text-sm h-8" value={note} onChange={e => setNote(e.target.value)} />
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" className="text-red-600 border-red-200" disabled={busyId === r.id}
                      onClick={() => review(r.id, 'reject')}>Confirm Reject</Button>
                    <Button size="sm" variant="ghost" onClick={() => { setRejectingId(null); setNote('') }}>Cancel</Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        ))
      )}
    </section>
  )
}
