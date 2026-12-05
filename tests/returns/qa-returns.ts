/* eslint-disable @typescript-eslint/no-explicit-any */
// Integration QA for Phase 19 (invoice-linked sales and purchase returns): over-return refusals, parallel returns,
// the salesman approval rule (15 days / own delivery), forged unit price, review (approve/reject/once), approve
// re-checks, manager returns never held, purchase-return rules, list scoping and the outstanding/returnCredits effect.
// PRODUCTION DB — creates only 'QA RET ...' records (one customer, two suppliers, medicines and batches, two QA
// SALESMAN employees, QA-RET-* orders and purchase invoices and everything they produce), removes all of them plus
// the AuditLog rows and Notification rows that refer to them in `finally`, then prints the leftover count (must be 0).
//
// The dev server MUST run with the ledger sync switched off, because go-live is set on production:
//   DELIVERY_TEST_SKIP_SYNC=1 PDC_TEST_SKIP_SYNC=1 AUDIT_ALLOW_PURGE=1 npx next dev -p 3100
// Run: AUDIT_ALLOW_PURGE=1 npx tsx tests/returns/qa-returns.ts
// PREFLIGHT: before creating anything the script calls GET /api/deliveries/qa-mode and GET /api/cheques/qa-mode
// (non-production-only diagnostics, always 404 when NODE_ENV=production) and refuses to run unless both report
// `skipSync: true`. It refuses when foreign 'QA ...' customers/suppliers/employees/medicines exist, never changes
// accounting settings and aborts if any journal entry references a QA record.
// Fixture shortcuts (DB writes on QA rows only): purchase invoices + their batches are created directly (the purchase
// invoice API would post to the live ledger); invoice dates are back-dated directly; check 9 flips a QA order's status
// / invoice total directly to simulate "changed since the return was requested" and restores it.
// Side effect on real rows: a PENDING_APPROVAL return notifies every active ADMIN/MANAGER employee; those
// Notification rows (referenceId = the QA return) are deleted in cleanup.
import { config as loadEnv } from 'dotenv'
import { createHmac } from 'crypto'
import { prisma, check, BASE } from '../portal/qa-helpers'
import { createQaAssignee, confirmOrder, mustAssignAndPayLater } from '../deliveries/qa-flow-helpers'

loadEnv({ path: '.env.local' })

const START = new Date(Date.now() - 5000)
const PREFIX = 'QA RET '
const CUST = 'QA RET Customer'
const SUP1 = 'QA RET Supplier'
const SUP2 = 'QA RET Supplier B'
const TAG = 'QA-RET'
const RUN = Date.now().toString(36)
const DAY = 86400000
let started = false

function forged(role: string, id: string) {
  const secret = process.env.AUTH_SECRET ?? 'shelfpharma-erp-secret-2026'
  const payload = Buffer.from(JSON.stringify({ id, name: `QA RET ${role}`, role })).toString('base64url')
  return `sp_session=${payload}.${createHmac('sha256', secret).update(payload).digest('base64url')}`
}
const ADMIN = forged('ADMIN', 'qa-ret-admin')
const MANAGER = forged('MANAGER', 'qa-ret-manager')
const ACCOUNTANT = forged('ACCOUNTANT', 'qa-ret-accountant')

async function call(method: string, path: string, who: string, body?: unknown) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie: who },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const json: any = await res.json().catch(() => ({}))
  return { status: res.status, json }
}

const ids = {
  meds: [] as string[], batches: [] as string[], emps: [] as string[], cust: [] as string[], orders: [] as string[],
  sups: [] as string[], pis: [] as string[],
}

const batchQty = async (id: string) => (await prisma.medicineBatch.findUnique({ where: { id }, select: { currentQty: true } }))!.currentQty

let seq = 0
type Line = { medicineId: string; quantity: number; unitPrice: number; salesTax?: number }
/** QA order in RECEIVED, confirmed through the real status route (invoice + delivery + challan). */
async function mkOrder(custId: string, lines: Line[]) {
  const n = ++seq
  const order = await prisma.order.create({
    data: {
      retailerId: custId, orderNumber: `${TAG}-${RUN}-${n}`, status: 'RECEIVED',
      totalAmount: lines.reduce((s, l) => s + l.quantity * l.unitPrice, 0),
      items: {
        create: lines.map((l) => ({
          medicineId: l.medicineId, quantity: l.quantity, unitPrice: l.unitPrice, lineTotal: l.quantity * l.unitPrice,
          salesTax: l.salesTax ?? 0, salesTaxAmount: (l.salesTax ?? 0) * l.quantity,
        })),
      },
    },
    include: { items: { orderBy: { id: 'asc' } } },
  })
  ids.orders.push(order.id)
  const r = await confirmOrder(order.id, ADMIN)
  if (r.status !== 200) throw new Error(`confirm of ${order.orderNumber} failed: ${r.status} ${JSON.stringify(r.json)}`)
  const invoice = await prisma.invoice.findUnique({ where: { orderId: order.id } })
  return { id: order.id, number: order.orderNumber, items: order.items, invoice: invoice! }
}
/** Confirm, assign to `driverId` and record Delivered, Pay Later (the order becomes DELIVERED = returnable). */
async function mkDelivered(custId: string, lines: Line[], driverId: string, invoiceAgeDays?: number) {
  const o = await mkOrder(custId, lines)
  await mustAssignAndPayLater(o.id, driverId, ADMIN)
  if (invoiceAgeDays !== undefined) {
    await prisma.invoice.update({ where: { orderId: o.id }, data: { invoiceDate: new Date(Date.now() - invoiceAgeDays * DAY) } })
  }
  return o
}

const salesReturn = (who: string, orderId: string, items: any[], extra: Record<string, unknown> = {}) =>
  call('POST', '/api/sales-returns', who, { orderId, items, ...extra })
