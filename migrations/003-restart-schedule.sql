begin;
alter table cc_private.devices add column if not exists restart_mode text not null default 'off' check(restart_mode in ('off','interval','daily'));
alter table cc_private.devices add column if not exists restart_minutes integer;
alter table cc_private.devices add column if not exists restart_time time;
alter table cc_private.devices add column if not exists restart_next timestamptz;
create or replace function cc_private.next_daily(p_time time) returns timestamptz
language sql stable set search_path='' as $$
 select case when x>now() then x else x+interval '24 hours' end from
 (select (((now() at time zone 'America/Fortaleza')::date+p_time) at time zone 'America/Fortaleza') x) s
$$;
create or replace function public.cc_set_restart(p_id uuid,p_mode text,p_minutes integer,p_time time) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not cc_private.owner_ok() then raise exception 'Acesso negado' using errcode='42501';end if;
 if p_mode is null or p_mode not in ('off','interval','daily') or (p_mode='interval' and (p_minutes is null or p_minutes not between 30 and 10080)) or (p_mode='daily' and p_time is null) then raise exception 'Agendamento inválido';end if;
 update cc_private.devices set restart_mode=p_mode,restart_minutes=case when p_mode='interval' then p_minutes end,restart_time=case when p_mode='daily' then p_time end,restart_next=case when p_mode='interval' then now()+make_interval(mins=>p_minutes) when p_mode='daily' then cc_private.next_daily(p_time) end where id=p_id and enabled;
 if not found then raise exception 'Aparelho indisponível';end if;
end $$;
-- Scheduling runs during authenticated agent polling, not in the browser.
create or replace function public.cc_poll(p_id uuid,p_token text,p_running boolean,p_uptime bigint,p_ram_total bigint,p_ram_used bigint) returns jsonb
language plpgsql security definer set search_path='' as $$
declare j cc_private.jobs%rowtype; d cc_private.devices%rowtype;
begin
 if p_token is null or length(p_token)<>64 then raise exception 'Credencial inválida' using errcode='42501';end if;
 update cc_private.devices set last_seen=now(),running=coalesce(p_running,false),uptime_seconds=greatest(0,least(p_uptime,315360000)),ram_total_mb=greatest(0,least(p_ram_total,1048576)),ram_used_mb=greatest(0,least(p_ram_used,1048576))
 where id=p_id and enabled and token_hash=sha256(convert_to(p_token,'UTF8')) returning * into d;
 if not found then raise exception 'Credencial inválida' using errcode='42501';end if;
 update cc_private.jobs set state='expired',finished_at=now() where device_id=p_id and ((state='queued' and created_at<now()-interval '60 seconds') or (state='running' and created_at<now()-interval '3 minutes'));
 if d.restart_mode<>'off' and d.restart_next<=now() then
  update cc_private.devices set restart_next=case when d.restart_mode='interval' then now()+make_interval(mins=>d.restart_minutes) else cc_private.next_daily(d.restart_time) end where id=p_id;
  if d.running and d.restart_next>now()-interval '2 minutes' and not exists(select 1 from cc_private.jobs where device_id=p_id and state in ('queued','running')) then
   insert into cc_private.jobs(device_id,action) values(p_id,'restart');
  end if;
 end if;
 select * into j from cc_private.jobs where device_id=p_id and state='queued' order by created_at limit 1 for update skip locked;
 if not found then return 'null'::jsonb;end if;
 update cc_private.jobs set state='running' where id=j.id;
 return jsonb_build_object('id',j.id,'action',j.action);
end $$;
revoke all on function cc_private.next_daily(time),public.cc_set_restart(uuid,text,integer,time) from public,anon,authenticated;
grant execute on function public.cc_set_restart(uuid,text,integer,time) to authenticated;
commit;
