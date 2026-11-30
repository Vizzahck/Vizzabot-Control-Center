begin;
alter table cc_private.jobs drop constraint if exists jobs_action_check;
alter table cc_private.jobs add constraint jobs_action_check check(action in ('start','stop','restart','update'));
create or replace function public.cc_enqueue(p_id uuid,p_action text) returns uuid
language plpgsql security definer set search_path='' as $$
declare jid uuid;
begin
 if not cc_private.owner_ok() then raise exception 'Acesso negado' using errcode='42501';end if;
 if p_action not in ('start','stop','restart','update') then raise exception 'Ação inválida';end if;
 perform 1 from cc_private.devices where id=p_id and enabled and last_seen>now()-interval '45 seconds' for update;
 if not found then raise exception 'Aparelho offline ou revogado';end if;
 update cc_private.jobs set state='expired',finished_at=now() where device_id=p_id and ((state='queued' and created_at<now()-interval '60 seconds') or (state='running' and created_at<now()-interval '3 minutes'));
 if exists(select 1 from cc_private.jobs where device_id=p_id and state in ('queued','running')) then raise exception 'Já há uma ação pendente';end if;
 insert into cc_private.jobs(device_id,action) values(p_id,p_action) returning id into jid;
 return jid;
end $$;

commit;
