import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { open, ADMIN, EDITOR, VIEWER, OUTSIDER } from './db.mjs'
let db
const order = (id, at, items, status = 'completed') => ({ order_id: id, ordered_at: at, status_raw: status, status_group: status, currency: 'SGD', items: items.map((i, n) => ({ line_key: 'l' + n, name: i[0], sku: i[0], qty: i[1], gross: i[2], net: i[2], refund_qty: i[3] ?? 0, refund_amount: i[4] ?? 0 })) })
const batch = async (p, kind = 'orders') => (await db.query(`insert into import_batches(platform_id,kind,file_name) values ($1,$2,'f.csv') returning id`, [p, kind])).rows[0].id
const day = async (d, p, extra = {}) => (await db.rpc('daily_sales', { p_from: d, p_to: d, ...extra })).find(r => r.platform === p)
before(async () => { db = await open() })

test('demo data loads, is blocked from mixing with real data, and clears completely', async () => {
  await db.as(ADMIN, async () => {
    await db.rpc('seed_demo')
    assert.equal((await db.rpc('data_status')).demo, true)
    const y = (await db.query(`select ((now() at time zone 'Asia/Singapore')::date - 1)::text d`)).rows[0].d
    assert.equal((await db.rpc('daily_sales', { p_from: y, p_to: y })).length, 5)
    await assert.rejects(db.rpc('ingest_orders', { p_platform: 1, p_batch: null, p_source: 'import', p_orders: [order('x', '2026-12-01T00:00:00Z', [['A', 1, 10]])] }), /demonstration data/)
    const n = await db.query(`select count(*)::int n, pg_size_pretty(pg_total_relation_size('orders')) s from orders`); console.log('demo orders', n.rows[0])
    await db.rpc('clear_demo')
    for (const t of ['orders', 'order_items', 'products', 'brands', 'categories', 'daily_sales_aggregates', 'sales_targets', 'platform_sku_mappings']) assert.equal((await db.query(`select count(*)::int n from ${t}`)).rows[0].n, 0, t)
    assert.equal((await db.rpc('data_status')).demo, false)
  })
})
test('orders: multi-item order counts once, re-upload changes nothing, late order falls on the Singapore date', async () => {
  await db.as(EDITOR, async () => {
    const o = [order('S1', '2026-11-30T17:00:00Z', [['A', 2, 20], ['B', 1, 15]]), order('S2', '2026-12-01T03:00:00Z', [['A', 1, 10]]), order('S3', '2026-12-01T03:00:00Z', [['A', 5, 50]], 'cancelled')]
    const b = await batch(1)
    let r = await db.rpc('ingest_orders', { p_platform: 1, p_batch: b, p_source: 'import', p_orders: o }); assert.equal(r.inserted, 3); assert.equal(r.errors.length, 0)
    r = await db.rpc('ingest_orders', { p_platform: 1, p_batch: await batch(1), p_source: 'import', p_orders: o }); assert.equal(r.unchanged, 3); assert.equal(r.inserted, 0)
    const d = await day('2026-12-01', 1); assert.deepEqual([d.units, d.orders, Number(d.revenue)], [4, 2, 45])
  })
})
test('same order ID on two platforms is two orders', async () => {
  await db.as(EDITOR, async () => {
    await db.rpc('ingest_orders', { p_platform: 2, p_batch: await batch(2), p_source: 'import', p_orders: [order('S1', '2026-12-01T03:00:00Z', [['A', 1, 9]])] })
    assert.equal((await day('2026-12-01', 2)).orders, 1); assert.equal((await day('2026-12-01', 1)).orders, 2)
  })
})
test('refund reduces units and revenue; reversing that import restores the original order', async () => {
  await db.as(EDITOR, async () => {
    const b = await batch(1)
    const r = await db.rpc('ingest_orders', { p_platform: 1, p_batch: b, p_source: 'import', p_orders: [order('S2', '2026-12-01T03:00:00Z', [['A', 1, 10, 1, 10]]), order('S9', '2026-12-01T05:00:00Z', [['A', 1, 10]])] })
    assert.deepEqual([r.updated, r.inserted], [1, 1])
    let d = await day('2026-12-01', 1); assert.deepEqual([d.units, d.orders, Number(d.revenue)], [4, 3, 45])
    assert.deepEqual(await db.rpc('reverse_batch', { p_batch: b }), { removed: 1, restored: 1, kept: 0 })
    d = await day('2026-12-01', 1); assert.deepEqual([d.units, d.orders, Number(d.revenue)], [4, 2, 45])
    await assert.rejects(db.rpc('reverse_batch', { p_batch: b }), /already been reversed/)
  })
})
test('reversing an old import keeps orders that a newer sync has updated', async () => {
  await db.as(EDITOR, async () => {
    const b = await batch(1); await db.rpc('ingest_orders', { p_platform: 1, p_batch: b, p_source: 'import', p_orders: [order('K1', '2026-12-05T03:00:00Z', [['A', 1, 10]])] })
    await db.rpc('ingest_orders', { p_platform: 1, p_batch: null, p_source: 'api', p_orders: [order('K1', '2026-12-05T03:00:00Z', [['A', 1, 12]])] })
    assert.equal((await db.rpc('reverse_batch', { p_batch: b })).kept, 1); assert.equal(Number((await day('2026-12-05', 1)).revenue), 12)
  })
})
test('daily totals: whole-shop total wins over SKU rows, orders unknown when not reported, order data supersedes both', async () => {
  await db.as(EDITOR, async () => {
    const b = await batch(3, 'daily')
    await db.rpc('ingest_daily', { p_platform: 3, p_batch: b, p_source: 'import', p_rows: [{ date: '2026-12-02', sku: 'A', name: 'A', units: 3, orders: 2, revenue: 30 }, { date: '2026-12-02', sku: 'B', name: 'B', units: 1, orders: 1, revenue: 5 }] })
    let d = await day('2026-12-02', 3); assert.equal(d.orders, null); assert.deepEqual([d.units, Number(d.revenue)], [4, 35])
    await db.rpc('ingest_daily', { p_platform: 3, p_batch: null, p_source: 'manual', p_rows: [{ date: '2026-12-02', sku: '', name: null, units: 5, orders: 2, revenue: 40 }] })
    d = await day('2026-12-02', 3); assert.deepEqual([d.units, d.orders, Number(d.revenue)], [5, 2, 40])
    await db.rpc('ingest_orders', { p_platform: 3, p_batch: await batch(3), p_source: 'import', p_orders: [order('T1', '2026-12-02T03:00:00Z', [['A', 1, 11]])] })
    d = await day('2026-12-02', 3); assert.deepEqual([d.units, d.orders, Number(d.revenue)], [1, 1, 11])
    assert.equal((await db.rpc('data_status')).platforms.find(p => p.platform === 3).superseded_days, 1)
    assert.equal((await db.rpc('reverse_batch', { p_batch: b })).removed, 2)
  })
})
test('bundles and multipacks: one sale, several product units, revenue counted once; mapping applies to past sales', async () => {
  await db.as(EDITOR, async () => {
    const p = async (s, b) => (await db.query(`insert into products(master_sku,name,is_bundle) values ($1,$1,$2) returning id`, [s, b])).rows[0].id
    const single = await p('BOTTLE', false), duo = await p('DUO', true)
    await db.query(`insert into bundle_components values ($1,$2,2)`, [duo, single])
    await db.rpc('ingest_orders', { p_platform: 4, p_batch: await batch(4), p_source: 'import', p_orders: [order('K1', '2026-12-03T03:00:00Z', [['k-duo', 1, 18], ['k-single', 1, 10]]), order('K2', '2026-12-03T04:00:00Z', [['k-3pack', 1, 27]])] })
    await db.query(`insert into platform_sku_mappings(platform_id,platform_sku,product_id,units_per_sale) values (4,'k-duo',$1,1),(4,'k-single',$2,1),(4,'k-3pack',$2,3)`, [duo, single])
    const d = await day('2026-12-03', 4); assert.deepEqual([d.units, d.base_units, d.orders, Number(d.revenue)], [3, 6, 2, 55])
    const s = await db.rpc('sku_sales', { p_from: '2026-12-03', p_to: '2026-12-03', p_platforms: [4] })
    const b = s.rows.find(r => r.sku === 'BOTTLE'); assert.deepEqual([b.units, b.base_units, b.orders, Number(b.revenue)], [2, 4, 2, 37])
    assert.equal(s.rows.find(r => r.sku === 'DUO').units, 1); assert.equal(s.via_bundles[0].units, 2)
    assert.equal((await day('2026-12-03', 4, { p_products: [duo] })).orders, 1)
    await assert.rejects(db.query(`insert into products(master_sku,name) values (' bottle ','dup')`), /products_master_sku_key/)
  })
})
test('bad records are reported and the rest still import', async () => {
  await db.as(EDITOR, async () => {
    const r = await db.rpc('ingest_orders', { p_platform: 5, p_batch: await batch(5), p_source: 'import', p_orders: [order('G1', '2026-12-04T03:00:00Z', [['A', 1, 10]]), order('G2', 'not a date', [['A', 1, 10]]), order('G3', '2026-12-04T03:00:00Z', [])] })
    assert.equal(r.inserted, 1); assert.equal(r.errors.length, 2)
  })
})
test('status settings change what counts', async () => {
  await db.as(ADMIN, () => db.query(`update app_settings set included_statuses='{processing,shipped,completed,cancelled}'`))
  assert.equal((await db.as(VIEWER, () => day('2026-12-01', 1))).orders, 3)
  await db.as(ADMIN, () => db.query(`update app_settings set included_statuses='{processing,shipped,completed}'`))
})
test('access: strangers see nothing, viewers cannot write, only admins manage people, keys are unreachable', async () => {
  await db.as(OUTSIDER, async () => { assert.deepEqual(await db.rpc('daily_sales', { p_from: '2026-01-01', p_to: '2026-12-31' }), []); assert.equal((await db.query('select * from products')).rows.length, 0) })
  await db.as(VIEWER, async () => {
    assert.ok((await db.rpc('daily_sales', { p_from: '2026-12-01', p_to: '2026-12-01' })).length)
    await assert.rejects(db.query(`insert into products(master_sku,name) values ('V','V')`), /row-level security/)
    const r = await db.rpc('ingest_orders', { p_platform: 1, p_batch: null, p_source: 'import', p_orders: [order('V1', '2026-12-01T03:00:00Z', [['A', 1, 1]])] }); assert.equal(r.inserted, 0); assert.equal(r.errors.length, 1)
    assert.equal((await db.query(`update profiles set role='admin' where id='${VIEWER}'`)).affectedRows, 0)
    assert.equal((await db.query(`delete from orders`)).affectedRows, 0)
    await assert.rejects(db.rpc('clear_demo'), /Only an Admin/)
  })
  await db.as(EDITOR, async () => { assert.equal((await db.query(`update app_settings set included_statuses='{unpaid}'`)).affectedRows, 0); await assert.rejects(db.query(`insert into user_invites values ('x@x.com','admin')`), /permission denied/) })
  await db.as(ADMIN, async () => { await assert.rejects(db.query(`select integration_secret_get('a')`), /permission denied/); await assert.rejects(db.query('select * from vault.secrets'), /permission denied/); assert.equal((await db.query(`update profiles set role='viewer' where id='${ADMIN}'`)).affectedRows, 0) })
  await db.as(null, async () => { await assert.rejects(db.query('select * from orders'), /permission denied/); await assert.rejects(db.rpc('daily_sales', { p_from: '2026-01-01', p_to: '2026-12-31' }), /permission denied/) }, 'anon')
  await db.as(null, async () => { await db.query(`select integration_secret_set('t','v')`); assert.equal((await db.query(`select integration_secret_get('t') v`)).rows[0].v, 'v') }, 'service_role')
})
