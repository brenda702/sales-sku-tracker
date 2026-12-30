'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { BarChart3, Boxes, CalendarDays, CalendarRange, FileText, FlaskConical, LayoutDashboard, LogOut, Menu, Moon, PanelLeft, Settings, Store, Sun, Upload, X } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { AppProvider, PRESETS, useApp, useSession, type Preset, type Profile } from './app-context'
import { Button, Card, Input, Pick, Problem, Select, Skeleton, UIProvider, cn } from './ui'
import { Login } from './login'
import { PLATFORMS, ok, today, useLoad } from '@/lib/data'
import { supabase } from '@/lib/supabase'

const NAV = [['/overview', 'Overview Dashboard', LayoutDashboard], ['/daily', 'Daily Sales', CalendarDays], ['/monthly', 'Monthly Sales', CalendarRange], ['/skus', 'SKU Performance', BarChart3], ['/platforms', 'Platform Performance', Store], ['/products', 'Product Management', Boxes], ['/import', 'Data Import', Upload], ['/reports', 'Reports', FileText], ['/settings', 'Settings', Settings]] as const

export function Shell({ children }: { children: ReactNode }) { return <UIProvider><Gate>{children}</Gate></UIProvider> }
function Gate({ children }: { children: ReactNode }) {
  const s = useSession(), id = s?.user.id
  const me = useLoad(async () => { if (!id) return null; const [p, u] = await Promise.all([supabase.from('profiles').select('*').eq('id', id).maybeSingle(), supabase.from('user_settings').select('settings').eq('user_id', id).maybeSingle()]); return { profile: ok(p) as Profile, settings: (u.data?.settings ?? {}) as Record<string, any> } }, [id])
  if (s === null) return <Login />
  if (me.error) return <main className="mx-auto max-w-lg p-8"><Problem message={me.error} retry={me.reload} /></main>
  if (!s || !me.data || me.data.profile?.id !== id) return <main className="mx-auto max-w-6xl space-y-4 p-8" aria-busy><Skeleton className="h-10 w-56" /><Skeleton className="h-32" /><Skeleton className="h-80" /></main>
  if (!me.data.profile.is_active) return <main className="mx-auto max-w-md p-8"><Card className="p-6"><h1 className="text-lg font-semibold">Your account has no access yet</h1><p className="mt-2 text-sm text-muted">You are signed in as {me.data.profile.email}. Ask an Admin to turn on access for this email under Settings, People.</p><div className="mt-5 flex gap-2"><Button v="primary" onClick={me.reload}>Check again</Button><Button onClick={() => supabase.auth.signOut()}>Sign out</Button></div></Card></main>
  return <AppProvider key={id} profile={me.data.profile} initial={me.data.settings}><Frame>{children}</Frame></AppProvider>
}
function Frame({ children }: { children: ReactNode }) {
  const path = usePathname(), a = useApp(), [open, setOpen] = useState(false), slim = !!a.settings.slim
  useEffect(() => setOpen(false), [path])
  const nav = (slim: boolean) => <nav aria-label="Main" className="flex-1 space-y-0.5 overflow-y-auto p-2.5">{NAV.map(([href, label, Icon]) => { const on = path.startsWith(href); return <Link key={href} href={href} title={slim ? label : undefined} aria-current={on ? 'page' : undefined} className={cn('flex h-9 items-center gap-3 rounded-lg px-2.5 text-[13.5px] font-medium text-muted hover:bg-wash hover:text-ink', on && 'bg-wash text-ink', slim && 'justify-center px-0')}><Icon className={cn('size-[17px] shrink-0', on && 'text-accent')} />{!slim && label}{slim && <span className="sr-only">{label}</span>}</Link> })}</nav>
  const foot = (slim: boolean) => <div className={cn('flex items-center gap-1 border-t border-line p-2.5', slim && 'flex-col')}>{!slim && <div className="min-w-0 flex-1 px-1.5"><p className="truncate text-[13px] font-medium">{a.profile.full_name || a.profile.email}</p><p className="text-xs capitalize text-muted">{a.profile.role}</p></div>}<Button v="ghost" s="icon" aria-label={a.dark ? 'Use light mode' : 'Use dark mode'} onClick={() => a.setDark(!a.dark)}>{a.dark ? <Sun className="size-4" /> : <Moon className="size-4" />}</Button><Button v="ghost" s="icon" aria-label="Sign out" onClick={a.signOut}><LogOut className="size-4" /></Button></div>
  const brand = <div className="leading-tight"><p className="text-sm font-semibold">Sales & SKU Tracker</p><p className="text-xs text-muted">Five shops, one ledger</p></div>
  return <div className="flex min-h-dvh">
    <aside className={cn('sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-line bg-card lg:flex', slim ? 'w-16' : 'w-60')}><div className={cn('flex h-16 items-center justify-between border-b border-line px-4', slim && 'justify-center px-0')}>{!slim && brand}<Button v="ghost" s="icon" aria-label={slim ? 'Expand sidebar' : 'Collapse sidebar'} onClick={() => a.saveSettings({ slim: !slim })}><PanelLeft className="size-4" /></Button></div>{nav(slim)}{foot(slim)}</aside>
    {open && <div className="fixed inset-0 z-40 lg:hidden"><button aria-label="Close menu" className="absolute inset-0 bg-black/40" onClick={() => setOpen(false)} /><aside className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col bg-card"><div className="flex h-16 items-center justify-between border-b border-line px-4">{brand}<Button v="ghost" s="icon" aria-label="Close menu" onClick={() => setOpen(false)}><X className="size-4" /></Button></div>{nav(false)}{foot(false)}</aside></div>}
    <div className="min-w-0 flex-1"><header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-line bg-card px-4 lg:hidden"><Button v="ghost" s="icon" aria-label="Open menu" onClick={() => setOpen(true)}><Menu className="size-5" /></Button>{brand}</header>
      {a.status?.demo && <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-high-bg px-4 py-2 text-[13px] text-high sm:px-6"><FlaskConical className="size-4 shrink-0" /><span className="min-w-0 flex-1"><b>Demonstration data.</b> These figures are invented. Remove them before loading real sales.</span>{a.isAdmin && <Link href="/settings?tab=data" className="font-semibold underline underline-offset-2">Remove</Link>}</div>}
      <main className="mx-auto max-w-[1440px] space-y-5 px-4 py-5 sm:px-6 sm:py-6">{children}</main></div></div>
}
export function PageHead({ title, note, children }: { title: string; note?: ReactNode; children?: ReactNode }) { return <div className="flex flex-wrap items-end justify-between gap-3"><div className="min-w-0"><h1 className="text-[22px] font-semibold tracking-tight">{title}</h1>{note && <p className="mt-0.5 text-[13px] text-muted">{note}</p>}</div>{children && <div className="flex flex-wrap items-center gap-2">{children}</div>}</div> }
export function FilterBar({ hide = [] }: { hide?: ('dates' | 'platforms' | 'products')[] }) {
  const { f, setF, brands, categories, products } = useApp(), any = f.platforms.length + f.brands.length + f.categories.length + f.products.length
  const o = (a: { id: string; name: string }[]) => a.map(x => ({ value: x.id, label: x.name }))
  return <div className="flex flex-wrap items-center gap-2">
    {!hide.includes('dates') && <><Select aria-label="Date range" className="w-40 [&_select]:h-8" value={f.preset} onChange={e => setF({ preset: e.target.value as Preset })}>{PRESETS.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}</Select>
      {f.preset === 'custom' && <span className="flex items-center gap-1.5"><Input type="date" aria-label="From" className="h-8 w-36" max={f.custom.to} value={f.custom.from} onChange={e => e.target.value && setF({ custom: { ...f.custom, from: e.target.value } })} /><span className="text-muted">to</span><Input type="date" aria-label="To" className="h-8 w-36" min={f.custom.from} max={today()} value={f.custom.to} onChange={e => e.target.value && setF({ custom: { ...f.custom, to: e.target.value } })} /></span>}</>}
    {!hide.includes('platforms') && <Pick label="Platform" options={PLATFORMS.map(p => ({ value: String(p.id), label: p.name }))} value={f.platforms.map(String)} onChange={v => setF({ platforms: v.map(Number) })} />}
    {!hide.includes('products') && <><Pick label="Brand" options={o(brands)} value={f.brands} onChange={v => setF({ brands: v })} /><Pick label="Category" options={o(categories)} value={f.categories} onChange={v => setF({ categories: v })} /><Pick label="SKU" options={products.map(p => ({ value: p.id, label: `${p.master_sku} ${p.name}` }))} value={f.products} onChange={v => setF({ products: v })} /></>}
    {any > 0 && <Button v="ghost" s="sm" onClick={() => setF({ platforms: [], brands: [], categories: [], products: [] })}>Clear filters</Button>}</div>
}
