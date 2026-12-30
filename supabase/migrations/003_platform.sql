-- Supabase-only parts: product images and the hourly sync
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values ('product-images','product-images',true,3145728,array['image/jpeg','image/png','image/webp']);
create policy "product images add" on storage.objects for insert to authenticated with check (bucket_id='product-images' and (select private.can_edit()));
create policy "product images delete" on storage.objects for delete to authenticated using (bucket_id='product-images' and (select private.can_edit()));

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
select vault.create_secret(replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''),'tracker_cron');
create function private.run_syncs() returns void language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  delete from public.sync_logs where started_at < now() - interval '90 days';
  for r in select platform_id from public.integrations where auto_sync and status in ('connected','error') and synced_until is not null loop
    perform net.http_post(url := 'https://tosowjutyrmbnlrigmsv.supabase.co/functions/v1/tracker-api',
      headers := jsonb_build_object('Content-Type','application/json','x-cron-secret',(select decrypted_secret from vault.decrypted_secrets where name='tracker_cron')),
      body := jsonb_build_object('platform',r.platform_id), timeout_milliseconds := 150000);
  end loop;
end $$;
revoke execute on function private.run_syncs() from public, authenticated;
select cron.schedule('tracker-hourly-sync','7 * * * *','select private.run_syncs()');

-- The first Admin. Others are added in the app under Settings > People.
insert into public.user_invites(email,role) values ('brenda@wildvetsupplies.net','admin');
