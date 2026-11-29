-- Seguretat (revisió del 29/11/2026)
--   1. Usuaris creats fora de Configuració → Usuaris entren BLOQUEJATS (active = false)
--      fins que un administrador els activa. Així, encara que algú es registrés pel seu compte,
--      no veuria cap dada.
--   2. Verificació en dos passos (codi de l'app del mòbil, TOTP):
--      - qui la té activada només té permisos si ha entrat amb el codi (sessió «aal2");
--      - si Configuració → Seguretat la fa obligatòria, qui no la té no té permisos fins que l'activa.
--   3. Registre d'accessos (admi_access_log): entrades, sortides i tancaments per inactivitat,
--      amb IP i navegador. Només el veu l'administrador i no es pot modificar ni esborrar.
--   4. Opcions de seguretat a admi_settings (clau «security»): verificació obligatòria i minuts
--      d'inactivitat abans de tancar la sessió.
--   5. Els visitants sense sessió (rol anon) perden tots els permisos sobre les taules
--      (ja no hi veien res per les regles RLS; ara és doble protecció).

-- ---------------------------------------------------------------------
-- 1. Usuaris nous bloquejats per defecte
-- ---------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- active = false: la funció admi-usuaris (Configuració → Usuaris) l'activa en crear-lo
  insert into public.admi_users (id, email, full_name, role, active)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email,'@',1)), 'consulta', false)
  on conflict (id) do nothing;
  return new;
end $$;

-- ---------------------------------------------------------------------
-- 2 i 4. Verificació en dos passos dins del rol
-- ---------------------------------------------------------------------
insert into public.admi_settings (key, value)
values ('security', '{"mfa_required": false, "idle_minutes": 30}'::jsonb)
on conflict (key) do nothing;

create or replace function public.app_role()
returns text language sql stable security definer set search_path = public as $$
  select u.role
    from public.admi_users u
   where u.id = auth.uid() and u.active
     and (
       coalesce(auth.jwt()->>'aal', 'aal1') = 'aal2'
       or (
         not exists (select 1 from auth.mfa_factors f where f.user_id = u.id and f.status = 'verified')
         and not coalesce((select (s.value->>'mfa_required')::boolean from public.admi_settings s where s.key = 'security'), false)
       )
     )
$$;

/** Estat de seguretat de l'usuari que ha entrat (no depèn de tenir permisos: es fa servir per decidir
    si cal demanar el codi o obligar a activar la verificació). */
create or replace function public.admi_security_status()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'mfa_required', coalesce((select (value->>'mfa_required')::boolean from public.admi_settings where key = 'security'), false),
    'idle_minutes', coalesce((select (value->>'idle_minutes')::int from public.admi_settings where key = 'security'), 30),
    'has_factor',   exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified'),
    'aal',          coalesce(auth.jwt()->>'aal', 'aal1')
  )
$$;
revoke execute on function public.admi_security_status() from public, anon;
grant  execute on function public.admi_security_status() to authenticated;

/** Desa les opcions de seguretat (només administrador). Per fer obligatòria la verificació,
    l'administrador l'ha de tenir activada ell mateix i haver entrat amb el codi. */
create or replace function public.admi_set_security(p_mfa_required boolean, p_idle_minutes integer)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.app_is_admin() then raise exception 'Només un administrador pot canviar la seguretat'; end if;
  if p_idle_minutes is null or p_idle_minutes not between 5 and 480 then
    raise exception 'Els minuts d''inactivitat han de ser entre 5 i 480';
  end if;
  if p_mfa_required and coalesce(auth.jwt()->>'aal', 'aal1') <> 'aal2' then
    raise exception 'Abans de fer-la obligatòria, activa la verificació en dos passos al teu usuari i torna a entrar amb el codi';
  end if;
  insert into public.admi_settings (key, value, updated_at, updated_by)
  values ('security', jsonb_build_object('mfa_required', p_mfa_required, 'idle_minutes', p_idle_minutes), now(), auth.uid())
  on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by;
  insert into public.admi_access_log (user_id, email, event, detail)
  values (auth.uid(), (select email from auth.users where id = auth.uid()), 'security_changed',
          'Verificació obligatòria: ' || case when p_mfa_required then 'sí' else 'no' end || ' · inactivitat: ' || p_idle_minutes || ' min');
end $$;
revoke execute on function public.admi_set_security(boolean, integer) from public, anon;
grant  execute on function public.admi_set_security(boolean, integer) to authenticated;

-- ---------------------------------------------------------------------
-- 3. Registre d'accessos
-- ---------------------------------------------------------------------
create table if not exists public.admi_access_log (
  id          bigint generated always as identity primary key,
  user_id     uuid references auth.users(id) on delete set null,
  email       text,
  event       text not null,
  detail      text,
  ip          text,
  user_agent  text,
  created_at  timestamptz not null default now()
);
create index if not exists admi_access_log_created on public.admi_access_log (created_at desc);
alter table public.admi_access_log enable row level security;
drop policy if exists admi_access_log_read on public.admi_access_log;
create policy admi_access_log_read on public.admi_access_log for select to authenticated using (public.app_is_admin());
-- Cap regla d'escriptura: només s'hi escriu amb admi_log_access (no es pot modificar ni esborrar des de l'app)
revoke all on public.admi_access_log from anon, authenticated;
grant select on public.admi_access_log to authenticated;

create or replace function public.admi_log_access(p_event text, p_detail text default null)
returns void language plpgsql security definer set search_path = public as $$
declare h jsonb;
begin
  if auth.uid() is null then return; end if;
  if p_event not in ('login', 'logout', 'idle_logout', 'mfa_verified', 'mfa_failed', 'mfa_enrolled', 'mfa_removed') then
    raise exception 'Esdeveniment desconegut';
  end if;
  begin h := current_setting('request.headers', true)::jsonb; exception when others then h := null; end;
  insert into public.admi_access_log (user_id, email, event, detail, ip, user_agent)
  values (auth.uid(), (select email from auth.users where id = auth.uid()), p_event, left(p_detail, 300),
          left(split_part(coalesce(h->>'x-forwarded-for', h->>'x-real-ip', ''), ',', 1), 60),
          left(h->>'user-agent', 300));
end $$;
revoke execute on function public.admi_log_access(text, text) from public, anon;
grant  execute on function public.admi_log_access(text, text) to authenticated;

-- ---------------------------------------------------------------------
-- 5. Cap permís per als visitants sense sessió
-- ---------------------------------------------------------------------
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;
