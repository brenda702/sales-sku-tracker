'use client'
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'
import { addDays, addMonths, all, daysBetween, fmtDate, monthEnd, monthStart, rpc, today, useLoad, type Filters, type Mapped, type Named, type Product } from '@/lib/data'

export type Profile = { id: string; email: string; full_name: string | null; role: 'admin' | 'editor' | 'viewer'; is_active: boolean }
export type Status = { demo: boolean; platforms: { platform: number; last_order: string | null; last_date: string | null; superseded_days: number }[] }
export type Preset = 'today' | 'yesterday' | '7d' | '30d' | 'month' | 'last_month' | 'year' | 'custom'
export const PRESETS: { value: Preset; label: string }[] = [{ value: 'today', label: 'Today' }, { value: 'yesterday', label: 'Yesterday' }, { value: '7d', label: 'Last 7 days' }, { value: '30d', label: 'Last 30 days' }, { value: 'month', label: 'This month' }, { value: 'last_month', label: 'Last month' }, { value: 'year', label: 'This year' }, { value: 'custom', label: 'Custom dates' }]
export function presetRange(p: Preset, custom: { from: string; to: string }) {
  const t = today()
  return p === 'today' ? { from: t, to: t } : p === 'yesterday' ? { from: addDays(t, -1), to: addDays(t, -1) } : p === '7d' ? { from: addDays(t, -6), to: t } : p === '30d' ? { from: addDays(t, -29), to: t } : p === 'month' ? { from: monthStart(t), to: t } : p === 'last_month' ? { from: addMonths(t, -1), to: monthEnd(addMonths(t, -1)) } : p === 'year' ? { from: t.slice(0, 4) + '-01-01', to: t } : custom
}
// The equivalent earlier period: same days of the month before, same dates last year, or the same number of days just before
export function previous(p: Preset, r: { from: string; to: string }) {
  if (p === 'last_month') return { from: addMonths(r.from, -1), to: monthEnd(addMonths(r.from, -1)) }
  if (p === 'month') { const from = addMonths(r.from, -1), end = monthEnd(from), to = addDays(from, daysBetween(r.from, r.to)); return { from, to: to > end ? end : to } }
  if (p === 'year') { const y = (d: string) => { const x = `${+d.slice(0, 4) - 1}${d.slice(4)}`; return x.endsWith('02-29') ? x.slice(0, 8) + '28' : x }; return { from: y(r.from), to: y(r.to) } }
  const n = daysBetween(r.from, r.to) + 1; return { from: addDays(r.from, -n), to: addDays(r.from, -1) }
}
type State = { preset: Preset; custom: { from: string; to: string } } & Filters
type Value = { profile: Profile; canEdit: boolean; isAdmin: boolean; status?: Status; products: Product[]; brands: Named[]; categories: Named[]; mappings: Mapped[]; loading: boolean; product: (id: string | null) => Product | undefined; f: State; setF: (x: Partial<State>) => void; range: { from: string; to: string }; prev: { from: string; to: string }; rangeLabel: string; dark: boolean; setDark: (d: boolean) => void; settings: Record<string, any>; saveSettings: (s: Record<string, any>) => void; signOut: () => void }
const C = createContext<Value>(null as unknown as Value)
export const useApp = () => useContext(C)

export function useSession() {
  const [s, set] = useState<Session | null | undefined>(undefined)
  useEffect(() => { supabase.auth.getSession().then(({ data }) => set(data.session)); const { data } = supabase.auth.onAuthStateChange((_, x) => set(x)); return () => data.subscription.unsubscribe() }, [])
  return s
}
export function AppProvider({ profile, initial, children }: { profile: Profile; initial: Record<string, any>; children: ReactNode }) {
  const [f, set] = useState<State>(() => { const d: State = { preset: '30d', custom: { from: addDays(today(), -29), to: today() }, platforms: [], brands: [], categories: [], products: [] }; try { return { ...d, ...JSON.parse(sessionStorage.getItem('filters') ?? '{}') } } catch { return d } })
  const [settings, setSettings] = useState(initial), dark = settings.theme === 'dark'
  const cat = useLoad(async () => { const [products, brands, categories, mappings] = await Promise.all([all<Product>('products', '*', 'master_sku'), all<Named>('brands', 'id,name', 'name'), all<Named>('categories', 'id,name', 'name'), all<Mapped>('platform_sku_mappings', '*', 'platform_sku')]); return { products, brands, categories, mappings } }, [])
  const status = useLoad(() => rpc<Status>('data_status'), [])
  useEffect(() => { document.documentElement.classList.toggle('dark', dark) }, [dark])
  const v = useMemo<Value>(() => {
    const range = presetRange(f.preset, f.custom), idx = new Map(cat.data?.products.map(p => [p.id, p]))
    const saveSettings = (s: Record<string, any>) => { const n = { ...settings, ...s }; setSettings(n); void supabase.from('user_settings').upsert({ user_id: profile.id, settings: n }).then(() => {}) }
    return { profile, canEdit: profile.role !== 'viewer', isAdmin: profile.role === 'admin', status: status.data, products: cat.data?.products ?? [], brands: cat.data?.brands ?? [], categories: cat.data?.categories ?? [], mappings: cat.data?.mappings ?? [], loading: cat.loading,
      product: id => id ? idx.get(id) : undefined, f, setF: x => set(o => { const n = { ...o, ...x }; try { sessionStorage.setItem('filters', JSON.stringify(n)) } catch { /* private window */ } return n }),
      range, prev: previous(f.preset, range), rangeLabel: range.from === range.to ? fmtDate(range.from) : `${fmtDate(range.from)} to ${fmtDate(range.to)}`, dark, setDark: d => saveSettings({ theme: d ? 'dark' : 'light' }), settings, saveSettings, signOut: () => { void supabase.auth.signOut() } }
  }, [f, cat.data, cat.loading, status.data, profile, settings, dark])
  return <C.Provider value={v}>{children}</C.Provider>
}
