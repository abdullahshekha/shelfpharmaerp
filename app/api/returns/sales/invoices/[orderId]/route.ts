import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getUserFromRequest } from '@/lib/utils/auth'
import { returnableQty } from '@/lib/returns/rules'
import { salesReturnedByLine } from '@/lib/returns/sales-lines'

export const dynamic = 'force-dynamic'

const ALLOWED_ROLES = ['ADMIN', 'MANAGER', 'SALESMAN']
const round2 = (n: number) => Math.round(n * 100) / 100

export async function GET(req: NextRequest, { params }: { params: Promise<{ orderId: string }> }) {
  const user = getUserFromRequest(req)
  if (!ALLOWED_ROLES.includes(user.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const { orderId } = await params

  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: {
      retailer: { select: { id: true, name: true } },
      invoice: { select: { invoiceNumber: true, invoiceDate: true, totalAmount: true } },
      delivery: { select: { driverId: true } },
      items: { include: { medicine: { select: { name: true } } } },
    },
  })
  if (!order || !order.invoice) return NextResponse.json({ error: 'Invoice not found' }, { status: 404 })
  if (order.status !== 'DELIVERED') {
    return NextResponse.json(
      { error: 'Only delivered invoices can be returned here; use the delivery outcome for undelivered goods' },
      { status: 409 },
    )
  }

  const returnItems = await prisma.salesReturnItem.findMany({
    where: { salesReturn: { orderId } },
    select: { orderItemId: true, medicineId: true, quantity: true, salesReturn: { select: { status: true } } },
  })
  const returned = salesReturnedByLine(
    order.items.map((i) => ({ id: i.id, medicineId: i.medicineId })),
    returnItems.map((r) => ({
      orderItemId: r.orderItemId,
      medicineId: r.medicineId,
      quantity: r.quantity,
      status: r.salesReturn.status,
    })),
  )

  const lines = order.items.map((i) => ({
    orderItemId: i.id,
    medicineId: i.medicineId,
    medicineName: i.medicine.name,
    invoicedQty: i.quantity,
    returnableQty: returnableQty(i.quantity, [returned.get(i.id) ?? 0]),
    netUnitPrice: round2(Number(i.unitPrice) * (1 - Number(i.offerPercent) / 100)),
  }))

  return NextResponse.json({
    data: {
      orderId: order.id,
      invoiceNumber: order.invoice.invoiceNumber,
      invoiceDate: order.invoice.invoiceDate,
      retailerId: order.retailer.id,
      retailerName: order.retailer.name,
      total: Number(order.invoice.totalAmount),
      ownDelivery: order.delivery?.driverId === user.id,
      lines,
    },
  })
}
