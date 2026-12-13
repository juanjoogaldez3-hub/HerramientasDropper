-- Cuadres de motoristas: dinero que tomó Dropper (gasolina, parqueo…; no se multiplica)
-- y descuento por descuadre (faltante × 2).
alter table public.cuadre_motoristas add column if not exists gasto_dropper  numeric(12,2) not null default 0;
alter table public.cuadre_motoristas add column if not exists gasto_motivo   text;
alter table public.cuadre_motoristas add column if not exists descuento      numeric(12,2) not null default 0;
