-- =====================================================================
-- Maison Vendor Portal — Resale (mua đứt) ĐA VENDOR  (project: timekeeping / jggfmpihfisbusnbzyoi)
-- Chạy 1 lần trong Supabase SQL Editor. Idempotent (chạy lại an toàn).
-- Sau khi chạy: thêm vendor mới = Manager vào Portal → Vendors → Thêm (template "Mua đứt"), KHÔNG cần SQL/code.
-- =====================================================================
begin;

-- 1) Cột vendor cho dữ liệu catalog / sao kê (dữ liệu cũ → NEOBA)
alter table public.neoba_products             add column if not exists vendor text not null default 'NEOBA';
alter table public.neoba_addons               add column if not exists vendor text not null default 'NEOBA';
alter table public.neoba_statements           add column if not exists vendor text not null default 'NEOBA';
alter table public.neoba_catalog_submissions  add column if not exists vendor text not null default 'NEOBA';

-- 2) Khoá chính / unique theo (vendor, ...)
do $$ begin
  if exists (select 1 from pg_constraint where conrelid='public.neoba_products'::regclass and conname='neoba_products_pkey'
             and pg_get_constraintdef(oid)='PRIMARY KEY (sku)') then
    alter table public.neoba_products drop constraint neoba_products_pkey;
    alter table public.neoba_products add constraint neoba_products_pkey primary key (vendor, sku);
  end if;
  if exists (select 1 from pg_constraint where conrelid='public.neoba_addons'::regclass and conname='neoba_addons_pkey'
             and pg_get_constraintdef(oid)='PRIMARY KEY (code)') then
    alter table public.neoba_addons drop constraint neoba_addons_pkey;
    alter table public.neoba_addons add constraint neoba_addons_pkey primary key (vendor, code);
  end if;
  if exists (select 1 from pg_constraint where conrelid='public.neoba_statements'::regclass and conname='neoba_statements_month_key') then
    alter table public.neoba_statements drop constraint neoba_statements_month_key;
  end if;
  if not exists (select 1 from pg_constraint where conrelid='public.neoba_statements'::regclass and conname='neoba_statements_vendor_month_key') then
    alter table public.neoba_statements add constraint neoba_statements_vendor_month_key unique (vendor, month);
  end if;
end $$;

-- 2b) Chuẩn hoá vendor về chữ HOA (an toàn nếu bảng đang trống)
update public.neoba_products set vendor=upper(vendor) where vendor<>upper(vendor);
update public.neoba_addons set vendor=upper(vendor) where vendor<>upper(vendor);
update public.neoba_statements set vendor=upper(vendor) where vendor<>upper(vendor);
update public.neoba_catalog_submissions set vendor=upper(vendor) where vendor<>upper(vendor);

-- 3) Hàm kiểm tra quyền THEO VENDOR (thay has_resale_access() = "bất kỳ resale")
create or replace function public.can_resale(v text) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select public.is_admin() or (upper(v) = any(public.my_vendors()) and upper(v) = any(public.resale_codes()))
$$;
create or replace function public.can_resale_order(oid bigint) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists(select 1 from public.vendor_orders o where o.id=oid and public.can_resale(o.vendor))
$$;

-- 4) RLS theo vendor
drop policy if exists p_all on public.neoba_products;
create policy p_all on public.neoba_products for all using (public.can_resale(vendor)) with check (public.can_resale(vendor));
drop policy if exists p_all on public.neoba_addons;
create policy p_all on public.neoba_addons for all using (public.can_resale(vendor)) with check (public.can_resale(vendor));
drop policy if exists p_all on public.neoba_statements;
create policy p_all on public.neoba_statements for all using (public.can_resale(vendor)) with check (public.can_resale(vendor));
drop policy if exists p_all on public.neoba_catalog_submissions;
create policy p_all on public.neoba_catalog_submissions for all using (public.can_resale(vendor)) with check (public.can_resale(vendor));
drop policy if exists p_sel on public.neoba_payments;
create policy p_sel on public.neoba_payments for select using (public.can_resale_order(order_id));
-- (neoba_payments.p_admin giữ nguyên: chỉ Manager ghi thanh toán)

-- 5) Thông báo: audience 'neoba' (NeoBa) hoặc 'rs:<MÃ>' (vendor resale khác) — chỉ đúng vendor mới thấy
drop policy if exists p_sel on public.notifications;
create policy p_sel on public.notifications for select using (
  (
    (coalesce(audience,'vendor')='vendor' and public.can_use_commission())
    or (audience='neoba' and public.can_resale('NEOBA'))
    or (audience like 'rs:%' and public.can_resale(substr(audience,4)))
  ) and (order_id is null or public.can_see_order(order_id))
);
drop policy if exists p_upd on public.notifications;
create policy p_upd on public.notifications for update using (
  (
    (coalesce(audience,'vendor')='vendor' and public.can_use_commission())
    or (audience='neoba' and public.can_resale('NEOBA'))
    or (audience like 'rs:%' and public.can_resale(substr(audience,4)))
  ) and (order_id is null or public.can_see_order(order_id))
) with check (true);

-- 6) Workspace C&T (mua đứt). Mã vendor = CT (hiển thị "C&T"). Sửa/ẩn/hiện được trong Portal.
insert into public.vendor_workspaces (id,name,template,vendor_codes,color,icon,sort,active,lang)
values ('ct','C&T Vendor','resale',array['CT'],'#4DA3FF','🛍️',30,true,'en')
on conflict (id) do nothing;

-- 7) Thuế C&T: chưa có → cài đặt riêng theo vendor (neoba_*:CT). Chưa tạo = mặc định VAT 0%.
insert into public.portal_settings (key,value) values
  ('neoba_price_basis:CT','"excl"'::jsonb),
  ('neoba_vat_rate:CT','0'::jsonb),
  ('neoba_vat_deductible:CT','false'::jsonb),
  ('neoba_show_phone:CT','false'::jsonb)
on conflict (key) do nothing;

commit;

-- KIỂM TRA SAU KHI CHẠY (chỉ đọc):
-- select tablename, policyname, cmd from pg_policies where tablename in ('neoba_products','neoba_addons','neoba_statements','neoba_catalog_submissions','neoba_payments','notifications') order by 1,2;
-- select id,name,template,vendor_codes from vendor_workspaces order by sort;
