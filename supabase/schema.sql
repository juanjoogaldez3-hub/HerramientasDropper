-- ============================================================
-- Dropper · Reportería — Esquema de base de datos
-- Pegá TODO este archivo en:  Supabase → SQL Editor → New query → Run
-- Es seguro correrlo varias veces (usa IF NOT EXISTS / DROP IF EXISTS).
-- ============================================================

-- Tabla: cada fila = una sesión de generación de reportes.
create table if not exists public.report_sessions (
  id                uuid primary key default gen_random_uuid(),
  created_at        timestamptz not null default now(),
  created_by        uuid references auth.users(id) on delete set null,
  created_by_email  text,
  file_name         text,
  clients_count     integer not null default 0,
  deliveries_count  integer not null default 0,
  total_amount      numeric(14,2) not null default 0,
  corrections_count integer not null default 0,
  -- Desglose por cliente (nombre, entregas, total) como JSON.
  clients           jsonb not null default '[]'::jsonb
);

create index if not exists report_sessions_created_at_idx
  on public.report_sessions (created_at desc);

-- ------------------------------------------------------------
-- Seguridad a nivel de fila (RLS)
-- Modelo: equipo interno. Cualquier usuario autenticado puede
-- VER todo el historial e INSERTAR sus propias sesiones.
-- ------------------------------------------------------------
alter table public.report_sessions enable row level security;

drop policy if exists "team_select" on public.report_sessions;
create policy "team_select"
  on public.report_sessions for select
  to authenticated
  using (true);

drop policy if exists "team_insert" on public.report_sessions;
create policy "team_insert"
  on public.report_sessions for insert
  to authenticated
  with check (auth.uid() = created_by);

-- Cada quien puede borrar SOLO lo que generó (opcional).
drop policy if exists "owner_delete" on public.report_sessions;
create policy "owner_delete"
  on public.report_sessions for delete
  to authenticated
  using (auth.uid() = created_by);

-- ============================================================
-- Tabla: cada fila = una sesión de pagos a mensajeros.
-- ============================================================
create table if not exists public.payment_sessions (
  id                uuid primary key default gen_random_uuid(),
  created_at        timestamptz not null default now(),
  created_by        uuid references auth.users(id) on delete set null,
  created_by_email  text,
  file_name         text,
  period_text       text,
  rate_entrega      numeric(12,2) not null default 0,
  rate_recolecta    numeric(12,2) not null default 0,
  messengers_count  integer not null default 0,
  deliveries_count  integer not null default 0,
  pickups_count     integer not null default 0,
  discounts_total   numeric(14,2) not null default 0,
  total_paid        numeric(14,2) not null default 0,
  -- Desglose por mensajero (nombre, entregas, recolectas, descuento, motivo, total).
  messengers        jsonb not null default '[]'::jsonb
);

create index if not exists payment_sessions_created_at_idx
  on public.payment_sessions (created_at desc);

alter table public.payment_sessions enable row level security;

drop policy if exists "team_select" on public.payment_sessions;
create policy "team_select"
  on public.payment_sessions for select
  to authenticated
  using (true);

drop policy if exists "team_insert" on public.payment_sessions;
create policy "team_insert"
  on public.payment_sessions for insert
  to authenticated
  with check (auth.uid() = created_by);

drop policy if exists "owner_delete" on public.payment_sessions;
create policy "owner_delete"
  on public.payment_sessions for delete
  to authenticated
  using (auth.uid() = created_by);

-- ============================================================
-- Control de recibos: cada recibo generado a un mensajero.
-- Sirve para saber qué envíos ya tienen recibo (no pagar dos veces)
-- y para poder ANULAR un recibo (liberar sus envíos).
-- ============================================================
create table if not exists public.receipts (
  id                uuid primary key default gen_random_uuid(),
  created_at        timestamptz not null default now(),
  created_by        uuid references auth.users(id) on delete set null,
  created_by_email  text,
  folio             text,
  messenger_name    text,
  period_text       text,
  deliveries_count  integer not null default 0,
  pickups_count     integer not null default 0,
  discount          numeric(14,2) not null default 0,
  discount_reason   text,
  description       text,
  total_paid        numeric(14,2) not null default 0,
  status            text not null default 'activo',  -- 'activo' | 'anulado'
  voided_at         timestamptz
);

