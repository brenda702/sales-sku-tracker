'use client'
import type { ReactNode } from 'react'
import { Card, Skeleton, cn } from './ui'
import { pct } from '@/lib/data'
export function Delta({ value, label }: { value: number | null; label?: string }) { return <span className="num text-[13px]"><span className={cn('font-medium', value == null ? 'text-muted' : value < 0 ? 'text-low' : 'text-ink')}>{value == null ? '–' : <>{value > 0 ? '▲' : value < 0 ? '▼' : ''} {pct(Math.abs(value), false)}</>}</span>{label && <span className="text-muted"> {label}</span>}</span> }
export function Stat({ label, value, delta, vs, note, loading }: { label: string; value: ReactNode; delta?: number | null; vs?: string; note?: ReactNode; loading?: boolean }) {
  return <Card className="min-w-0 p-4"><p className="text-[13px] text-muted">{label}</p>{loading ? <Skeleton className="mt-2 h-8 w-28" /> : <p className="num mt-1 truncate text-xl font-semibold tracking-tight" title={typeof value === 'string' ? value : undefined}>{value}</p>}<div className="mt-1 min-h-5 truncate text-[13px] text-muted">{!loading && (delta !== undefined ? <Delta value={delta} label={vs} /> : note)}</div></Card>
}
