// Read-only order connectors. Each returns orders in one shared shape.
// Revenue rule: price after seller-funded discounts, before shipping, fees and platform-funded vouchers.
export type Item = { line_key: string; sku: string; name: string; qty: number; gross: number; net: number; refund_qty: number; refund_amount: number }
export type Order = { order_id: string; ordered_at: string; status_raw: string; status_group: string; currency: string; items: Item[] }
export type Creds = Record<string, string>
export type Ctx = { creds: Creds; config: Record<string, string>; save: (c: Creds) => Promise<void>; fetch: typeof fetch; now: () => number }
type J = any

const enc = new TextEncoder()
export async function hmac(secret: string, msg: string) {
  const k = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(msg)))].map(b => b.toString(16).padStart(2, '0')).join('')
}
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const num = (v: unknown) => { const n = Number(v ?? 0); return Number.isFinite(n) ? n : 0 }
const iso = (unix: number) => new Date(unix * 1000).toISOString()
const skuKey = (sku: unknown, name: string, variation?: string) => String(sku ?? '').trim() || `name:${[name, variation].filter(Boolean).join(' / ')}`
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const chunk = <T>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n))
export class NeedsReauth extends Error {}

async function json(ctx: Ctx, url: string, init?: RequestInit): Promise<J> {
  for (let i = 0; ; i++) {
    const res = await ctx.fetch(url, init)
    if ((res.status === 429 || res.status >= 500) && i < 3) { await sleep(1000 * 2 ** i); continue }
    const text = await res.text()
    // Marketplace IDs can exceed JavaScript's safe integers, so keep long numbers as text
    try { return { http: res.status, body: JSON.parse(text.replace(/([:[,]\s*)(\d{16,})(?=\s*[,}\]])/g, '$1"$2"')) } }
    catch { throw new Error(`The platform sent an unreadable reply (HTTP ${res.status}).`) }
  }
}

