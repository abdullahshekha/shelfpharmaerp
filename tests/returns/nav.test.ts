import test from 'node:test'
import assert from 'node:assert/strict'
import { visibleHubs, visibleTabs, NAV_HUBS, landingFor } from '../../lib/nav'

const sales = NAV_HUBS.find((h) => h.key === 'sales')!
const salesTabs = (role: string) => visibleTabs(sales, role).map((t) => t.href)

test('Sales Returns tab: ADMIN/MANAGER/SALESMAN only', () => {
  for (const r of ['ADMIN', 'MANAGER', 'SALESMAN']) assert.ok(salesTabs(r).includes('/sales/returns'), r)
  for (const r of ['DRIVER', 'TEAM_LEAD', 'SALES_REP', 'ACCOUNTANT', 'WAREHOUSE']) {
    assert.ok(!salesTabs(r).includes('/sales/returns'), r)
  }
})

test('SALESMAN still lands on Deliveries; tab order keeps My Deliveries last', () => {
  assert.equal(landingFor('SALESMAN'), '/deliveries')
  assert.equal(visibleHubs('SALESMAN').find((h) => h.key === 'sales')!.target, '/deliveries')
  assert.deepEqual(salesTabs('SALESMAN'), ['/deliveries', '/sales/returns', '/my-deliveries'])
})
