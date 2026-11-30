-- Run once in a dedicated Supabase project. No service-role keys in the browser.
begin;
create schema if not exists cc_private;
revoke all on schema cc_private from public, anon, authenticated;
create table if not exists cc_private.devices(
 id uuid primary key default gen_random_uuid(), label text not null check(char_length(label) between 1 and 60),
 token_hash bytea not null unique, enabled boolean not null default true,
 last_seen timestamptz, running boolean not null default false, uptime_seconds bigint not null default 0,
 ram_total_mb bigint not null default 0, ram_used_mb bigint not null default 0,
 created_at timestamptz not null default now()
);
create table if not exists cc_private.jobs(
 id uuid primary key default gen_random_uuid(), device_id uuid not null references cc_private.devices(id),
 action text not null check(action in ('start','stop','restart')),
 state text not null default 'queued' check(state in ('queued','running','done','failed','expired')),
 created_at timestamptz not null default now(), finished_at timestamptz
);
create table if not exists cc_private.rentals(
 id uuid primary key default gen_random_uuid(), label text not null check(char_length(label) between 1 and 80),
 device_id uuid references cc_private.devices(id), expires_at timestamptz not null,
 created_at timestamptz not null default now()
);
revoke all on all tables in schema cc_private from public, anon, authenticated;
alter table cc_private.devices enable row level security;
alter table cc_private.jobs enable row level security;
alter table cc_private.rentals enable row level security;
create or replace function cc_private.owner_ok() returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from auth.identities i where i.user_id=auth.uid() and i.provider='github' and i.provider_id='216089737')
$$;
create or replace function public.cc_overview() returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 if not cc_private.owner_ok() then raise exception 'Acesso negado' using errcode='42501'; end if;
 return jsonb_build_object(
 'devices',coalesce((select jsonb_agg(to_jsonb(d)-'token_hash' order by created_at) from cc_private.devices d),'[]'::jsonb),
 'jobs',coalesce((select jsonb_agg(to_jsonb(j) order by created_at desc) from (select id,device_id,action,state,created_at,finished_at from cc_private.jobs order by created_at desc limit 30) j),'[]'::jsonb),
 'rentals',coalesce((select jsonb_agg(to_jsonb(r) order by expires_at) from cc_private.rentals r),'[]'::jsonb));
end $$;
create or replace function public.cc_register_device(p_label text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare t text; did uuid;
begin
 if not cc_private.owner_ok() then raise exception 'Acesso negado' using errcode='42501';end if;
 if (select count(*) from cc_private.devices where enabled)>=20 then raise exception 'Limite de aparelhos';end if;
 t:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
 insert into cc_private.devices(label,token_hash) values(trim(p_label),sha256(convert_to(t,'UTF8'))) returning id into did;
 return jsonb_build_object('id',did,'token',t);
end $$;
create or replace function public.cc_revoke_device(p_id uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not cc_private.owner_ok() then raise exception 'Acesso negado' using errcode='42501';end if;
 update cc_private.devices set enabled=false where id=p_id;
 update cc_private.jobs set state='expired',finished_at=now() where device_id=p_id and state='queued';
end $$;
create or replace function public.cc_enqueue(p_id uuid,p_action text) returns uuid
language plpgsql security definer set search_path='' as $$
declare jid uuid;
begin
 if not cc_private.owner_ok() then raise exception 'Acesso negado' using errcode='42501';end if;
 if p_action not in ('start','stop','restart') then raise exception 'Ação inválida';end if;
 perform 1 from cc_private.devices where id=p_id and enabled and last_seen>now()-interval '45 seconds' for update;
 if not found then raise exception 'Aparelho offline ou revogado';end if;
 update cc_private.jobs set state='expired',finished_at=now() where device_id=p_id and ((state='queued' and created_at<now()-interval '60 seconds') or (state='running' and created_at<now()-interval '3 minutes'));
 if exists(select 1 from cc_private.jobs where device_id=p_id and state in ('queued','running')) then raise exception 'Já há uma ação pendente';end if;
 insert into cc_private.jobs(device_id,action) values(p_id,p_action) returning id into jid;
 return jid;
end $$;
create or replace function public.cc_poll(p_id uuid,p_token text,p_running boolean,p_uptime bigint,p_ram_total bigint,p_ram_used bigint) returns jsonb
language plpgsql security definer set search_path='' as $$
declare j cc_private.jobs%rowtype;
begin
 if p_token is null or length(p_token)<>64 then raise exception 'Credencial inválida' using errcode='42501';end if;
 update cc_private.devices set last_seen=now(),running=coalesce(p_running,false),uptime_seconds=greatest(0,least(p_uptime,315360000)),ram_total_mb=greatest(0,least(p_ram_total,1048576)),ram_used_mb=greatest(0,least(p_ram_used,1048576))
 where id=p_id and enabled and token_hash=sha256(convert_to(p_token,'UTF8'));
 if not found then raise exception 'Credencial inválida' using errcode='42501';end if;
 update cc_private.jobs set state='expired',finished_at=now() where device_id=p_id and ((state='queued' and created_at<now()-interval '60 seconds') or (state='running' and created_at<now()-interval '3 minutes'));
 select * into j from cc_private.jobs where device_id=p_id and state='queued' order by created_at limit 1 for update skip locked;
 if not found then return 'null'::jsonb;end if;
 update cc_private.jobs set state='running' where id=j.id;
 return jsonb_build_object('id',j.id,'action',j.action);
end $$;
create or replace function public.cc_ack(p_id uuid,p_token text,p_job uuid,p_success boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
 if p_token is null or length(p_token)<>64 or not exists(select 1 from cc_private.devices where id=p_id and enabled and token_hash=sha256(convert_to(p_token,'UTF8'))) then raise exception 'Credencial inválida' using errcode='42501';end if;
 update cc_private.jobs set state=case when p_success then 'done' else 'failed' end,finished_at=now() where id=p_job and device_id=p_id and state='running';
end $$;
create or replace function public.cc_save_rental(p_label text,p_device uuid,p_expires timestamptz) returns uuid
language plpgsql security definer set search_path='' as $$
declare rid uuid;
begin
 if not cc_private.owner_ok() then raise exception 'Acesso negado' using errcode='42501';end if;
 if p_expires is null then raise exception 'Data obrigatória';end if;
 insert into cc_private.rentals(label,device_id,expires_at) values(trim(p_label),p_device,p_expires) returning id into rid;
 return rid;
end $$;
create or replace function public.cc_remove_rental(p_id uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not cc_private.owner_ok() then raise exception 'Acesso negado' using errcode='42501';end if;
 delete from cc_private.rentals where id=p_id;
end $$;
revoke all on function cc_private.owner_ok() from public,anon,authenticated;
revoke all on function public.cc_overview(),public.cc_register_device(text),public.cc_revoke_device(uuid),public.cc_enqueue(uuid,text),public.cc_save_rental(text,uuid,timestamptz),public.cc_remove_rental(uuid) from public,anon,authenticated;
grant execute on function public.cc_overview(),public.cc_register_device(text),public.cc_revoke_device(uuid),public.cc_enqueue(uuid,text),public.cc_save_rental(text,uuid,timestamptz),public.cc_remove_rental(uuid) to authenticated;
revoke all on function public.cc_poll(uuid,text,boolean,bigint,bigint,bigint),public.cc_ack(uuid,text,uuid,boolean) from public,anon,authenticated;
grant execute on function public.cc_poll(uuid,text,boolean,bigint,bigint,bigint),public.cc_ack(uuid,text,uuid,boolean) to anon,authenticated;
commit;
