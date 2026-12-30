import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'
const STUB = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth; create table auth.users(id uuid primary key, email text, raw_user_meta_data jsonb default '{}');
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.uid', true),'')::uuid $$;
grant usage on schema auth, public to anon, authenticated, service_role; grant execute on function auth.uid() to public;
create schema vault; create table vault.secrets(id uuid primary key default gen_random_uuid(), name text unique, secret text);
create view vault.decrypted_secrets as select id, name, secret as decrypted_secret from vault.secrets;
create function vault.create_secret(s text, n text) returns uuid language sql as $$ insert into vault.secrets(name,secret) values (n,s) returning id $$;
create function vault.update_secret(i uuid, s text) returns void language sql as $$ update vault.secrets set secret=s where id=i $$;`
export const ADMIN = '00000000-0000-0000-0000-00000000000a', EDITOR = '00000000-0000-0000-0000-00000000000e', VIEWER = '00000000-0000-0000-0000-00000000000f', OUTSIDER = '00000000-0000-0000-0000-0000000000ff'
export async function open() {
  const db = new PGlite()
  await db.exec(STUB)
  const dir = new URL('../supabase/migrations/', import.meta.url)
  for (const f of readdirSync(dir).filter(f => /^00[12]_/.test(f)).sort()) await db.exec(readFileSync(new URL(f, dir), 'utf8'))
  await db.exec(`insert into public.user_invites values ('admin@test.sg','admin'),('editor@test.sg','editor'),('viewer@test.sg','viewer');
    insert into auth.users(id,email) values ('${ADMIN}','Admin@test.sg'),('${EDITOR}','editor@test.sg'),('${VIEWER}','viewer@test.sg'),('${OUTSIDER}','stranger@x.com');`)
  // run fn as a signed-in user, exactly as the API would
  db.as = async (uid, fn, role = 'authenticated') => {
    await db.exec(`select set_config('request.uid','${uid ?? ''}',false); set role ${role};`)
    try { return await fn() } finally { await db.exec(`reset role; select set_config('request.uid','',false);`) }
  }
  db.rpc = async (name, args = {}) => {
    const k = Object.keys(args), v = k.map(x => args[x] !== null && typeof args[x] === 'object' && !Array.isArray(args[x]) ? JSON.stringify(args[x]) : args[x])
    const typed = k.map((x, i) => `${x} => $${i + 1}${/orders|rows/.test(x) ? '::jsonb' : ''}`)
    const r = await db.query(`select public.${name}(${typed}) as r`, v.map((x, i) => /orders|rows/.test(k[i]) ? JSON.stringify(x) : x))
    return r.rows[0].r
  }
  return db
}
