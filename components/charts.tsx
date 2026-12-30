'use client'
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Dot, Empty, Skeleton } from './ui'
import { PLATFORMS, addDays, addMonths, by, daysBetween, eachDay, fmtDate, fmtDay, fmtMonth, monthStart, pct, pcolor, pname, short, show, sum, type Day, type Metric } from '@/lib/data'
export type Series = { key: string; label: string; color: string }
type Pt = Record<string, number | string | null>
const tick = { fontSize: 12, fill: 'var(--muted)' }
export const Legend = ({ series }: { series: Series[] }) => series.length < 2 ? null : <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-muted">{series.map(s => <li key={s.key} className="flex items-center gap-1.5"><Dot color={s.color} />{s.label}</li>)}</ul>
function Tip({ active, payload, label, series, metric, title, stacked }: any) {
  if (!active || !payload?.length) return null
  const r = payload[0].payload as Pt, live = (series as Series[]).filter(s => r[s.key] != null)
  return <div className="min-w-44 rounded-lg border border-line bg-card px-3 py-2 text-[13px] shadow-lg"><p className="mb-1 font-medium">{title(label)}</p>{live.map(s => <p key={s.key} className="flex items-center gap-2 text-muted"><Dot color={s.color} /><span className="flex-1">{s.label}</span><span className="num text-ink">{show(r[s.key] as number, metric)}</span></p>)}{!live.length && <p className="text-muted">No data</p>}{stacked && live.length > 1 && <p className="mt-1 flex justify-between border-t border-line pt-1 font-medium"><span>Total</span><span className="num">{show(sum(live, s => Number(r[s.key])), metric)}</span></p>}</div>
}
export function Trend({ data, series, metric, kind = 'bar', unit = 'day', height = 260, loading }: { data: Pt[]; series: Series[]; metric: Metric; kind?: 'bar' | 'line'; unit?: 'day' | 'month'; height?: number; loading?: boolean }) {
  if (loading && !data.length) return <Skeleton className="h-64" />
  if (!data.some(d => series.some(s => d[s.key] != null))) return <Empty title="No sales in this period" />
  const f = unit === 'day' ? fmtDay : fmtMonth, title = unit === 'day' ? fmtDate : fmtMonth, C = kind === 'bar' ? BarChart : LineChart
  return <figure><Legend series={series} /><div style={{ height }}><ResponsiveContainer width="100%" height="100%"><C data={data} margin={{ top: 4, right: 8, left: 0, bottom: 0 }} barCategoryGap="22%"><CartesianGrid vertical={false} stroke="var(--line)" /><XAxis dataKey="x" tickFormatter={f} tick={tick} tickLine={false} axisLine={{ stroke: 'var(--line)' }} minTickGap={24} /><YAxis tickFormatter={v => short(v, metric)} tick={tick} tickLine={false} axisLine={false} width={58} allowDecimals={false} /><Tooltip cursor={kind === 'bar' ? { fill: 'var(--wash)' } : { stroke: 'var(--muted)' }} content={<Tip series={series} metric={metric} title={title} stacked={kind === 'bar'} />} />
    {series.map((s, i) => kind === 'bar' ? <Bar key={s.key} dataKey={s.key} name={s.label} stackId="a" fill={s.color} stroke="var(--card)" strokeWidth={data.length > 60 ? 0 : 1} maxBarSize={40} radius={i === series.length - 1 ? [3, 3, 0, 0] : 0} isAnimationActive={false} /> : <Line key={s.key} dataKey={s.key} name={s.label} stroke={s.color} strokeWidth={2} dot={data.length < 3} activeDot={{ r: 4, stroke: 'var(--card)', strokeWidth: 2 }} isAnimationActive={false} />)}</C></ResponsiveContainer></div></figure>
}
export const platformSeries = (rows: Day[]) => { const on = new Set(rows.map(r => r.platform)); return PLATFORMS.filter(p => on.has(p.id)).map(p => ({ key: 'p' + p.id, label: p.name, color: pcolor(p.id) })) }
// Long ranges are grouped by month so bars stay readable
export function points(rows: Day[], from: string, to: string, m: Metric, unit: 'day' | 'month' = 'day'): Pt[] {
  const g = by(rows, r => unit === 'day' ? r.date : monthStart(r.date)), xs = unit === 'day' ? eachDay(from, to) : months(from, to)
  return xs.map(x => { const o: Pt = { x }; for (const r of g.get(x) ?? []) if (r[m] != null) o['p' + r.platform] = Number(o['p' + r.platform] ?? 0) + Number(r[m]); return o })
}
export const months = (from: string, to: string) => { const o: string[] = []; for (let d = monthStart(from); d <= to; d = addMonths(d, 1)) o.push(d); return o }
export function PlatformTrend({ rows, from, to, metric, kind, loading, height }: { rows: Day[]; from: string; to: string; metric: Metric; kind?: 'bar' | 'line'; loading?: boolean; height?: number }) {
  const unit = daysBetween(from, to) > 92 ? 'month' : 'day'
  return <Trend data={points(rows, from, to, metric, unit)} series={platformSeries(rows)} metric={metric} kind={kind} unit={unit} loading={loading} height={height} />
}
export function Bars({ items, metric, share, loading, onPick }: { items: { id: string; label: string; sub?: string; value: number | null; color?: string }[]; metric: Metric; share?: boolean; loading?: boolean; onPick?: (id: string) => void }) {
  if (loading && !items.length) return <div className="space-y-3">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-7" />)}</div>
  if (!items.length) return <Empty title="No sales in this period" />
  const max = Math.max(...items.map(i => i.value ?? 0), 1), total = sum(items, i => i.value ?? 0)
  return <ol className="space-y-3">{items.map(i => <li key={i.id}><div className="mb-1 flex items-baseline justify-between gap-3 text-[13px]">{onPick ? <button type="button" className="truncate text-left hover:underline" onClick={() => onPick(i.id)}>{i.label}{i.sub && <span className="ml-1.5 text-muted">{i.sub}</span>}</button> : <span className="truncate">{i.label}{i.sub && <span className="ml-1.5 text-muted">{i.sub}</span>}</span>}<span className="num shrink-0">{show(i.value, metric)}{share && i.value != null && total > 0 && <span className="ml-2 inline-block w-12 text-right text-muted">{pct(i.value / total * 100, false)}</span>}</span></div><div className="h-1.5 rounded-full bg-wash"><div className="h-full rounded-full" style={{ width: `${Math.max(0, (i.value ?? 0) / max * 100)}%`, background: i.color ?? 'var(--accent)' }} /></div></li>)}</ol>
}
export const platformBars = (rows: Day[], m: Metric) => [...by(rows, r => r.platform)].map(([p, r]) => ({ id: p, label: pname(+p), color: pcolor(+p), value: r.every(x => x[m] == null) ? null : sum(r, x => Number(x[m] ?? 0)) })).sort((a, b) => (b.value ?? -1) - (a.value ?? -1))
export { addDays }
