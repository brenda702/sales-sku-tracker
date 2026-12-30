'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from './supabase'

export const PLATFORMS = [
  { id: 1, key: 'shopee', name: 'Shopee', kind: 'shopee' }, { id: 2, key: 'lazada', name: 'Lazada', kind: 'lazada' }, { id: 3, key: 'tiktok', name: 'TikTok Shop', kind: 'tiktok' },
  { id: 4, key: 'kala', name: 'Kala Health Shopify', kind: 'shopify' }, { id: 5, key: 'singapaw', name: 'Singapaw Shopify', kind: 'shopify' }] as const
export const pcolor = (id: number) => `var(--p${id})`
export const pname = (id: number) => PLATFORMS.find(p => p.id === id)?.name ?? ''
export type Metric = 'units' | 'orders' | 'revenue'
export const METRICS: { value: Metric; label: string }[] = [{ value: 'units', label: 'Units sold' }, { value: 'orders', label: 'Total orders' }, { value: 'revenue', label: 'Sales revenue' }]
export type Day = { date: string; platform: number; units: number; base_units: number; revenue: number; orders: number | null; source: 'orders' | 'import' | 'manual' | 'demo' }
export type SkuRow = { key: string; platform: number; date: string | null; product_id: string | null; sku: string; name: string; units: number; base_units: number; revenue: number; orders: number | null }
export type Product = { id: string; master_sku: string; name: string; image_url: string | null; brand_id: string | null; category_id: string | null; variation: string | null; pack_size: string | null; barcode: string | null; status: 'active' | 'draft' | 'discontinued'; is_bundle: boolean; is_demo: boolean }
export type Named = { id: string; name: string }
export type Mapped = { id: string; platform_id: number; platform_sku: string; platform_product_name: string | null; product_id: string; units_per_sale: number }
export type Filters = { platforms: number[]; brands: string[]; categories: string[]; products: string[] }

