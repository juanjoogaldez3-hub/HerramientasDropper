-- ============================================================
-- Dropper · Documentos SAT (recibidos y emitidos)
-- ============================================================
-- sat_documentos  DTE leídos de la Agencia Virtual. Los escribe la función
--                 dropper-sat; desde el navegador solo se leen, y solo los
--                 administradores (public.is_asis_admin()).
-- sat_estado      conexión con la SAT: usuario, contraseña CIFRADA (la pone un
--                 administrador en la página) y cómo salió la última lectura.
--                 SOLO la usa la función: RLS activo, SIN políticas y sin
--                 permisos, para que el navegador no la pueda leer. A propósito.
-- Seguro de correr de más.
-- ============================================================
create table if not exists public.sat_documentos (
  id              bigint generated always as identity primary key,
  tipo_op         text not null check (tipo_op in ('R','E')),   -- R recibido · E emitido
  uuid            text not null,
  serie           text,
  numero          text,
  tipo_dte        text,
  fecha           date,
  nit_emisor      text,
  nombre_emisor   text,
  nit_receptor    text,
  nombre_receptor text,
  moneda          text default 'GTQ',
  total           numeric(14,2),
  anulada         boolean not null default false,
  crudo           jsonb,
  leida           timestamptz default now(),
  unique (tipo_op, uuid)
);
create index if not exists sat_documentos_fecha_idx on public.sat_documentos (tipo_op, fecha desc);
alter table public.sat_documentos enable row level security;
revoke all on public.sat_documentos from anon, authenticated;
grant select on public.sat_documentos to authenticated;
grant select, insert, update, delete on public.sat_documentos to service_role;
drop policy if exists "admin_select" on public.sat_documentos;
create policy "admin_select" on public.sat_documentos for select to authenticated using (public.is_asis_admin());

create table if not exists public.sat_estado (
  id              int primary key default 1 check (id = 1),
  estado          text,
  mensaje         text,
  huella          text,
  diagnostico     jsonb,
  por             text,
  ultimo_intento  timestamptz,
  ultimo_ok       timestamptz,
  actualizado     timestamptz default now()
);
alter table public.sat_estado add column if not exists usuario text;
alter table public.sat_estado add column if not exists clave_cifrada text;
alter table public.sat_estado enable row level security;
revoke all on public.sat_estado from anon, authenticated;
grant select, insert, update, delete on public.sat_estado to service_role;
