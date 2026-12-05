import { NextRequest, NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getUserFromRequest } from '@/lib/utils/auth'

export const dynamic = 'force-dynamic'

const ALLOWED_ROLES = ['ADMIN', 'MANAGER', 'SALESMAN']

// Delivered orders with an invoice that can be searched for a sales return
export async function GET(req: NextRequest) {
  const user = getUserFromRequest(req)
  if (!ALLOWED_ROLES.includes(user.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const q = (new URL(req.url).searchParams.get('q') ?? '').trim()
  const where: Prisma.OrderWhereInput = {
    status: 'DELIVERED',
    invoice: { is: { ...(q && { OR: [
      { invoiceNumber: { contains: q, mode: 'insensitive' } },
      { retailer: { name: { contains: q, mode: 'insensitive' } } },
    ] }) } },
  }

  const orders = await prisma.order.findMany({
    where,
    take: 20,
    orderBy: { orderDate: 'desc' },
    select: {
      id: true,
      retailer: { select: { name: true } },
      invoice: { select: { invoiceNumber: true, invoiceDate: true, totalAmount: true } },
      delivery: { select: { driverId: true } },
    },
  })

  const data = orders
    .filter((o) => o.invoice)
    .map((o) => ({
      orderId: o.id,
      invoiceNumber: o.invoice!.invoiceNumber,
      invoiceDate: o.invoice!.invoiceDate,
      retailerName: o.retailer.name,
      total: Number(o.invoice!.totalAmount),
      ownDelivery: o.delivery?.driverId === user.id,
    }))
  return NextResponse.json({ data })
}