/* dates are YYYY-MM-DD strings on the Singapore calendar */
export const today = () => new Date(Date.now() + 288e5).toISOString().slice(0, 10)
export const addDays = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10)
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5)
export const monthStart = (d: string) => d.slice(0, 7) + '-01'
export const addMonths = (d: string, n: number) => { const [y, m] = d.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10) }
export const monthEnd = (d: string) => addDays(addMonths(d, 1), -1)
export const eachDay = (a: string, b: string) => Array.from({ length: Math.max(0, daysBetween(a, b) + 1) }, (_, i) => addDays(a, i))
const f = (o: Intl.DateTimeFormatOptions) => { const x = new Intl.DateTimeFormat('en-SG', { ...o, timeZone: 'UTC' }); return (d: string) => x.format(new Date(d + 'T00:00:00Z')) }
export const fmtDay = f({ day: 'numeric', month: 'short' }), fmtFull = f({ weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }), fmtDate = f({ day: 'numeric', month: 'short', year: 'numeric' }), fmtMonth = f({ month: 'short', year: 'numeric' }), fmtMonthLong = f({ month: 'long', year: 'numeric' }), fmtWeekday = f({ weekday: 'short' })
export const fmtTime = (t: string | null | undefined) => t ? new Intl.DateTimeFormat('en-SG', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Singapore' }).format(new Date(t)) : 'Never'
/* numbers */
const n0 = new Intl.NumberFormat('en-SG'), n2 = new Intl.NumberFormat('en-SG', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), nc = new Intl.NumberFormat('en-SG', { notation: 'compact', maximumFractionDigits: 1 })
export const int = (n: number | null | undefined) => n == null ? '–' : n0.format(Math.round(n))
export const sgd = (n: number | null | undefined) => n == null || !Number.isFinite(n) ? '–' : `${n < 0 ? '−' : ''}S$${n2.format(Math.abs(n))}`
export const sgd0 = (n: number | null | undefined) => n == null ? '–' : `S$${n0.format(Math.round(n))}`
export const short = (n: number, m: Metric) => (m === 'revenue' ? 'S$' : '') + nc.format(n)
export const show = (n: number | null | undefined, m: Metric) => m === 'revenue' ? sgd(n) : int(n)
export const growth = (now: number | null, before: number | null) => now == null || before == null || before === 0 ? null : (now / before - 1) * 100
export const pct = (n: number | null | undefined, sign = true) => n == null || !Number.isFinite(n) ? '–' : `${n < 0 ? '−' : sign && n > 0 ? '+' : ''}${Math.abs(n).toFixed(1)}%`
export const sum = <T,>(a: T[], g: (x: T) => number) => a.reduce((s, x) => s + g(x), 0)
export type Totals = { units: number; base_units: number; revenue: number; orders: number | null; days: number; partialOrders: boolean }
// Orders are only a total when every day in it reported them
export function totals(rows: Day[]): Totals {
  const known = rows.filter(r => r.orders != null)
  return { units: sum(rows, r => r.units), base_units: sum(rows, r => r.base_units), revenue: sum(rows, r => r.revenue), orders: rows.length && !known.length ? null : sum(known, r => r.orders!), days: new Set(rows.map(r => r.date)).size, partialOrders: known.length > 0 && known.length < rows.length }
}
// Average order value uses only the days whose order count is known
export const aov = (rows: Day[]) => { const k = rows.filter(r => r.orders != null), o = sum(k, r => r.orders!); return o ? sum(k, r => r.revenue) / o : null }
export const by = <T,>(a: T[], k: (x: T) => string | number) => { const m = new Map<string, T[]>(); for (const x of a) { const s = String(k(x)); (m.get(s) ?? m.set(s, []).get(s)!).push(x) } return m }

export async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(name, args); if (error) throw new Error(friendly(error.message)); return data as T
}
export function ok<T>(r: { data: T; error: { message: string } | null }) { if (r.error) throw new Error(friendly(r.error.message)); return r.data as NonNullable<T> }
export const friendly = (m: string) => /row-level security|permission denied/.test(m) ? 'Your role does not allow this. Ask an Admin for Editor access.' : /products_master_sku_key/.test(m) ? 'This master SKU is already in use.' : /platform_sku_mappings_platform_id/.test(m) ? 'This platform SKU is already linked to a product.' : /bundle_components_component_id_fkey/.test(m) ? 'This product is part of a bundle. Remove it from the bundle first.' : /duplicate key/.test(m) ? 'This already exists.' : /Failed to fetch|NetworkError/.test(m) ? 'Could not reach the database. Check your connection and try again.' : m
const nn = <T,>(a?: T[]) => a?.length ? a : null
const args = (from: string, to: string, x?: Partial<Filters>) => ({ p_from: from, p_to: to, p_platforms: nn(x?.platforms), p_brands: nn(x?.brands), p_categories: nn(x?.categories), p_products: nn(x?.products) })
export const getDays = (from: string, to: string, x?: Partial<Filters>) => rpc<Day[]>('daily_sales', args(from, to, x))
export const getSkus = (from: string, to: string, x?: Partial<Filters>, byDay = false) => rpc<{ rows: SkuRow[]; via_bundles: { product_id: string; platform: number; units: number }[] }>('sku_sales', { ...args(from, to, x), p_by_day: byDay })
// The API returns at most 1,000 rows at a time
export async function all<T>(table: string, select = '*', order = 'id'): Promise<T[]> {
  const out: T[] = []; for (let i = 0; ; i += 1000) { const r = ok(await supabase.from(table).select(select).order(order).range(i, i + 999)) as T[]; out.push(...r); if (r.length < 1000) return out }
}
export async function server<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('tracker-api', { body })
  if (error) { let m = error.message; try { m = (await (error as { context?: Response }).context!.json()).error ?? m } catch { /* keep the general message */ } throw new Error(friendly(m)) }
  return data as T
}
let version = 0; const subs = new Set<() => void>()
export const changed = () => { version++; subs.forEach(s => s()) }
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [s, set] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true }), [v, setV] = useState(0), run = useRef(0)
  useEffect(() => { const h = () => setV(version); subs.add(h); return () => { subs.delete(h) } }, [])
  const load = useCallback(() => { const id = ++run.current; set(x => ({ ...x, loading: true, error: undefined })); fn().then(data => { if (id === run.current) set({ data, loading: false }) }, e => { if (id === run.current) set({ error: friendly((e as Error).message), loading: false }) }) }, deps) // eslint-disable-line
  useEffect(load, [load, v])
  return { ...s, reload: load }
}