const review = (who: string, id: string, action: 'approve' | 'reject', note?: string) =>
  call('POST', `/api/sales-returns/${id}/review`, who, { action, note })
const purchaseReturn = (who: string, supplierId: string, purchaseInvoiceId: string, items: any[]) =>
  call('POST', `/api/suppliers/${supplierId}/returns`, who, { purchaseInvoiceId, items })

/** Every QA source id that could ever be a journal-entry sourceId. */
async function qaSourceIds() {
  const custs = (await prisma.retailer.findMany({ where: { name: CUST }, select: { id: true } })).map((r) => r.id)
  const sups = (await prisma.supplier.findMany({ where: { OR: [{ name: { startsWith: PREFIX } }, { id: { in: ids.sups } }] }, select: { id: true } })).map((s) => s.id)
  const orders = (await prisma.order.findMany({ where: { OR: [{ retailerId: { in: custs } }, { id: { in: ids.orders } }] }, select: { id: true } })).map((o) => o.id)
  const invs = (await prisma.invoice.findMany({ where: { OR: [{ retailerId: { in: custs } }, { orderId: { in: orders } }] }, select: { id: true } })).map((i) => i.id)
  const pays = (await prisma.payment.findMany({ where: { retailerId: { in: custs } }, select: { id: true } })).map((p) => p.id)
  const srs = (await prisma.salesReturn.findMany({ where: { retailerId: { in: custs } }, select: { id: true } })).map((s) => s.id)
  const pis = (await prisma.purchaseInvoice.findMany({ where: { supplierId: { in: sups } }, select: { id: true } })).map((p) => p.id)
  const sret = (await prisma.supplierReturn.findMany({ where: { supplierId: { in: sups } }, select: { id: true } })).map((p) => p.id)
  const batches = (await prisma.medicineBatch.findMany({ where: { medicineId: { in: ids.meds } }, select: { id: true } })).map((b) => b.id)
  return [...custs, ...sups, ...orders, ...invs, ...pays, ...srs, ...pis, ...sret, ...batches]
}
async function assertNoLedger(label: string) {
  const src = await qaSourceIds()
  const n = src.length ? await prisma.journalEntry.count({ where: { sourceId: { in: src } } }) : 0
  check(`no journal entry references QA data (${label})`, n === 0, `entries=${n}`)
  if (n > 0) throw new Error('Ledger entries were created for QA data: is the dev server running with DELIVERY_TEST_SKIP_SYNC=1? Aborting.')
}

