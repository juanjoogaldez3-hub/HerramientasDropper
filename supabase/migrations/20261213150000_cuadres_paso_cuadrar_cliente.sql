-- Cuadres: paso "cuadrar cliente" antes de depositar (flujo: motoristas → clientes → depósito).
alter table public.cuadre_clientes add column if not exists cuadrado      boolean not null default false;
alter table public.cuadre_clientes add column if not exists cuadrado_por  text;
alter table public.cuadre_clientes add column if not exists cuadrado_at   timestamptz;
