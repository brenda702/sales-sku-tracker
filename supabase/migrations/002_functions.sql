-- One row per product line per day. Order-level data always wins over daily totals
-- for the same platform and date, so nothing is counted twice.
create view public.sales_lines with (security_invoker = true) as
select o.order_date as sale_date, o.platform_id, i.platform_sku, i.product_name, m.product_id, o.id as order_id,
  (i.quantity - i.refunded_qty) as units,
  (i.quantity - i.refunded_qty) * coalesce(m.units_per_sale,1) * coalesce(b.n,1) as base_units,
  coalesce(m.units_per_sale,1) as mult,
  i.net_revenue - i.refunded_amount as revenue, null::integer as agg_orders, false as is_total, 'orders'::text as source
from public.orders o
join public.order_items i on i.order_id = o.id
left join public.platform_sku_mappings m on m.platform_id = o.platform_id and m.platform_sku = i.platform_sku
left join (select bundle_id, sum(qty) n from public.bundle_components group by 1) b on b.bundle_id = m.product_id
where o.status_group = any (array(select unnest(included_statuses) from public.app_settings))
union all
select a.sale_date, a.platform_id, a.platform_sku, a.product_name, m.product_id, null,
  a.units, a.units * coalesce(m.units_per_sale,1) * coalesce(b.n,1), coalesce(m.units_per_sale,1),
  a.revenue, a.orders, a.platform_sku = '', a.source
from public.daily_sales_aggregates a
left join public.platform_sku_mappings m on m.platform_id = a.platform_id and m.platform_sku = a.platform_sku
left join (select bundle_id, sum(qty) n from public.bundle_components group by 1) b on b.bundle_id = m.product_id
where not exists (select 1 from public.orders o where o.platform_id = a.platform_id and o.order_date = a.sale_date);

-- Per platform per day. orders is null when the source report does not say how many orders there were.
create function public.daily_sales(p_from date, p_to date, p_platforms int[] default null, p_brands uuid[] default null,
  p_categories uuid[] default null, p_products uuid[] default null) returns jsonb
language sql stable security invoker set search_path = '' as $$
with l as (
  select s.* from public.sales_lines s left join public.products p on p.id = s.product_id
  where s.sale_date between p_from and p_to and (p_platforms is null or s.platform_id = any(p_platforms))
    and (p_brands is null or p.brand_id = any(p_brands)) and (p_categories is null or p.category_id = any(p_categories))
    and (p_products is null or p.id = any(p_products))),
g as (
  select sale_date, platform_id, bool_or(source='orders') detailed, bool_or(is_total) has_total,
    count(distinct order_id) n_orders, count(*) filter (where not is_total) n_lines, sum(agg_orders) filter (where not is_total) line_orders,
    sum(units) filter (where not is_total) u, sum(base_units) filter (where not is_total) bu, sum(revenue) filter (where not is_total) r,
    sum(units) filter (where is_total) tu, sum(revenue) filter (where is_total) tr, max(agg_orders) filter (where is_total) torders,
    min(source) src
  from l group by 1,2),
covered as (
  select distinct order_date sale_date, platform_id from public.orders
  where order_date between p_from and p_to and (p_platforms is null or platform_id = any(p_platforms))),
f as (
  select coalesce(g.sale_date,c.sale_date) d, coalesce(g.platform_id,c.platform_id) p,
    case when g.has_total then g.tu else coalesce(g.u,0) end units,
    case when g.has_total and g.n_lines = 0 then g.tu else coalesce(g.bu,0) end base_units,
    case when g.has_total then g.tr else coalesce(g.r,0) end revenue,
    case when g.sale_date is null then 0 when g.detailed then g.n_orders when g.has_total then g.torders
         when g.n_lines = 1 and (p_products is not null) then g.line_orders end orders,
    coalesce(g.src,'orders') source
  from g full join covered c on c.sale_date = g.sale_date and c.platform_id = g.platform_id)
