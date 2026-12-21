-- =====================================================================
-- Maison — Đối soát Gap vendor MUA ĐỨT (C&T / NeoBa)   project: jggfmpihfisbusnbzyoi
-- Chạy 1 lần trong Supabase SQL Editor (Maison). Idempotent.
-- Gap (vendor mua đứt) = Total − Sales Tax − Charge Fee − Referral − Cost(hàng + cước + VAT nếu không khấu trừ)
-- =====================================================================
begin;
alter table public.vendor_orders add column if not exists sales_tax numeric default 0;         -- thuế bán hàng thu từ khách (vd TX 8.25%), $ — đồng bộ từ invoice CRM (tax_pct)
alter table public.vendor_orders add column if not exists selling_manual boolean default false; -- true = Sales Tax / Charge Fee do manager nhập tay, sync CRM không ghi đè

create table if not exists public.resale_gap_batches(
  id bigserial primary key,
  vendor text not null,
  label text not null,
  period text,
  items jsonb not null default '[]'::jsonb,   -- snapshot từng đơn tại thời điểm chốt
  totals jsonb not null default '{}'::jsonb,
  note text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists resale_gap_batches_vendor_idx on public.resale_gap_batches(vendor, created_at desc);
alter table public.resale_gap_batches enable row level security;
drop policy if exists p_admin on public.resale_gap_batches;
create policy p_admin on public.resale_gap_batches for all using (public.is_admin()) with check (public.is_admin());
commit;
