-- Poster Studio (OPS · tab Tài liệu) — chỉ Manager/CEO. Chạy 1 lần trong Supabase OPS (jggfmpihfisbusnbzyoi).
create table if not exists public.posters(
  id uuid primary key default gen_random_uuid(),
  name text not null,
  tpl text not null,
  data jsonb not null,
  created_by uuid default auth.uid(),
  updated_at timestamptz not null default now()
);
alter table public.posters enable row level security;
drop policy if exists posters_mgr on public.posters;
create policy posters_mgr on public.posters for all to authenticated
  using (exists(select 1 from public.profiles p where p.id=auth.uid() and p.role in ('manager','ceo')))
  with check (exists(select 1 from public.profiles p where p.id=auth.uid() and p.role in ('manager','ceo')));

-- Kho ảnh poster (public read để poster hiển thị / xuất PNG; chỉ Manager/CEO được ghi)
insert into storage.buckets(id,name,public) values('posters','posters',true) on conflict (id) do nothing;
drop policy if exists posters_obj_ins on storage.objects;
drop policy if exists posters_obj_upd on storage.objects;
drop policy if exists posters_obj_del on storage.objects;
create policy posters_obj_ins on storage.objects for insert to authenticated
  with check (bucket_id='posters' and exists(select 1 from public.profiles p where p.id=auth.uid() and p.role in ('manager','ceo')));
create policy posters_obj_upd on storage.objects for update to authenticated
  using (bucket_id='posters' and exists(select 1 from public.profiles p where p.id=auth.uid() and p.role in ('manager','ceo')));
create policy posters_obj_del on storage.objects for delete to authenticated
  using (bucket_id='posters' and exists(select 1 from public.profiles p where p.id=auth.uid() and p.role in ('manager','ceo')));
