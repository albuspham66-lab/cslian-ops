-- ============================================================================
-- Thông báo đẩy (Web Push) cho Portal — chạy ở Supabase OPS/Maison (jggfmpihfisbusnbzyoi). Chạy lại không lỗi.
-- ============================================================================
create table if not exists public.push_subscriptions (
  endpoint   text primary key,
  user_id    uuid not null default auth.uid(),
  p256dh     text not null,
  auth       text not null,
  ua         text,
  created_at timestamptz not null default now()
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions(user_id);
alter table public.push_subscriptions enable row level security;
drop policy if exists ps_own on public.push_subscriptions;
create policy ps_own on public.push_subscriptions for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Danh sách thiết bị cần báo cho 1 kênh chat (loại người gửi). Dùng đúng quyền can_resale của từng tài khoản.
-- Chỉ service_role (Edge Function push-notify) được gọi.
create or replace function public.push_targets(p_channel text, p_sender text)
returns table(endpoint text, p256dh text, auth text, user_id uuid)
language plpgsql security definer set search_path to 'public' as $$
declare r record; v text; ok boolean;
begin
  v := case when p_channel = 'neoba' then 'NEOBA' when p_channel like 'rs:%' then substr(p_channel, 4) else '' end;
  if v = '' then return; end if;
  for r in select s.* from public.push_subscriptions s where s.user_id::text <> coalesce(p_sender, '') loop
    perform set_config('request.jwt.claims', json_build_object('sub', r.user_id, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', r.user_id::text, true);
    begin ok := public.can_resale(v); exception when others then ok := false; end;
    if ok then
      endpoint := r.endpoint; p256dh := r.p256dh; auth := r.auth; user_id := r.user_id; return next;
    end if;
  end loop;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
end $$;
revoke all on function public.push_targets(text, text) from public, anon, authenticated;
grant execute on function public.push_targets(text, text) to service_role;
