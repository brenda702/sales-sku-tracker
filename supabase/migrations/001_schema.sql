-- Sales & SKU Tracker: tables, roles and row level security
create schema if not exists private;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null, full_name text,
  role text not null default 'viewer' check (role in ('admin','editor','viewer')),
  is_active boolean not null default false,
  created_at timestamptz not null default now());
create table public.user_invites (
  email text primary key check (email = lower(email)),
  role text not null default 'viewer' check (role in ('admin','editor','viewer')),
  created_at timestamptz not null default now());
create table public.platforms (
  id smallint primary key, key text not null unique, name text not null,
  kind text not null check (kind in ('shopee','lazada','tiktok','shopify')), sort smallint not null);
create table public.brands (id uuid primary key default gen_random_uuid(), name text not null unique, is_demo boolean not null default false);
create table public.categories (id uuid primary key default gen_random_uuid(), name text not null unique, is_demo boolean not null default false);
create table public.products (
  id uuid primary key default gen_random_uuid(),
  master_sku text not null check (length(trim(master_sku)) > 0),
  name text not null check (length(trim(name)) > 0),
  image_url text, brand_id uuid references public.brands(id) on delete set null,
  category_id uuid references public.categories(id) on delete set null,
  variation text, pack_size text, barcode text,
  status text not null default 'active' check (status in ('active','draft','discontinued')),
  is_bundle boolean not null default false, is_demo boolean not null default false,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create unique index products_master_sku_key on public.products (lower(trim(master_sku)));
create index products_brand_idx on public.products(brand_id);
create index products_category_idx on public.products(category_id);
create table public.bundle_components (
  bundle_id uuid not null references public.products(id) on delete cascade,
  component_id uuid not null references public.products(id) on delete restrict,
  qty integer not null check (qty > 0),
  primary key (bundle_id, component_id), check (bundle_id <> component_id));
create index bundle_components_component_idx on public.bundle_components(component_id);
create table public.platform_sku_mappings (
  id uuid primary key default gen_random_uuid(),
  platform_id smallint not null references public.platforms(id),
  platform_sku text not null check (platform_sku <> ''),
  platform_product_name text,
  product_id uuid not null references public.products(id) on delete cascade,
  units_per_sale integer not null default 1 check (units_per_sale > 0),
  created_at timestamptz not null default now(),
  unique (platform_id, platform_sku));
create index mappings_product_idx on public.platform_sku_mappings(product_id);

create table public.import_batches (
  id uuid primary key default gen_random_uuid(),
  platform_id smallint not null references public.platforms(id),
  kind text not null check (kind in ('orders','daily')),
  file_name text not null, file_hash text,
  row_count integer not null default 0, inserted integer not null default 0,
  updated integer not null default 0, unchanged integer not null default 0,
  error_count integer not null default 0, errors jsonb not null default '[]',
  status text not null default 'running' check (status in ('running','completed','failed','reversed')),
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(), reversed_at timestamptz);
create index import_batches_created_idx on public.import_batches(created_at desc);
create index import_batches_platform_idx on public.import_batches(platform_id);
create index import_batches_user_idx on public.import_batches(created_by);

create table public.orders (
  id bigint generated always as identity primary key,
  platform_id smallint not null references public.platforms(id),
  platform_order_id text not null check (platform_order_id <> ''),
  ordered_at timestamptz not null, order_date date not null,
  status_raw text,
  status_group text not null check (status_group in ('unpaid','processing','shipped','completed','returned','cancelled')),
  currency text not null default 'SGD' check (currency = 'SGD'),
  source text not null check (source in ('import','api','demo')),
  last_batch_id uuid references public.import_batches(id) on delete set null,
  content_hash text not null, payload jsonb not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (platform_id, platform_order_id));
create index orders_date_idx on public.orders(order_date, platform_id);
create index orders_batch_idx on public.orders(last_batch_id);
create table public.order_items (
  id bigint generated always as identity primary key,
  order_id bigint not null references public.orders(id) on delete cascade,
  line_key text not null, platform_sku text not null, product_name text not null,
  quantity integer not null check (quantity >= 0),
  gross_revenue numeric(12,2) not null default 0, discount numeric(12,2) not null default 0,
  net_revenue numeric(12,2) not null,
  refunded_qty integer not null default 0, refunded_amount numeric(12,2) not null default 0,
  unique (order_id, line_key),
  check (refunded_qty between 0 and quantity), check (refunded_amount between 0 and greatest(net_revenue,0)));
create index order_items_sku_idx on public.order_items(platform_sku);
create table public.refunds (
  id bigint generated always as identity primary key,
  order_id bigint not null references public.orders(id) on delete cascade,
  order_item_id bigint not null references public.order_items(id) on delete cascade,
  quantity integer not null default 0 check (quantity >= 0),
  amount numeric(12,2) not null default 0 check (amount >= 0));
create index refunds_order_idx on public.refunds(order_id);
create index refunds_item_idx on public.refunds(order_item_id);

-- platform_sku = '' is the whole shop's total for the day, not a product
create table public.daily_sales_aggregates (
  id bigint generated always as identity primary key,
  platform_id smallint not null references public.platforms(id),
  sale_date date not null, platform_sku text not null default '', product_name text,
  units integer not null default 0 check (units >= 0),
  orders integer check (orders >= 0), revenue numeric(12,2) not null default 0,
  source text not null check (source in ('import','manual','demo')),
  last_batch_id uuid references public.import_batches(id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (platform_id, sale_date, platform_sku));
create index aggregates_date_idx on public.daily_sales_aggregates(sale_date);
create index aggregates_batch_idx on public.daily_sales_aggregates(last_batch_id);
create table public.import_batch_changes (
  id bigint generated always as identity primary key,
  batch_id uuid not null references public.import_batches(id) on delete cascade,
  record_key text not null, before jsonb, unique (batch_id, record_key));
create table public.import_templates (
  id uuid primary key default gen_random_uuid(),
  platform_id smallint not null references public.platforms(id),
  name text not null, kind text not null check (kind in ('orders','daily')),
  mapping jsonb not null, created_at timestamptz not null default now(), unique (platform_id, name));
create table public.sales_targets (
  id uuid primary key default gen_random_uuid(),
  month date not null check (extract(day from month) = 1),
  metric text not null check (metric in ('revenue','orders','units')),
  platform_id smallint references public.platforms(id),
  product_id uuid references public.products(id) on delete cascade,
  target numeric(14,2) not null check (target > 0), is_demo boolean not null default false,
  check (platform_id is null or product_id is null));
create unique index sales_targets_key on public.sales_targets (month, metric, coalesce(platform_id,0), coalesce(product_id,'00000000-0000-0000-0000-000000000000'));
create index sales_targets_product_idx on public.sales_targets(product_id);
create index sales_targets_platform_idx on public.sales_targets(platform_id);
create table public.audit_logs (
  id bigint generated always as identity primary key, at timestamptz not null default now(),
  user_id uuid, action text not null, entity text not null, entity_id text, details jsonb);
create index audit_logs_at_idx on public.audit_logs(at desc);
create table public.user_settings (user_id uuid primary key default auth.uid() references public.profiles(id) on delete cascade, settings jsonb not null default '{}');
create table public.app_settings (
  id boolean primary key default true check (id),
  included_statuses text[] not null default '{processing,shipped,completed}'
    check (included_statuses <@ array['unpaid','processing','shipped','completed','returned','cancelled']));
create table public.integrations (
  platform_id smallint primary key references public.platforms(id),
  status text not null default 'not_connected' check (status in ('not_connected','keys_saved','connected','error')),
  config jsonb not null default '{}', auto_sync boolean not null default true,
  sync_from date, synced_until timestamptz, syncing_since timestamptz,
  refresh_expires_at timestamptz, last_sync_at timestamptz, last_error text,
  updated_at timestamptz not null default now());
create table public.sync_logs (
  id bigint generated always as identity primary key,
  platform_id smallint not null references public.platforms(id),
  started_at timestamptz not null default now(), finished_at timestamptz,
  status text not null default 'running' check (status in ('running','ok','partial','error')),
  inserted integer not null default 0, updated integer not null default 0, unchanged integer not null default 0, message text);
create index sync_logs_idx on public.sync_logs(platform_id, started_at desc);
create table private.oauth_states (
  state text primary key, platform_id smallint not null, return_to text not null, expires_at timestamptz not null);

insert into public.platforms values
 (1,'shopee','Shopee','shopee',1),(2,'lazada','Lazada','lazada',2),(3,'tiktok','TikTok Shop','tiktok',3),
 (4,'kala','Kala Health Shopify','shopify',4),(5,'singapaw','Singapaw Shopify','shopify',5);
insert into public.app_settings(id) values (true);
insert into public.integrations(platform_id, config) values (1,'{}'),(2,'{}'),(3,'{}'),
 (4,'{"shop":"kalahealth"}'),(5,'{"shop":"hmgw0d-0j"}');

-- roles
create function private.app_role() returns text language sql stable security definer set search_path = '' as
$$ select role from public.profiles where id = auth.uid() and is_active $$;
create function private.can_read() returns boolean language sql stable security definer set search_path = '' as
$$ select coalesce(private.app_role() is not null, false) $$;
create function private.can_edit() returns boolean language sql stable security definer set search_path = '' as
$$ select coalesce(private.app_role() in ('admin','editor'), false) $$;
create function private.is_admin() returns boolean language sql stable security definer set search_path = '' as
$$ select coalesce(private.app_role() = 'admin', false) $$;
grant usage on schema private to authenticated, service_role;
revoke execute on all functions in schema private from public;
grant execute on all functions in schema private to authenticated, service_role;

-- a new sign-up can only see data if an admin added the email first
create function private.handle_new_user() returns trigger language plpgsql security definer set search_path = '' as $$
declare r text;
begin
  select role into r from public.user_invites where email = lower(new.email);
  insert into public.profiles(id,email,full_name,role,is_active)
  values (new.id, lower(new.email), new.raw_user_meta_data->>'full_name', coalesce(r,'viewer'), r is not null);
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function private.handle_new_user();
revoke execute on function private.handle_new_user() from public, authenticated;

create function private.audit() returns trigger language plpgsql security definer set search_path = '' as $$
declare r jsonb := to_jsonb(coalesce(new, old));
begin
  insert into public.audit_logs(user_id,action,entity,entity_id,details)
  values (auth.uid(), lower(tg_op), tg_table_name, coalesce(r->>'id', r->>'platform_id', r->>'email'),
    case when tg_op='UPDATE' then jsonb_build_object('before',to_jsonb(old),'after',to_jsonb(new)) else r end);
  return null;
end $$;
revoke execute on function private.audit() from public, authenticated;
do $$ declare t text; begin
  foreach t in array array['products','platform_sku_mappings','sales_targets','app_settings','profiles','user_invites'] loop
    execute format('create trigger audit after insert or update or delete on public.%I for each row execute function private.audit()', t);
  end loop; end $$;

-- row level security
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname='public' loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;
  foreach t in array array['platforms','brands','categories','products','bundle_components','platform_sku_mappings','import_batches',
    'orders','order_items','refunds','daily_sales_aggregates','import_batch_changes','import_templates','sales_targets','app_settings','integrations','sync_logs'] loop
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy read on public.%I for select to authenticated using ((select private.can_read()))', t);
  end loop;
  foreach t in array array['brands','categories','products','bundle_components','platform_sku_mappings','import_batches',
    'orders','order_items','refunds','daily_sales_aggregates','import_batch_changes','import_templates','sales_targets'] loop
    execute format('grant insert, update, delete on public.%I to authenticated', t);
    execute format('create policy ins on public.%I for insert to authenticated with check ((select private.can_edit()))', t);
    execute format('create policy upd on public.%I for update to authenticated using ((select private.can_edit())) with check ((select private.can_edit()))', t);
    execute format('create policy del on public.%I for delete to authenticated using ((select private.can_edit()))', t);
  end loop; end $$;
grant select, update on public.app_settings to authenticated;
create policy upd on public.app_settings for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
grant select, update on public.profiles to authenticated;
create policy read on public.profiles for select to authenticated using (id = (select auth.uid()) or (select private.can_read()));
create policy upd on public.profiles for update to authenticated using ((select private.is_admin()) and id <> (select auth.uid())) with check ((select private.is_admin()));
grant select on public.user_invites, public.audit_logs to authenticated;
create policy read on public.user_invites for select to authenticated using ((select private.is_admin()));
create policy read on public.audit_logs for select to authenticated using ((select private.is_admin()));
grant select, insert, update on public.user_settings to authenticated;
create policy own on public.user_settings for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()) and (select private.can_read()));
grant usage on all sequences in schema public to authenticated, service_role;
