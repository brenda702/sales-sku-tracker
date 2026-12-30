import Papa from 'papaparse'

export type Kind = 'orders' | 'daily'
export type PlatformKind = 'shopee' | 'lazada' | 'tiktok' | 'shopify'
export type Row = Record<string, string>
export type Mapping = Record<string, string>
export type Issue = { row: number | null; record?: string; message: string }
type Field = { key: string; label: string; required?: boolean; names: string[] }

// Column names are compared with punctuation, spaces and case removed
export const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]/g, '')
export const FIELDS: Record<Kind, Field[]> = {
  orders: [
    { key: 'order_id', label: 'Order ID', required: true, names: ['order id', 'orderNumber', 'order number', 'name', 'order no', 'order sn'] },
    { key: 'date', label: 'Order date', required: true, names: ['order creation date', 'createTime', 'created time', 'created at', 'order date', 'date'] },
    { key: 'status', label: 'Order status', names: ['order status', 'status', 'financial status'] },
    { key: 'return_status', label: 'Return / refund status', names: ['return / refund status', 'cancelation/return type'] },
    { key: 'line_id', label: 'Order line ID', names: ['orderItemId', 'order item id'] },
    { key: 'sku', label: 'SKU', names: ['sku reference no.', 'seller sku', 'sellerSku', 'lineitem sku', 'variation sku', 'sku'] },
    { key: 'parent_sku', label: 'Parent SKU (used if SKU is blank)', names: ['parent sku reference no.', 'parent sku'] },
    { key: 'name', label: 'Product name', required: true, names: ['product name', 'itemName', 'lineitem name', 'item name', 'product'] },
    { key: 'variation', label: 'Variation', names: ['variation name', 'variation'] },
    { key: 'qty', label: 'Quantity (1 per row if not mapped)', names: ['quantity', 'lineitem quantity', 'qty'] },
    { key: 'unit_price', label: 'Unit price', names: ['deal price', 'unitPrice', 'lineitem price', 'unit price'] },
    { key: 'line_total', label: 'Line total after seller discount', names: ['product subtotal', 'line total'] },
    { key: 'gross_total', label: 'Line total before discount', names: ['sku subtotal before discount'] },
    { key: 'seller_discount', label: 'Seller discount on the line', names: ['sku seller discount', 'sellerDiscountTotal', 'lineitem discount'] },
    { key: 'refund_qty', label: 'Returned quantity', names: ['returned quantity', 'sku quantity of return'] },
    { key: 'order_subtotal', label: 'Order subtotal', names: ['subtotal'] },
    { key: 'order_shipping', label: 'Order shipping', names: ['shipping'] },
    { key: 'order_tax', label: 'Order taxes', names: ['taxes'] },
    { key: 'order_total', label: 'Order total', names: ['total'] },
    { key: 'order_refund', label: 'Order refunded amount', names: ['refunded amount'] },
    { key: 'cancelled_at', label: 'Cancelled at', names: ['cancelled at', 'cancelled time'] },
    { key: 'fulfillment', label: 'Fulfilment status', names: ['fulfillment status'] },
    { key: 'currency', label: 'Currency', names: ['currency'] }],
  daily: [
    { key: 'date', label: 'Date (or choose one date for the file)', names: ['date', 'day', 'sale date', 'data period'] },
    { key: 'sku', label: 'SKU', names: ['seller sku', 'sku reference no.', 'sku', 'product variant sku', 'model sku', 'parent sku', 'item id', 'product id'] },
    { key: 'name', label: 'Product name', names: ['product name', 'product title', 'product', 'item name', 'name'] },
    { key: 'units', label: 'Units sold', required: true, names: ['units sold', 'units', 'items sold', 'net items sold', 'units (paid order)', 'units (confirmed order)', 'quantity', 'qty'] },
    { key: 'orders', label: 'Orders containing the product', names: ['orders', 'paid orders', 'orders (paid order)', 'number of orders', 'sku orders'] },
    { key: 'revenue', label: 'Revenue', required: true, names: ['net sales', 'revenue', 'sales', 'gmv', 'sales (paid order) (sgd)', 'sales (confirmed order) (sgd)', 'sales (sgd)'] }],
}

const cell = (v: unknown): string => v == null ? '' : v instanceof Date ? v.toISOString().slice(0, 19).replace('T', ' ') : String(v).trim()
const known = new Set(Object.values(FIELDS).flat().flatMap(f => f.names.map(norm)))

