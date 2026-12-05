import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import type { MedicineBatch } from '@prisma/client'
import { getUserFromRequest } from '@/lib/utils/auth'
import { syncAfterCommit } from '@/lib/deliveries/sync'
import { validateReturnLines } from '@/lib/returns/rules'
import { purchaseLineLimit, purchaseReturnedByLine, resolvePurchaseLineBatch } from '@/lib/returns/purchase-lines'

export const dynamic = 'force-dynamic'

const ALLOWED_ROLES = ['ADMIN', 'MANAGER', 'ACCOUNTANT']
const TX_OPTS = { maxWait: 10000, timeout: 15000 }
const round2 = (n: number) => Math.round(n * 100) / 100

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

interface ReturnItemInput {
  purchaseInvoiceItemId: string
  quantity: number
  reason?: string
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const returns = await prisma.supplierReturn.findMany({
    where: { supplierId: id },
    include: { items: { include: { medicine: { select: { name: true, code: true } } } } },
    orderBy: { returnDate: 'desc' },
  })
  return NextResponse.json({ data: returns })
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = getUserFromRequest(req)
  if (!ALLOWED_ROLES.includes(user.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const { id } = await params
  const body = await req.json().catch(() => null)

  if (!body || typeof body.purchaseInvoiceId !== 'string' || !body.purchaseInvoiceId) {
    return NextResponse.json({ error: 'Choose the purchase invoice this return is against' }, { status: 400 })
  }
  if (!Array.isArray(body.items) || body.items.length === 0) {
    return NextResponse.json({ error: 'At least one item required' }, { status: 400 })
  }
  const items: ReturnItemInput[] = body.items
  for (const it of items) {
    if (!it || typeof it.purchaseInvoiceItemId !== 'string' || !it.purchaseInvoiceItemId) {
      return NextResponse.json({ error: 'Each item needs an invoice line' }, { status: 400 })
    }
  }
  let returnDate = new Date()
  if (body.returnDate) {
    returnDate = new Date(body.returnDate)
    if (Number.isNaN(returnDate.getTime())) return NextResponse.json({ error: 'Invalid return date' }, { status: 400 })
  }
  const purchaseInvoiceId: string = body.purchaseInvoiceId

  try {
    const created = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'PRET_INVOICE:' + purchaseInvoiceId}))`

      const invoice = await tx.purchaseInvoice.findUnique({
        where: { id: purchaseInvoiceId },
        select: {
          id: true,
          supplierId: true,
          items: {
            select: {
              id: true, medicineId: true, batchNumber: true, expiryDate: true, quantity: true, bonusQuantity: true,
              batchId: true, batch: true,
            },
          },
        },
      })
      if (!invoice) throw new HttpError(404, 'Purchase invoice not found')
      if (invoice.supplierId !== id) throw new HttpError(400, 'Purchase invoice belongs to a different supplier')

      // Returned quantities recomputed under the lock (never trust a pre-check).
      const returnItems = await tx.supplierReturnItem.findMany({
        where: { purchaseInvoiceItemId: { in: invoice.items.map((i) => i.id) } },
        select: { purchaseInvoiceItemId: true, quantity: true },
      })
      const returned = purchaseReturnedByLine(returnItems)

      const legacy = invoice.items.filter((i) => !i.batch)
      const legacyBatches = legacy.length
        ? await tx.medicineBatch.findMany({
            where: { OR: legacy.map((i) => ({ medicineId: i.medicineId, batchNumber: i.batchNumber, expiryDate: i.expiryDate })) },
          })
        : []

      // Per line: its batch (fresh currentQty inside the transaction) and the quantity still returnable.
      const lineInfo = new Map<string, { item: (typeof invoice.items)[number]; batch: MedicineBatch | null }>()
      const returnable = new Map<string, number>()
      for (const line of invoice.items) {
        const batch = resolvePurchaseLineBatch<MedicineBatch>(line, legacyBatches)
        lineInfo.set(line.id, { item: line, batch })
        returnable.set(
          line.id,
          batch ? purchaseLineLimit(line.quantity + line.bonusQuantity, returned.get(line.id) ?? 0, batch.currentQty) : 0,
        )
      }

      const err = validateReturnLines(items.map((i) => ({ id: i.purchaseInvoiceItemId, qty: i.quantity })), returnable)
      if (err) {
        // Distinguish "no batch" from a plain over-return for a clearer message.
        const bad = items.find((i) => lineInfo.get(i.purchaseInvoiceItemId) && !lineInfo.get(i.purchaseInvoiceItemId)!.batch)
        if (bad) throw new HttpError(400, 'Stock batch not found for a returned line')
        const over = items.find((i) => {
          const info = lineInfo.get(i.purchaseInvoiceItemId)
          return info?.batch && i.quantity > (returnable.get(i.purchaseInvoiceItemId) ?? 0)
        })
        if (over) {
          const info = lineInfo.get(over.purchaseInvoiceItemId)!
          const left = returnable.get(over.purchaseInvoiceItemId) ?? 0
          const invoiceLeft = Math.max(0, info.item.quantity + info.item.bonusQuantity - (returned.get(info.item.id) ?? 0))
          if (left < invoiceLeft) {
            throw new HttpError(400, `Only ${info.batch!.currentQty} left in batch ${info.batch!.batchNumber}; cannot return ${over.quantity}`)
          }
        }
        throw new HttpError(400, err)
      }

      // Two lines resolving to the same batch must not together exceed its stock.
      const perBatch = new Map<string, { qty: number; batchNumber: string }>()
      const rows = items.map((it) => {
        const { item, batch } = lineInfo.get(it.purchaseInvoiceItemId)!
        const b = batch!
        const price = Number(b.purchasePrice)
        const agg = perBatch.get(b.id) ?? { qty: 0, batchNumber: b.batchNumber }
        agg.qty += it.quantity
        perBatch.set(b.id, agg)
        return {
          purchaseInvoiceItemId: item.id,
          medicineId: item.medicineId,
          batchId: b.id,
          quantity: it.quantity,
          purchasePrice: price,
          lineTotal: round2(price * it.quantity),
          reason: typeof it.reason === 'string' && it.reason.trim() ? it.reason.trim().slice(0, 500) : null,
        }
      })
      const totalAmount = round2(rows.reduce((s, r) => s + r.lineTotal, 0))
      const returnNumber = `SP-RET-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${String(Math.floor(Math.random() * 9999) + 1).padStart(4, '0')}`

      const supplierReturn = await tx.supplierReturn.create({
        data: {
          returnNumber,
          supplierId: id,
          purchaseInvoiceId: invoice.id,
          returnDate,
          totalAmount,
          notes: typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim() : null,
          items: { create: rows },
        },
        include: { items: true },
      })

      // Ascending batch id order (deadlock hygiene); conditional decrement guards concurrent consumption.
      for (const batchId of Array.from(perBatch.keys()).sort()) {
        const { qty, batchNumber } = perBatch.get(batchId)!
        const res = await tx.medicineBatch.updateMany({
          where: { id: batchId, currentQty: { gte: qty } },
          data: { currentQty: { decrement: qty } },
        })
        if (res.count === 0) {
          const cur = await tx.medicineBatch.findUnique({ where: { id: batchId }, select: { currentQty: true } })
          throw new HttpError(400, `Only ${cur?.currentQty ?? 0} left in batch ${batchNumber}; cannot return ${qty}`)
        }
      }
      return supplierReturn
    }, TX_OPTS)

    await syncAfterCommit([['SUPPLIER_RETURN', created.id]])
    return NextResponse.json({ data: created }, { status: 201 })
  } catch (e) {
    if (e instanceof HttpError) return NextResponse.json({ error: e.message }, { status: e.status })
    const code = (e as { code?: string; meta?: { code?: string } })?.code
    if (code === 'P2028') return NextResponse.json({ error: 'Server busy, please retry' }, { status: 503 })
    const msg = String((e as Error)?.message ?? '')
    if (code === '40P01' || (e as { meta?: { code?: string } })?.meta?.code === '40P01' || msg.includes('deadlock detected')) {
      return NextResponse.json({ error: 'Conflicting update, please retry' }, { status: 409 })
    }
    throw e
  }
}
