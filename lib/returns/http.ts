import { NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { AccountingError } from '@/lib/accounting/core'
import { ReturnError } from './sales-return-service'

/** Maps a sales-return service error to its HTTP response (ReturnError/AccountingError carry their own status). */
export function returnErrorResponse(e: unknown): NextResponse {
  if (e instanceof ReturnError || e instanceof AccountingError) {
    return NextResponse.json({ error: e.message }, { status: e.status })
  }
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2028') {
    return NextResponse.json({ error: 'The server is busy, please retry' }, { status: 503 })
  }
  console.error('sales return failed', e)
  return NextResponse.json({ error: 'Failed to save the sales return' }, { status: 500 })
}