create index if not exists receipts_created_at_idx on public.receipts (created_at desc);

alter table public.receipts enable row level security;

drop policy if exists "team_select" on public.receipts;
create policy "team_select" on public.receipts for select to authenticated using (true);

drop policy if exists "team_insert" on public.receipts;
create policy "team_insert" on public.receipts for insert to authenticated with check (auth.uid() = created_by);

-- Anular es una acción de equipo (todos ven todo).
drop policy if exists "team_update" on public.receipts;
create policy "team_update" on public.receipts for update to authenticated using (true) with check (true);

drop policy if exists "owner_delete" on public.receipts;
create policy "owner_delete" on public.receipts for delete to authenticated using (auth.uid() = created_by);

-- ============================================================
-- Tabla: cada fila = una sesión de comisiones de cobro contra entrega.
-- Es la comisión (% del monto cobrado) que Dropper le cobra al cliente/tienda.
-- ============================================================
create table if not exists public.commission_sessions (
  id                uuid primary key default gen_random_uuid(),
  created_at        timestamptz not null default now(),
  created_by        uuid references auth.users(id) on delete set null,
  created_by_email  text,
  file_name         text,
  period_text       text,
  rate_percent      numeric(6,2) not null default 0,
  clients_count     integer not null default 0,
  orders_count      integer not null default 0,
  collected_total   numeric(14,2) not null default 0,
  commission_total  numeric(14,2) not null default 0,
  -- Desglose por cliente (nombre, pedidos, cobrado, pct, comision) como JSON.
  clients           jsonb not null default '[]'::jsonb
);

create index if not exists commission_sessions_created_at_idx
  on public.commission_sessions (created_at desc);

alter table public.commission_sessions enable row level security;

drop policy if exists "team_select" on public.commission_sessions;
create policy "team_select"
  on public.commission_sessions for select
  to authenticated
  using (true);

drop policy if exists "team_insert" on public.commission_sessions;
create policy "team_insert"
  on public.commission_sessions for insert
  to authenticated
  with check (auth.uid() = created_by);

drop policy if exists "owner_delete" on public.commission_sessions;
create policy "owner_delete"
  on public.commission_sessions for delete
  to authenticated
  using (auth.uid() = created_by);

-- Envíos con recibo activo (por "ID de Orden"). Al anular un recibo,
-- sus filas aquí se borran, liberando esos envíos.
create table if not exists public.paid_deliveries (
  id             uuid primary key default gen_random_uuid(),
  created_at     timestamptz not null default now(),
  created_by     uuid references auth.users(id) on delete set null,
  order_key      text not null,             -- ID de Orden del envío
  receipt_id     uuid references public.receipts(id) on delete cascade,
  messenger_name text
);

create index if not exists paid_deliveries_order_key_idx on public.paid_deliveries (order_key);
create index if not exists paid_deliveries_receipt_idx on public.paid_deliveries (receipt_id);

alter table public.paid_deliveries enable row level security;

drop policy if exists "team_select" on public.paid_deliveries;
create policy "team_select" on public.paid_deliveries for select to authenticated using (true);

drop policy if exists "team_insert" on public.paid_deliveries;
create policy "team_insert" on public.paid_deliveries for insert to authenticated with check (auth.uid() = created_by);

-- Al anular un recibo se liberan sus envíos (acción de equipo).
drop policy if exists "team_delete" on public.paid_deliveries;
create policy "team_delete" on public.paid_deliveries for delete to authenticated using (true);