async function main() {
  // ---- guards ----
  const foreignR = await prisma.retailer.findMany({ where: { name: { startsWith: 'QA ' }, NOT: { name: { startsWith: PREFIX } } }, select: { name: true } })
  const foreignS = await prisma.supplier.findMany({ where: { name: { startsWith: 'QA ' }, NOT: { name: { startsWith: PREFIX } } }, select: { name: true } })
  const foreignE = await prisma.employee.findMany({ where: { name: { startsWith: 'QA ' }, NOT: { name: { startsWith: PREFIX } } }, select: { name: true } })
  const foreignM = await prisma.medicine.findMany({ where: { OR: [{ code: { startsWith: 'QA' } }, { name: { startsWith: 'QA ' } }] }, select: { name: true } })
  if (foreignR.length || foreignS.length || foreignE.length || foreignM.length) {
    throw new Error(`Refusing to run: 'QA ...' records exist: ${[...foreignR, ...foreignS, ...foreignE, ...foreignM].map((x) => x.name).join(', ')}`)
  }
  if ((await prisma.retailer.count({ where: { name: { startsWith: PREFIX } } })) || (await prisma.supplier.count({ where: { name: { startsWith: PREFIX } } })) ||
      (await prisma.employee.count({ where: { name: { startsWith: PREFIX } } })) || (await prisma.order.count({ where: { orderNumber: { startsWith: TAG } } })) ||
      (await prisma.purchaseInvoice.count({ where: { invoiceNumber: { startsWith: TAG } } }))) {
    throw new Error('QA RET residue from a previous run exists: remove it first')
  }
  const ping = await call('GET', '/api/deliveries?orderStatus=INVOICED', ADMIN).catch(() => null)
  if (!ping || ping.status !== 200) throw new Error(`Dev server on ${BASE} not reachable / deliveries API not answering`)
  const dm = await call('GET', '/api/deliveries/qa-mode', ADMIN)
  const pm = await call('GET', '/api/cheques/qa-mode', ADMIN)
  if (dm.status !== 200 || dm.json?.skipSync !== true || pm.status !== 200 || pm.json?.skipSync !== true) {
    throw new Error(`Refusing to run: start the dev server with DELIVERY_TEST_SKIP_SYNC=1 PDC_TEST_SKIP_SYNC=1 (deliveries qa-mode: ${dm.status} ${JSON.stringify(dm.json)}, cheques qa-mode: ${pm.status} ${JSON.stringify(pm.json)})`)
  }
  check('preflight: dev server skips the delivery and PDC ledger syncs', true)
  const jeBefore = await prisma.journalEntry.count()
  started = true

  // ---- data ----
  const mfr = await prisma.manufacturer.findFirst({ select: { id: true } })
  if (!mfr) throw new Error('no manufacturer')
  const mkMed = async (suffix: string) => {
    const m = await prisma.medicine.create({ data: { code: `QARET${RUN}${suffix}`, name: `QA RET MED ${suffix}`, manufacturerId: mfr.id } })
    ids.meds.push(m.id)
    return m
  }
  const mkBatch = async (medicineId: string, no: string, qty: number, pp: number, current = qty) => {
    const b = await prisma.medicineBatch.create({ data: { medicineId, batchNumber: no, expiryDate: new Date('2030-01-01'), quantityIn: qty, currentQty: current, purchasePrice: pp, tradePrice: 100, mrp: 120 } })
    ids.batches.push(b.id)
    return b
  }
  const MA = await mkMed('A')
  const BA = await mkBatch(MA.id, 'QA-RET-A1', 200, 50)
  const cust = await prisma.retailer.create({ data: { name: CUST } })
  ids.cust.push(cust.id)
  const s1 = await createQaAssignee(`${PREFIX}Salesman A`, 'SALESMAN')
  const s2 = await createQaAssignee(`${PREFIX}Salesman B`, 'SALESMAN')
  ids.emps.push(s1.id, s2.id)
  const S1 = forged('SALESMAN', s1.id)
  const S2 = forged('SALESMAN', s2.id)
  const fin = async () => {
    const d = (await call('GET', `/api/retailers/${cust.id}`, ADMIN)).json?.data
    return { out: Number(d?.outstandingBalance), credits: Number(d?.returnCredits) }
  }
  const qaJournal = async () => {
    const src = await qaSourceIds()
    return src.length ? prisma.journalEntry.count({ where: { sourceId: { in: src } } }) : 0
  }

  const O1 = await mkDelivered(cust.id, [{ medicineId: MA.id, quantity: 10, unitPrice: 100, salesTax: 5 }], s1.id)
  const O2 = await mkDelivered(cust.id, [{ medicineId: MA.id, quantity: 4, unitPrice: 100, salesTax: 5 }], s1.id)
  const O3 = await mkDelivered(cust.id, [{ medicineId: MA.id, quantity: 5, unitPrice: 100, salesTax: 5 }], s1.id, 16)
  const O4 = await mkDelivered(cust.id, [{ medicineId: MA.id, quantity: 3, unitPrice: 100, salesTax: 5 }], s2.id, 1)
  const O5 = await mkDelivered(cust.id, [{ medicineId: MA.id, quantity: 2, unitPrice: 100 }], s2.id, 400)
  const O6 = await mkDelivered(cust.id, [{ medicineId: MA.id, quantity: 2, unitPrice: 100 }], s2.id)
  const O7 = await mkOrder(cust.id, [{ medicineId: MA.id, quantity: 1, unitPrice: 100 }]) // INVOICED only
  check('setup: six DELIVERED (Pay Later) QA orders + one INVOICED; stock left FEFO (200 -> 174)', (await batchQty(BA.id)) === 174, String(await batchQty(BA.id)))
  const line = (o: { items: { id: string }[] }) => o.items[0].id
  const ret = (o: { items: { id: string }[] }, quantity: number, extra: Record<string, unknown> = {}) => [{ orderItemId: line(o), quantity, batchId: BA.id, restocked: true, ...extra }]

  // ---- 1. over-return refused (sales 409) ----
  const over = await salesReturn(ADMIN, O1.id, ret(O1, 11))
  check('1a sales over-return (11 of 10) -> 409, stock unchanged', over.status === 409 && (await batchQty(BA.id)) === 174, `${over.status} ${over.json?.error}`)

  // ---- 2. two parallel returns that together exceed ----
  const [p1, p2] = await Promise.all([salesReturn(ADMIN, O1.id, ret(O1, 6)), salesReturn(MANAGER, O1.id, ret(O1, 6))])
  const pcodes = [p1.status, p2.status].sort().join(',')
  check('2 parallel returns of 6 + 6 on a 10-unit line -> exactly one 201 and one 409', pcodes === '201,409', `${pcodes} ${p1.json?.error ?? ''} ${p2.json?.error ?? ''}`)
  check('2 stock incremented once (+6 = 180)', (await batchQty(BA.id)) === 180, String(await batchQty(BA.id)))
  const o1Count = await prisma.salesReturn.count({ where: { orderId: O1.id } })
  check('2 only one sales return row exists for O1', o1Count === 1, String(o1Count))

  // ---- 3 + 6. SALESMAN, own delivery, recent invoice -> APPROVED; forged unitPrice ignored ----
  const f0 = await fin()
  const st3 = await batchQty(BA.id)
  const r3 = await salesReturn(S1, O2.id, ret(O2, 4, { unitPrice: 1 }))
  const sr3 = r3.json?.data?.id ? await prisma.salesReturn.findUnique({ where: { id: r3.json.data.id }, include: { items: true } }) : null
  check('3 SALESMAN on own delivery, invoice <= 15 days -> 201 APPROVED', r3.status === 201 && r3.json?.data?.status === 'APPROVED' && sr3?.status === 'APPROVED', `${r3.status} ${JSON.stringify(r3.json)}`)
  check('3 stock incremented exactly once (+4)', (await batchQty(BA.id)) === st3 + 4, `${st3} -> ${await batchQty(BA.id)}`)
  const o2Item = O2.items[0]
  const expected3 = Number(o2Item.lineTotal) + Number(o2Item.salesTaxAmount) // whole line: 400 + 20
  check('6 forged unitPrice (1) ignored: whole-line credit = stored lineTotal + salesTaxAmount (420)',
    Number(sr3?.totalAmount) === expected3 && expected3 === 420 && Number(sr3?.items[0].lineTotal) === 420, `total=${sr3?.totalAmount} expected=${expected3}`)
  const f1 = await fin()
  check('13a approved return included: outstanding -420 and returnCredits +420', Math.abs(f1.out - (f0.out - 420)) < 0.005 && Math.abs(f1.credits - (f0.credits + 420)) < 0.005, `${JSON.stringify(f0)} -> ${JSON.stringify(f1)}`)

  // ---- 4 + 6b. SALESMAN, own delivery, invoice back-dated 16 days -> PENDING_APPROVAL ----
  const st4 = await batchQty(BA.id)
  const je4 = await qaJournal()
  const r4 = await salesReturn(S1, O3.id, ret(O3, 2, { unitPrice: 999 }))
  const sr4 = r4.json?.data?.id ? await prisma.salesReturn.findUnique({ where: { id: r4.json.data.id } }) : null
  const f2 = await fin()
  check('4 SALESMAN on own delivery, invoice 16 days old -> 201 PENDING_APPROVAL', r4.status === 201 && r4.json?.data?.status === 'PENDING_APPROVAL' && sr4?.status === 'PENDING_APPROVAL', `${r4.status} ${JSON.stringify(r4.json)}`)
  check('4 pending: stock unchanged', (await batchQty(BA.id)) === st4)
  check('4/13b pending: outstanding and returnCredits unchanged', f2.out === f1.out && f2.credits === f1.credits, `${JSON.stringify(f1)} -> ${JSON.stringify(f2)}`)
  check('4 pending: no journal entry for QA data', (await qaJournal()) === je4 && je4 === 0)
  check('6b partial return: forged unitPrice (999) ignored, credit = 2/5 of (500 + 25) = 210', Number(sr4?.totalAmount) === 210, String(sr4?.totalAmount))

  // ---- 7. review: SALESMAN 403, MANAGER approve once ----
  const rv403 = await review(S1, sr4!.id, 'approve')
  check('7 SALESMAN calling the review route -> 403, return still pending', rv403.status === 403 && (await prisma.salesReturn.findUnique({ where: { id: sr4!.id } }))?.status === 'PENDING_APPROVAL', `${rv403.status}`)
  const [a1, a2] = await Promise.all([review(MANAGER, sr4!.id, 'approve'), review(ADMIN, sr4!.id, 'approve')])
  const acodes = [a1.status, a2.status].sort().join(',')
  check('7 two simultaneous approvals -> exactly one 200 and one 409', acodes === '200,409', `${acodes} ${a1.json?.error ?? ''} ${a2.json?.error ?? ''}`)
  const a3 = await review(MANAGER, sr4!.id, 'approve')
  check('7 a later second approve -> 409', a3.status === 409, `${a3.status} ${a3.json?.error}`)
  check('7 stock incremented exactly once on approve (+2)', (await batchQty(BA.id)) === st4 + 2, `${st4} -> ${await batchQty(BA.id)}`)
  const sr4b = await prisma.salesReturn.findUnique({ where: { id: sr4!.id } })
  check('7 approved return records reviewer + time', sr4b?.status === 'APPROVED' && !!sr4b.reviewedById && !!sr4b.reviewedAt)
  const f3 = await fin()
  check('13c once approved it counts: outstanding -210, returnCredits +210', Math.abs(f3.out - (f2.out - 210)) < 0.005 && Math.abs(f3.credits - (f2.credits + 210)) < 0.005, `${JSON.stringify(f2)} -> ${JSON.stringify(f3)}`)

  // ---- 5 + 8. SALESMAN on ANOTHER salesman's 1-day-old invoice -> PENDING; reject frees qty ----
  const st5 = await batchQty(BA.id)
  const r5 = await salesReturn(S1, O4.id, ret(O4, 3))
  const sr5 = r5.json?.data?.id as string | undefined
  const f4 = await fin()
  check('5 SALESMAN on another salesman\'s 1-day-old invoice -> 201 PENDING_APPROVAL', r5.status === 201 && r5.json?.data?.status === 'PENDING_APPROVAL', `${r5.status} ${JSON.stringify(r5.json)}`)
  check('5 no stock / outstanding / returnCredits change', (await batchQty(BA.id)) === st5 && f4.out === f3.out && f4.credits === f3.credits)
  const notif = sr5 ? await prisma.notification.count({ where: { referenceId: sr5, type: 'SALES_RETURN_APPROVAL_REQUEST' } }) : 0
  console.log(`  approval-request notifications created for the pending return: ${notif} (removed in cleanup)`)
  const reserve = await salesReturn(ADMIN, O4.id, ret(O4, 1))
  check('8a a pending return reserves the returnable qty: ADMIN return of 1 more -> 409', reserve.status === 409, `${reserve.status} ${reserve.json?.error}`)
  const rj = await review(MANAGER, sr5!, 'reject', 'QA RET reject')
  const sr5row = await prisma.salesReturn.findUnique({ where: { id: sr5! } })
  const f5 = await fin()
  check('8 MANAGER reject -> 200, status REJECTED, stock / outstanding unchanged',
    rj.status === 200 && sr5row?.status === 'REJECTED' && sr5row.reviewNote === 'QA RET reject' && (await batchQty(BA.id)) === st5 && f5.out === f4.out && f5.credits === f4.credits,
    `${rj.status} ${sr5row?.status}`)
  const rjAgain = await review(MANAGER, sr5!, 'approve')
  check('8 approving a REJECTED return -> 409', rjAgain.status === 409, `${rjAgain.status}`)
  const again = await salesReturn(S1, O4.id, ret(O4, 3))
  check('8 reject frees the qty: a new return of the same 3 -> 201 (PENDING_APPROVAL)', again.status === 201 && again.json?.data?.status === 'PENDING_APPROVAL', `${again.status} ${JSON.stringify(again.json)}`)
  const rj2 = await review(ADMIN, again.json?.data?.id, 'reject')
  const stCancel = await batchQty(BA.id)
  const cancel4 = await call('DELETE', `/api/orders/${O4.id}`, ADMIN)
  const o4row = await prisma.order.findUnique({ where: { id: O4.id }, include: { items: true } })
  check('8 an order whose only returns are REJECTED can be cancelled (DELETE -> 200, CANCELLED, Pay Later stock restocked +3)',
    rj2.status === 200 && cancel4.status === 200 && o4row?.status === 'CANCELLED' && (await batchQty(BA.id)) === stCancel + 3,
    `${rj2.status} ${cancel4.status} ${cancel4.json?.error ?? ''} ${o4row?.status}`)

  // ---- 9. approve after the order changed ----
  const r9 = await salesReturn(S1, O6.id, ret(O6, 1))
  const sr9 = r9.json?.data?.id as string
  check('9 setup: SALESMAN return on another salesman\'s delivery -> PENDING_APPROVAL', r9.status === 201 && r9.json?.data?.status === 'PENDING_APPROVAL', `${r9.status}`)
  const c9 = await call('DELETE', `/api/orders/${O6.id}`, ADMIN)
  check('9a cancel through the API while a return is pending -> 409 (a pending return blocks cancel)', c9.status === 409 && (await prisma.order.findUnique({ where: { id: O6.id } }))?.status === 'DELIVERED', `${c9.status} ${c9.json?.error}`)
  // The API cannot cancel it, so simulate "cancelled since" directly on the QA order, then restore it.
  const st9 = await batchQty(BA.id)
  await prisma.order.update({ where: { id: O6.id }, data: { status: 'CANCELLED' } })
  const ap9 = await review(MANAGER, sr9, 'approve')
  await prisma.order.update({ where: { id: O6.id }, data: { status: 'DELIVERED' } })
  const sr9a = await prisma.salesReturn.findUnique({ where: { id: sr9 } })
  check('9b approve after the order was cancelled (DB-simulated) -> 409, return stays PENDING_APPROVAL, stock unchanged',
    ap9.status === 409 && sr9a?.status === 'PENDING_APPROVAL' && !sr9a.reviewedAt && (await batchQty(BA.id)) === st9, `${ap9.status} ${ap9.json?.error} ${sr9a?.status}`)
  // Cap exceeded since: shrink the QA invoice total below the return's credit, then restore.
  const inv6 = await prisma.invoice.findUnique({ where: { orderId: O6.id } })
  await prisma.invoice.update({ where: { id: inv6!.id }, data: { totalAmount: 50 } })
  const ap9b = await review(MANAGER, sr9, 'approve')
  await prisma.invoice.update({ where: { id: inv6!.id }, data: { totalAmount: inv6!.totalAmount } })
  check('9c approve after the credit cap was exceeded since (invoice total shrunk) -> 409, still pending, stock unchanged',
    ap9b.status === 409 && /exceed the invoice total/.test(ap9b.json?.error ?? '') && (await prisma.salesReturn.findUnique({ where: { id: sr9 } }))?.status === 'PENDING_APPROVAL' && (await batchQty(BA.id)) === st9,
    `${ap9b.status} ${ap9b.json?.error}`)
  const ap9c = await review(MANAGER, sr9, 'approve')
  check('9d with the order restored, approve -> 200 and stock +1', ap9c.status === 200 && (await batchQty(BA.id)) === st9 + 1, `${ap9c.status} ${ap9c.json?.error ?? ''}`)

  // ---- 10. ADMIN / MANAGER never held, even on a 400-day-old invoice ----
  const r10a = await salesReturn(ADMIN, O5.id, ret(O5, 1))
  const r10m = await salesReturn(MANAGER, O5.id, ret(O5, 1))
  check('10 ADMIN and MANAGER returns on a 400-day-old invoice -> 201 APPROVED (never held)',
    r10a.status === 201 && r10a.json?.data?.status === 'APPROVED' && r10m.status === 201 && r10m.json?.data?.status === 'APPROVED', `${r10a.status} ${r10a.json?.data?.status} ${r10m.status} ${r10m.json?.data?.status}`)
  const r10s = await salesReturn(S2, O6.id, ret(O6, 1))
  check('10b contrast: SALESMAN B on his own delivery today -> APPROVED', r10s.status === 201 && r10s.json?.data?.status === 'APPROVED', `${r10s.status} ${JSON.stringify(r10s.json)}`)

  // ---- 12. list scoping and the eligible-invoice route ----
  const l1 = await call('GET', '/api/sales-returns?pageSize=100', S1)
  const l2 = await call('GET', '/api/sales-returns?pageSize=100', S2)
  const la = await call('GET', `/api/sales-returns?pageSize=100&retailerId=${cust.id}`, ADMIN)
  const s1Own = await prisma.salesReturn.count({ where: { requestedById: s1.id } })
  check('12a GET /api/sales-returns as SALESMAN A: only his own returns (all of them)',
    l1.status === 200 && l1.json.data.length === s1Own && l1.json.data.every((r: any) => r.requestedById === s1.id), `n=${l1.json?.data?.length} own=${s1Own}`)
  check('12b SALESMAN B sees only his own (1), none of A\'s; ADMIN sees every QA return',
    l2.status === 200 && l2.json.data.length === 1 && l2.json.data.every((r: any) => r.requestedById === s2.id) &&
    la.status === 200 && la.json.data.length === (await prisma.salesReturn.count({ where: { retailerId: cust.id } })), `B=${l2.json?.data?.length} admin=${la.json?.data?.length}`)
  check('12c list rows carry invoiceNumber and requestedByName', l1.json?.data?.some((r: any) => r.invoiceNumber === O2.invoice.invoiceNumber && r.requestedByName === s1.name))
  const e2 = await call('GET', `/api/returns/sales/invoices?q=${encodeURIComponent(O2.invoice.invoiceNumber)}`, S1)
  const e6 = await call('GET', `/api/returns/sales/invoices?q=${encodeURIComponent(O6.invoice.invoiceNumber)}`, S1)
  const e7 = await call('GET', `/api/returns/sales/invoices?q=${encodeURIComponent(O7.invoice.invoiceNumber)}`, S1)
  check('12d eligible invoices: own delivery flagged ownDelivery=true, another salesman\'s false',
    e2.status === 200 && e2.json.data.length === 1 && e2.json.data[0].ownDelivery === true && e6.json?.data?.length === 1 && e6.json.data[0].ownDelivery === false,
    `${JSON.stringify(e2.json?.data)} ${JSON.stringify(e6.json?.data)}`)
  const d7 = await call('GET', `/api/returns/sales/invoices/${O7.id}`, S1)
  const r7 = await salesReturn(ADMIN, O7.id, ret(O7, 1))
  check('12e an INVOICED (not delivered) order is not listed; its detail -> 409; a return against it -> 409',
    e7.status === 200 && e7.json.data.length === 0 && d7.status === 409 && r7.status === 409, `${e7.json?.data?.length} ${d7.status} ${r7.status}`)
  const d2 = await call('GET', `/api/returns/sales/invoices/${O1.id}`, S1)
  check('12f invoice detail: returnable qty excludes approved returns (O1: 10 - 6 = 4)', d2.status === 200 && d2.json?.data?.lines?.[0]?.returnableQty === 4, JSON.stringify(d2.json?.data?.lines))
  const accList = await call('GET', '/api/sales-returns', ACCOUNTANT)
  const accPost = await salesReturn(ACCOUNTANT, O1.id, ret(O1, 1))
  check('12g ACCOUNTANT cannot list or create sales returns (403)', accList.status === 403 && accPost.status === 403, `${accList.status} ${accPost.status}`)

  // ---- 11. purchase returns ----
  const MC = await mkMed('C')
  const MD = await mkMed('D')
  const sup1 = await prisma.supplier.create({ data: { name: SUP1, type: 'OPEN_MARKET' } })
  const sup2 = await prisma.supplier.create({ data: { name: SUP2, type: 'OPEN_MARKET' } })
  ids.sups.push(sup1.id, sup2.id)
  const BC = await mkBatch(MC.id, 'QA-RET-C1', 10, 40)
  const BD = await mkBatch(MD.id, 'QA-RET-D1', 5, 30, 2) // 3 of 5 already sold
  const BC2 = await mkBatch(MC.id, 'QA-RET-C2', 4, 40)
  const mkPi = async (supplierId: string, n: string, lines: { medicineId: string; batch: { id: string; batchNumber: string; expiryDate: Date }; qty: number; pp: number }[]) => {
    const pi = await prisma.purchaseInvoice.create({
      data: {
        invoiceNumber: `${TAG}-${RUN}-${n}`, supplierId, invoiceDate: new Date(), totalAmount: lines.reduce((s, l) => s + l.qty * l.pp, 0),
        items: { create: lines.map((l) => ({ medicineId: l.medicineId, batchNumber: l.batch.batchNumber, expiryDate: l.batch.expiryDate, quantity: l.qty, tradePrice: 100, purchasePrice: l.pp, lineTotal: l.qty * l.pp, batchId: l.batch.id })) },
      },
      include: { items: true },
    })
    ids.pis.push(pi.id)
    return pi
  }
  const PI1 = await mkPi(sup1.id, 'PI1', [{ medicineId: MC.id, batch: BC, qty: 10, pp: 40 }, { medicineId: MD.id, batch: BD, qty: 5, pp: 30 }])
  const PI2 = await mkPi(sup2.id, 'PI2', [{ medicineId: MC.id, batch: BC2, qty: 4, pp: 40 }])
  const L1 = PI1.items.find((i) => i.medicineId === MC.id)!
  const L2 = PI1.items.find((i) => i.medicineId === MD.id)!
  const L3 = PI2.items[0]
  const pSales = await purchaseReturn(S1, sup1.id, PI1.id, [{ purchaseInvoiceItemId: L1.id, quantity: 1 }])
  check('11a SALESMAN cannot create a purchase return -> 403', pSales.status === 403, `${pSales.status}`)
  const pMis = await purchaseReturn(ADMIN, sup2.id, PI1.id, [{ purchaseInvoiceItemId: L1.id, quantity: 1 }])
  check('11b supplier mismatch (invoice of another supplier) -> 400', pMis.status === 400 && /different supplier/.test(pMis.json?.error ?? ''), `${pMis.status} ${pMis.json?.error}`)
  const pForeign = await purchaseReturn(ADMIN, sup1.id, PI1.id, [{ purchaseInvoiceItemId: L3.id, quantity: 1 }])
  check('11c only the invoice\'s own lines: a line of another invoice -> 400', pForeign.status === 400, `${pForeign.status} ${pForeign.json?.error}`)
  const pOver = await purchaseReturn(ADMIN, sup1.id, PI1.id, [{ purchaseInvoiceItemId: L1.id, quantity: 11 }])
  check('1b purchase over-return (11 of 10) -> 400', pOver.status === 400, `${pOver.status} ${pOver.json?.error}`)
  const pBatch = await purchaseReturn(ADMIN, sup1.id, PI1.id, [{ purchaseInvoiceItemId: L2.id, quantity: 3 }])
  check('11d qty above the batch currentQty (3 > 2 left) -> 400 naming the batch', pBatch.status === 400 && /Only 2 left in batch QA-RET-D1/.test(pBatch.json?.error ?? ''), `${pBatch.status} ${pBatch.json?.error}`)
  check('11 refusals changed no stock (C1 10, D1 2, C2 4)', (await batchQty(BC.id)) === 10 && (await batchQty(BD.id)) === 2 && (await batchQty(BC2.id)) === 4)
  const pOk = await purchaseReturn(ACCOUNTANT, sup1.id, PI1.id, [{ purchaseInvoiceItemId: L1.id, quantity: 3, reason: 'QA RET damaged' }])
  const srRow = pOk.json?.data?.id ? await prisma.supplierReturn.findUnique({ where: { id: pOk.json.data.id }, include: { items: true } }) : null
  check('11e valid purchase return (ACCOUNTANT, 3 of line C) -> 201, linked to the invoice and line, credit 3 x 40 = 120',
    pOk.status === 201 && srRow?.purchaseInvoiceId === PI1.id && srRow.items[0].purchaseInvoiceItemId === L1.id && srRow.items[0].batchId === BC.id && Number(srRow.totalAmount) === 120,
    `${pOk.status} ${pOk.json?.error ?? ''}`)
  check('11f stock decremented exactly once (C1 10 -> 7)', (await batchQty(BC.id)) === 7, String(await batchQty(BC.id)))
  const pOver2 = await purchaseReturn(ADMIN, sup1.id, PI1.id, [{ purchaseInvoiceItemId: L1.id, quantity: 8 }])
  check('11g over-return after an earlier return (8 > 7 left) -> 400, stock unchanged', pOver2.status === 400 && (await batchQty(BC.id)) === 7, `${pOver2.status} ${pOver2.json?.error}`)
  const pe = await call('GET', `/api/returns/purchase/invoices?q=${encodeURIComponent(PI1.invoiceNumber)}`, ACCOUNTANT)
  const peS = await call('GET', `/api/returns/purchase/invoices?q=${encodeURIComponent(PI1.invoiceNumber)}`, S1)
  check('11h eligible purchase invoices: ACCOUNTANT finds the invoice, SALESMAN 403', pe.status === 200 && pe.json.data.length === 1 && peS.status === 403, `${pe.status} ${peS.status}`)

  await assertNoLedger('end')
  const jeAfter = await prisma.journalEntry.count()
  console.log(`  journal entries total: before ${jeBefore}, after ${jeAfter} (any difference would be real concurrent use; QA-referencing entries checked above)`)
}

