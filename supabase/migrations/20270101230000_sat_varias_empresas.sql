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