-- ============================================================
-- Control de Motoristas: un registro por motorista y día.
-- Datos del Excel (asignados/entregados/horas) + manuales (hora de
-- entrada real, incidencias por orden). Se hace UPSERT por (motorista, fecha).
-- ============================================================
create table if not exists public.motorista_dias (
  id                 uuid primary key default gen_random_uuid(),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  created_by         uuid references auth.users(id) on delete set null,
  created_by_email   text,
  motorista          text not null,
  fecha              date not null,
  asignados          integer not null default 0,
  entregados         integer not null default 0,
  horas              numeric(8,2) not null default 0,
  eph                numeric(8,2) not null default 0,
  entrada_prog       text default '08:00',
  entrada_real       text,
  tardanza_min       integer not null default 0,
  incidencias        jsonb not null default '[]'::jsonb,   -- [{orden, tipo, monto}]
  incidencias_total  numeric(12,2) not null default 0,
  intentos_culpa     jsonb not null default '[]'::jsonb,   -- números de orden de intentos marcados como culpa del motorista

  pago_base          numeric(12,2) not null default 0,
  bono               numeric(12,2) not null default 0,
  desc_tardanza      numeric(12,2) not null default 0,
  pago               numeric(12,2) not null default 0,
  baja               boolean not null default false,
  unique (motorista, fecha)
);

create index if not exists motorista_dias_fecha_idx on public.motorista_dias (fecha desc);
create index if not exists motorista_dias_mot_idx on public.motorista_dias (motorista);

alter table public.motorista_dias enable row level security;

drop policy if exists "team_select" on public.motorista_dias;
create policy "team_select" on public.motorista_dias for select to authenticated using (true);

drop policy if exists "team_insert" on public.motorista_dias;
create policy "team_insert" on public.motorista_dias for insert to authenticated with check (auth.uid() = created_by);

-- El registro del día lo edita el equipo (varios supervisores).
drop policy if exists "team_update" on public.motorista_dias;
create policy "team_update" on public.motorista_dias for update to authenticated using (true) with check (true);

drop policy if exists "team_delete" on public.motorista_dias;
create policy "team_delete" on public.motorista_dias for delete to authenticated using (true);

-- ============================================================
-- Asistencia de oficina: empleados (con su horario) y registro diario.
-- ============================================================
-- Admin de asistencia: define en UN solo lugar quien puede editar/borrar/administrar.
-- Para agregar mas admins: in ('juanjoogaldez3@gmail.com','otro@correo.com')
create or replace function public.is_asis_admin() returns boolean
language sql stable as $$
  select coalesce((auth.jwt() ->> 'email') in ('juanjoogaldez3@gmail.com'), false)
$$;

create table if not exists public.empleados_oficina (
  id            uuid primary key default gen_random_uuid(),
  created_at    timestamptz not null default now(),
  created_by    uuid references auth.users(id) on delete set null,
  nombre        text not null unique,
  entrada_prog  text not null default '08:00',
  salida_prog   text not null default '17:00',
  horario       jsonb,        -- [7]{ent,sal,libre} por día (0=Dom..6=Sáb); null = usa entrada_prog/salida_prog todos los días
  horas_req     numeric(4,1) not null default 8,   -- horas netas que debe cumplir por día
  activo        boolean not null default true
);
alter table public.empleados_oficina enable row level security;
drop policy if exists "team_select" on public.empleados_oficina;
create policy "team_select" on public.empleados_oficina for select to authenticated using (true);
drop policy if exists "team_insert" on public.empleados_oficina;
drop policy if exists "admin_insert" on public.empleados_oficina;
create policy "admin_insert" on public.empleados_oficina for insert to authenticated with check (public.is_asis_admin());
drop policy if exists "team_update" on public.empleados_oficina;
drop policy if exists "admin_update" on public.empleados_oficina;
create policy "admin_update" on public.empleados_oficina for update to authenticated using (public.is_asis_admin()) with check (public.is_asis_admin());
drop policy if exists "team_delete" on public.empleados_oficina;
drop policy if exists "admin_delete" on public.empleados_oficina;
create policy "admin_delete" on public.empleados_oficina for delete to authenticated using (public.is_asis_admin());

