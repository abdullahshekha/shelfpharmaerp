import { NextRequest, NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getUserFromRequest } from '@/lib/utils/auth'

export const dynamic = 'force-dynamic'

const ALLOWED_ROLES = ['ADMIN', 'MANAGER', 'ACCOUNTANT']

export async function GET(req: NextRequest) {
  const user = getUserFromRequest(req)
  if (!ALLOWED_ROLES.includes(user.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const sp = new URL(req.url).searchParams
  const q = (sp.get('q') ?? '').trim()
  const supplierId = sp.get('supplierId') ?? ''
  const where: Prisma.PurchaseInvoiceWhereInput = {
    ...(supplierId && { supplierId }),
    ...(q && { OR: [
      { invoiceNumber: { contains: q, mode: 'insensitive' } },
      { supplier: { name: { contains: q, mode: 'insensitive' } } },
    ] }),
  }
  const invoices = await prisma.purchaseInvoice.findMany({
    where,
    take: 20,
    orderBy: { invoiceDate: 'desc' },
    select: {
      id: true, invoiceNumber: true, invoiceDate: true, totalAmount: true,
      supplier: { select: { id: true, name: true } },
    },
  })
  return NextResponse.json({
    data: invoices.map((i) => ({
      id: i.id,
      invoiceNumber: i.invoiceNumber,
      invoiceDate: i.invoiceDate,
      supplierId: i.supplier.id,
      supplierName: i.supplier.name,
      total: Number(i.totalAmount),
    })),
  })
}