// Reports often start with a title block, so use the row with the most recognised column names
export function toTable(grid: unknown[][]): { headers: string[]; rows: Row[]; firstRow: number } {
  let at = 0, best = -1
  grid.slice(0, 25).forEach((r, i) => { const n = r.filter(c => known.has(norm(cell(c)))).length * 10 + Math.min(9, r.filter(c => cell(c)).length); if (n > best) { best = n; at = i } })
  const used: Record<string, number> = {}
  const headers = (grid[at] ?? []).map((h, i) => { const s = cell(h) || `Column ${i + 1}`; used[s] = (used[s] ?? 0) + 1; return used[s] > 1 ? `${s} (${used[s]})` : s })
  const rows = grid.slice(at + 1).map(r => Object.fromEntries(headers.map((h, i) => [h, cell(r[i])]))).filter(r => Object.values(r).some(Boolean))
  return { headers, rows, firstRow: at + 2 }
}
export async function readFile(file: File) {
  let grid: unknown[][]
  if (/\.csv$/i.test(file.name)) grid = Papa.parse<string[]>((await file.text()).replace(/^\uFEFF/, ''), { skipEmptyLines: true }).data
  else if (/\.xlsx$/i.test(file.name)) { const { readSheet } = await import('read-excel-file/browser'); grid = await readSheet(file) as unknown[][] }
  else throw new Error('Use a .csv or .xlsx file.')
  if (grid.length < 2) throw new Error('This file has no data rows.')
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))].map(b => b.toString(16).padStart(2, '0')).join('')
  return { ...toTable(grid), hash }
}
export function autoMap(headers: string[], kind: Kind): Mapping {
  const m: Mapping = {}, taken = new Set<string>()
  for (const f of FIELDS[kind]) for (const n of f.names) {
    const h = headers.find(h => norm(h) === norm(n) && !taken.has(h)); if (h) { m[f.key] = h; taken.add(h); break }
  }
  return m
}
export const guessKind = (headers: string[]): Kind => autoMap(headers, 'orders').order_id && autoMap(headers, 'orders').date && !(autoMap(headers, 'daily').units && !headers.some(h => /order.?(id|number|no)\b/i.test(h) || norm(h) === 'lineitemname')) ? 'orders' : 'daily'

export const money = (s: string) => { const neg = /^\(.*\)$/.test(s); const n = Number(s.replace(/S\$|SGD|[$,\s()]/gi, '')); return s.trim() === '' || !Number.isFinite(n) ? NaN : neg ? -n : n }
const MONTHS = 'janfebmaraprmayjunjulaugsepoctnovdec'
const pad = (n: number | string) => String(n).padStart(2, '0')
export function dateOrder(values: string[]): { order: 'dmy' | 'mdy'; sure: boolean } {
  let d = false, m = false
  for (const v of values) { const x = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-]\d{4}/); if (x) { if (+x[1] > 12) d = true; if (+x[2] > 12) m = true } }
  return { order: m && !d ? 'mdy' : 'dmy', sure: d !== m || !values.some(v => /^\d{1,2}[/.-]\d{1,2}[/.-]\d{4}/.test(v)) }
}
// Times without a zone are Singapore time
export function parseDate(v: string, order: 'dmy' | 'mdy' = 'dmy'): string | null {
  const s = v.trim(); let y = 0, mo = 0, d = 0
  let x = s.match(/^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})/)
  if (x) [y, mo, d] = [+x[1], +x[2], +x[3]]
  else if ((x = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/))) { y = +x[3]; [d, mo] = order === 'dmy' ? [+x[1], +x[2]] : [+x[2], +x[1]] }
  else if ((x = s.match(/^(\d{1,2})[\s-]([a-z]{3})[a-z]*[\s,-]+(\d{4})/i))) { y = +x[3]; d = +x[1]; mo = MONTHS.indexOf(x[2].toLowerCase()) / 3 + 1 }
  else if ((x = s.match(/^([a-z]{3})[a-z]*\s+(\d{1,2}),?\s+(\d{4})/i))) { y = +x[3]; d = +x[2]; mo = MONTHS.indexOf(x[1].toLowerCase()) / 3 + 1 }
  if (!y || !Number.isInteger(mo) || mo < 1 || y < 2010 || y > 2100) return null
  const chk = new Date(Date.UTC(y, mo - 1, d)); if (chk.getUTCMonth() !== mo - 1 || chk.getUTCDate() !== d) return null
  const rest = s.slice(x![0].length), t = rest.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap]m)?/i)
  let h = t ? +t[1] : 0; if (t?.[4]) h = (h % 12) + (/p/i.test(t[4]) ? 12 : 0)
  const z = rest.match(/([+-]\d{2}):?(\d{2})\s*$/), zone = z ? `${z[1]}:${z[2]}` : /Z\s*$/.test(rest) ? 'Z' : '+08:00'
  const iso = new Date(`${y}-${pad(mo)}-${pad(d)}T${pad(h)}:${t ? t[2] : '00'}:${t?.[3] ?? '00'}${zone}`)
  return Number.isNaN(+iso) ? null : iso.toISOString()
}
export function statusGroup(raw: string, extra = ''): string {
  const s = norm(raw)
  if (/cancel|void|failed|lost|damaged/.test(s)) return 'cancelled'
  if (/^(returned|packagereturned|refunded|returnrefund)$/.test(s) || (/return/.test(s) && !/partial/.test(s))) return 'returned'
  if (/unpaid|^pending$|authorized|expired|topay/.test(s) && !(s === 'pending' && extra === 'lazada')) return 'unpaid'
  if (/completed|delivered|confirmed/.test(s)) return 'completed'
  if (/shipped|shipping|toreceive|transit/.test(s) && !/toship|readytoship/.test(s)) return 'shipped'
  return 'processing'
}
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

