-- MAISON (OPS/Finance project jggfmpihfisbusnbzyoi) — chạy 1 lần trong SQL Editor.
-- Màu theo sản phẩm: nơi gốc của số lượng tồn + ảnh theo màu. Chỉ manager/ceo ghi; leader chỉ xem.
create table if not exists public.product_variants(
  sku text not null,
  color text not null,
  qty integer check (qty is null or qty >= 0),   -- null = chưa rõ
  image_url text,
  note text,
  sort_order integer not null default 0,
  stock_date date,                                 -- ngày kiểm kho do vendor ghi trên template
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  primary key (sku, color)
);
create index if not exists product_variants_sku_idx on public.product_variants(sku);
alter table public.product_variants enable row level security;
drop policy if exists pv_read on public.product_variants;
drop policy if exists pv_write on public.product_variants;
create policy pv_read on public.product_variants for select to authenticated
  using (exists(select 1 from public.profiles p where p.id=auth.uid() and p.role in ('manager','ceo','leader')));
create policy pv_write on public.product_variants for all to authenticated
  using (exists(select 1 from public.profiles p where p.id=auth.uid() and p.role in ('manager','ceo')))
  with check (exists(select 1 from public.profiles p where p.id=auth.uid() and p.role in ('manager','ceo')));
