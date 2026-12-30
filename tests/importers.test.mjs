import { test } from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'tsx/esm/api'
register()
const I = await import('../lib/importers.ts')
const run = (grid, platform) => { const t = I.toTable(grid), m = I.autoMap(t.headers, 'orders'); assert.equal(I.guessKind(t.headers), 'orders'); return I.buildOrders(t.rows, m, platform, t.firstRow) }

test('Shopee export: two lines in one order, a returned unit, a cancelled order', () => {
  const r = run([['Order ID', 'Order Status', 'Return / Refund Status', 'Order Creation Date', 'Parent SKU Reference No.', 'Product Name', 'SKU Reference No.', 'Variation Name', 'Original Price', 'Deal Price', 'Quantity', 'Returned quantity', 'Product Subtotal'],
    ['2611A', 'Completed', '', '2026-11-30 23:50', 'P', 'Tabs', 'T-60', '60s', '50.00', '45.00', '2', '1', '90.00'], ['2611A', 'Completed', '', '2026-11-30 23:50', 'P2', 'Bar', '', '', '10', '8', '1', '0', '8'], ['2611B', 'Cancelled', '', '2026-12-01 09:00', 'P', 'Tabs', 'T-60', '60s', '50', '45', '1', '0', '45']], 'shopee')
  assert.equal(r.issues.length, 0); assert.equal(r.orders[0].ordered_at, '2026-11-30T15:50:00.000Z')
  assert.deepEqual(r.orders[0].items.map(i => [i.sku, i.qty, i.net, i.refund_qty, i.refund_amount]), [['T-60', 2, 90, 1, 45], ['P2', 1, 8, 0, 0]]); assert.equal(r.orders[1].status_group, 'cancelled')
})
test('Lazada export: one row per unit, seller discount off, cancelled unit out, repeated row ignored', () => {
  const H = ['orderItemId', 'sellerSku', 'lazadaSku', 'createTime', 'orderNumber', 'itemName', 'variation', 'paidPrice', 'unitPrice', 'sellerDiscountTotal', 'status']
  const r = run([H, ['1', 'A', 'x', '12 Nov 2026 10:20', '77', 'Tabs', '', '15', '20', '-2', 'delivered'], ['2', 'A', 'x', '12 Nov 2026 10:20', '77', 'Tabs', '', '18', '20', '-2', 'delivered'], ['3', 'B', 'x', '12 Nov 2026 10:20', '77', 'Bar', '', '9', '9', '0', 'canceled'], ['1', 'A', 'x', '12 Nov 2026 10:20', '77', 'Tabs', '', '15', '20', '-2', 'delivered'], ['4', 'B', 'x', '13 Nov 2026 10:20', '78', 'Bar', '', '9', '9', '0', 'pending']], 'lazada')
  assert.equal(r.skipped, 1); assert.deepEqual(r.orders[0].items.map(i => [i.sku, i.qty, i.net]), [['A', 2, 36]]); assert.deepEqual(r.orders.map(o => o.status_group), ['completed', 'processing'])
})
test('TikTok Shop export: explanation row skipped, day/month dates, platform discount not deducted', () => {
  const r = run([['Order ID', 'Order Status', 'Order Substatus', 'Cancelation/Return Type', 'SKU ID', 'Seller SKU', 'Product Name', 'Variation', 'Quantity', 'Sku Quantity of return', 'SKU Unit Original Price', 'SKU Subtotal Before Discount', 'SKU Platform Discount', 'SKU Seller Discount', 'SKU Subtotal After Discount', 'Created Time'],
    ['Platform unique order ID.', 'Current order status.', '', '', 'Platform SKU ID.', 'Seller sku', 'Platform product name.', '', 'SKU sold quantity in the order.', '', '', '', '', '', '', 'The time when the order status changes to be created.'],
    ['5779', 'Completed', '', '', '1', 'S', 'Tabs', 'Default', '2', '0', '20', '40', '5', '6', '29', '25/11/2026 14:03:00\t']], 'tiktok')
  assert.equal(r.issues.length, 0); assert.equal(r.orders.length, 1); assert.deepEqual([r.orders[0].items[0].net, r.orders[0].items[0].name, r.orders[0].ordered_at], [34, 'Tabs', '2026-11-25T06:03:00.000Z'])
})
test('Shopify export: order discount and included GST shared across lines, partial refund, continuation rows', () => {
  const H = ['Name', 'Financial Status', 'Fulfillment Status', 'Currency', 'Subtotal', 'Shipping', 'Taxes', 'Total', 'Discount Amount', 'Created at', 'Lineitem quantity', 'Lineitem name', 'Lineitem price', 'Lineitem sku', 'Lineitem discount', 'Cancelled at', 'Refunded Amount']
  const r = run([H, ['#1001', 'paid', 'fulfilled', 'SGD', '109.00', '0', '9.00', '109.00', '11', '2026-12-01 00:10:00 +0800', '2', 'Tabs', '50', 'T', '0', '', '0'], ['#1001', '', '', '', '', '', '', '', '', '', '1', 'Bar', '20', 'B', '0', '', ''],
    ['#1002', 'partially_refunded', 'fulfilled', 'SGD', '40', '5', '0', '45', '0', '2026-12-01 09:00:00 +0800', '1', 'Tabs', '40', 'T', '0', '', '10'], ['#1003', 'paid', '', 'USD', '1', '0', '0', '1', '0', '2026-12-01 09:00:00 +0800', '1', 'X', '1', 'X', '0', '', '0']], 'shopify')
  assert.deepEqual(r.orders[0].items.map(i => i.net), [83.33, 16.67]); assert.equal(r.orders[0].status_group, 'completed'); assert.equal(r.orders[1].items[0].refund_amount, 10); assert.equal(r.orders[1].items[0].refund_qty, 0)
  assert.match(r.issues[0].message, /USD/)
})
test('daily report: title rows skipped, totals row ignored, duplicate SKU rows leave orders unknown', () => {
  const t = I.toTable([['Product performance'], ['2026-12-01'], ['Seller SKU', 'Product Name', 'Units Sold', 'Orders', 'Revenue'], ['A', 'Tabs', '3', '2', 'S$1,120.50'], ['A', 'Tabs', '1', '1', '10'], ['B', 'Bar', 'x', '1', '5'], ['Total', '', '4', '3', '1130.5']])
  assert.equal(I.guessKind(t.headers), 'daily'); const r = I.buildDaily(t.rows, I.autoMap(t.headers, 'daily'), '2026-12-01', t.firstRow)
  assert.deepEqual(r.rows, [{ date: '2026-12-01', sku: 'A', name: 'Tabs', units: 4, orders: null, revenue: 1130.5 }]); assert.equal(r.issues[0].row, 6)
})
test('dates: rejects impossible ones and flags ambiguous files', () => {
  assert.equal(I.parseDate('31/02/2026'), null); assert.equal(I.parseDate('hello'), null); assert.equal(I.parseDate('12/25/2026 1:05 PM', 'mdy'), '2026-12-25T05:05:00.000Z')
  assert.equal(I.dateOrder(['12/25/2026']).order, 'mdy'); assert.equal(I.dateOrder(['01/02/2026']).sure, false)
})
