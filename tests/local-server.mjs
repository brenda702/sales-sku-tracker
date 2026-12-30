// Small stand-in for Supabase's API, for local testing only: real Postgres (PGlite) with the real migrations and row security.
import http from 'node:http'
import { open, ADMIN, EDITOR, VIEWER, OUTSIDER } from './db.mjs'
const db = await open(), users = { 'admin@test.sg': ADMIN, 'editor@test.sg': EDITOR, 'viewer@test.sg': VIEWER, 'stranger@x.com': OUTSIDER }
if (!process.argv.includes('--empty')) await db.query('select public.seed_demo()')
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url'), jwt = id => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: id, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 36000 })}.x`
const uid = h => { try { return JSON.parse(Buffer.from(h.split('.')[1], 'base64url')).sub } catch { return null } }
const user = id => ({ id, aud: 'authenticated', role: 'authenticated', email: Object.keys(users).find(e => users[e] === id), app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() })
let lock = Promise.resolve()
const q = s => '"' + s.replace(/"/g, '""') + '"'
async function rest(req, url, body, id, service) {
  const name = url.pathname.replace('/rest/v1/', ''), P = [], v = x => (P.push(x), `$${P.length}`)
  if (name.startsWith('rpc/')) { const f = name.slice(4), sig = (await db.query(`select unnest(proargnames[1:pronargs]) n, format_type(unnest(proargtypes::oid[]),null) t from pg_proc where proname=$1`, [f])).rows, T = Object.fromEntries(sig.map(r => [r.n, r.t])); const a = Object.entries(body ?? {}); const r = await db.as(id, () => db.query(`select to_jsonb(public.${q(f)}(${a.map(([k, x]) => `${q(k)} => ${v(x === null ? null : T[k] === 'jsonb' ? JSON.stringify(x) : x)}::${T[k]}`)})) r`, P), service ? 'service_role' : 'authenticated'); return { data: r.rows[0].r } }
  const s = url.searchParams, where = [], skip = ['select', 'order', 'offset', 'limit', 'on_conflict', 'columns']
  const conds = () => { for (const [k, x] of s) if (!skip.includes(k)) { const [, op, val] = x.match(/^(\w+)\.(.*)$/s); where.push(op === 'in' ? `${q(k)}::text in (${val.slice(1, -1).split(',').map(z => v(z.replace(/^"|"$/g, ''))).join()})` : `${q(k)}::text ${{ eq: '=', gt: '>', lt: '<' }[op]} ${v(val)}`) } return where.length ? ' where ' + where.join(' and ') : '' }
  const rep = /return=representation/.test(req.headers.prefer ?? ''), rows = Array.isArray(body) ? body : [body], T = Object.fromEntries((await db.query(`select column_name c, data_type t, udt_name u from information_schema.columns where table_schema='public' and table_name=$1`, [name])).rows.map(r => [r.c, r])), val = (c, x) => `${v(x == null ? null : T[c].t === 'jsonb' ? JSON.stringify(x) : x)}::${T[c].t === 'ARRAY' ? 'text[]' : T[c].u}`
  let sql
  if (req.method === 'GET' || req.method === 'HEAD') { const w = conds(), o = s.get('order') ? ' order by ' + s.get('order').split(',').map(x => { const [c, d] = x.split('.'); return `${q(c)} ${d === 'desc' ? 'desc' : 'asc'}` }) : '', lim = (s.get('limit') ? ` limit ${+s.get('limit')}` : ' limit 1000') + (s.get('offset') ? ` offset ${+s.get('offset')}` : ''); const embed = /platforms\(/.test(s.get('select') ?? '') ? `, (select to_jsonb(p) from public.platforms p where p.id=t.platform_id) platforms` : ''; sql = `select t.*${embed} from public.${q(name)} t${w}${o}${lim}`; if (req.headers.prefer?.includes('count=exact')) return { count: (await db.as(id, () => db.query(`select count(*)::int n from public.${q(name)}${w}`, P), service ? 'service_role' : 'authenticated')).rows[0].n, data: [] } }
  else if (req.method === 'POST') { const cs = [...new Set(rows.flatMap(Object.keys))], up = /merge-duplicates/.test(req.headers.prefer ?? ''), key = s.get('on_conflict')?.split(',') ?? (await db.query(`select a.attname c from pg_index i join pg_attribute a on a.attrelid=i.indrelid and a.attnum=any(i.indkey) where i.indrelid=$1::regclass and i.indisprimary`, ['public.' + name])).rows.map(r => r.c); sql = `insert into public.${q(name)}(${cs.map(q)}) values ${rows.map(r => `(${cs.map(c => c in r ? val(c, r[c]) : 'default')})`)}${up ? ` on conflict (${key.map(q)}) do update set ${cs.map(c => `${q(c)}=excluded.${q(c)}`)}` : ''}${rep ? ' returning *' : ''}` }
  else if (req.method === 'PATCH') { const set = Object.entries(body).map(([c, x]) => `${q(c)}=${val(c, x)}`); sql = `update public.${q(name)} set ${set}${conds()}${rep ? ' returning *' : ''}` }
  else sql = `delete from public.${q(name)}${conds()}`
  const r = await db.as(id, () => db.query(sql, P), service ? 'service_role' : 'authenticated')
  // Postgres dates arrive as Date objects here, but as plain dates from Supabase
  for (const row of r.rows) for (const k in row) if (row[k] instanceof Date) row[k] = T[k]?.t === 'date' ? row[k].toISOString().slice(0, 10) : row[k].toISOString()
  return { data: r.rows }
}
http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'), H = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*, authorization, apikey, content-type, prefer, x-client-info, accept-profile, content-profile, range, x-supabase-api-version', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*', 'content-type': 'application/json' }
  if (req.method === 'OPTIONS') return res.writeHead(204, H).end()
  const raw = Buffer.concat(await Array.fromAsync(req)), send = (c, b, h = {}) => { const n = c === 204 || req.method === 'HEAD'; res.writeHead(c, { ...H, ...h }).end(n ? undefined : JSON.stringify(b)) }
  if (url.pathname.startsWith('/functions/v1/')) { try { const r = await fetch('http://127.0.0.1:8000' + url.pathname.replace('/functions/v1', '') + url.search, { method: req.method, headers: Object.fromEntries(Object.entries(req.headers).filter(([k]) => !['host', 'connection', 'content-length'].includes(k))), body: raw.length ? raw : undefined, redirect: 'manual' }); return res.writeHead(r.status, Object.fromEntries(r.headers)).end(Buffer.from(await r.arrayBuffer())) } catch (e) { return send(502, { error: String(e) }) } }
  const body = raw.length ? JSON.parse(raw) : null, tok = (req.headers.authorization ?? '').replace('Bearer ', ''), service = tok === 'service', id = uid(tok)
  if (url.pathname === '/auth/v1/token') { const u = users[body.email]; return u && body.password === 'password' ? send(200, { access_token: jwt(u), token_type: 'bearer', expires_in: 36000, expires_at: Math.floor(Date.now() / 1000) + 36000, refresh_token: 'r', user: user(u) }) : send(400, { code: 'invalid_credentials', message: 'Invalid login credentials' }) }
  if (url.pathname === '/auth/v1/user') return id ? send(200, user(id)) : send(401, { message: 'bad token' })
  if (url.pathname.startsWith('/auth/')) return send(204)
  lock = lock.then(async () => { try { const r = await rest(req, url, body, id, service); if (r.count != null) return send(200, [], { 'content-range': `*/${r.count}` }); if (/pgrst.object/.test(req.headers.accept ?? '')) return r.data.length === 1 ? send(200, r.data[0]) : send(406, { code: 'PGRST116', message: 'no single row', details: `${r.data.length} rows` }); send(200, r.data) } catch (e) { console.log(req.method, req.url, e.message); send(400, { code: e.code, message: e.message }) } })
}).listen(54321, () => console.log('ready'))