/* ---------- Shopify ---------- */
const SHOPIFY_VERSION = '2026-10'
const shopHost = (ctx: Ctx) => {
  const s = String(ctx.config.shop ?? '').replace(/^https?:\/\//, '').replace(/\.myshopify\.com.*$/, '').toLowerCase()
  if (!/^[a-z0-9][a-z0-9-]*$/.test(s)) throw new Error('The Shopify store address is not valid.')
  return `https://${s}.myshopify.com`
}
async function shopifyToken(ctx: Ctx) {
  const c = ctx.creds
  if (c.admin_token) return c.admin_token
  if (c.access_token && num(c.expires_at) > ctx.now() + 300) return c.access_token
  const r = await json(ctx, `${shopHost(ctx)}/admin/oauth/access_token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: c.client_id ?? '', client_secret: c.client_secret ?? '' }).toString() })
  if (!r.body.access_token) throw new Error(`Shopify refused the keys: ${r.body.error_description ?? r.body.error ?? 'HTTP ' + r.http}`)
  await ctx.save({ access_token: r.body.access_token, expires_at: String(ctx.now() + num(r.body.expires_in)) })
  return r.body.access_token
}
const MONEY = '{shopMoney{amount currencyCode}}'
const LINE = `id sku name title variantTitle quantity originalTotalSet${MONEY} discountAllocations{allocatedAmountSet${MONEY}} taxLines{priceSet${MONEY}}`
const ORDERS = `query($n:Int!,$after:String,$q:String!){orders(first:$n,after:$after,query:$q,sortKey:UPDATED_AT){pageInfo{hasNextPage endCursor} nodes{
 id name createdAt cancelledAt test taxesIncluded displayFinancialStatus displayFulfillmentStatus
 lineItems(first:30){pageInfo{hasNextPage endCursor} nodes{${LINE}}}
 refunds{refundLineItems(first:30){nodes{quantity subtotalSet${MONEY} totalTaxSet${MONEY} lineItem{id}}}}}}}`
async function shopifyGql(ctx: Ctx, query: string, variables: J) {
  const token = await shopifyToken(ctx)
  for (let i = 0; ; i++) {
    const r = await json(ctx, `${shopHost(ctx)}/admin/api/${SHOPIFY_VERSION}/graphql.json`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token }, body: JSON.stringify({ query, variables }) })
    if (r.http === 401 || r.http === 403) throw new NeedsReauth('Shopify rejected the access token. Check that the app is installed on this store with the read_orders scope.')
    const code = r.body.errors?.[0]?.extensions?.code
    if (code === 'THROTTLED' && i < 6) { await sleep(2000); continue }
    if (r.body.errors) throw Object.assign(new Error(`Shopify: ${typeof r.body.errors === 'string' ? r.body.errors : r.body.errors[0]?.message}`), { code })
    return r.body.data
  }
}
const amt = (s: J) => num(s?.shopMoney?.amount)
export function shopifyOrder(o: J): Order | null {
  if (o.test) return null
  const back = new Map<string, { q: number; a: number }>()
  for (const f of o.refunds ?? []) for (const l of f.refundLineItems?.nodes ?? []) {
    const b = back.get(l.lineItem?.id) ?? { q: 0, a: 0 }
    b.q += num(l.quantity); b.a += amt(l.subtotalSet) - (o.taxesIncluded ? amt(l.totalTaxSet) : 0); back.set(l.lineItem?.id, b)
  }
  const items = o.lineItems.nodes.map((l: J) => {
    const tax = o.taxesIncluded ? (l.taxLines ?? []).reduce((s: number, t: J) => s + amt(t.priceSet), 0) : 0
    const gross = r2(amt(l.originalTotalSet)), net = Math.max(0, r2(gross - (l.discountAllocations ?? []).reduce((s: number, d: J) => s + amt(d.allocatedAmountSet), 0) - tax))
    const b = back.get(l.id)
    return { line_key: l.id, sku: skuKey(l.sku, l.title, l.variantTitle), name: l.name ?? l.title, qty: l.quantity, gross, net, refund_qty: Math.min(l.quantity, b?.q ?? 0), refund_amount: Math.min(net, r2(Math.max(0, b?.a ?? 0))) }
  })
  if (!items.length) return null
  const fin = o.displayFinancialStatus ?? '', ful = o.displayFulfillmentStatus ?? ''
  const group = o.cancelledAt || fin === 'VOIDED' ? 'cancelled' : fin === 'REFUNDED' ? 'returned' : ['PENDING', 'AUTHORIZED', 'EXPIRED'].includes(fin) ? 'unpaid' : ful === 'FULFILLED' ? 'completed' : 'processing'
  return { order_id: o.name, ordered_at: o.createdAt, status_raw: [fin, ful].filter(Boolean).join(' / '), status_group: group, currency: o.lineItems.nodes[0].originalTotalSet.shopMoney.currencyCode, items }
}
async function* shopify(ctx: Ctx, from: number, to: number) {
  let after: string | null = null, n = 25
  const q = `updated_at:>='${iso(from)}' updated_at:<'${iso(to)}'`
  while (true) {
    let d: J
    try { d = await shopifyGql(ctx, ORDERS, { n, after, q }) }
    catch (e: J) { if (e.code === 'MAX_COST_EXCEEDED' && n > 1) { n = Math.floor(n / 2); continue } throw e }
    for (const o of d.orders.nodes) while (o.lineItems.pageInfo.hasNextPage) {
      const m = await shopifyGql(ctx, `query($id:ID!,$a:String){order(id:$id){lineItems(first:50,after:$a){pageInfo{hasNextPage endCursor} nodes{${LINE}}}}}`, { id: o.id, a: o.lineItems.pageInfo.endCursor })
      o.lineItems.nodes.push(...m.order.lineItems.nodes); o.lineItems.pageInfo = m.order.lineItems.pageInfo
    }
    yield d.orders.nodes.map(shopifyOrder).filter(Boolean) as Order[]
    if (!d.orders.pageInfo.hasNextPage) return
    after = d.orders.pageInfo.endCursor
  }
}

/* ---------- Shopee ---------- */
const SHOPEE = 'https://partner.shopeemobile.com'
export async function shopeeUrl(ctx: Ctx, path: string, q: Record<string, string | number> = {}, shopLevel = true) {
  const { partner_id = '', partner_key = '', access_token = '', shop_id = '' } = ctx.creds, ts = Math.floor(ctx.now())
  const sign = await hmac(partner_key, partner_id + path + ts + (shopLevel ? access_token + shop_id : ''))
  const p = new URLSearchParams({ partner_id, timestamp: String(ts), sign, ...(shopLevel ? { access_token, shop_id } : {}) })
  for (const [k, v] of Object.entries(q)) p.set(k, String(v))
  return `${SHOPEE}${path}?${p}`
}
async function shopeeTokens(ctx: Ctx, path: string, body: J) {
  const r = await json(ctx, await shopeeUrl(ctx, path, {}, false), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  if (r.body.error || !r.body.access_token) throw new NeedsReauth(`Shopee sign-in failed: ${r.body.message || r.body.error || 'no token returned'}`)
  await ctx.save({ access_token: r.body.access_token, refresh_token: r.body.refresh_token, expires_at: String(ctx.now() + num(r.body.expire_in)), refresh_expires_at: String(ctx.now() + 30 * 86400) })
}
async function shopeeGet(ctx: Ctx, path: string, q: Record<string, string | number>) {
  if (num(ctx.creds.expires_at) < ctx.now() + 300) await shopeeTokens(ctx, '/api/v2/auth/access_token/get', { refresh_token: ctx.creds.refresh_token, partner_id: Number(ctx.creds.partner_id), shop_id: Number(ctx.creds.shop_id) })
  const r = await json(ctx, await shopeeUrl(ctx, path, q))
  if (r.body.error) throw new (/auth|permission|token/i.test(r.body.error) ? NeedsReauth : Error)(`Shopee: ${r.body.message || r.body.error}`)
  return r.body.response ?? {}
}
type Back = { key: string; qty: number; amount: number }
export function shopeeOrder(o: J, back: Back[] = []): Order | null {
  const s = String(o.order_status), seen: Record<string, number> = {}
  const left = back.map(b => ({ ...b }))
  const items = (o.item_list ?? []).map((i: J) => {
    const base = `${i.item_id}:${i.model_id ?? 0}`, n = seen[base] = (seen[base] ?? 0) + 1
    const qty = num(i.model_quantity_purchased), net = r2(num(i.model_discounted_price) * qty)
    let rq = 0, ra = 0
    for (const b of left) if (b.key === base && b.qty > 0 && rq < qty) { const q = Math.min(b.qty, qty - rq); rq += q; ra += Math.min(net / qty * q, b.amount || Infinity); b.qty -= q }
    return { line_key: `${base}#${n}`, sku: skuKey(i.model_sku || i.item_sku, i.item_name, i.model_name), name: [i.item_name, i.model_name].filter(Boolean).join(' / '), qty, gross: r2(num(i.model_original_price) * qty), net, refund_qty: rq, refund_amount: Math.min(net, r2(ra)) }
  })
  if (!items.length) return null
  const group = s === 'UNPAID' ? 'unpaid' : s === 'CANCELLED' ? 'cancelled' : s === 'COMPLETED' ? 'completed' : ['SHIPPED', 'TO_CONFIRM_RECEIVE', 'TO_RETURN'].includes(s) ? 'shipped' : 'processing'
  return { order_id: o.order_sn, ordered_at: iso(num(o.create_time)), status_raw: s, status_group: group, currency: o.currency ?? 'SGD', items }
}
async function shopeeReturns(ctx: Ctx, from: number, to: number) {
  const m = new Map<string, Back[]>()
  for (let a = from; a < to; a += 15 * 86400) for (let page = 0; ; page++) {
    const r = await shopeeGet(ctx, '/api/v2/returns/get_return_list', { page_no: page, page_size: 100, create_time_from: Math.floor(a), create_time_to: Math.floor(Math.min(to, a + 15 * 86400 - 1)) })
    for (const x of r.return ?? []) if (['ACCEPTED', 'REFUND_PAID', 'CLOSED'].includes(x.status) && num(x.refund_amount) > 0 && x.status !== 'CLOSED')
      m.set(x.order_sn, [...(m.get(x.order_sn) ?? []), ...(x.item ?? []).map((i: J) => ({ key: `${i.item_id}:${i.model_id ?? 0}`, qty: num(i.amount), amount: num(i.refund_amount) || num(x.refund_amount) }))])
    if (!r.more) break
  }
  return m
}
async function* shopee(ctx: Ctx, from: number, to: number) {
  const returns = await shopeeReturns(ctx, to - 60 * 86400, to), done = new Set<string>()
  const detail = async (sns: string[]) => {
    const r = await shopeeGet(ctx, '/api/v2/order/get_order_detail', { order_sn_list: sns.join(','), response_optional_fields: 'item_list,total_amount' })
    sns.forEach(s => done.add(s))
    return (r.order_list ?? []).map((o: J) => shopeeOrder(o, returns.get(o.order_sn))).filter(Boolean) as Order[]
  }
  for (let a = from; a < to; a += 15 * 86400) for (let cursor = ''; ;) {
    const r = await shopeeGet(ctx, '/api/v2/order/get_order_list', { time_range_field: 'update_time', time_from: Math.floor(a), time_to: Math.floor(Math.min(to, a + 15 * 86400 - 1)), page_size: 50, cursor })
    const sns = (r.order_list ?? []).map((o: J) => o.order_sn)
    if (sns.length) yield await detail(sns)
    if (!r.more) break
    cursor = r.next_cursor
  }
  for (const c of chunk([...returns.keys()].filter(s => !done.has(s)), 50)) yield await detail(c)
}

