-- ============================================================
--  CUADRES DE DEPÓSITOS — clientes y motoristas
--  Se llenan subiendo el Excel de ruta del sistema (cuadres.html).
--  UPSERT por (fecha, cliente_ruta) y (fecha, motorista): volver a
--  subir el mismo día actualiza montos sin borrar lo ya marcado.
-- ============================================================
create table if not exists public.cuadre_clientes_cfg (
  nombre            text primary key,          -- nombre tal como viene en el Excel de ruta
  alias             text,                      -- nombre corto (ej. MPS Nutrition → Japi)
  descuenta_envios  boolean not null default false,
  comision_pct      numeric(6,3) not null default 0,
  updated_at        timestamptz not null default now(),
  updated_by        text
);
insert into public.cuadre_clientes_cfg (nombre, alias, descuenta_envios) values
  ('MPS Nutrition','Japi',false),
  ('Creativo 3D','Creativo',false),
  ('Guateck Guatemala','Guateck',true),
  ('Pika','Pika',true)
on conflict (nombre) do nothing;
alter table public.cuadre_clientes_cfg enable row level security;
drop policy if exists "team_all" on public.cuadre_clientes_cfg;
create policy "team_all" on public.cuadre_clientes_cfg for all to authenticated using (true) with check (true);

create table if not exists public.cuadre_clientes (
  id                uuid primary key default gen_random_uuid(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  created_by        uuid references auth.users(id) on delete set null,
  created_by_email  text,
  fecha             date not null,
  cliente_ruta      text not null,
  cliente           text not null,
  pedidos           integer not null default 0,
  efectivo          numeric(12,2) not null default 0,
  envios            numeric(12,2) not null default 0,
  descuenta_envios  boolean not null default false,
  monto             numeric(12,2) not null default 0,
  comision_pct      numeric(6,3) not null default 0,
  comision          numeric(12,2) not null default 0,
  deposito          numeric(12,2) not null default 0,
  tarjeta           numeric(12,2) not null default 0,
  link              numeric(12,2) not null default 0,
  depositado        boolean not null default false,
  depositado_por    text,
  depositado_at     timestamptz,
  procesado         boolean not null default false,
  procesado_por     text,
  procesado_at      timestamptz,
  comentario        text,
  unique (fecha, cliente_ruta)
);
create index if not exists cuadre_clientes_fecha_idx on public.cuadre_clientes (fecha desc);
alter table public.cuadre_clientes enable row level security;
drop policy if exists "team_all" on public.cuadre_clientes;
create policy "team_all" on public.cuadre_clientes for all to authenticated using (true) with check (true);

create table if not exists public.cuadre_motoristas (
  id                uuid primary key default gen_random_uuid(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  created_by        uuid references auth.users(id) on delete set null,
  created_by_email  text,
  fecha             date not null,
  motorista         text not null,
  pedidos           integer not null default 0,
  efectivo          numeric(12,2) not null default 0,
  tarjeta           numeric(12,2) not null default 0,
  link              numeric(12,2) not null default 0,
  deposito_real     numeric(12,2),
  pendiente         numeric(12,2) not null default 0,
  depositado        boolean not null default false,
  cuadrado_por      text,
  cuadrado_at       timestamptz,
  comentario        text,
  unique (fecha, motorista)
);
create index if not exists cuadre_motoristas_fecha_idx on public.cuadre_motoristas (fecha desc);
alter table public.cuadre_motoristas enable row level security;
drop policy if exists "team_all" on public.cuadre_motoristas;
create policy "team_all" on public.cuadre_motoristas for all to authenticated using (true) with check (true);
