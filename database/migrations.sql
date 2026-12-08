-- FINXUZ 2.0 | Ejecutar en Supabase SQL Editor antes de publicar.
-- No borra ni modifica los datos de las cinco tablas antiguas.
-- El primer acceso importa una copia de los datos existentes.
begin;
create table if not exists public.finxuz_state_v2 (
  user_id uuid primary key references auth.users(id) on delete cascade,
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  revision bigint not null default 1 check (revision > 0),
  last_token uuid not null,
  updated_at timestamptz not null default now()
);
alter table public.finxuz_state_v2 enable row level security;
revoke all on public.finxuz_state_v2 from public, anon, authenticated;
grant select on public.finxuz_state_v2 to authenticated;
drop policy if exists finxuz_v2_read_own on public.finxuz_state_v2;
create policy finxuz_v2_read_own on public.finxuz_state_v2 for select to authenticated using ((select auth.uid()) = user_id);

-- Only this function writes the user's snapshot. A revision prevents silent overwrites.
create or replace function public.finxuz_save_v2(p_expected bigint, p_token uuid, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  r public.finxuz_state_v2%rowtype;
begin
  if uid is null or p_token is null or p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'Invalid request';
  end if;
  if octet_length(p_payload::text) > 4000000 then raise exception 'Snapshot exceeds size limit; export backup'; end if;
  -- Serialize writes for this account, including the first insert.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(uid::text, 0));
  select * into r from public.finxuz_state_v2 where user_id = uid;
  if found then
    if r.last_token = p_token then return jsonb_build_object('ok',true,'revision',r.revision); end if;
    if p_expected is distinct from r.revision then return jsonb_build_object('ok',false,'revision',r.revision); end if;
    update public.finxuz_state_v2 set payload=p_payload, revision=revision+1,last_token=p_token,updated_at=now() where user_id=uid returning * into r;
  else
    if p_expected is not null then return jsonb_build_object('ok',false,'revision',null); end if;
    insert into public.finxuz_state_v2(user_id,payload,revision,last_token) values(uid,p_payload,1,p_token) returning * into r;
  end if;
  return jsonb_build_object('ok',true,'revision',r.revision);
end;
$$;
revoke all on function public.finxuz_save_v2(bigint,uuid,jsonb) from public, anon;
grant execute on function public.finxuz_save_v2(bigint,uuid,jsonb) to authenticated;
commit;

-- Auditoría de las tablas antiguas: revisa que RLS esté activo y que TODAS
-- las políticas existentes permitan únicamente acceso a las filas propias.
-- Estas consultas no cambian las políticas antiguas.
select schemaname, tablename, policyname, roles, cmd, qual, with_check
from pg_policies where schemaname='public' and tablename in
('finxuz_config','movimientos','pagos_mes','cajitas','semanas_archivo','finxuz_state_v2');
select relname, relrowsecurity from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and relname in ('finxuz_config','movimientos','pagos_mes','cajitas','semanas_archivo','finxuz_state_v2');
