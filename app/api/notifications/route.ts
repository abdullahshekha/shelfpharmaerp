import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getUserFromRequest } from '@/lib/utils/auth'
import { badgeCount } from '@/lib/returns/notification-count'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const { id, role } = getUserFromRequest(req)
  if (!id || id === 'env-admin') {
    // env-admin: count pending approvals as notifications
    if (role === 'ADMIN') {
      const [count, returns] = await Promise.all([
        prisma.deleteApproval.count({ where: { status: 'PENDING' } }),
        prisma.salesReturn.count({ where: { status: 'PENDING_APPROVAL' } }),
      ])
      return NextResponse.json({ data: [], unreadCount: badgeCount('ADMIN', { ownUnread: 0, deleteApprovalsPending: count, salesReturnsPending: returns }) })
    }
    return NextResponse.json({ data: [], unreadCount: 0 })
  }

  const { searchParams } = new URL(req.url)
  const unreadOnly = searchParams.get('unread') === 'true'

  const notifications = await prisma.notification.findMany({
    where: { employeeId: id, ...(unreadOnly && { read: false }) },
    orderBy: { createdAt: 'desc' },
    take: 20,
  })

  const unreadCount = await prisma.notification.count({ where: { employeeId: id, read: false } })

  // Also add pending approvals: delete requests (ADMIN only) and sales returns (ADMIN + MANAGER)
  const deleteApprovalsPending = role === 'ADMIN' ? await prisma.deleteApproval.count({ where: { status: 'PENDING' } }) : 0
  const salesReturnsPending =
    role === 'ADMIN' || role === 'MANAGER' ? await prisma.salesReturn.count({ where: { status: 'PENDING_APPROVAL' } }) : 0

  return NextResponse.json({
    data: notifications,
    unreadCount: badgeCount(role, { ownUnread: unreadCount, deleteApprovalsPending, salesReturnsPending }),
  })
}

export async function PATCH(req: NextRequest) {
  const { id } = getUserFromRequest(req)
  if (!id || id === 'env-admin') return NextResponse.json({ success: true })

  const { notificationId } = await req.json()
  if (notificationId) {
    await prisma.notification.update({ where: { id: notificationId }, data: { read: true } })
  } else {
    await prisma.notification.updateMany({ where: { employeeId: id }, data: { read: true } })
  }
  return NextResponse.json({ success: true })
}
