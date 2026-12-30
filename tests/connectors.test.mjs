import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { register } from 'tsx/esm/api'
register()
const C = await import('../supabase/functions/tracker-api/connectors.ts')
const T = 1798600000
const mk = (creds, routes, config = {}) => { const calls = []; const ctx = { creds: { ...creds }, config, now: () => T, save: async c => { Object.assign(ctx.creds, c) }, fetch: async (u, i) => { const url = new URL(u); calls.push({ url, init: i }); const h = routes[url.pathname]; if (!h) throw new Error('unexpected call ' + url.pathname); const b = h(url, i ? i.body : undefined, calls); return new Response(typeof b === 'string' ? b : JSON.stringify(b), { status: b.__status ?? 200 }) } }; return { ctx, calls } }
const all = async g => { const o = []; for await (const p of g) o.push(...p); return o }
const h = (k, m) => createHmac('sha256', k).update(m).digest('hex')
const m = (a) => ({ shopMoney: { amount: String(a), currencyCode: 'SGD' } })

test('Shopify: exchanges keys for a token, pages, removes GST, discounts and refunds from revenue', async () => {
  const line = (id, sku, q, g, d, t) => ({ id, sku, name: 'N ' + id, title: 'N', variantTitle: null, quantity: q, originalTotalSet: m(g), discountAllocations: d ? [{ allocatedAmountSet: m(d) }] : [], taxLines: t ? [{ priceSet: m(t) }] : [] })
  const ord = (n, x = {}) => ({ id: 'gid/' + n, name: n, createdAt: '2026-12-01T02:00:00Z', cancelledAt: null, test: false, taxesIncluded: true, displayFinancialStatus: 'PAID', displayFulfillmentStatus: 'FULFILLED', lineItems: { pageInfo: { hasNextPage: false }, nodes: [line('1', 'A', 2, 109, 0, 9), line('2', '', 1, 54.5, 10.9, 3.6)] }, refunds: [], ...x })
  const { ctx, calls } = mk({ client_id: 'id', client_secret: 'sec' }, { '/admin/oauth/access_token': () => ({ access_token: 'tok', expires_in: 86399 }), '/admin/api/2026-10/graphql.json': (u, b) => JSON.parse(b).variables.after
    ? { data: { orders: { pageInfo: { hasNextPage: false }, nodes: [ord('#3', { cancelledAt: 'x' }), ord('#4', { test: true })] } } }
    : { data: { orders: { pageInfo: { hasNextPage: true, endCursor: 'c' }, nodes: [ord('#1'), ord('#2', { refunds: [{ refundLineItems: { nodes: [{ quantity: 1, subtotalSet: m(54.5), totalTaxSet: m(4.5), lineItem: { id: '1' } }] } }] })] } } } }, { shop: 'kalahealth' })
  const o = await all(C.fetchOrders('shopify', ctx, T - 100, T))
  assert.deepEqual(o.map(x => [x.order_id, x.status_group]), [['#1', 'completed'], ['#2', 'completed'], ['#3', 'cancelled']])
  assert.deepEqual(o[0].items.map(i => [i.sku, i.net]), [['A', 100], ['name:N', 40]])
  assert.deepEqual([o[1].items[0].refund_qty, o[1].items[0].refund_amount], [1, 50])
  assert.equal(calls[0].url.host, 'kalahealth.myshopify.com'); assert.equal(calls.filter(c => c.url.pathname.includes('oauth')).length, 1)
})
test('Shopify: a store address cannot point elsewhere', async () => { const { ctx } = mk({ client_id: 'a', client_secret: 'b' }, {}, { shop: 'evil.com/x' }); await assert.rejects(C.testShopify(ctx), /not valid/) })
test('Shopee: refreshes token, signs, merges returns, reads returned orders outside the window', async () => {
  const det = { O1: { order_sn: 'O1', create_time: T - 1000, order_status: 'COMPLETED', currency: 'SGD', item_list: [{ item_id: 1, model_id: 2, item_name: 'P', model_name: 'L', item_sku: 'X', model_sku: 'X-L', model_quantity_purchased: 2, model_original_price: 12, model_discounted_price: 10 }] }, O2: { order_sn: 'O2', create_time: T - 9e5, order_status: 'COMPLETED', currency: 'SGD', item_list: [{ item_id: 5, model_id: 0, item_name: 'Q', item_sku: '', model_quantity_purchased: 1, model_original_price: 8, model_discounted_price: 8 }] } }
  const { ctx, calls } = mk({ partner_id: '99', partner_key: 'pk', shop_id: '7', refresh_token: 'r', expires_at: '0' }, {
    '/api/v2/auth/access_token/get': () => ({ access_token: 'AT', refresh_token: 'R2', expire_in: 14400, error: '' }),
    '/api/v2/returns/get_return_list': u => ({ error: '', response: { more: false, return: Number(u.searchParams.get('create_time_to')) >= T - 1 ? [{ order_sn: 'O1', status: 'REFUND_PAID', refund_amount: 10, item: [{ item_id: 1, model_id: 2, amount: 1, refund_amount: 10 }] }, { order_sn: 'O2', status: 'ACCEPTED', refund_amount: 8, item: [{ item_id: 5, model_id: 0, amount: 1 }] }] : [] } }),
    '/api/v2/order/get_order_list': () => ({ error: '', response: { more: false, order_list: [{ order_sn: 'O1' }] } }),
    '/api/v2/order/get_order_detail': u => ({ error: '', response: { order_list: u.searchParams.get('order_sn_list').split(',').map(s => det[s]) } }) })
  const o = await all(C.fetchOrders('shopee', ctx, T - 3600, T))
  assert.deepEqual(o.map(x => x.order_id), ['O1', 'O2']); assert.deepEqual(o[0].items[0], { line_key: '1:2#1', sku: 'X-L', name: 'P / L', qty: 2, gross: 24, net: 20, refund_qty: 1, refund_amount: 10 })
  assert.equal(o[1].items[0].sku, 'name:Q'); assert.equal(ctx.creds.refresh_token, 'R2')
  const c = calls.find(c => c.url.pathname.endsWith('get_order_list')).url; assert.equal(c.searchParams.get('sign'), h('pk', `99/api/v2/order/get_order_list${T}AT7`))
})
test('Lazada: signs, skips cancelled units, marks returns, keeps long IDs exact', async () => {
  const { ctx, calls } = mk({ app_key: 'k', app_secret: 's', access_token: 't', expires_at: String(T + 9e5) }, {
    '/rest/orders/get': () => `{"code":"0","data":{"orders":[{"order_id":123456789012345678,"order_number":123456789012345678,"created_at":"2026-12-01 23:30:00 +0800"}]}}`,
    '/rest/orders/items/get': () => `{"code":"0","data":[{"order_id":123456789012345678,"order_items":[{"order_item_id":1,"sku":"A","name":"P","item_price":20,"voucher_seller":2,"voucher_platform":3,"paid_price":15,"status":"delivered","currency":"SGD"},{"order_item_id":2,"sku":"A","name":"P","item_price":20,"status":"canceled","currency":"SGD"},{"order_item_id":3,"sku":"B","name":"Q","item_price":9,"status":"returned","currency":"SGD"}]}]}` })
  const [o] = await all(C.fetchOrders('lazada', ctx, T - 3600, T))
  assert.equal(o.order_id, '123456789012345678'); assert.equal(o.ordered_at, '2026-12-01T15:30:00.000Z'); assert.equal(o.status_group, 'completed')
  assert.deepEqual(o.items.map(i => [i.sku, i.net, i.refund_amount]), [['A', 18, 0], ['B', 9, 9]])
  const u = calls[1].url; assert.equal(u.searchParams.get('order_ids'), '[123456789012345678]')
  const p = [...u.searchParams].filter(([k]) => k !== 'sign').sort(([a], [b]) => a < b ? -1 : 1).map(([k, v]) => k + v).join(''); assert.equal(u.searchParams.get('sign'), h('s', '/orders/items/get' + p).toUpperCase())
})
test('TikTok Shop: signs the body, skips samples, applies returns', async () => {
  const L = (id, x = {}) => ({ id, seller_sku: 'S', product_name: 'P', sku_name: 'V', original_price: '20', seller_discount: '3', platform_discount: '2', sale_price: '15', currency: 'SGD', display_status: 'COMPLETED', ...x })
  const { ctx, calls } = mk({ app_key: 'k', app_secret: 's', access_token: 't', shop_cipher: 'c', expires_at: String(T + 9e5) }, {
    '/return_refund/202309/returns/search': () => ({ code: 0, data: { return_orders: [{ order_id: '1', return_status: 'RETURN_OR_REFUND_REQUEST_COMPLETE', return_line_items: [{ order_line_item_id: '12' }] }] } }),
    '/order/202309/orders/search': () => ({ code: 0, data: { orders: [{ id: '1', create_time: T - 50, status: 'COMPLETED', line_items: [L('11'), L('12'), L('13', { display_status: 'CANCELLED' })] }, { id: '2', is_sample_order: true, create_time: T, status: 'COMPLETED', line_items: [L('21')] }], next_page_token: '' } }) })
  const o = await all(C.fetchOrders('tiktok', ctx, T - 3600, T)); assert.equal(o.length, 1)
  assert.deepEqual(o[0].items.map(i => [i.net, i.refund_qty]), [[17, 0], [17, 1]])
  const c = calls[1], p = [...c.url.searchParams].filter(([k]) => k !== 'sign').sort(([a], [b]) => a < b ? -1 : 1).map(([k, v]) => k + v).join('')
  assert.equal(c.url.searchParams.get('sign'), h('s', 's' + c.url.pathname + p + c.init.body + 's')); assert.equal(c.init.headers['x-tts-access-token'], 't')
})
test('expired authorisation is reported as needing a new sign-in', async () => {
  const { ctx } = mk({ partner_id: '9', partner_key: 'k', expires_at: '0' }, { '/api/v2/auth/access_token/get': () => ({ error: 'error_auth', message: 'Invalid refresh_token' }) })
  await assert.rejects(all(C.fetchOrders('shopee', ctx, T - 10, T)), C.NeedsReauth)
})
