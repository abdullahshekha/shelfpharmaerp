'use client'

import { useMemo, useState } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useResultNav } from '@/lib/ui/result-nav'

/** Type to filter, arrow keys to move, Enter to choose. Used to start a supplier-based action without visiting Suppliers first. */
export function SupplierPickerDialog({ open, onOpenChange, suppliers, title, onPick }: {
  open: boolean
  onOpenChange: (o: boolean) => void
  suppliers: { id: string; name: string }[]
  title: string
  onPick: (s: { id: string; name: string }) => void
}) {
  const [q, setQ] = useState('')
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase()
    return (t ? suppliers.filter(s => s.name.toLowerCase().includes(t)) : suppliers).slice(0, 30)
  }, [q, suppliers])
  const nav = useResultNav(shown, open, onPick)
  return (
    <Dialog open={open} onOpenChange={o => { if (!o) setQ(''); onOpenChange(o) }}>
      <DialogContent>
        <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
        <Input autoFocus placeholder="Type a supplier name..." value={q} onChange={e => setQ(e.target.value)} onKeyDown={nav.onKeyDown} />
        <div className="max-h-72 overflow-y-auto border rounded-md">
          {shown.length === 0 ? <p className="px-3 py-3 text-sm text-slate-400">No suppliers match</p> : shown.map((s, i) => (
            <button key={s.id} type="button" {...nav.rowProps(i)}
              className={`block w-full text-left px-3 py-2 text-sm hover:bg-slate-50 ${nav.active === i ? 'bg-blue-50' : ''}`}
              onClick={() => onPick(s)}>{s.name}</button>
          ))}
        </div>
        <p className="text-xs text-slate-400">Up/Down to move, Enter to choose</p>
      </DialogContent>
    </Dialog>
  )
}
