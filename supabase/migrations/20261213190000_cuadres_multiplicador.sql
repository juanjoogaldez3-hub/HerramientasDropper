-- Cuadres de motoristas: multiplicador del descuento por descuadre (×1 a ×5, 2 por defecto).
alter table public.cuadre_motoristas add column if not exists multiplicador smallint not null default 2;