async function cleanup() {
  if (!started) return
  const custs = (await prisma.retailer.findMany({ where: { OR: [{ name: { startsWith: PREFIX } }, { id: { in: ids.cust } }] }, select: { id: true } })).map((r) => r.id)
  const sups = (await prisma.supplier.findMany({ where: { OR: [{ name: { startsWith: PREFIX } }, { id: { in: ids.sups } }] }, select: { id: true } })).map((s) => s.id)
  const orders = (await prisma.order.findMany({ where: { OR: [{ retailerId: { in: custs } }, { id: { in: ids.orders } }, { orderNumber: { startsWith: TAG } }] }, select: { id: true } })).map((o) => o.id)
  const items = (await prisma.orderItem.findMany({ where: { orderId: { in: orders } }, select: { id: true } })).map((i) => i.id)
  const dels = (await prisma.delivery.findMany({ where: { orderId: { in: orders } }, select: { id: true } })).map((d) => d.id)
  const cols = (await prisma.deliveryCollection.findMany({ where: { OR: [{ orderId: { in: orders } }, { retailerId: { in: custs } }] }, select: { id: true } })).map((c) => c.id)
  const challans = (await prisma.deliveryChallan.findMany({ where: { orderId: { in: orders } }, select: { id: true } })).map((c) => c.id)
  const invs = (await prisma.invoice.findMany({ where: { OR: [{ orderId: { in: orders } }, { retailerId: { in: custs } }] }, select: { id: true } })).map((i) => i.id)
  const pays = (await prisma.payment.findMany({ where: { OR: [{ retailerId: { in: custs } }, { invoiceId: { in: invs } }] }, select: { id: true } })).map((p) => p.id)
  const srs = (await prisma.salesReturn.findMany({ where: { OR: [{ retailerId: { in: custs } }, { orderId: { in: orders } }] }, select: { id: true } })).map((s) => s.id)
  const sris = (await prisma.salesReturnItem.findMany({ where: { salesReturnId: { in: srs } }, select: { id: true } })).map((s) => s.id)
  const pis = (await prisma.purchaseInvoice.findMany({ where: { OR: [{ supplierId: { in: sups } }, { id: { in: ids.pis } }, { invoiceNumber: { startsWith: TAG } }] }, select: { id: true } })).map((p) => p.id)
  const piis = (await prisma.purchaseInvoiceItem.findMany({ where: { purchaseInvoiceId: { in: pis } }, select: { id: true } })).map((p) => p.id)
  const sret = (await prisma.supplierReturn.findMany({ where: { OR: [{ supplierId: { in: sups } }, { purchaseInvoiceId: { in: pis } }] }, select: { id: true } })).map((p) => p.id)
  const srets = (await prisma.supplierReturnItem.findMany({ where: { supplierReturnId: { in: sret } }, select: { id: true } })).map((p) => p.id)
  const spays = (await prisma.supplierPayment.findMany({ where: { OR: [{ supplierId: { in: sups } }, { purchaseInvoiceId: { in: pis } }] }, select: { id: true } })).map((p) => p.id)
  const meds = (await prisma.medicine.findMany({ where: { OR: [{ id: { in: ids.meds } }, { name: { startsWith: 'QA RET ' } }] }, select: { id: true } })).map((m) => m.id)
  const batches = (await prisma.medicineBatch.findMany({ where: { medicineId: { in: meds } }, select: { id: true } })).map((b) => b.id)
  const emps = (await prisma.employee.findMany({ where: { OR: [{ id: { in: ids.emps } }, { name: { startsWith: PREFIX } }] }, select: { id: true } })).map((e) => e.id)
  const notifs = (await prisma.notification.findMany({ where: { OR: [{ referenceId: { in: srs } }, { employeeId: { in: emps } }] }, select: { id: true } })).map((n) => n.id)
  const all = new Set([...custs, ...sups, ...orders, ...items, ...dels, ...cols, ...challans, ...invs, ...pays, ...srs, ...sris, ...pis, ...piis, ...sret, ...srets, ...spays, ...meds, ...batches, ...emps])

  // Everything below is scoped to these ids. A foreign row referencing a QA batch/medicine/employee would block a
  // delete (FK) and is reported, never removed.
  await prisma.notification.deleteMany({ where: { id: { in: notifs } } })
  await prisma.deliveryCollection.deleteMany({ where: { id: { in: cols } } })
  await prisma.payment.deleteMany({ where: { id: { in: pays } } })
  await prisma.salesReturn.deleteMany({ where: { id: { in: srs } } }) // items cascade
  await prisma.supplierReturn.deleteMany({ where: { id: { in: sret } } }) // items cascade
  await prisma.supplierPayment.deleteMany({ where: { id: { in: spays } } })
  await prisma.purchaseInvoice.deleteMany({ where: { id: { in: pis } } }) // items cascade
  await prisma.deliveryChallan.deleteMany({ where: { id: { in: challans } } })
  await prisma.delivery.deleteMany({ where: { id: { in: dels } } })
  await prisma.invoice.deleteMany({ where: { id: { in: invs } } })
  await prisma.order.deleteMany({ where: { id: { in: orders } } }) // items cascade
  await prisma.medicineBatch.deleteMany({ where: { id: { in: batches } } })
  await prisma.medicine.deleteMany({ where: { id: { in: meds } } })
  await prisma.supplier.deleteMany({ where: { id: { in: sups } } })
  await prisma.retailer.deleteMany({ where: { id: { in: custs } } })
  await prisma.employee.deleteMany({ where: { id: { in: emps } } })

  // Should never happen (assertNoLedger aborts): if a QA source was posted, re-sync it now that it is gone.
  const jes = await prisma.journalEntry.findMany({ where: { sourceId: { in: Array.from(all) } }, select: { sourceType: true, sourceId: true } })
  if (jes.length) {
    console.error('WARNING: journal entries referenced QA data; re-syncing their sources to remove them', jes)
    const { syncAllSafe } = await import('../../lib/accounting/sync')
    await syncAllSafe(jes.map((x) => [x.sourceType as any, x.sourceId]))
  }

  const ours = (x: { recordId: string | null; changes: unknown; actorId: string | null }) => {
    if (x.recordId && all.has(x.recordId)) return true
    if (x.actorId && (x.actorId.startsWith('qa-ret-') || all.has(x.actorId))) return true
    const text = JSON.stringify(x.changes ?? null)
    return text.includes('QA RET') || text.includes(TAG) || text.includes('qa-ret-') || Array.from(all).some((id) => text.includes(id))
  }
  const mineOf = async () => (await prisma.auditLog.findMany({ where: { createdAt: { gte: START } } })).filter(ours)
  const mine = await mineOf()
  const prev = process.env.AUDIT_ALLOW_PURGE
  process.env.AUDIT_ALLOW_PURGE = '1'
  try {
    if (mine.length) await prisma.auditLog.deleteMany({ where: { id: { in: mine.map((x) => x.id) } } })
  } finally {
    if (prev === undefined) delete process.env.AUDIT_ALLOW_PURGE
    else process.env.AUDIT_ALLOW_PURGE = prev
  }

  const counts: Record<string, number> = {
    retailer: await prisma.retailer.count({ where: { OR: [{ name: { startsWith: PREFIX } }, { id: { in: custs } }] } }),
    supplier: await prisma.supplier.count({ where: { OR: [{ name: { startsWith: PREFIX } }, { id: { in: sups } }] } }),
    order: await prisma.order.count({ where: { OR: [{ id: { in: orders } }, { orderNumber: { startsWith: TAG } }] } }),
    delivery: await prisma.delivery.count({ where: { id: { in: dels } } }),
    collection: await prisma.deliveryCollection.count({ where: { id: { in: cols } } }),
    challan: await prisma.deliveryChallan.count({ where: { id: { in: challans } } }),
    invoice: await prisma.invoice.count({ where: { id: { in: invs } } }),
    payment: await prisma.payment.count({ where: { id: { in: pays } } }),
    salesReturn: await prisma.salesReturn.count({ where: { id: { in: srs } } }),
    purchaseInvoice: await prisma.purchaseInvoice.count({ where: { OR: [{ id: { in: pis } }, { invoiceNumber: { startsWith: TAG } }] } }),
    supplierReturn: await prisma.supplierReturn.count({ where: { id: { in: sret } } }),
    medicine: await prisma.medicine.count({ where: { OR: [{ id: { in: meds } }, { name: { startsWith: 'QA RET ' } }] } }),
    batch: await prisma.medicineBatch.count({ where: { id: { in: batches } } }),
    employee: await prisma.employee.count({ where: { OR: [{ id: { in: emps } }, { name: { startsWith: PREFIX } }] } }),
    notification: await prisma.notification.count({ where: { OR: [{ id: { in: notifs } }, { referenceId: { in: srs } }] } }),
    journalEntry: await prisma.journalEntry.count({ where: { sourceId: { in: Array.from(all) } } }),
    auditLog: (await mineOf()).length,
  }
  const left = Object.values(counts).reduce((s, n) => s + n, 0)
  if (left) console.log('Leftovers by table:', counts)
  console.log(`Leftover QA rows: ${left}`)
  if (left !== 0) process.exitCode = 1
}

main()
  .catch((e) => { console.error(e); process.exitCode = 1 })
  .finally(async () => { try { await cleanup() } catch (e) { console.error('CLEANUP FAILED', e); process.exitCode = 1 } await prisma.$disconnect() })
