'use client'
import { Dialog as D, Popover as P } from 'radix-ui'
import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'
import { cva } from 'class-variance-authority'
import { AlertCircle, Check, ChevronDown, Loader2, X } from 'lucide-react'
import { createContext, useCallback, useContext, useId, useState, type ComponentProps, type ReactNode } from 'react'
export const cn = (...a: ClassValue[]) => twMerge(clsx(a))
const btn = cva('inline-flex items-center justify-center gap-2 rounded-lg text-sm font-medium transition-colors disabled:opacity-50 whitespace-nowrap', { variants: { v: { primary: 'bg-accent text-accent-ink hover:opacity-90', outline: 'border border-line bg-card hover:bg-wash', ghost: 'hover:bg-wash text-muted hover:text-ink', danger: 'bg-low text-card hover:opacity-90' }, s: { md: 'h-9 px-3.5', sm: 'h-8 px-2.5 text-[13px]', icon: 'h-9 w-9' } }, defaultVariants: { v: 'outline', s: 'md' } })
export function Button({ v, s, busy, className, children, ...p }: ComponentProps<'button'> & { v?: 'primary' | 'outline' | 'ghost' | 'danger'; s?: 'md' | 'sm' | 'icon'; busy?: boolean }) {
  return <button type="button" {...p} disabled={p.disabled || busy} className={cn(btn({ v, s }), className)}>{busy && <Loader2 className="size-4 animate-spin" />}{children}</button>
}
export const Card = ({ className, ...p }: ComponentProps<'section'>) => <section {...p} className={cn('rounded-xl border border-line bg-card', className)} />
export function Panel({ title, note, action, children, className }: { title: string; note?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return <Card className={cn('min-w-0 p-4 sm:p-5', className)}><div className="mb-4 flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><h2 className="text-[15px] font-semibold">{title}</h2>{note && <p className="mt-0.5 max-w-prose text-[13px] text-muted">{note}</p>}</div>{action}</div>{children}</Card>
}
const field = 'h-9 w-full rounded-lg border border-line bg-card px-3 text-sm text-ink placeholder:text-muted disabled:opacity-60'
export const Input = ({ className, ...p }: ComponentProps<'input'>) => <input {...p} className={cn(field, className)} />
export const Select = ({ className, children, ...p }: ComponentProps<'select'>) => <div className={cn('relative', className)}><select {...p} className={cn(field, 'appearance-none pr-8')}>{children}</select><ChevronDown className="pointer-events-none absolute right-2.5 top-2.5 size-4 text-muted" /></div>
export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) { return <label className="block"><span className="mb-1.5 block text-[13px] font-medium">{label}</span>{children}{hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}</label> }
export const Badge = ({ tone = 'plain', children }: { tone?: 'plain' | 'high' | 'low' | 'accent'; children: ReactNode }) => <span className={cn('inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-xs font-medium', { plain: 'bg-wash text-muted', high: 'bg-high-bg text-high', low: 'bg-low-bg text-low', accent: 'bg-wash text-ink' }[tone])}>{children}</span>
export const Skeleton = ({ className }: { className?: string }) => <div aria-hidden className={cn('animate-pulse rounded-lg bg-wash', className)} />
export const Dot = ({ color }: { color: string }) => <span aria-hidden className="inline-block size-2.5 shrink-0 rounded-[3px]" style={{ background: color }} />
export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) { return <div className="flex flex-col items-center px-4 py-10 text-center"><p className="font-medium">{title}</p>{children && <p className="mt-1 max-w-md text-[13px] text-muted">{children}</p>}{action && <div className="mt-4">{action}</div>}</div> }
export function Problem({ message, retry }: { message: string; retry?: () => void }) { return <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-low/30 bg-low-bg px-4 py-3 text-sm text-low"><AlertCircle className="size-4 shrink-0" /><span className="min-w-0 flex-1">{message}</span>{retry && <Button s="sm" onClick={retry}>Try again</Button>}</div> }
export function Segmented<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { value: T; label: string }[]; label: string }) {
  return <div role="group" aria-label={label} className="inline-flex max-w-full overflow-x-auto rounded-lg border border-line bg-wash p-0.5">{options.map(o => <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)} className={cn('h-8 whitespace-nowrap rounded-md px-3 text-[13px] font-medium text-muted transition-colors', o.value === value && 'bg-card text-ink shadow-sm')}>{o.label}</button>)}</div>
}
export function Tabs<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { value: T; label: string; count?: number }[] }) {
  return <div role="tablist" className="flex gap-5 overflow-x-auto border-b border-line">{options.map(o => <button key={o.value} role="tab" type="button" aria-selected={o.value === value} onClick={() => onChange(o.value)} className={cn('-mb-px flex items-center gap-1.5 whitespace-nowrap border-b-2 border-transparent pb-2.5 text-sm font-medium text-muted', o.value === value && 'border-accent text-ink')}>{o.label}{!!o.count && <Badge tone="high">{o.count}</Badge>}</button>)}</div>
}
export function Dialog({ open, onClose, title, note, children, wide }: { open: boolean; onClose: () => void; title: string; note?: ReactNode; children: ReactNode; wide?: boolean }) {
  return <D.Root open={open} onOpenChange={o => !o && onClose()}><D.Portal><D.Overlay className="fixed inset-0 z-40 bg-black/40" />
    <D.Content aria-describedby={undefined} className={cn('fixed left-1/2 top-1/2 z-50 max-h-[90dvh] w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-line bg-card p-5 shadow-xl', wide ? 'max-w-2xl' : 'max-w-md')}>
      <div className="mb-4 flex items-start justify-between gap-4"><div><D.Title className="text-base font-semibold">{title}</D.Title>{note && <div className="mt-1 text-[13px] text-muted">{note}</div>}</div><D.Close asChild><Button v="ghost" s="icon" aria-label="Close" className="-mr-2 -mt-2"><X className="size-4" /></Button></D.Close></div>{children}</D.Content></D.Portal></D.Root>
}
export function Pick({ label, options, value, onChange }: { label: string; options: { value: string; label: string }[]; value: string[]; onChange: (v: string[]) => void }) {
  const [q, setQ] = useState(''), hits = options.filter(o => o.label.toLowerCase().includes(q.toLowerCase())).slice(0, 200)
  const text = !value.length ? label : value.length === 1 ? options.find(o => o.value === value[0])?.label ?? label : `${label}: ${value.length}`
  return <P.Root><P.Trigger asChild><Button s="sm" className={cn('max-w-52', value.length && 'border-accent')}><span className="truncate">{text}</span><ChevronDown className="size-3.5 shrink-0 text-muted" /></Button></P.Trigger>
    <P.Portal><P.Content align="start" sideOffset={6} className="z-50 w-72 max-w-[calc(100vw-2rem)] rounded-xl border border-line bg-card p-2 shadow-lg">{options.length > 8 && <Input autoFocus aria-label={`Search ${label}`} placeholder="Search" value={q} onChange={e => setQ(e.target.value)} className="mb-1.5" />}
      <div className="max-h-64 overflow-y-auto">{hits.map(o => { const on = value.includes(o.value); return <button key={o.value} type="button" role="checkbox" aria-checked={on} onClick={() => onChange(on ? value.filter(x => x !== o.value) : [...value, o.value])} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-wash"><span className={cn('grid size-4 shrink-0 place-items-center rounded border border-line', on && 'border-accent bg-accent text-accent-ink')}>{on && <Check className="size-3" />}</span><span className="truncate">{o.label}</span></button> })}{!hits.length && <p className="p-2 text-[13px] text-muted">Nothing to choose yet.</p>}</div>
      {!!value.length && <Button v="ghost" s="sm" className="mt-1 w-full" onClick={() => onChange([])}>Clear</Button>}</P.Content></P.Portal></P.Root>
}
type Ask = { title: string; body: string; action: string }
const Ctx = createContext<{ say: (m: string, bad?: boolean) => void; confirm: (a: Ask) => Promise<boolean> }>({ say: () => {}, confirm: async () => false })
export const useUI = () => useContext(Ctx)
export function UIProvider({ children }: { children: ReactNode }) {
  const [notes, setNotes] = useState<{ id: string; m: string; bad?: boolean }[]>([]), [ask, setAsk] = useState<(Ask & { done: (b: boolean) => void }) | null>(null), base = useId()
  const say = useCallback((m: string, bad?: boolean) => { const id = base + performance.now(); setNotes(n => [...n, { id, m, bad }]); setTimeout(() => setNotes(n => n.filter(x => x.id !== id)), bad ? 9000 : 4500) }, [base])
  const confirm = useCallback((a: Ask) => new Promise<boolean>(done => setAsk({ ...a, done })), [])
  const end = (b: boolean) => { ask?.done(b); setAsk(null) }
  return <Ctx.Provider value={{ say, confirm }}>{children}
    <div aria-live="polite" className="fixed bottom-4 right-4 z-[60] flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-2">{notes.map(n => <div key={n.id} className={cn('rounded-lg border border-line bg-card px-4 py-3 text-sm shadow-lg', n.bad && 'border-low/40 text-low')}>{n.m}</div>)}</div>
    <Dialog open={!!ask} onClose={() => end(false)} title={ask?.title ?? ''}><p className="text-sm text-muted">{ask?.body}</p><div className="mt-5 flex justify-end gap-2"><Button onClick={() => end(false)}>Cancel</Button><Button v="danger" onClick={() => end(true)}>{ask?.action}</Button></div></Dialog></Ctx.Provider>
}
export function useAct() {
  const { say } = useUI(), [busy, setBusy] = useState(false)
  return { busy, act: async (fn: () => Promise<string | void>) => { setBusy(true); try { const m = await fn(); if (m) say(m); return true } catch (e) { say((e as Error).message, true); return false } finally { setBusy(false) } } }
}
