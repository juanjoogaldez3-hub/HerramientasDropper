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
