-- Cuadres v2: forma de entrega del motorista, detalle de envíos y número de transferencia al cliente
alter table public.cuadre_motoristas add column if not exists entrega_efectivo numeric(12,2);
alter table public.cuadre_motoristas add column if not exists entrega_deposito numeric(12,2);
alter table public.cuadre_motoristas add column if not exists boleta           text;
alter table public.cuadre_motoristas add column if not exists detalle          jsonb not null default '[]'::jsonb;
alter table public.cuadre_clientes   add column if not exists transferencia    text;
