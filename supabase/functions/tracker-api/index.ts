import { createClient } from 'npm:@supabase/supabase-js@2'
import { authorizeUrl, type Creds, type Ctx, fetchOrders, finishAuth, KEYS, NeedsReauth, testShopify } from './connectors.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
const URL_ = env('SUPABASE_URL')
const db = createClient(URL_, env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } })
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS' }
const reply = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })
class Refused extends Error {}
const must = <T>(r: { data: T; error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); return r.data }
const rpc = async (n: string, a: Record<string, unknown>) => must(await db.rpc(n, a)) as any

async function context(platform: number) {
  const row = must(await db.from('integrations').select('*, platforms(kind,name)').eq('platform_id', platform).single()) as any
  const name = `integration_${platform}`
  const creds: Creds = JSON.parse((await rpc('integration_secret_get', { p_name: name })) ?? '{}')
  const ctx: Ctx = { creds, config: row.config, fetch, now: () => Date.now() / 1000,
    save: async c => { Object.assign(creds, c); await rpc('integration_secret_set', { p_name: name, p_value: JSON.stringify(creds) }) } }
  return { row, ctx, kind: row.platforms.kind as string }
}
const update = async (platform: number, v: Record<string, unknown>) => { must(await db.from('integrations').update({ ...v, updated_at: new Date().toISOString() }).eq('platform_id', platform)) }
const callbackUrl = (platform: number) => `${URL_}/functions/v1/tracker-api/callback/${platform}`

async function sync(platform: number) {
  const { row, ctx, kind } = await context(platform)
  if (!['connected', 'error'].includes(row.status)) throw new Refused('This shop is not connected yet.')
  if (!(await rpc('claim_sync', { p_platform: platform }))) throw new Refused('A sync is already running for this shop.')
  const log = must(await db.from('sync_logs').insert({ platform_id: platform }).select('id').single()) as { id: number }
  const started = Date.now(), t = { inserted: 0, updated: 0, unchanged: 0 }, problems: string[] = []
  let status = 'ok', message: string | null = null
  try {
    const floor = Date.parse(`${row.sync_from}T00:00:00+08:00`) / 1000, end = ctx.now()
    // Re-read the last hour so nothing slips between two syncs
    let at = row.synced_until ? Math.max(floor, Date.parse(row.synced_until) / 1000 - 3600) : floor
    while (at < end) {
      const to = Math.min(end, at + 5 * 86400)
      for await (const page of fetchOrders(kind, ctx, at, to)) {
        // Orders placed before the start date stay out, so they cannot replace imported daily totals
        const orders = page.filter(o => Date.parse(o.ordered_at) / 1000 >= floor)
        if (!orders.length) continue
        const r = await rpc('ingest_orders', { p_platform: platform, p_batch: null, p_source: 'api', p_orders: orders })
        t.inserted += r.inserted; t.updated += r.updated; t.unchanged += r.unchanged
        for (const e of r.errors) problems.push(`${e.record}: ${e.message}`)
      }
      if (problems.length) throw new Error(`${problems.length} order(s) could not be saved. First: ${problems[0]}`)
      at = to
      await update(platform, { synced_until: new Date(at * 1000).toISOString() })
      if (at < end && Date.now() - started > 80_000) { status = 'partial'; message = `Loaded up to ${new Date((at + 28800) * 1000).toISOString().slice(0, 10)}. The next sync carries on from there.`; break }
    }
    await update(platform, { status: 'connected', last_error: null, refresh_expires_at: ctx.creds.refresh_expires_at ? new Date(Number(ctx.creds.refresh_expires_at) * 1000).toISOString() : null })
  } catch (e) {
    status = 'error'; message = (e as Error).message
    await update(platform, { status: 'error', last_error: message + (e instanceof NeedsReauth && kind !== 'shopify' ? ' Connect the shop again.' : '') })
  } finally {
    await update(platform, { syncing_since: null, last_sync_at: new Date().toISOString() })
    must(await db.from('sync_logs').update({ ...t, status, message, finished_at: new Date().toISOString() }).eq('id', log.id))
  }
  return { status, message, ...t }
}