create table if not exists public.asistencia_dias (
  id            uuid primary key default gen_random_uuid(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  created_by    uuid references auth.users(id) on delete set null,
  created_by_email text,
  empleado      text not null,
  fecha         date not null,
  entrada_prog  text,
  salida_prog   text,
  entrada_real  text,
  salida_real   text,
  tardanza_min  integer not null default 0,
  horas         numeric(8,2) not null default 0,
  ausente       boolean not null default false,
  nota          text,
  unique (empleado, fecha)
);
create index if not exists asistencia_fecha_idx on public.asistencia_dias (fecha desc);
create index if not exists asistencia_emp_idx on public.asistencia_dias (empleado);
alter table public.asistencia_dias enable row level security;
drop policy if exists "team_select" on public.asistencia_dias;
create policy "team_select" on public.asistencia_dias for select to authenticated using (true);
drop policy if exists "team_insert" on public.asistencia_dias;
drop policy if exists "admin_insert" on public.asistencia_dias;
create policy "admin_insert" on public.asistencia_dias for insert to authenticated with check (public.is_asis_admin());
drop policy if exists "team_update" on public.asistencia_dias;
drop policy if exists "admin_update" on public.asistencia_dias;
create policy "admin_update" on public.asistencia_dias for update to authenticated using (public.is_asis_admin()) with check (public.is_asis_admin());
drop policy if exists "team_delete" on public.asistencia_dias;
drop policy if exists "admin_delete" on public.asistencia_dias;
create policy "admin_delete" on public.asistencia_dias for delete to authenticated using (public.is_asis_admin());

-- ============================================================
--  CHECADOR (puncheo con foto) — marcajes + actividad
-- ============================================================

-- Cada puncheo individual (entrada / refaccion_salida / refaccion_regreso / salida) con su foto.
create table if not exists public.asistencia_marcajes (
  id            uuid primary key default gen_random_uuid(),
  created_at    timestamptz not null default now(),
  created_by    uuid references auth.users(id) on delete set null,
  created_by_email text,
  empleado      text not null,
  fecha         date not null,
  tipo          text not null,          -- entrada | refaccion_salida | refaccion_regreso | salida
  hora          text not null,          -- HH:MM:SS local
  ts            timestamptz not null default now(),
  foto          text,                   -- JPEG en data URL (base64, reducido)
  nota          text
);
create index if not exists marcajes_fecha_idx on public.asistencia_marcajes (fecha desc);
create index if not exists marcajes_emp_idx on public.asistencia_marcajes (empleado);
create index if not exists marcajes_emp_fecha_idx on public.asistencia_marcajes (empleado, fecha);
alter table public.asistencia_marcajes enable row level security;
drop policy if exists "team_select" on public.asistencia_marcajes;
create policy "team_select" on public.asistencia_marcajes for select to authenticated using (true);
drop policy if exists "team_insert" on public.asistencia_marcajes;
create policy "team_insert" on public.asistencia_marcajes for insert to authenticated with check (auth.uid() = created_by);
drop policy if exists "team_update" on public.asistencia_marcajes;
drop policy if exists "admin_update" on public.asistencia_marcajes;
create policy "admin_update" on public.asistencia_marcajes for update to authenticated using (public.is_asis_admin()) with check (public.is_asis_admin());
drop policy if exists "team_delete" on public.asistencia_marcajes;
drop policy if exists "admin_delete" on public.asistencia_marcajes;
create policy "admin_delete" on public.asistencia_marcajes for delete to authenticated using (public.is_asis_admin());

-- Latido e inactividad por empleado y día (una fila por empleado/fecha).
create table if not exists public.asistencia_actividad (
  id              uuid primary key default gen_random_uuid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  created_by      uuid references auth.users(id) on delete set null,
  empleado        text not null,
  fecha           date not null,
  primer_latido   timestamptz,
  ultimo_latido   timestamptz,
  inactividad_min integer not null default 0,
  eventos         jsonb not null default '[]'::jsonb,   -- [{desde, hasta, min}]
  unique (empleado, fecha)
);
create index if not exists actividad_fecha_idx on public.asistencia_actividad (fecha desc);
alter table public.asistencia_actividad enable row level security;
drop policy if exists "team_select" on public.asistencia_actividad;
create policy "team_select" on public.asistencia_actividad for select to authenticated using (true);
drop policy if exists "team_insert" on public.asistencia_actividad;
create policy "team_insert" on public.asistencia_actividad for insert to authenticated with check (auth.uid() = created_by);
drop policy if exists "team_update" on public.asistencia_actividad;
drop policy if exists "own_update" on public.asistencia_actividad;
create policy "own_update" on public.asistencia_actividad for update to authenticated using (auth.uid() = created_by or public.is_asis_admin()) with check (auth.uid() = created_by or public.is_asis_admin());
drop policy if exists "team_delete" on public.asistencia_actividad;
drop policy if exists "admin_delete" on public.asistencia_actividad;
create policy "admin_delete" on public.asistencia_actividad for delete to authenticated using (public.is_asis_admin());

-- ============================================================
--  SOLICITUDES DEL PERSONAL — permisos, ausencias, cambios de turno
-- ============================================================
create table if not exists public.solicitudes (
  id            uuid primary key default gen_random_uuid(),
  created_at    timestamptz not null default now(),
  created_by    uuid references auth.users(id) on delete set null,
  created_by_email text,
  empleado      text not null,
  tipo          text not null,          -- ausencia | permiso | cambio_turno | otro
  fecha         date not null,          -- desde
  fecha_fin     date,                   -- hasta (null = un solo día)
  motivo        text,
  estado        text not null default 'pendiente',  -- pendiente | aprobada | rechazada
  resuelto_por  text,
  resuelto_at   timestamptz
);
create index if not exists solicitudes_fecha_idx on public.solicitudes (fecha desc);
create index if not exists solicitudes_emp_idx on public.solicitudes (empleado);
create index if not exists solicitudes_estado_idx on public.solicitudes (estado);
alter table public.solicitudes enable row level security;
drop policy if exists "team_select" on public.solicitudes;
create policy "team_select" on public.solicitudes for select to authenticated using (true);
drop policy if exists "team_insert" on public.solicitudes;
create policy "team_insert" on public.solicitudes for insert to authenticated with check (auth.uid() = created_by);
drop policy if exists "admin_update" on public.solicitudes;
create policy "admin_update" on public.solicitudes for update to authenticated using (public.is_asis_admin()) with check (public.is_asis_admin());
drop policy if exists "admin_delete" on public.solicitudes;
create policy "admin_delete" on public.solicitudes for delete to authenticated using (public.is_asis_admin());

-- El empleado puede cancelar (borrar) SOLO su propia solicitud si aún está pendiente.
drop policy if exists "own_delete_pending" on public.solicitudes;
create policy "own_delete_pending" on public.solicitudes for delete to authenticated
  using (auth.uid() = created_by and estado = 'pendiente');

-- ============================================================
--  UBICACIÓN en marcajes + configuración de oficina
-- ============================================================
alter table public.asistencia_marcajes add column if not exists lat double precision;
alter table public.asistencia_marcajes add column if not exists lng double precision;
alter table public.asistencia_marcajes add column if not exists gps_acc integer;   -- exactitud en metros

-- Configuración única de asistencia (ubicación de oficina, radio, tope de refacción).
create table if not exists public.asistencia_config (
  id                 int primary key default 1,
  office_lat         double precision,
  office_lng         double precision,
  radio_m            integer not null default 200,
  refaccion_max_min  integer not null default 60,
  updated_at         timestamptz not null default now(),
  updated_by         text,
  constraint solo_una_fila check (id = 1)
);
insert into public.asistencia_config (id) values (1) on conflict (id) do nothing;
alter table public.asistencia_config enable row level security;
drop policy if exists "cfg_select" on public.asistencia_config;
create policy "cfg_select" on public.asistencia_config for select to authenticated using (true);
drop policy if exists "cfg_update" on public.asistencia_config;
create policy "cfg_update" on public.asistencia_config for update to authenticated using (public.is_asis_admin()) with check (public.is_asis_admin());
drop policy if exists "cfg_insert" on public.asistencia_config;
create policy "cfg_insert" on public.asistencia_config for insert to authenticated with check (public.is_asis_admin());

-- ============================================================
--  MAPA DE COBERTURA — estado por municipio / zona / área dibujada
-- ============================================================
-- Una fila por lugar. Los municipios y las zonas de la capital ya vienen
-- dibujados en assets/data/gt-areas.js (clave 'muni:mixco', 'zona:10'…);
-- aquí solo se guarda su estado y nota. Las áreas que el equipo dibuja a
-- mano (clave 'area:<uuid>') guardan además su polígono en geom (GeoJSON).
create table if not exists public.cobertura_lugares (
  id               uuid primary key default gen_random_uuid(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  updated_by_email text,
  clave            text not null unique,
  tipo             text not null,                   -- municipio | zona | area
  nombre           text not null,
  estado           text not null default 'nd',      -- con | par | sin | nd (sin definir)
  nota             text,
  geom             jsonb,                           -- GeoJSON geometry (solo para tipo 'area')
  constraint cobertura_tipo_chk   check (tipo in ('municipio','zona','area')),
  constraint cobertura_estado_chk check (estado in ('con','par','sin','nd'))
);
create index if not exists cobertura_tipo_idx on public.cobertura_lugares (tipo);
alter table public.cobertura_lugares enable row level security;

-- El mapa lo mantiene todo el equipo: cualquier usuario autenticado ve y edita.
drop policy if exists "team_select" on public.cobertura_lugares;
create policy "team_select" on public.cobertura_lugares for select to authenticated using (true);
drop policy if exists "team_insert" on public.cobertura_lugares;
create policy "team_insert" on public.cobertura_lugares for insert to authenticated with check (true);
drop policy if exists "team_update" on public.cobertura_lugares;
create policy "team_update" on public.cobertura_lugares for update to authenticated using (true) with check (true);
drop policy if exists "team_delete" on public.cobertura_lugares;
create policy "team_delete" on public.cobertura_lugares for delete to authenticated using (true);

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

-- Cuadres: paso "cuadrar cliente" antes de depositar (flujo: motoristas → clientes → depósito).
alter table public.cuadre_clientes add column if not exists cuadrado      boolean not null default false;
alter table public.cuadre_clientes add column if not exists cuadrado_por  text;
alter table public.cuadre_clientes add column if not exists cuadrado_at   timestamptz;

-- Cuadres de motoristas: dinero que tomó Dropper (gasolina, parqueo…; no se multiplica)
-- y descuento por descuadre (faltante × 2).
alter table public.cuadre_motoristas add column if not exists gasto_dropper  numeric(12,2) not null default 0;
alter table public.cuadre_motoristas add column if not exists gasto_motivo   text;
alter table public.cuadre_motoristas add column if not exists descuento      numeric(12,2) not null default 0;

-- Cuadres de motoristas: multiplicador del descuento por descuadre (×1 a ×5, 2 por defecto).
alter table public.cuadre_motoristas add column if not exists multiplicador smallint not null default 2;

-- Cuadres v2: forma de entrega del motorista, detalle de envíos y número de transferencia al cliente
alter table public.cuadre_motoristas add column if not exists entrega_efectivo numeric(12,2);
alter table public.cuadre_motoristas add column if not exists entrega_deposito numeric(12,2);
alter table public.cuadre_motoristas add column if not exists boleta           text;
alter table public.cuadre_motoristas add column if not exists detalle          jsonb not null default '[]'::jsonb;
alter table public.cuadre_clientes   add column if not exists transferencia    text;

-- ============================================================
-- Dropper · Temu — Zona de cada paquete (para "Rechazos por zona").
-- La llena temu-sync con el detalle de "Rendimiento por ruta" de CPS.
-- Solo se guarda el número de zona y la ruta; la dirección NO se guarda.
-- ============================================================
create table if not exists public.temu_guia_zona (
  guia        text primary key,
  fecha       date not null,
  ruta        text not null,
  zona        text not null,              -- "10", "9"… o "?" si la dirección no la dice
  updated_at  timestamptz not null default now()
);
create index if not exists temu_guia_zona_fecha_idx on public.temu_guia_zona (fecha);
alter table public.temu_guia_zona enable row level security;
drop policy if exists "team_select" on public.temu_guia_zona;
create policy "team_select" on public.temu_guia_zona for select to authenticated using (true);

-- Entregas y rechazos por día, ruta y zona (y motivo, para los rechazos)
create or replace view public.temu_zona_dia with (security_invoker = true) as
select e.fecha, z.ruta, z.zona,
       count(*) filter (where e.estado = 'entregado') as entregados,
       count(*) filter (where e.estado = 'rechazo')   as rechazos
from public.temu_envios e
join public.temu_guia_zona z on z.guia = e.guia
group by e.fecha, z.ruta, z.zona;

create or replace view public.temu_zona_motivos with (security_invoker = true) as
select e.fecha, z.ruta, z.zona, coalesce(nullif(trim(e.motivo), ''), 'Sin motivo') as motivo, count(*) as cantidad
from public.temu_envios e
join public.temu_guia_zona z on z.guia = e.guia
where e.estado = 'rechazo'
group by e.fecha, z.ruta, z.zona, coalesce(nullif(trim(e.motivo), ''), 'Sin motivo');

grant select on public.temu_zona_dia, public.temu_zona_motivos to authenticated;
-- ============================================================
-- Dropper · Temu — Historial de intentos por paquete.
-- temu_envios guarda solo el estado final de cada paquete; aquí queda
-- cada intento (cada rechazo y la entrega), con su hora, motorista y motivo.
-- Lo llena temu-sync desde LIST_PAGO_RECHAZO de CPS.
-- ============================================================
create table if not exists public.temu_eventos (
  id_envio_detalle bigint      not null,
  tipo             text        not null check (tipo in ('entregado', 'rechazo')),
  momento          timestamptz not null,
  fecha            date        not null,          -- día en Guatemala
  guia             text,
  correlativo      text,
  piloto_id        bigint,
  piloto           text,
  motivo           text,
  tipo_pago        text,
  created_at       timestamptz not null default now(),
  primary key (id_envio_detalle, tipo, momento)
);
create index if not exists temu_eventos_guia_idx  on public.temu_eventos (guia);
create index if not exists temu_eventos_fecha_idx on public.temu_eventos (fecha);

alter table public.temu_eventos enable row level security;
drop policy if exists "team_select" on public.temu_eventos;
create policy "team_select" on public.temu_eventos for select to authenticated using (true);
grant select on public.temu_eventos to authenticated;
-- Cuadres: detalle de envíos por cliente (para ver en qué envíos se le descuenta el envío)
alter table public.cuadre_clientes add column if not exists detalle jsonb not null default '[]'::jsonb;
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
-- ============================================================
-- Dropper · Documentos SAT: varias empresas (un NIT cada una)
-- ============================================================
-- Cada empresa tiene su propia conexión (usuario y contraseña cifrada de su
-- Agencia Virtual) y sus propios documentos. Lo que ya estaba queda como la
-- empresa "Dropper". No borra nada. Seguro de correr de más.
-- ============================================================
alter table public.sat_estado add column if not exists empresa text;
update public.sat_estado set empresa = 'Dropper' where empresa is null;
do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'sat_estado' and column_name = 'id') then
    alter table public.sat_estado drop constraint if exists sat_estado_pkey;
    alter table public.sat_estado drop column id;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'sat_estado_empresa_pkey') then
    alter table public.sat_estado alter column empresa set not null;
    alter table public.sat_estado add constraint sat_estado_empresa_pkey primary key (empresa);
  end if;
end $$;

alter table public.sat_documentos add column if not exists empresa text;
update public.sat_documentos set empresa = 'Dropper' where empresa is null;
alter table public.sat_documentos alter column empresa set not null;
alter table public.sat_documentos drop constraint if exists sat_documentos_tipo_op_uuid_key;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'sat_documentos_empresa_uuid_key') then
    alter table public.sat_documentos add constraint sat_documentos_empresa_uuid_key unique (empresa, tipo_op, uuid);
  end if;
end $$;
drop index if exists public.sat_documentos_fecha_idx;
create index if not exists sat_documentos_emp_fecha_idx on public.sat_documentos (empresa, tipo_op, fecha desc);
-- ============================================================
-- Dropper · Documentos SAT: conceptos de cada factura (XML)
-- ============================================================
-- sat_documentos.detalle  renglones del XML ({items:[…]}), se baja una sola
--                         vez por documento y queda guardado.
-- sat_estado.pausa_hasta  si la SAT no entregó un XML, se espera 10 minutos
--                         antes de pedir otro (para que no pida captcha).
-- No borra nada. Seguro de correr de más.
-- ============================================================
alter table public.sat_documentos add column if not exists detalle jsonb;
alter table public.sat_estado add column if not exists pausa_hasta timestamptz;