select coalesce(jsonb_agg(jsonb_build_object('date',d,'platform',p,'units',units,'base_units',base_units,'revenue',revenue,'orders',orders,'source',source) order by d,p),'[]') from f $$;

-- Per product (or unmapped listing) per platform, optionally per day.
create function public.sku_sales(p_from date, p_to date, p_platforms int[] default null, p_brands uuid[] default null,
  p_categories uuid[] default null, p_products uuid[] default null, p_by_day boolean default false) returns jsonb
language sql stable security invoker set search_path = '' as $$
with l as (
  select s.*, coalesce(s.product_id::text, 'u:'||s.platform_id||':'||s.platform_sku) as k
  from public.sales_lines s left join public.products p on p.id = s.product_id
  where not s.is_total and s.sale_date between p_from and p_to and (p_platforms is null or s.platform_id = any(p_platforms))
    and (p_brands is null or p.brand_id = any(p_brands)) and (p_categories is null or p.category_id = any(p_categories))
    and (p_products is null or p.id = any(p_products))),
d as (
  select k, platform_id, sale_date, (array_agg(product_id))[1] product_id, min(platform_sku) platform_sku, max(product_name) product_name,
    sum(units) units, sum(base_units) base_units, sum(revenue) revenue,
    case when count(*) filter (where order_id is null) = 0 then count(distinct order_id)
         when count(*) = 1 then max(agg_orders) end orders
  from l group by 1,2,3),
g as (
  select k, platform_id, case when p_by_day then sale_date end sale_date, (array_agg(product_id))[1] product_id, min(platform_sku) platform_sku,
    max(product_name) product_name, sum(units) units, sum(base_units) base_units, sum(revenue) revenue,
    case when bool_and(orders is not null) then sum(orders) end orders
  from d group by 1,2,3),
via as (
  select b.component_id product_id, l.platform_id, sum(l.units*l.mult*b.qty) units
  from public.sales_lines l join public.bundle_components b on b.bundle_id = l.product_id
  where not p_by_day and l.sale_date between p_from and p_to and (p_platforms is null or l.platform_id = any(p_platforms))
    and (p_products is null or b.component_id = any(p_products)) group by 1,2)
select jsonb_build_object(
 'rows', (select coalesce(jsonb_agg(jsonb_build_object('key',k,'platform',platform_id,'date',sale_date,'product_id',g.product_id,
    'sku',coalesce(p.master_sku,platform_sku),'name',coalesce(p.name,g.product_name),'units',units,'base_units',base_units,'revenue',revenue,'orders',orders)
    order by sale_date desc, revenue desc),'[]') from g left join public.products p on p.id = g.product_id),
 'via_bundles', (select coalesce(jsonb_agg(jsonb_build_object('product_id',product_id,'platform',platform_id,'units',units)),'[]') from via)) $$;

-- Reporting views for SQL users and future tools
create view public.v_daily_sales with (security_invoker=true) as
  select (x->>'date')::date sale_date, (x->>'platform')::int platform_id, (x->>'units')::int units, (x->>'orders')::int orders, (x->>'revenue')::numeric revenue
  from jsonb_array_elements(public.daily_sales('2000-01-01','2100-01-01')) x;
create view public.v_monthly_sales with (security_invoker=true) as
  select m.*, round((revenue/nullif(lag(revenue) over w,0)-1)*100,1) mom_growth_pct, round(100*revenue/nullif(sum(revenue) over (partition by month),0),1) contribution_pct
  from (select date_trunc('month',sale_date)::date as month, platform_id, sum(units) units, case when bool_and(orders is not null) then sum(orders) end orders, sum(revenue) revenue
        from public.v_daily_sales group by 1,2) m window w as (partition by platform_id order by month);
create view public.v_ytd_sales with (security_invoker=true) as
  select extract(year from sale_date)::int as year, platform_id, sum(units) units, sum(revenue) revenue from public.v_daily_sales group by 1,2;