async function handle(b: any, role: string, origin: string) {
  const admin = () => { if (role !== 'admin') throw new Refused('Only an Admin can do this.') }
  const platform = Number(b.platform)
  switch (b.action) {
    case 'save_keys': {
      admin()
      const { row, ctx, kind } = await context(platform)
      const keys = Object.fromEntries(KEYS[kind].map(k => [k, String(b.keys?.[k] ?? '').trim()]).filter(([, v]) => v))
      if (kind === 'shopify' ? !(keys.admin_token || (keys.client_id && keys.client_secret)) : KEYS[kind].some(k => !keys[k])) throw new Refused('Fill in every key.')
      if (!/^\d{4}-\d{2}-\d{2}$/.test(b.sync_from ?? '')) throw new Refused('Choose the date to start from.')
      const config = kind === 'shopify' ? { ...row.config, shop: String(b.shop ?? row.config.shop).trim() } : row.config
      // New keys replace everything held before, including old tokens
      for (const k of Object.keys(ctx.creds)) delete ctx.creds[k]
      ctx.config = config
      await ctx.save(keys)
      await update(platform, { config, sync_from: b.sync_from, synced_until: null, status: 'keys_saved', last_error: null, refresh_expires_at: null })
      if (kind !== 'shopify') return { authorize: true }
      const d = await testShopify(ctx)
      const scopes = d.currentAppInstallation.accessScopes.map((s: any) => s.handle)
      if (!scopes.includes('read_orders')) throw new Refused('Shopify accepted the keys, but the app is missing the read_orders scope.')
      if (d.shop.currencyCode !== 'SGD') throw new Refused(`This store reports in ${d.shop.currencyCode}, but the tracker works in SGD.`)
      await update(platform, { status: 'connected' })
      return { connected: d.shop.name, all_orders: scopes.includes('read_all_orders') }
    }
    case 'authorize': {
      admin()
      const { ctx, kind } = await context(platform)
      const state = crypto.randomUUID()
      await rpc('oauth_state_put', { p_state: state, p_platform: platform, p_return: origin })
      return { url: await authorizeUrl(kind, ctx, callbackUrl(platform), state) }
    }
    case 'sync': if (role === 'viewer') throw new Refused('You need Editor access to sync.'); return await sync(platform)
    case 'auto_sync': admin(); await update(platform, { auto_sync: !!b.on }); return { ok: true }
    case 'disconnect': admin(); await rpc('integration_secret_delete', { p_name: `integration_${platform}` }); await update(platform, { status: 'not_connected', synced_until: null, last_error: null, refresh_expires_at: null }); return { ok: true }
    case 'add_person': {
      admin()
      const email = String(b.email ?? '').trim().toLowerCase()
      if (!/^\S+@\S+\.\S+$/.test(email) || !['admin', 'editor', 'viewer'].includes(b.role)) throw new Refused('Enter a valid email and role.')
      must(await db.from('user_invites').upsert({ email, role: b.role }))
      const password = [...crypto.getRandomValues(new Uint8Array(12))].map(x => 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789'[x % 54]).join('')
      const { error } = await db.auth.admin.createUser({ email, password, email_confirm: true })
      if (error) { await db.from('user_invites').delete().eq('email', email); throw new Refused(error.message) }
      return { email, password }
    }
  }
  throw new Refused('Unknown request.')
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  const url = new URL(req.url), cb = url.pathname.match(/\/callback\/(\d)(?:\/([0-9a-f-]{36}))?$/)
  if (req.method === 'GET' && cb) {
    const st = await rpc('oauth_state_take', { p_state: cb[2] ?? url.searchParams.get('state') ?? '' })
    if (!st || st.platform_id !== Number(cb[1])) return new Response('This connection link has expired. Go back to the tracker and connect again.', { status: 400 })
    const { ctx, kind } = await context(st.platform_id)
    let result = 'connected'
    try {
      await finishAuth(kind, ctx, url.searchParams)
      await update(st.platform_id, { status: 'connected', last_error: null, refresh_expires_at: new Date(Number(ctx.creds.refresh_expires_at) * 1000).toISOString() })
    } catch (e) { result = 'failed'; await update(st.platform_id, { status: 'error', last_error: (e as Error).message }) }
    return Response.redirect(`${st.return_to}/settings?tab=connections&result=${result}`, 302)
  }
  if (req.method !== 'POST') return reply({ error: 'Not found' }, 404)
  try {
    const cron = req.headers.get('x-cron-secret')
    if (cron) {
      if (cron !== (await rpc('integration_secret_get', { p_name: 'tracker_cron' }))) return reply({ error: 'Not allowed' }, 401)
      return reply(await sync(Number((await req.json()).platform)))
    }
    const { data: { user } } = await db.auth.getUser((req.headers.get('authorization') ?? '').replace(/^Bearer /i, ''))
    if (!user) return reply({ error: 'Sign in again.' }, 401)
    const { data: p } = await db.from('profiles').select('role,is_active').eq('id', user.id).maybeSingle()
    if (!p?.is_active) return reply({ error: 'Your account has no access yet.' }, 403)
    return reply(await handle(await req.json(), p.role, new URL(req.headers.get('origin') ?? URL_).origin))
  } catch (e) {
    const err = e as Error
    if (!(e instanceof Refused || e instanceof NeedsReauth)) console.error(err)
    return reply({ error: err.message }, 400)
  }
})
