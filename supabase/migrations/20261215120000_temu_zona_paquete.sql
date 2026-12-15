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
