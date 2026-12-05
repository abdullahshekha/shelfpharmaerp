import { NextRequest, NextResponse } from 'next/server'
import { getUserFromRequest } from '@/lib/utils/auth'
import { SALES_RETURN_REVIEW_ROLES, reviewSalesReturn } from '@/lib/returns/sales-return-service'
import { returnErrorResponse } from '@/lib/returns/http'

export const dynamic = 'force-dynamic'

// Approve or reject a PENDING_APPROVAL sales return. Body { action: 'approve' | 'reject', note? }. ADMIN/MANAGER only.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = getUserFromRequest(req)
  if (!SALES_RETURN_REVIEW_ROLES.includes(user.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const { id } = await params

  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }
  const action = body?.action
  if (action !== 'approve' && action !== 'reject') {
    return NextResponse.json({ error: "action must be 'approve' or 'reject'" }, { status: 400 })
  }

  try {
    const out = await reviewSalesReturn(id, action, typeof body.note === 'string' ? body.note : undefined, {
      id: user.id,
      role: user.role,
      name: user.name,
    })
    return NextResponse.json({ data: out })
  } catch (e) {
    return returnErrorResponse(e)
  }
}
