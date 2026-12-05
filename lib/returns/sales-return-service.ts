// Invoice-linked sales returns: create (with the salesman approval rule) and manager review.
//
// Every write runs in ONE interactive transaction that first takes the per-order advisory lock SRET_ORDER:<orderId>
// and then the Order row lock (the same row lock cancel / delete / admin edit take, so a return and a cancel of the
// same order serialise). Returnable quantities and the credit cap are recomputed from the DB under those locks, so
// two parallel returns that together exceed the invoice cannot both succeed: the second sees the first's lines.
//
// A PENDING_APPROVAL return changes nothing but its own rows: no batch increment, no ledger sync (the accounting
// builder and outstanding.ts already ignore non-APPROVED returns). Stock comes back and the ledger is synced only
// when the return is APPROVED (at creation, or at review time).
import { prisma } from '@/lib/prisma'
import type { Prisma } from '@prisma/client'
import { assertNotLocked, getSettings } from '@/lib/accounting/core'
import { syncAfterCommit } from '@/lib/deliveries/sync'
import { generateSalesReturnNumber } from '@/lib/utils/format'
import { returnableQty, salesReturnStatus, validateReturnLines } from './rules'
import { salesReturnedByLine } from './sales-lines'
import { computeReturnCredits, isOverReturnError } from './credit'
import { aggregateRestock } from './restock-order'

export { capCredit, computeReturnCredits, isOverReturnError } from './credit'

export class ReturnError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

export type ReturnActor = { id: string; role: string; name: string }

export interface CreateSalesReturnInput {
  orderId: string
  items: { orderItemId: string; quantity: number; batchId?: string | null; restocked?: boolean; reason?: string; unitPrice?: number }[]
  notes?: string
  returnDate?: string
}

export const SALES_RETURN_CREATE_ROLES = ['ADMIN', 'MANAGER', 'SALESMAN']
export const SALES_RETURN_REVIEW_ROLES = ['ADMIN', 'MANAGER']

const TX_OPTS = { maxWait: 10000, timeout: 15000 }
const round2 = (n: number) => Math.round(n * 100) / 100
type Tx = Prisma.TransactionClient

/** Increments batches in ascending (medicineId, batchId) order, one update per batch (deadlock hygiene). */
async function restockBatches(tx: Tx, lines: { medicineId: string; batchId: string; quantity: number }[]): Promise<void> {
  for (const r of aggregateRestock(lines)) {
    await tx.medicineBatch.update({ where: { id: r.batchId }, data: { currentQty: { increment: r.quantity } } })
  }
}

