import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getUserFromRequest } from '@/lib/utils/auth'
import { purchaseReturnedByLine } from '@/lib/returns/purchase-lines'

export const dynamic = 'force-dynamic'

const ALLOWED_ROLES = ['ADMIN', 'MANAGER', 'ACCOUNTANT']

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = getUserFromRequest(req)
  if (!ALLOWED_ROLES.includes(user.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const { id } = await params

  const invoice = await prisma.purchaseInvoice.findUnique({
    where: { id },
    include: {
      supplier: { select: { id: true, name: true } },
      items: { include: { medicine: { select: { name: true } }, batch: true } },
    },
  })
  if (!invoice) return NextResponse.json({ error: 'Invoice not found' }, { status: 404 })

  const returnItems = await prisma.supplierReturnItem.findMany({
    where: { purchaseInvoiceItemId: { in: invoice.items.map((i) => i.id) } },
    select: { purchaseInvoiceItemId: true, quantity: true },
  })
  const returned = purchaseReturnedByLine(returnItems)

  // Rows predating PurchaseInvoiceItem.batchId: best-effort match on (medicine, batch number, expiry)
  const legacy = invoice.items.filter((i) => !i.batch)
  const legacyBatches = legacy.length
    ? await prisma.medicineBatch.findMany({
        where: { OR: legacy.map((i) => ({ medicineId: i.medicineId, batchNumber: i.batchNumber, expiryDate: i.expiryDate })) },
      })
    : []

  const lines = invoice.items.map((i) => {
    const batch =
      i.batch ??
      legacyBatches.find(
        (b) => b.medicineId === i.medicineId && b.batchNumber === i.batchNumber && b.expiryDate.getTime() === i.expiryDate.getTime(),
      ) ??
      null
    const invoicedQty = i.quantity + i.bonusQuantity
    const base = {
      purchaseInvoiceItemId: i.id,
      medicineId: i.medicineId,
      medicineName: i.medicine.name,
      batchId: batch?.id ?? null,
      batchNumber: i.batchNumber,
      invoicedQty,
      purchasePrice: Number(i.purchasePrice),
    }
    if (!batch) return { ...base, returnableQty: 0, blockedReason: 'Stock batch not found' }
    const remaining = Math.max(0, invoicedQty - (returned.get(i.id) ?? 0))
    return { ...base, returnableQty: Math.min(remaining, batch.currentQty) }
  })

  return NextResponse.json({
    data: {
      id: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      invoiceDate: invoice.invoiceDate,
      supplierId: invoice.supplier.id,
      supplierName: invoice.supplier.name,
      total: Number(invoice.totalAmount),
      lines,
    },
  })
}
