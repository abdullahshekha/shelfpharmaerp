// One-off: put every existing bank account (subType BANK, codes 1011-1099) inside the 1010 Bank category.
// Idempotent; touches only parentId. Dry run by default, --apply to write.
import 'dotenv/config'
import { prisma } from '../lib/prisma'
async function main() {
  const apply = process.argv.includes('--apply')
  const group = await prisma.account.findUnique({ where: { systemKey: 'BANK' }, select: { id: true, code: true, name: true } })
  if (!group) throw new Error('System Bank account (1010) not found')
  const banks = await prisma.account.findMany({
    where: { type: 'ASSET', subType: 'BANK', id: { not: group.id }, parentId: null, code: { gte: '1011', lte: '1099' } },
    select: { id: true, code: true, name: true }, orderBy: { code: 'asc' },
  })
  console.log(`${apply ? 'APPLY' : 'DRY RUN'}: ${banks.length} bank accounts -> ${group.code} ${group.name}`)
  banks.forEach((b) => console.log(`  ${b.code} ${b.name}`))
  if (apply && banks.length) {
    const r = await prisma.account.updateMany({ where: { id: { in: banks.map((b) => b.id) } }, data: { parentId: group.id } })
    console.log(`updated ${r.count}`)
  }
}
main().catch((e) => { console.error(e); process.exit(1) }).finally(() => prisma.$disconnect())
