'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { useListMemory } from '@/lib/ui/list-memory'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { formatPKR } from '@/lib/utils/format'
import { Search, Plus, AlertTriangle, Clock, ArrowUpDown, ArrowUp, ArrowDown, X } from 'lucide-react'
import Link from 'next/link'

interface Medicine {
  id: string
  code: string
  name: string
  category: string | null
  tradePrice: number | null
  manufacturer: { name: string }
  totalStock: number
  hasNearExpiry: boolean
  minStockLevel: number
}

function StockBadge({ total, min }: { total: number; min: number }) {
  if (total === 0) return <Badge variant="destructive">Out of Stock</Badge>
  if (total <= min) return <Badge className="bg-yellow-100 text-yellow-800 hover:bg-yellow-100">Low: {total}</Badge>
  return <Badge className="bg-green-100 text-green-800 hover:bg-green-100">{total}</Badge>
}

const CHUNK = 20
type SortState = { key: 'tp' | 'stock'; dir: 'asc' | 'desc' } | null
interface Remembered { search: string; category: string; lowStock: boolean; nearExpiry: boolean; sort: SortState; count: number }

export default function InventoryPage() {
  const router = useRouter()
  const [medicines, setMedicines] = useState<Medicine[]>([])
  const [total, setTotal] = useState(0)
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('')
  const [categories, setCategories] = useState<{ id: string; name: string }[]>([])
  const [lowStock, setLowStock] = useState(false)
  const [nearExpiry, setNearExpiry] = useState(false)
  const [sort, setSort] = useState<SortState>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const sentinel = useRef<HTMLDivElement>(null)
  const reqId = useRef(0)

  // How many rows to fetch on the first load: 20 normally, or everything that was on screen when the user left.
  const initialCount = useRef(CHUNK)
  const { ready } = useListMemory<Remembered>(
    'inventory',
    { search, category, lowStock, nearExpiry, sort, count: medicines.length },
    (s) => {
      setSearch(s.search); setCategory(s.category); setLowStock(s.lowStock); setNearExpiry(s.nearExpiry); setSort(s.sort)
      initialCount.current = Math.min(Math.max(CHUNK, Math.ceil((s.count || CHUNK) / CHUNK) * CHUNK), 600)
    },
    !loading,
  )

  // Deep links such as /inventory?lowStock=1 (dashboard cards) apply once, after any remembered filters are restored.
  const appliedQuery = useRef(false)
  useEffect(() => {
    if (!ready || appliedQuery.current) return
    appliedQuery.current = true
    const q = new URLSearchParams(window.location.search)
    if (q.get('lowStock') === '1' || q.get('nearExpiry') === '1') {
      setLowStock(q.get('lowStock') === '1'); setNearExpiry(q.get('nearExpiry') === '1')
      setSearch(''); setCategory(''); setSort(null)
    }
  }, [ready])

  const hasFilters = !!(search || category || lowStock || nearExpiry || sort)
  const hasMore = medicines.length < total

  const clearFilters = () => {
    setSearch(''); setCategory(''); setLowStock(false); setNearExpiry(false); setSort(null)
  }

  // Click cycles: ascending -> descending -> off
  const toggleSort = (key: 'tp' | 'stock') => {
    setSort((s) => (s?.key !== key ? { key, dir: 'asc' } : s.dir === 'asc' ? { key, dir: 'desc' } : null))
  }

  const SortIcon = ({ k }: { k: 'tp' | 'stock' }) =>
    sort?.key !== k ? <ArrowUpDown size={12} className="text-slate-400" />
      : sort.dir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />

  useEffect(() => {
    fetch('/api/categories').then(r => r.json()).then(j => setCategories(j.data ?? []))
  }, [])

  const query = useCallback((page: number, pageSize: number) => {
    const params = new URLSearchParams({
      page: String(page),
      pageSize: String(pageSize),
      search,
      category,
      lowStock: String(lowStock),
      nearExpiry: String(nearExpiry),
    })
    if (sort) params.set('sort', `${sort.key}_${sort.dir}`)
    return fetch(`/api/inventory?${params}`).then(r => r.json())
  }, [search, category, lowStock, nearExpiry, sort])

  // Filters changed (or first load): start again from the top. Debounced so typing in search does not fire per key.
  useEffect(() => {
    if (!ready) return
    const id = ++reqId.current
    setLoading(true)
    const size = initialCount.current
    initialCount.current = CHUNK // a restore only applies to the first load
    const t = setTimeout(async () => {
      const json = await query(1, size)
      if (id !== reqId.current) return
      setMedicines(json.data ?? [])
      setTotal(json.meta?.total ?? 0)
      setLoading(false)
    }, 250)
    return () => clearTimeout(t)
  }, [ready, query])

  const loadMore = useCallback(async () => {
    if (loading || loadingMore || medicines.length >= total) return
    const id = reqId.current
    setLoadingMore(true)
    const json = await query(Math.floor(medicines.length / CHUNK) + 1, CHUNK)
    if (id === reqId.current) {
      setMedicines(prev => {
        const seen = new Set(prev.map(m => m.id))
        return [...prev, ...(json.data ?? []).filter((m: Medicine) => !seen.has(m.id))]
      })
    }
    setLoadingMore(false)
  }, [loading, loadingMore, medicines.length, total, query])

  useEffect(() => {
    const el = sentinel.current
    if (!el || loading) return
    const io = new IntersectionObserver((entries) => { if (entries[0].isIntersecting) loadMore() }, { rootMargin: '400px' })
    io.observe(el)
    return () => io.disconnect()
  }, [loading, loadMore])

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Inventory</h1>
          <p className="text-slate-500 text-sm">{total} medicines</p>
        </div>
        <Link href="/inventory/add">
          <Button size="sm" className="gap-2">
            <Plus size={16} /> Item Creation
          </Button>
        </Link>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <Input
            placeholder="Search by name, generic name, code, manufacturer..."
            className="pl-9"
            value={search}
            onChange={(e) => { setSearch(e.target.value) }}
          />
        </div>

        <Select
          items={[{ value: 'all', label: 'All Categories' }, ...categories.map(c => ({ value: c.name, label: c.name }))]}
          value={category || 'all'}
          onValueChange={(v) => { setCategory(v === 'all' ? '' : (v ?? '')) }}
        >
          <SelectTrigger className="w-40">
            <SelectValue placeholder="Category" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Categories</SelectItem>
            {categories.map((c) => <SelectItem key={c.id} value={c.name}>{c.name}</SelectItem>)}
          </SelectContent>
        </Select>

        <Button
          variant={lowStock ? 'default' : 'outline'}
          size="sm"
          className="gap-1"
          onClick={() => { setLowStock(!lowStock) }}
        >
          <AlertTriangle size={14} /> Low Stock
        </Button>

        <Button
          variant={nearExpiry ? 'default' : 'outline'}
          size="sm"
          className="gap-1"
          onClick={() => { setNearExpiry(!nearExpiry) }}
        >
          <Clock size={14} /> Near Expiry
        </Button>

        {hasFilters && (
          <Button variant="ghost" size="sm" className="gap-1 text-slate-500" onClick={clearFilters}>
            <X size={14} /> Clear all filters
          </Button>
        )}
      </div>

      {/* Table */}
      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-slate-50 text-slate-600">
                  <th className="text-left px-4 py-3 font-medium">Code</th>
                  <th className="text-left px-4 py-3 font-medium">Medicine</th>
                  <th className="text-left px-4 py-3 font-medium hidden md:table-cell">Manufacturer</th>
                  <th className="text-left px-4 py-3 font-medium hidden sm:table-cell">Category</th>
                  <th className="text-right px-4 py-3 font-medium">
                    <button className="inline-flex items-center gap-1 hover:text-slate-900" onClick={() => toggleSort('tp')}>
                      T.P. <SortIcon k="tp" />
                    </button>
                  </th>
                  <th className="text-center px-4 py-3 font-medium">
                    <button className="inline-flex items-center gap-1 hover:text-slate-900" onClick={() => toggleSort('stock')}>
                      Stock <SortIcon k="stock" />
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  Array.from({ length: 8 }).map((_, i) => (
                    <tr key={i} className="border-b animate-pulse">
                      <td colSpan={6} className="px-4 py-3">
                        <div className="h-4 bg-slate-100 rounded" />
                      </td>
                    </tr>
                  ))
                ) : medicines.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="text-center py-12 text-slate-400">
                      No medicines found
                    </td>
                  </tr>
                ) : (
                  medicines.map((m) => (
                    <tr data-nav-row
                      key={m.id}
                      className="border-b hover:bg-slate-50 transition-colors cursor-pointer"
                      onClick={() => router.push(`/inventory/${m.id}`)}
                    >
                      <td className="px-4 py-3 font-mono text-xs text-slate-500">{m.code}</td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">{m.name}</div>
                        {m.hasNearExpiry && (
                          <span className="text-xs text-orange-600 flex items-center gap-1 mt-0.5">
                            <Clock size={10} /> Near expiry
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-slate-600 hidden md:table-cell text-xs">{m.manufacturer.name}</td>
                      <td className="px-4 py-3 hidden sm:table-cell">
                        {m.category && (
                          <Badge variant="outline" className="text-xs">{m.category}</Badge>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-medium">{m.tradePrice != null ? formatPKR(m.tradePrice) : '—'}</td>
                      <td className="px-4 py-3 text-center">
                        <StockBadge total={m.totalStock} min={m.minStockLevel} />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Infinite scroll: the next 20 load as this marker nears the viewport */}
      <div ref={sentinel} className="h-8 flex items-center justify-center text-sm text-slate-400">
        {loadingMore ? 'Loading more...' : !loading && medicines.length > 0 && !hasMore ? `All ${total} medicines shown` : ''}
      </div>
    </div>
  )
}