create view public.v_sku_revenue_rank with (security_invoker=true) as
  select x.*, rank() over (partition by month order by revenue desc) revenue_rank from (
    select date_trunc('month',l.sale_date)::date as month, l.product_id, p.master_sku, p.name, sum(l.units) units, sum(l.revenue) revenue
    from public.sales_lines l join public.products p on p.id = l.product_id group by 1,2,3,4) x;

-- Importing. An order is identified by platform + order ID; re-uploading it updates it, never duplicates it.
create function private.put_order(p_platform int, p_batch uuid, p_source text, o jsonb) returns void
language plpgsql security invoker set search_path = '' as $$
declare v_id bigint; it jsonb; v_item bigint; ts timestamptz := (o->>'ordered_at')::timestamptz;
begin
  if jsonb_array_length(o->'items') = 0 then raise exception 'Order has no items'; end if;
  insert into public.orders(platform_id,platform_order_id,ordered_at,order_date,status_raw,status_group,currency,source,last_batch_id,content_hash,payload)
  values (p_platform,o->>'order_id',ts,(ts at time zone 'Asia/Singapore')::date,o->>'status_raw',o->>'status_group',coalesce(o->>'currency','SGD'),p_source,p_batch,md5(o::text),o)
  on conflict (platform_id,platform_order_id) do update set ordered_at=excluded.ordered_at, order_date=excluded.order_date, status_raw=excluded.status_raw,
    status_group=excluded.status_group, currency=excluded.currency, source=excluded.source, last_batch_id=excluded.last_batch_id,
    content_hash=excluded.content_hash, payload=excluded.payload, updated_at=now()
  returning id into v_id;
  delete from public.order_items where order_id = v_id;
  for it in select * from jsonb_array_elements(o->'items') loop
    insert into public.order_items(order_id,line_key,platform_sku,product_name,quantity,gross_revenue,discount,net_revenue,refunded_qty,refunded_amount)
    values (v_id,it->>'line_key',it->>'sku',it->>'name',(it->>'qty')::int,(it->>'gross')::numeric,(it->>'gross')::numeric-(it->>'net')::numeric,(it->>'net')::numeric,
      coalesce((it->>'refund_qty')::int,0),coalesce((it->>'refund_amount')::numeric,0)) returning id into v_item;
    if coalesce((it->>'refund_qty')::int,0) > 0 or coalesce((it->>'refund_amount')::numeric,0) > 0 then
      insert into public.refunds(order_id,order_item_id,quantity,amount) values (v_id,v_item,coalesce((it->>'refund_qty')::int,0),coalesce((it->>'refund_amount')::numeric,0));
    end if;
  end loop;
end $$;

create function private.block_if_demo() returns void language plpgsql security invoker set search_path = '' as $$
begin
  if exists (select 1 from public.orders where source='demo') or exists (select 1 from public.daily_sales_aggregates where source='demo') then
    raise exception 'Remove the demonstration data first (Settings > Data), so it is not mixed with real sales.';
  end if;
end $$;

