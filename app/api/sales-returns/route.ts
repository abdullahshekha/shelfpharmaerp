import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { Prisma } from '@prisma/client'
import { getUserFromRequest } from '@/lib/utils/auth'
import { SALES_RETURN_CREATE_ROLES, createSalesReturn } from '@/lib/returns/sales-return-service'
import { returnErrorResponse } from '@/lib/returns/http'

export const dynamic = 'force-dynamic'

const ALLOWED_ROLES = SALES_RETURN_CREATE_ROLES // ADMIN, MANAGER, SALESMAN
const STATUSES = ['PENDING_APPROVAL', 'APPROVED', 'REJECTED']

// Cross-customer list of sales returns. A SALESMAN sees only the returns he requested.
export async function GET(req: NextRequest) {
  const user = getUserFromRequest(req)
  if (!ALLOWED_ROLES.includes(user.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const { searchParams } = new URL(req.url)
  const page = Math.max(1, parseInt(searchParams.get('page') ?? '1') || 1)
  const pageSize = Math.min(100, Math.max(1, parseInt(searchParams.get('pageSize') ?? '20') || 20))
  const retailerId = searchParams.get('retailerId') ?? ''
  const from = searchParams.get('from') ?? ''
  const to = searchParams.get('to') ?? ''
  const status = searchParams.get('status') ?? ''
  if (status && !STATUSES.includes(status)) return NextResponse.json({ error: 'Invalid status' }, { status: 400 })

  const where: Prisma.SalesReturnWhereInput = {
    ...(retailerId && { retailerId }),
    ...(status && { status }),
    ...(user.role === 'SALESMAN' && { requestedById: user.id || '__none__' }),
    ...((from || to) && {
      returnDate: {
        ...(from && { gte: new Date(from) }),
        ...(to && { lt: new Date(new Date(to).getTime() + 86400000) }),
      },
    }),
  }

  const [returns, total] = await Promise.all([
    prisma.salesReturn.findMany({
      where,
      include: {
        retailer: { select: { name: true, area: { select: { name: true } } } },
        items: { include: { medicine: { select: { name: true } }, batch: { select: { batchNumber: true } } } },
      },
      orderBy: { returnDate: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.salesReturn.count({ where }),
  ])

  // SalesReturn has no Order/Employee relations: attach invoice and requester/reviewer names with two lookups.
  const orderIds = Array.from(new Set(returns.map((r) => r.orderId).filter((x): x is string => !!x)))
  const employeeIds = Array.from(
    new Set(returns.flatMap((r) => [r.requestedById, r.reviewedById]).filter((x): x is string => !!x)),
  )
  const [orders, employees] = await Promise.all([
    orderIds.length
      ? prisma.order.findMany({
          where: { id: { in: orderIds } },
          select: { id: true, orderNumber: true, invoice: { select: { invoiceNumber: true, invoiceDate: true } } },
        })
      : Promise.resolve([]),
    employeeIds.length
      ? prisma.employee.findMany({ where: { id: { in: employeeIds } }, select: { id: true, name: true } })
      : Promise.resolve([]),
  ])
  const orderMap = new Map(orders.map((o) => [o.id, o]))
  const nameMap = new Map(employees.map((e) => [e.id, e.name]))

  const data = returns.map((r) => {
    const o = r.orderId ? orderMap.get(r.orderId) : undefined
    return {
      ...r,
      orderNumber: o?.orderNumber ?? null,
      invoiceNumber: o?.invoice?.invoiceNumber ?? null,
      invoiceDate: o?.invoice?.invoiceDate ?? null,
      requestedByName: r.requestedById ? nameMap.get(r.requestedById) ?? null : null,
      reviewedByName: r.reviewedById ? nameMap.get(r.reviewedById) ?? null : null,
    }
  })

  return NextResponse.json({
    data,
    meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
  })
}

// Invoice-linked return: body { orderId, items: [{ orderItemId, quantity, batchId?, restocked?, reason?, unitPrice? }],
// notes?, returnDate? }. Standalone returns (no orderId) are no longer accepted.
export async function POST(req: NextRequest) {
  const user = getUserFromRequest(req)
  if (!ALLOWED_ROLES.includes(user.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }
  if (!body || typeof body.orderId !== 'string' || !body.orderId) {
    return NextResponse.json({ error: 'Choose the invoice this return is against' }, { status: 400 })
  }

  try {
    const created = await createSalesReturn(
      {
        orderId: body.orderId,
        items: Array.isArray(body.items) ? (body.items as Parameters<typeof createSalesReturn>[0]['items']) : [],
        notes: typeof body.notes === 'string' ? body.notes : undefined,
        returnDate: typeof body.returnDate === 'string' ? body.returnDate : undefined,
      },
      { id: user.id, role: user.role, name: user.name },
    )
    return NextResponse.json({ data: created }, { status: 201 })
  } catch (e) {
    return returnErrorResponse(e)
  }
}