async function lockOrder(tx: Tx, orderId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'SRET_ORDER:' + orderId}))`
  await tx.$queryRaw`SELECT "id" FROM "Order" WHERE "id" = ${orderId} FOR UPDATE`
}

/**
 * Order + invoice + lines and what is still returnable per line, read under the order locks. Returns of the order
 * other than `excludeReturnId` that are not REJECTED (APPROVED and PENDING_APPROVAL alike) reserve quantity and credit.
 */
async function loadReturnState(tx: Tx, orderId: string, excludeReturnId?: string) {
  const order = await tx.order.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      status: true,
      retailerId: true,
      orderNumber: true,
      invoice: { select: { invoiceNumber: true, invoiceDate: true, totalAmount: true } },
      delivery: { select: { driverId: true } },
      items: { select: { id: true, medicineId: true, quantity: true, lineTotal: true, salesTaxAmount: true } },
    },
  })
  if (!order) throw new ReturnError(404, 'Order not found')
  if (!order.invoice) throw new ReturnError(409, 'This order has no invoice; only invoiced, delivered orders can be returned')
  if (order.status !== 'DELIVERED') {
    throw new ReturnError(409, 'Only delivered invoices can be returned here; use the delivery outcome for undelivered goods')
  }
  const exclude = excludeReturnId ? { id: { not: excludeReturnId } } : {}
  const returnItems = await tx.salesReturnItem.findMany({
    where: { salesReturn: { orderId, ...exclude } },
    select: { orderItemId: true, medicineId: true, quantity: true, salesReturn: { select: { status: true } } },
  })
  const returned = salesReturnedByLine(
    order.items.map((i) => ({ id: i.id, medicineId: i.medicineId })),
    returnItems.map((r) => ({ orderItemId: r.orderItemId, medicineId: r.medicineId, quantity: r.quantity, status: r.salesReturn.status })),
  )
  const returnable = new Map(order.items.map((i) => [i.id, returnableQty(i.quantity, [returned.get(i.id) ?? 0])]))
  const earlier = await tx.salesReturn.aggregate({
    where: { orderId, status: { not: 'REJECTED' }, ...exclude },
    _sum: { totalAmount: true },
  })
  return {
    order,
    invoice: order.invoice,
    returnable,
    earlierCredit: Number(earlier._sum.totalAmount ?? 0),
    invoiceTotal: Number(order.invoice.totalAmount),
  }
}

/** An APPROVED return credits AR on its return date: refuse rather than post into a locked accounting period. */
async function assertReturnPostable(tx: Tx, returnDate: Date): Promise<void> {
  const settings = await getSettings(tx)
  if (settings.goLiveDate && returnDate >= settings.goLiveDate) {
    try {
      assertNotLocked(settings, returnDate)
    } catch {
      throw new ReturnError(409, 'Cannot record this return: its date falls in a locked accounting period')
    }
  }
}

function parseReturnDate(raw: unknown, actor: ReturnActor): Date {
  // A salesman's return is always dated now; ADMIN/MANAGER may back-date it.
  if (actor.role === 'SALESMAN' || raw === undefined || raw === null || raw === '') return new Date()
  const d = new Date(String(raw))
  if (Number.isNaN(d.getTime())) throw new ReturnError(400, 'Invalid return date')
  return d
}

export async function createSalesReturn(input: CreateSalesReturnInput, actor: ReturnActor): Promise<{ id: string; status: string; returnNumber: string }> {
  if (!SALES_RETURN_CREATE_ROLES.includes(actor.role)) throw new ReturnError(403, 'Forbidden')
  if (!input || typeof input.orderId !== 'string' || !input.orderId) {
    throw new ReturnError(400, 'Choose the invoice this return is against')
  }
  if (!Array.isArray(input.items) || input.items.length === 0) throw new ReturnError(400, 'At least one item required')
  for (const it of input.items) {
    if (!it || typeof it.orderItemId !== 'string' || !it.orderItemId) throw new ReturnError(400, 'Each item needs an invoice line')
  }
  const canSetPrice = SALES_RETURN_REVIEW_ROLES.includes(actor.role)
  const returnDate = parseReturnDate(input.returnDate, actor)
  const orderId = input.orderId

  const result = await prisma.$transaction(async (tx) => {
    await lockOrder(tx, orderId)
    const { order, invoice, returnable, earlierCredit, invoiceTotal } = await loadReturnState(tx, orderId)

    const err = validateReturnLines(input.items.map((i) => ({ id: i.orderItemId, qty: i.quantity })), returnable)
    if (err) throw new ReturnError(isOverReturnError(err) ? 409 : 400, err)

    const lineById = new Map(order.items.map((l) => [l.id, l]))
    const batchIds = input.items.filter((i) => i.restocked !== false && i.batchId).map((i) => i.batchId as string)
    const batches = await tx.medicineBatch.findMany({ where: { id: { in: batchIds } }, select: { id: true, medicineId: true } })
    const batchMap = new Map(batches.map((b) => [b.id, b]))

    const lines = input.items.map((it) => {
      const line = lineById.get(it.orderItemId)!
      const restocked = it.restocked !== false
      let batchId: string | null = null
      if (restocked) {
        const batch = it.batchId ? batchMap.get(it.batchId) : undefined
        if (!batch) throw new ReturnError(400, 'Choose a batch for every item returned to stock')
        if (batch.medicineId !== line.medicineId) throw new ReturnError(400, 'Batch does not belong to the returned medicine')
        batchId = batch.id
      }
      // A salesman's unitPrice is ignored (spec call 3); ADMIN/MANAGER may override the credit per unit.
      let overrideUnitPrice: number | undefined
      if (canSetPrice && it.unitPrice !== undefined && it.unitPrice !== null && String(it.unitPrice) !== '') {
        overrideUnitPrice = Number(it.unitPrice)
        if (!Number.isFinite(overrideUnitPrice) || overrideUnitPrice < 0) throw new ReturnError(400, 'Each item needs a valid unit price')
      }
      return {
        credit: {
          item: { quantity: line.quantity, lineTotal: Number(line.lineTotal), salesTaxAmount: Number(line.salesTaxAmount) },
          qty: it.quantity,
          overrideUnitPrice,
        },
        row: {
          orderItemId: line.id,
          medicineId: line.medicineId,
          batchId,
          quantity: it.quantity,
          unitPrice: 0,
          lineTotal: 0,
          restocked,
          reason: typeof it.reason === 'string' && it.reason.trim() ? it.reason.trim().slice(0, 500) : null,
        },
      }
    })

    // Default credit = proportional share of the stored lineTotal + salesTaxAmount (same rule as the delivery-outcome
    // path); cumulative credit of the order never exceeds the stored invoice total (the last lines are trimmed first).
    const credits = computeReturnCredits(lines.map((l) => l.credit), invoiceTotal, earlierCredit)
    const rows = lines.map((l, i) => ({ ...l.row, unitPrice: credits[i].unitPrice, lineTotal: credits[i].lineTotal }))
    const totalAmount = round2(rows.reduce((s, r) => s + r.lineTotal, 0))

    const status = salesReturnStatus(actor.role, invoice.invoiceDate, !!actor.id && order.delivery?.driverId === actor.id)
    if (status === 'APPROVED') await assertReturnPostable(tx, returnDate)

    const created = await tx.salesReturn.create({
      data: {
        returnNumber: generateSalesReturnNumber(),
        retailerId: order.retailerId,
        returnDate,
        totalAmount,
        notes: typeof input.notes === 'string' && input.notes.trim() ? input.notes.trim() : null,
        orderId: order.id,
        status,
        requestedById: actor.id || null,
        items: { create: rows },
      },
      select: { id: true, status: true, returnNumber: true },
    })

    if (status === 'APPROVED') {
      await restockBatches(tx, rows.filter((l) => l.restocked && l.batchId).map((l) => ({ medicineId: l.medicineId, batchId: l.batchId as string, quantity: l.quantity })))
    }
    return { ...created, invoiceNumber: invoice.invoiceNumber }
  }, TX_OPTS)

  if (result.status === 'APPROVED') {
    await syncAfterCommit([['SALES_RETURN', result.id]])
  } else {
    await notifySafe(async () => {
      const reviewers = await prisma.employee.findMany({
        where: { role: { in: SALES_RETURN_REVIEW_ROLES }, isActive: true },
        select: { id: true },
      })
      if (reviewers.length === 0) return
      await prisma.notification.createMany({
        data: reviewers.map((r) => ({
          employeeId: r.id,
          type: 'SALES_RETURN_APPROVAL_REQUEST',
          title: 'Sales return needs approval',
          message: `${actor.name || 'A salesman'} recorded return ${result.returnNumber} against invoice ${result.invoiceNumber}`,
          referenceId: result.id,
        })),
      })
    })
  }

  return { id: result.id, status: result.status, returnNumber: result.returnNumber }
}

export async function reviewSalesReturn(
  id: string,
  action: 'approve' | 'reject',
  note: string | undefined,
  actor: ReturnActor,
): Promise<{ status: string }> {
  if (!SALES_RETURN_REVIEW_ROLES.includes(actor.role)) throw new ReturnError(403, 'Forbidden')
  if (action !== 'approve' && action !== 'reject') throw new ReturnError(400, "action must be 'approve' or 'reject'")

  const head = await prisma.salesReturn.findUnique({ where: { id }, select: { orderId: true } })
  if (!head) throw new ReturnError(404, 'Sales return not found')
  if (!head.orderId) throw new ReturnError(409, 'This return is not waiting for approval')
  const orderId = head.orderId
  const target = action === 'approve' ? 'APPROVED' : 'REJECTED'
  const reviewNote = typeof note === 'string' && note.trim() ? note.trim().slice(0, 500) : null

  const result = await prisma.$transaction(async (tx) => {
    await lockOrder(tx, orderId)
    // Conditional claim: a double click (or two reviewers) gets exactly one 200 and one 409.
    const claim = await tx.salesReturn.updateMany({
      where: { id, status: 'PENDING_APPROVAL' },
      data: { status: target, reviewedById: actor.id || null, reviewedAt: new Date(), reviewNote },
    })
    if (claim.count === 0) throw new ReturnError(409, 'This return has already been reviewed')

    const ret = await tx.salesReturn.findUnique({
      where: { id },
      select: {
        returnNumber: true,
        returnDate: true,
        totalAmount: true,
        requestedById: true,
        items: { select: { orderItemId: true, medicineId: true, quantity: true, batchId: true, restocked: true } },
      },
    })
    if (!ret) throw new ReturnError(404, 'Sales return not found')

    if (target === 'APPROVED') {
      // Re-check against the order as it is NOW (throwing rolls the claim back: the return stays pending).
      const { returnable, earlierCredit, invoiceTotal } = await loadReturnState(tx, orderId, id)
      const err = validateReturnLines(
        ret.items.map((i) => ({ id: i.orderItemId ?? '', qty: i.quantity })),
        returnable,
      )
      if (err) throw new ReturnError(409, `Cannot approve: ${err}`)
      const total = Number(ret.totalAmount)
      if (Math.round((earlierCredit + total) * 100) > Math.round(invoiceTotal * 100)) {
        throw new ReturnError(409, 'Cannot approve: total returns would exceed the invoice total')
      }
      await assertReturnPostable(tx, ret.returnDate)
      const restock: { medicineId: string; batchId: string; quantity: number }[] = []
      for (const i of ret.items) {
        if (!i.restocked) continue
        if (!i.batchId) throw new ReturnError(409, 'Cannot approve: a restocked line has lost its stock batch')
        restock.push({ medicineId: i.medicineId, batchId: i.batchId, quantity: i.quantity })
      }
      await restockBatches(tx, restock)
    }
    return { returnNumber: ret.returnNumber, requestedById: ret.requestedById }
  }, TX_OPTS)

  if (target === 'APPROVED') await syncAfterCommit([['SALES_RETURN', id]])

  if (result.requestedById) {
    const requesterId = result.requestedById
    await notifySafe(async () => {
      const requester = await prisma.employee.findUnique({ where: { id: requesterId }, select: { id: true } })
      if (!requester) return
      await prisma.notification.create({
        data: {
          employeeId: requester.id,
          type: target === 'APPROVED' ? 'SALES_RETURN_APPROVED' : 'SALES_RETURN_REJECTED',
          title: target === 'APPROVED' ? 'Sales return approved' : 'Sales return rejected',
          message: `Return ${result.returnNumber} was ${target === 'APPROVED' ? 'approved' : 'rejected'} by ${actor.name || 'a manager'}${reviewNote ? `: ${reviewNote}` : ''}`,
          referenceId: id,
        },
      })
    })
  }

  return { status: target }
}

/** Notifications are sent after the return has committed: a failure there must not turn a saved return into an error. */
async function notifySafe(fn: () => Promise<void>): Promise<void> {
  try {
    await fn()
  } catch (e) {
    console.error('sales return notification failed', e)
  }
}