create function public.ingest_orders(p_platform int, p_batch uuid, p_source text, p_orders jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare o jsonb; ex public.orders; ins int:=0; upd int:=0; same int:=0; errs jsonb:='[]';
begin
  if p_source not in ('import','api') then raise exception 'Unknown source'; end if;
  perform private.block_if_demo();
  for o in select * from jsonb_array_elements(p_orders) loop
    begin
      select * into ex from public.orders where platform_id=p_platform and platform_order_id=o->>'order_id' for update;
      if found and ex.content_hash = md5(o::text) then same := same+1; continue; end if;
      if p_batch is not null then
        insert into public.import_batch_changes(batch_id,record_key,before)
        values (p_batch,o->>'order_id',case when ex.id is null then null else jsonb_build_object('payload',ex.payload,'source',ex.source,'batch',ex.last_batch_id) end)
        on conflict do nothing;
      end if;
      perform private.put_order(p_platform,p_batch,p_source,o);
      if ex.id is null then ins := ins+1; else upd := upd+1; end if;
    exception when others then errs := errs || jsonb_build_object('record',o->>'order_id','message',sqlerrm);
    end;
  end loop;
  return jsonb_build_object('inserted',ins,'updated',upd,'unchanged',same,'errors',errs);
end $$;

create function public.ingest_daily(p_platform int, p_batch uuid, p_source text, p_rows jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare r jsonb; ex public.daily_sales_aggregates; ins int:=0; upd int:=0; same int:=0; errs jsonb:='[]'; k text;
begin
  if p_source not in ('import','manual') then raise exception 'Unknown source'; end if;
  perform private.block_if_demo();
  for r in select * from jsonb_array_elements(p_rows) loop
    begin
      k := (r->>'date')||'|'||coalesce(r->>'sku','');
      select * into ex from public.daily_sales_aggregates where platform_id=p_platform and sale_date=(r->>'date')::date and platform_sku=coalesce(r->>'sku','') for update;
      if found and ex.units=(r->>'units')::int and ex.revenue=round((r->>'revenue')::numeric,2) and ex.orders is not distinct from (r->>'orders')::int then same:=same+1; continue; end if;
      if p_batch is not null then
        insert into public.import_batch_changes(batch_id,record_key,before) values (p_batch,k,case when ex.id is null then null else to_jsonb(ex) end) on conflict do nothing;
      end if;
      insert into public.daily_sales_aggregates(platform_id,sale_date,platform_sku,product_name,units,orders,revenue,source,last_batch_id)
      values (p_platform,(r->>'date')::date,coalesce(r->>'sku',''),r->>'name',(r->>'units')::int,(r->>'orders')::int,(r->>'revenue')::numeric,p_source,p_batch)
      on conflict (platform_id,sale_date,platform_sku) do update set product_name=coalesce(excluded.product_name,public.daily_sales_aggregates.product_name),
        units=excluded.units, orders=excluded.orders, revenue=excluded.revenue, source=excluded.source, last_batch_id=excluded.last_batch_id, updated_at=now();
      if ex.id is null then ins:=ins+1; else upd:=upd+1; end if;
    exception when others then errs := errs || jsonb_build_object('record',k,'message',sqlerrm);
    end;
  end loop;
  return jsonb_build_object('inserted',ins,'updated',upd,'unchanged',same,'errors',errs);
end $$;

-- Undo one import. Records changed again by something later are kept and reported.
create function public.reverse_batch(p_batch uuid) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare b public.import_batches; c record; removed int:=0; restored int:=0; kept int:=0; cur uuid; hit boolean;
begin
  if not private.can_edit() then raise exception 'You need Editor access to reverse an import.'; end if;
  select * into b from public.import_batches where id=p_batch for update;
  if b.id is null or b.status='reversed' then raise exception 'This import has already been reversed or does not exist.'; end if;
  for c in select * from public.import_batch_changes where batch_id=p_batch loop
    if b.kind='orders' then
      select last_batch_id into cur from public.orders where platform_id=b.platform_id and platform_order_id=c.record_key; hit := found;
      if not hit or cur is distinct from p_batch then kept:=kept+1;
      elsif c.before is null then delete from public.orders where platform_id=b.platform_id and platform_order_id=c.record_key; removed:=removed+1;
      else perform private.put_order(b.platform_id,(select id from public.import_batches where id=(c.before->>'batch')::uuid),c.before->>'source',c.before->'payload'); restored:=restored+1; end if;
    else
      select last_batch_id into cur from public.daily_sales_aggregates where platform_id=b.platform_id and sale_date=split_part(c.record_key,'|',1)::date
        and platform_sku=substr(c.record_key,12); hit := found;
      if not hit or cur is distinct from p_batch then kept:=kept+1;
      elsif c.before is null then delete from public.daily_sales_aggregates where platform_id=b.platform_id and sale_date=split_part(c.record_key,'|',1)::date and platform_sku=substr(c.record_key,12); removed:=removed+1;
      else update public.daily_sales_aggregates set units=(c.before->>'units')::int, orders=(c.before->>'orders')::int, revenue=(c.before->>'revenue')::numeric,
          source=c.before->>'source', last_batch_id=(select id from public.import_batches where id=(c.before->>'last_batch_id')::uuid)
          where platform_id=b.platform_id and sale_date=split_part(c.record_key,'|',1)::date and platform_sku=substr(c.record_key,12); restored:=restored+1; end if;
    end if;
  end loop;
  update public.import_batches set status='reversed', reversed_at=now() where id=p_batch;
  return jsonb_build_object('removed',removed,'restored',restored,'kept',kept);
end $$;

-- Listings that have sold but are not linked to a master SKU
create function public.unmapped_listings() returns jsonb language sql stable security invoker set search_path = '' as $$
with s as (
  select o.platform_id, i.platform_sku, max(i.product_name) product_name, sum(i.quantity) units, sum(i.net_revenue) revenue, max(o.order_date) last_sold
  from public.order_items i join public.orders o on o.id=i.order_id group by 1,2
  union all select platform_id, platform_sku, max(product_name), sum(units), sum(revenue), max(sale_date) from public.daily_sales_aggregates where platform_sku<>'' group by 1,2)
select coalesce(jsonb_agg(x order by x.revenue desc),'[]') from (
  select s.platform_id, s.platform_sku, max(s.product_name) product_name, sum(s.units) units, sum(s.revenue) revenue, max(s.last_sold) last_sold from s
  where not exists (select 1 from public.platform_sku_mappings m where m.platform_id=s.platform_id and m.platform_sku=s.platform_sku) group by 1,2) x $$;

create function public.data_status() returns jsonb language sql stable security invoker set search_path = '' as $$
select jsonb_build_object(
 'demo', exists(select 1 from public.orders where source='demo') or exists(select 1 from public.daily_sales_aggregates where source='demo') or exists(select 1 from public.products where is_demo),
 'platforms', (select jsonb_agg(jsonb_build_object('platform',p.id,'last_order',(select max(ordered_at) from public.orders o where o.platform_id=p.id),
   'last_date',greatest((select max(order_date) from public.orders o where o.platform_id=p.id),(select max(sale_date) from public.daily_sales_aggregates a where a.platform_id=p.id)),
   'superseded_days',(select count(distinct a.sale_date) from public.daily_sales_aggregates a where a.platform_id=p.id and exists (select 1 from public.orders o where o.platform_id=p.id and o.order_date=a.sale_date))) order by p.id) from public.platforms p)) $$;

create function public.clear_demo() returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and not private.is_admin() then raise exception 'Only an Admin can remove demonstration data.'; end if;
  delete from public.orders where source='demo'; delete from public.daily_sales_aggregates where source='demo';
  delete from public.sales_targets where is_demo;
  delete from public.bundle_components where bundle_id in (select id from public.products where is_demo) or component_id in (select id from public.products where is_demo);
  delete from public.products where is_demo; delete from public.brands b where is_demo and not exists (select 1 from public.products p where p.brand_id=b.id);
  delete from public.categories c where is_demo and not exists (select 1 from public.products p where p.category_id=c.id);
  insert into public.audit_logs(user_id,action,entity) values (auth.uid(),'clear','demo data');
end $$;

create function public.seed_demo() returns void language plpgsql security definer set search_path = '' as $$
declare b1 uuid; b2 uuid; c1 uuid; c2 uuid; c3 uuid; today date := (now() at time zone 'Asia/Singapore')::date;
begin
  if auth.uid() is not null and not private.is_admin() then raise exception 'Only an Admin can load demonstration data.'; end if;
  if exists (select 1 from public.orders) or exists (select 1 from public.daily_sales_aggregates) then raise exception 'Demonstration data can only be loaded into an empty tracker.'; end if;
  insert into public.brands(name,is_demo) values ('Demo Brand A',true) returning id into b1; insert into public.brands(name,is_demo) values ('Demo Brand B',true) returning id into b2;
  insert into public.categories(name,is_demo) values ('Demo Supplements',true) returning id into c1; insert into public.categories(name,is_demo) values ('Demo Treats',true) returning id into c2;
  insert into public.categories(name,is_demo) values ('Demo Supplies',true) returning id into c3;
  create temp table t_p on commit drop as
    select n, 'DEMO-'||lpad(n::text,3,'0') sku, nm, pr, w, case when n<=6 or n=12 then b1 else b2 end b, case when n<=6 or n=12 then c1 when n<=10 then c2 else c3 end c, gen_random_uuid() id
    from (values (1,'Demo Joint Tablets 60s',48.9,14),(2,'Demo Skin Tablets 60s',42.9,11),(3,'Demo Digestive Powder',36.5,9),(4,'Demo Probiotic Sachets',29.9,8),(5,'Demo Multivitamin 90s',39.9,6),
      (6,'Demo Fish Oil 250ml',27.9,7),(7,'Demo Freeze Dried Minis',12.9,18),(8,'Demo Yak Bar',15.9,12),(9,'Demo Sweet Potato Chew',10.9,10),(10,'Demo Ice Cream Treat',9.9,8),(11,'Demo Tofu Litter 7L',14.9,9),(12,'Demo Joint Tablets Twin Pack',92.0,4)) v(n,nm,pr,w);
  insert into public.products(id,master_sku,name,brand_id,category_id,is_bundle,is_demo,pack_size) select id,sku,nm,b,c,n=12,true,case when n=12 then '2 bottles' end from t_p;
  insert into public.bundle_components select (select id from t_p where n=12),(select id from t_p where n=1),2;
  insert into public.platform_sku_mappings(platform_id,platform_sku,platform_product_name,product_id) select pl.id, upper(left(pl.key,2))||'-'||t.sku, t.nm, t.id from t_p t cross join public.platforms pl where not (pl.id=5 and t.n=11);
  create temp table t_o on commit drop as
    select row_number() over () rn, pl.id pid, pl.key, d::date d, k, setseed_r r1, random() r2, random() r3 from public.platforms pl
    cross join generate_series(today-430, today, '1 day') d
    cross join lateral (select random() setseed_r) z
    cross join lateral generate_series(1, greatest(1, round((array[7,5,4,4,3])[pl.id] * (0.75+0.5*z.setseed_r) * (1+0.25*((d::date-(today-430))/430.0)) * case when extract(dow from d) in (0,6) then 1.25 else 1 end
      * case when to_char(d,'MM-DD') in ('11-11','12-12','10-10') then 3 else 1 end * case when d::date=today then 0.5 else 1 end)::int)) k
    where not (pl.id=3 and d < today-120);
  insert into public.orders(platform_id,platform_order_id,ordered_at,order_date,status_raw,status_group,source,content_hash,payload)
    select pid,'DEMO-'||pid||'-'||rn, (d + time '00:05' + r2*(case when d=today then interval '8 hours' else interval '23 hours' end)) at time zone 'Asia/Singapore', d, 'Demo',
      case when r3<0.05 then 'cancelled' when d>today-4 then 'processing' else 'completed' end,'demo',md5(rn::text),'{}' from t_o;
  insert into public.order_items(order_id,line_key,platform_sku,product_name,quantity,gross_revenue,discount,net_revenue)
    select o.id, 'l'||t.n, upper(left(pl.key,2))||'-'||t.sku, t.nm, x.q, x.q*t.pr, round((x.q*t.pr*0.08)::numeric,2), round((x.q*t.pr*0.92)::numeric,2)
    from public.orders o join public.platforms pl on pl.id=o.platform_id
    cross join lateral (select t.*, row_number() over (order by -ln(random()+1e-9+o.id*0)/(t.w*case when o.platform_id=4 and t.n>6 and t.n<12 then 0.15 when o.platform_id=5 and t.n<=6 then 0.2 else 1 end)) rk from t_p t where not (o.platform_id=5 and t.n=11)) t
    cross join lateral (select 1+floor(random()*1.5+o.id*0)::int q) x
    where o.source='demo' and t.rk <= 1 + (o.id % 5 = 0)::int + (o.id % 11 = 0)::int;
  insert into public.refunds(order_id,order_item_id,quantity,amount) select order_id,id,quantity,net_revenue from public.order_items where id % 47 = 0;
  update public.order_items set refunded_qty=quantity, refunded_amount=net_revenue where id % 47 = 0;
  insert into public.daily_sales_aggregates(platform_id,sale_date,platform_sku,product_name,units,orders,revenue,source)
    select 3, d::date, 'TI-'||t.sku, t.nm, u.q, null, round((u.q*t.pr*0.9)::numeric,2),'demo' from generate_series(today-430,today-121,'1 day') d cross join t_p t cross join lateral (select floor(random()*t.w/7.0 + extract(epoch from d)*0)::int q) u where u.q>0;
  insert into public.sales_targets(month,metric,platform_id,target,is_demo) values (date_trunc('month',today)::date,'revenue',null,45000,true),(date_trunc('month',today)::date,'orders',null,900,true),(date_trunc('month',today)::date,'revenue',1,14000,true);
end $$;

-- Credentials live encrypted in Supabase Vault and are reachable only by the server function
create function public.integration_secret_set(p_name text, p_value text) returns void language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  select id into v from vault.secrets where name = p_name;
  if v is null then perform vault.create_secret(p_value, p_name); else perform vault.update_secret(v, p_value); end if;
end $$;
create function public.integration_secret_get(p_name text) returns text language sql security definer set search_path = '' as
$$ select decrypted_secret from vault.decrypted_secrets where name = p_name $$;
create function public.integration_secret_delete(p_name text) returns void language sql security definer set search_path = '' as $$ delete from vault.secrets where name = p_name $$;
create function public.claim_sync(p_platform int) returns boolean language sql security invoker set search_path = '' as $$
  with u as (update public.integrations set syncing_since=now() where platform_id=p_platform and (syncing_since is null or syncing_since < now()-interval '10 minutes') returning 1) select exists(select 1 from u) $$;
create function public.oauth_state_put(p_state text, p_platform int, p_return text) returns void language sql security definer set search_path = '' as
$$ delete from private.oauth_states where expires_at < now(); insert into private.oauth_states values (p_state,p_platform,p_return,now()+interval '15 minutes') $$;
create function public.oauth_state_take(p_state text) returns jsonb language sql security definer set search_path = '' as
$$ with d as (delete from private.oauth_states where state=p_state and expires_at>now() returning platform_id, return_to) select to_jsonb(d) from d $$;

grant select on public.sales_lines, public.v_daily_sales, public.v_monthly_sales, public.v_ytd_sales, public.v_sku_revenue_rank to authenticated, service_role;
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig, p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prokind='f'
    and p.proname in ('daily_sales','sku_sales','ingest_orders','ingest_daily','reverse_batch','unmapped_listings','data_status','clear_demo','seed_demo',
      'integration_secret_set','integration_secret_get','integration_secret_delete','claim_sync','oauth_state_put','oauth_state_take') loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
    if f.proname in ('daily_sales','sku_sales','ingest_orders','ingest_daily','reverse_batch','unmapped_listings','data_status','clear_demo','seed_demo') then
      execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop; end $$;
revoke execute on function private.put_order(int,uuid,text,jsonb), private.block_if_demo() from public;
grant execute on function private.put_order(int,uuid,text,jsonb), private.block_if_demo() to authenticated, service_role;

revoke all on public.sales_lines, public.v_daily_sales, public.v_monthly_sales, public.v_ytd_sales, public.v_sku_revenue_rank from anon;
