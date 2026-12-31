-- Cuadres: detalle de envíos por cliente (para ver en qué envíos se le descuenta el envío)
alter table public.cuadre_clientes add column if not exists detalle jsonb not null default '[]'::jsonb;