/* ---------- Lazada ---------- */
export async function lazadaUrl(ctx: Ctx, path: string, q: Record<string, string | number> = {}, host = 'https://api.lazada.sg/rest', withToken = true) {
  const p: Record<string, string> = { app_key: ctx.creds.app_key ?? '', sign_method: 'sha256', timestamp: String(Math.floor(ctx.now() * 1000)), ...(withToken ? { access_token: ctx.creds.access_token ?? '' } : {}) }
  for (const [k, v] of Object.entries(q)) p[k] = String(v)
  p.sign = (await hmac(ctx.creds.app_secret ?? '', path + Object.keys(p).sort().map(k => k + p[k]).join(''))).toUpperCase()
  return `${host}${path}?${new URLSearchParams(p)}`
}
async function lazadaTokens(ctx: Ctx, path: string, q: Record<string, string>) {
  const r = await json(ctx, await lazadaUrl(ctx, path, q, 'https://auth.lazada.com/rest', false))
  if (!r.body.access_token) throw new NeedsReauth(`Lazada sign-in failed: ${r.body.message ?? r.body.code ?? 'no token returned'}`)
  await ctx.save({ access_token: r.body.access_token, refresh_token: r.body.refresh_token, expires_at: String(ctx.now() + num(r.body.expires_in)), refresh_expires_at: String(ctx.now() + num(r.body.refresh_expires_in)) })
}
async function lazadaGet(ctx: Ctx, path: string, q: Record<string, string | number>) {
  if (num(ctx.creds.expires_at) < ctx.now() + 3600) await lazadaTokens(ctx, '/auth/token/refresh', { refresh_token: ctx.creds.refresh_token })
  for (let i = 0; ; i++) {
    const r = await json(ctx, await lazadaUrl(ctx, path, q))
    if (String(r.body.code) === '0') return r.body.data
    if (/limit/i.test(r.body.code ?? '') && i < 4) { await sleep(1100); continue }
    throw new (/token/i.test(r.body.code ?? '') ? NeedsReauth : Error)(`Lazada: ${r.body.message ?? r.body.code}`)
  }
}
const lazTime = (s: string) => new Date(String(s).replace(/^(\S+) (\S+) ([+-]\d\d)(\d\d)$/, '$1T$2$3:$4')).toISOString()
export function lazadaOrder(o: J, lines: J[]): Order | null {
  const dead = /cancel|failed/i, live = lines.filter(l => !dead.test(l.status))
  const use = live.length ? live : lines
  if (!use.length) return null
  const items = use.map(l => {
    const gross = r2(num(l.item_price)), net = Math.max(0, r2(gross - num(l.voucher_seller))), back = /^returned$/i.test(l.status)
    return { line_key: String(l.order_item_id), sku: skuKey(l.sku, l.name, l.variation), name: [l.name, l.variation].filter(Boolean).join(' / '), qty: 1, gross, net, refund_qty: back ? 1 : 0, refund_amount: back ? net : 0 }
  })
  const st = use.map(l => String(l.status).toLowerCase())
  const group = !live.length ? 'cancelled' : st.every(s => s === 'returned') ? 'returned' : st.every(s => s === 'unpaid') ? 'unpaid' : st.every(s => ['delivered', 'confirmed', 'returned'].includes(s)) ? 'completed' : st.some(s => /shipped|delivered/.test(s) && s !== 'ready_to_ship') ? 'shipped' : 'processing'
  return { order_id: String(o.order_number ?? o.order_id), ordered_at: lazTime(o.created_at), status_raw: [...new Set(st)].join(', '), status_group: group, currency: use[0].currency ?? 'SGD', items }
}
async function* lazada(ctx: Ctx, from: number, to: number) {
  for (let offset = 0; ; offset += 50) {
    const d = await lazadaGet(ctx, '/orders/get', { update_after: iso(from), update_before: iso(to), sort_by: 'updated_at', sort_direction: 'ASC', limit: 50, offset })
    const os: J[] = d.orders ?? []
    if (os.length) {
      const it: J[] = await lazadaGet(ctx, '/orders/items/get', { order_ids: `[${os.map(o => o.order_id).join(',')}]` })
      const by = new Map(it.map(x => [String(x.order_id), x.order_items ?? []]))
      yield os.map(o => lazadaOrder(o, by.get(String(o.order_id)) ?? [])).filter(Boolean) as Order[]
    }
    if (os.length < 50) return
    if (offset >= 4900) throw new Error('Lazada returned more orders than it allows in one request window.')
  }
}

