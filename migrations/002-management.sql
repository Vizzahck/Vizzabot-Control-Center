-- Run in SQL Editor AFTER schema.sql. Idempotent. Only existing owner can administer.
begin;
alter table cc_private.devices add column if not exists whatsapp_state text not null default 'unknown' check(whatsapp_state in ('unknown','connecting','connected','disconnected'));
alter table cc_private.devices add column if not exists whatsapp_suffix text check(whatsapp_suffix is null or whatsapp_suffix ~ '^[0-9]{4}$');
alter table cc_private.devices add column if not exists bot_version text;
alter table cc_private.devices add column if not exists commands_run bigint not null default 0;
create or replace function public.cc_poll_v2(p_id uuid,p_token text,p_running boolean,p_uptime bigint,p_ram_total bigint,p_ram_used bigint,p_whatsapp_state text,p_whatsapp_suffix text,p_version text,p_commands bigint) returns jsonb
language plpgsql security definer set search_path='' as $$
declare job jsonb;
begin
 job:=public.cc_poll(p_id,p_token,p_running,p_uptime,p_ram_total,p_ram_used);
 update cc_private.devices set
 whatsapp_state=case when not p_running then 'disconnected' when p_whatsapp_state in ('unknown','connecting','connected','disconnected') then p_whatsapp_state else 'unknown' end,
 whatsapp_suffix=case when p_whatsapp_suffix ~ '^[0-9]{4}$' then p_whatsapp_suffix else null end,
 bot_version=case when p_version ~ '^[0-9A-Za-z.+-]{1,40}$' then p_version else null end,
 commands_run=greatest(0,least(coalesce(p_commands,0),1000000000))
 where id=p_id and enabled and token_hash=sha256(convert_to(p_token,'UTF8'));
 return job;
end $$;
create or replace function public.cc_rename_device(p_id uuid,p_label text) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not cc_private.owner_ok() then raise exception 'Acesso negado' using errcode='42501';end if;
 update cc_private.devices set label=trim(p_label) where id=p_id;
 if not found then raise exception 'Aparelho inexistente';end if;
end $$;
create or replace function public.cc_renew_rental(p_id uuid,p_expires timestamptz) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not cc_private.owner_ok() then raise exception 'Acesso negado' using errcode='42501';end if;
 if p_expires is null or p_expires<=now() then raise exception 'Vencimento deve ser futuro';end if;
 update cc_private.rentals set expires_at=p_expires where id=p_id;
 if not found then raise exception 'Aluguel inexistente';end if;
end $$;
create or replace function public.cc_cancel_job(p_id uuid) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if not cc_private.owner_ok() then raise exception 'Acesso negado' using errcode='42501';end if;
 update cc_private.jobs set state='expired',finished_at=now() where id=p_id and state='queued';
 return found;
end $$;
create or replace function public.cc_overview() returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 if not cc_private.owner_ok() then raise exception 'Acesso negado' using errcode='42501';end if;
 update cc_private.jobs set state='expired',finished_at=now() where (state='queued' and created_at<now()-interval '60 seconds') or (state='running' and created_at<now()-interval '3 minutes');
 return jsonb_build_object(
 'schema_version',2,
 'devices',coalesce((select jsonb_agg(to_jsonb(d)-'token_hash' order by created_at) from cc_private.devices d),'[]'::jsonb),
 'jobs',coalesce((select jsonb_agg(to_jsonb(j) order by created_at desc) from (select id,device_id,action,state,created_at,finished_at from cc_private.jobs order by created_at desc limit 100) j),'[]'::jsonb),
 'rentals',coalesce((select jsonb_agg(to_jsonb(r) order by expires_at) from cc_private.rentals r),'[]'::jsonb));
end $$;
revoke all on function public.cc_poll_v2(uuid,text,boolean,bigint,bigint,bigint,text,text,text,bigint) from public,anon,authenticated;
grant execute on function public.cc_poll_v2(uuid,text,boolean,bigint,bigint,bigint,text,text,text,bigint) to anon,authenticated;
revoke all on function public.cc_rename_device(uuid,text),public.cc_renew_rental(uuid,timestamptz),public.cc_cancel_job(uuid),public.cc_overview() from public,anon,authenticated;
grant execute on function public.cc_rename_device(uuid,text),public.cc_renew_rental(uuid,timestamptz),public.cc_cancel_job(uuid),public.cc_overview() to authenticated;
commit;