export function buildOrders(rows: Row[], map: Mapping, platform: PlatformKind, firstRow = 2) {
  const issues: Issue[] = [], groups = new Map<string, { row: number; r: Row }[]>(), get = (r: Row, k: string) => map[k] ? r[map[k]] ?? '' : ''
  const ord = dateOrder(rows.map(r => get(r, 'date')))
  if (!ord.sure) issues.push({ row: null, message: 'Every date in this file could be read as day/month or month/day. They are being read as day/month.' })
  let skipped = 0
  rows.forEach((r, i) => {
    const id = get(r, 'order_id').replace(/^'/, '')
    // TikTok Shop puts a row of column explanations under the headings
    if (!id || (!/\d/.test(id) && !parseDate(get(r, 'date')))) { if (id && i > 0) issues.push({ row: i + firstRow, message: 'No valid order ID' }); else if (!id) issues.push({ row: i + firstRow, message: 'Order ID is blank' }); return }
    groups.set(id, [...(groups.get(id) ?? []), { row: i + firstRow, r }])
  })
  const orders: any[] = []
  for (const [id, all] of groups) {
    const bad = (row: number, message: string) => { issues.push({ row, record: id, message }) }
    const head = all[0].r, first = (k: string) => all.map(a => get(a.r, k)).find(Boolean) ?? ''
    const at = parseDate(first('date'), ord.order)
    if (!at) { bad(all[0].row, `The date "${first('date')}" could not be read`); continue }
    if (Date.parse(at) > Date.now() + 864e5) { bad(all[0].row, 'The order date is in the future'); continue }
    const cur = first('currency'); if (cur && cur.toUpperCase() !== 'SGD') { bad(all[0].row, `Currency is ${cur}, not SGD`); continue }
    const seen = new Set<string>(); let ok = true
    let lines: { sku: string; name: string; qty: number; gross: number; net: number; rq: number; dead: boolean; back: boolean; st: string }[] = []
    for (const { row, r } of all) {
      const lid = get(r, 'line_id'); if (lid) { if (seen.has(lid)) { skipped++; continue } seen.add(lid) }
      const name = get(r, 'name'), variation = get(r, 'variation'), q = map.qty ? money(get(r, 'qty')) : 1
      if (!name && !get(r, 'sku') && platform === 'shopify') continue
      if (!Number.isInteger(q) || q < 0) { bad(row, `Quantity "${get(r, 'qty')}" is not a whole number`); ok = false; break }
      const gt = map.gross_total ? money(get(r, 'gross_total')) : money(get(r, 'unit_price')) * q
      const disc = map.seller_discount ? Math.abs(money(get(r, 'seller_discount')) || 0) : 0
      const net = map.line_total ? money(get(r, 'line_total')) : gt - disc
      if (!Number.isFinite(net) || net < 0) { bad(row, 'The revenue amount is missing or not a number'); ok = false; break }
      const st = get(r, 'status'), full = variation && !/^default$/i.test(variation) ? `${name} / ${variation}` : name, rq = Math.min(q, Math.max(0, money(get(r, 'refund_qty')) || 0))
      const g = platform === 'lazada' ? statusGroup(st, 'lazada') : ''
      lines.push({ sku: get(r, 'sku') || get(r, 'parent_sku') || `name:${full}`, name: full || get(r, 'sku'), qty: q, gross: r2(Number.isFinite(gt) ? Math.max(gt, net) : net), net: r2(net), rq: g === 'returned' ? q : rq, dead: g === 'cancelled', back: g === 'returned', st })
    }
    if (!ok) continue
    if (!lines.length) { bad(all[0].row, 'The order has no product lines'); continue }
    let group = statusGroup(first('status'), platform), raw = first('status')
    if (platform === 'lazada') {
      const live = lines.filter(l => !l.dead); group = !live.length ? 'cancelled' : live.every(l => l.back) ? 'returned' : statusGroup(live.find(l => !l.back)!.st, 'lazada')
      raw = [...new Set(lines.map(l => l.st))].join(', '); if (live.length) lines = live
    }
    let refund = 0
    if (platform === 'shopify') {
      const v = (k: string) => { const n = money(first(k)); return Number.isFinite(n) ? n : 0 }
      if (first('cancelled_at')) group = 'cancelled'
      else if (group === 'processing' && norm(first('fulfillment')) === 'fulfilled') group = 'completed'
      if (map.order_subtotal) {
        // When prices include GST, subtotal + shipping already equals the total
        const included = map.order_total && v('order_tax') > 0 && Math.abs(v('order_subtotal') + v('order_shipping') - v('order_total')) < 0.02
        const goods = v('order_subtotal') + v('order_shipping'), tax = included && goods > 0 ? v('order_tax') * v('order_subtotal') / goods : 0
        const target = r2(v('order_subtotal') - tax), sum = lines.reduce((s, l) => s + l.net, 0); let left = target
        lines.forEach((l, i) => { const n = i === lines.length - 1 ? r2(left) : sum ? r2(target * l.net / sum) : 0; left -= n; l.net = Math.max(0, n) })
        refund = included && goods > 0 ? v('order_refund') * (1 - v('order_tax') / goods) : v('order_refund')
      } else refund = v('order_refund')
    }
    const merged = new Map<string, any>(); const total = lines.reduce((s, l) => s + l.net, 0); refund = Math.min(refund, total)
    for (const l of lines) {
      const e = merged.get(l.sku) ?? { line_key: l.sku, sku: l.sku, name: l.name, qty: 0, gross: 0, net: 0, refund_qty: 0, refund_amount: 0 }
      const byQty = l.qty ? l.net * l.rq / l.qty : 0
      e.qty += l.qty; e.gross = r2(e.gross + l.gross); e.net = r2(e.net + l.net); e.refund_qty += refund && refund >= total - 0.01 ? l.qty : l.rq
      e.refund_amount = Math.min(e.net, r2(e.refund_amount + byQty + (total ? refund * l.net / total : 0))); merged.set(l.sku, e)
    }
    orders.push({ order_id: id, ordered_at: at, status_raw: [raw, get(head, 'return_status')].filter(Boolean).join(' / '), status_group: group, currency: 'SGD', items: [...merged.values()] })
  }
  return { orders, issues, skipped }
}
export function buildDaily(rows: Row[], map: Mapping, fileDate: string | null, firstRow = 2) {
  const issues: Issue[] = [], get = (r: Row, k: string) => map[k] ? r[map[k]] ?? '' : '', out = new Map<string, any>()
  const ord = dateOrder(rows.map(r => get(r, 'date')))
  if (map.date && !ord.sure) issues.push({ row: null, message: 'Every date in this file could be read as day/month or month/day. They are being read as day/month.' })
  rows.forEach((r, i) => {
    const row = i + firstRow, name = get(r, 'name'), sku = get(r, 'sku') || (name ? `name:${name}` : '')
    if (/^(grand )?total/i.test(name) || /^(grand )?total/i.test(get(r, 'sku')) || /^total/i.test(get(r, 'date'))) return
    const at = map.date ? parseDate(get(r, 'date'), ord.order) : fileDate ? `${fileDate}T00:00:00+08:00` : null
    if (!at) return void issues.push({ row, message: map.date ? `The date "${get(r, 'date')}" could not be read` : 'Choose the date this file covers' })
    const date = new Date(Date.parse(at) + 288e5).toISOString().slice(0, 10), units = money(get(r, 'units')), revenue = money(get(r, 'revenue')), o = map.orders ? money(get(r, 'orders')) : NaN
    if (!sku && (map.sku || map.name)) return void issues.push({ row, message: 'No SKU or product name' })
    if (!Number.isInteger(units) || units < 0) return void issues.push({ row, message: `Units "${get(r, 'units')}" is not a whole number` })
    if (!Number.isFinite(revenue)) return void issues.push({ row, message: `Revenue "${get(r, 'revenue')}" is not a number` })
    const k = `${date}|${sku}`, e = out.get(k)
    if (e) { e.units += units; e.revenue = r2(e.revenue + revenue); e.orders = null } // orders of two rows can overlap, so they cannot be added
    else out.set(k, { date, sku, name: name || sku || null, units, orders: Number.isInteger(o) ? o : null, revenue: r2(revenue) })
  })
  return { rows: [...out.values()], issues }
}