/* ---------- TikTok Shop ---------- */
const TT = 'https://open-api.tiktokglobalshop.com'
export async function tiktokUrl(ctx: Ctx, path: string, q: Record<string, string | number> = {}, body = '') {
  const p: Record<string, string> = { app_key: ctx.creds.app_key ?? '', timestamp: String(Math.floor(ctx.now())) }
  for (const [k, v] of Object.entries(q)) if (v !== '') p[k] = String(v)
  const s = ctx.creds.app_secret ?? ''
  p.sign = await hmac(s, s + path + Object.keys(p).sort().map(k => k + p[k]).join('') + body + s)
  return `${TT}${path}?${new URLSearchParams(p)}`
}
async function tiktokTokens(ctx: Ctx, path: string, q: Record<string, string>) {
  const r = await json(ctx, `https://auth.tiktok-shops.com${path}?${new URLSearchParams({ app_key: ctx.creds.app_key, app_secret: ctx.creds.app_secret, ...q })}`)
  const d = r.body.data
  if (!d?.access_token) throw new NeedsReauth(`TikTok Shop sign-in failed: ${r.body.message ?? 'no token returned'}`)
  // access_token_expire_in is a point in time, not a duration
  await ctx.save({ access_token: d.access_token, refresh_token: d.refresh_token, expires_at: String(d.access_token_expire_in), refresh_expires_at: String(d.refresh_token_expire_in) })
}
async function tiktokCall(ctx: Ctx, method: 'GET' | 'POST', path: string, q: Record<string, string | number> = {}, payload?: J) {
  if (num(ctx.creds.expires_at) < ctx.now() + 3600) await tiktokTokens(ctx, '/api/v2/token/refresh', { refresh_token: ctx.creds.refresh_token, grant_type: 'refresh_token' })
  const body = payload ? JSON.stringify(payload) : ''
  const r = await json(ctx, await tiktokUrl(ctx, path, q, body), { method, headers: { 'Content-Type': 'application/json', 'x-tts-access-token': ctx.creds.access_token }, ...(body ? { body } : {}) })
  if (r.body.code !== 0) throw new (/token|auth/i.test(r.body.message ?? '') ? NeedsReauth : Error)(`TikTok Shop: ${r.body.message ?? r.body.code}`)
  return r.body.data ?? {}
}
export function tiktokOrder(o: J, back: Set<string> = new Set()): Order | null {
  if (o.is_sample_order) return null
  const all: J[] = o.line_items ?? [], live = all.filter(l => l.display_status !== 'CANCELLED'), use = live.length ? live : all
  if (!use.length) return null
  const items = use.map(l => {
    const gross = r2(num(l.original_price)), net = Math.max(0, r2(gross - num(l.seller_discount))), b = back.has(String(l.id))
    return { line_key: String(l.id), sku: skuKey(l.seller_sku, l.product_name, l.sku_name), name: [l.product_name, l.sku_name].filter(Boolean).join(' / '), qty: 1, gross, net, refund_qty: b ? 1 : 0, refund_amount: b ? net : 0 }
  })
  const s = String(o.status)
  const group = s === 'UNPAID' ? 'unpaid' : s === 'CANCELLED' || !live.length ? 'cancelled' : ['COMPLETED', 'DELIVERED'].includes(s) ? 'completed' : ['IN_TRANSIT', 'PARTIALLY_SHIPPING'].includes(s) ? 'shipped' : 'processing'
  return { order_id: String(o.id), ordered_at: iso(num(o.create_time)), status_raw: s, status_group: group, currency: use[0].currency ?? o.payment?.currency ?? 'SGD', items }
}
async function* tiktok(ctx: Ctx, from: number, to: number) {
  const shop_cipher = ctx.creds.shop_cipher, back = new Map<string, Set<string>>(), done = new Set<string>()
  for (let t = ''; ;) {
    const r = await tiktokCall(ctx, 'POST', '/return_refund/202309/returns/search', { shop_cipher, page_size: 50, page_token: t }, { update_time_ge: Math.floor(to - 60 * 86400), update_time_lt: Math.floor(to) })
    for (const x of r.return_orders ?? []) if (/COMPLETE|SUCCESS/.test(String(x.return_status))) {
      const s = back.get(String(x.order_id)) ?? new Set<string>(); for (const l of x.return_line_items ?? []) s.add(String(l.order_line_item_id)); back.set(String(x.order_id), s)
    }
    if (!(t = r.next_page_token ?? '')) break
  }
  const map = (os: J[]) => os.map(o => { done.add(String(o.id)); return tiktokOrder(o, back.get(String(o.id))) }).filter(Boolean) as Order[]
  for (let t = ''; ;) {
    const r = await tiktokCall(ctx, 'POST', '/order/202309/orders/search', { shop_cipher, page_size: 50, page_token: t, sort_field: 'update_time', sort_order: 'ASC' }, { update_time_ge: Math.floor(from), update_time_lt: Math.floor(to) })
    yield map(r.orders ?? [])
    if (!(t = r.next_page_token ?? '')) break
  }
  for (const c of chunk([...back.keys()].filter(s => !done.has(s)), 50)) yield map((await tiktokCall(ctx, 'GET', '/order/202309/orders', { shop_cipher, ids: c.join(',') })).orders ?? [])
}

