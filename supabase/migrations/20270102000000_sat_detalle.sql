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