/* ---------- Shared entry points ---------- */
export const KEYS: Record<string, string[]> = { shopify: ['client_id', 'client_secret', 'admin_token'], shopee: ['partner_id', 'partner_key'], lazada: ['app_key', 'app_secret'], tiktok: ['app_key', 'app_secret', 'service_id'] }
export const fetchOrders = (kind: string, ctx: Ctx, from: number, to: number) => ({ shopify, shopee, lazada, tiktok } as J)[kind](ctx, from, to) as AsyncGenerator<Order[]>
export async function authorizeUrl(kind: string, ctx: Ctx, callback: string, state: string) {
  if (kind === 'shopee') return await shopeeUrl(ctx, '/api/v2/shop/auth_partner', { redirect: `${callback}/${state}` }, false)
  if (kind === 'lazada') return `https://auth.lazada.com/oauth/authorize?${new URLSearchParams({ response_type: 'code', force_auth: 'true', redirect_uri: callback, client_id: ctx.creds.app_key, state })}`
  if (kind === 'tiktok') return `https://services.tiktokshop.com/open/authorize?${new URLSearchParams({ service_id: ctx.creds.service_id, state })}`
  throw new Error('This shop connects with its keys alone.')
}
export async function finishAuth(kind: string, ctx: Ctx, q: URLSearchParams) {
  const code = q.get('code') ?? ''
  if (!code) throw new Error('The platform did not return an authorisation code.')
  if (kind === 'shopee') {
    const shop_id = q.get('shop_id'); if (!shop_id) throw new Error('Sign in with the shop account, not a main account, so Shopee returns a shop ID.')
    await ctx.save({ shop_id }); await shopeeTokens(ctx, '/api/v2/auth/token/get', { code, shop_id: Number(shop_id), partner_id: Number(ctx.creds.partner_id) })
  } else if (kind === 'lazada') await lazadaTokens(ctx, '/auth/token/create', { code })
  else if (kind === 'tiktok') {
    await tiktokTokens(ctx, '/api/v2/token/get', { auth_code: code, grant_type: 'authorized_code' })
    const shops = (await tiktokCall(ctx, 'GET', '/authorization/202309/shops')).shops ?? [], sg = shops.find((s: J) => s.region === 'SG') ?? shops[0]
    if (!sg) throw new Error('TikTok Shop returned no authorised shop.')
    await ctx.save({ shop_cipher: sg.cipher })
  }
}
export async function testShopify(ctx: Ctx) { return (await shopifyGql(ctx, '{shop{name currencyCode} currentAppInstallation{accessScopes{handle}}}', {})) }
