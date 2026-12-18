-- Nhiều phòng chat cho 1 vendor: kênh 'rs:CT' (phòng chính) + 'rs:CT~ten-phong' (phòng thêm).
-- Chạy 1 lần trong Supabase SQL Editor của project OPS/Chat (jggf…). Idempotent.

-- 1) Mã vendor từ tên kênh (bỏ phần sau '~')
create or replace function public.chat_vendor_code(ch text) returns text
language sql immutable as $$
  select case
    when split_part(ch, '~', 1) = 'neoba' then 'NEOBA'
    when split_part(ch, '~', 1) like 'rs:%' then substr(split_part(ch, '~', 1), 4)
    else '' end
$$;

-- 2) Danh sách phòng của vendor (Edge Function team-chat ghi; Portal đọc để hiện tab)
create table if not exists public.vendor_chat_rooms (
  channel     text primary key,
  vendor_code text not null,
  title       text not null,
  created_at  timestamptz not null default now()
);
alter table public.vendor_chat_rooms enable row level security;
drop policy if exists vcr_read on public.vendor_chat_rooms;
create policy vcr_read on public.vendor_chat_rooms for select to authenticated
  using (public.can_resale(vendor_code));
grant select on public.vendor_chat_rooms to authenticated;

-- 3) RLS tin nhắn + thành viên: kênh phụ vẫn thuộc đúng vendor
drop policy if exists p_all on public.chat_messages;
create policy p_all on public.chat_messages for all
  using (public.can_resale(public.chat_vendor_code(channel)))
  with check (public.can_resale(public.chat_vendor_code(channel)));

do $$ begin
  if to_regclass('public.vendor_chat_members') is not null then
    drop policy if exists vcm_read on public.vendor_chat_members;
    create policy vcm_read on public.vendor_chat_members for select to authenticated
      using (public.can_resale(public.chat_vendor_code(channel)));
  end if;
end $$;

-- 4) Thông báo đẩy: nhận diện kênh phụ
create or replace function public.push_targets(p_channel text, p_sender text)
returns table(endpoint text, p256dh text, auth text, user_id uuid)
language plpgsql security definer set search_path to 'public' as $$
declare r record; v text; ok boolean;
begin
  v := public.chat_vendor_code(p_channel);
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

-- 5) Phòng vendor đã có từ trước → ghi tên vào danh sách (Portal hiện đúng tên tab thay vì "Chung")
insert into public.vendor_chat_rooms (channel, vendor_code, title, created_at)
select r.vendor_channel, public.chat_vendor_code(r.vendor_channel),
       coalesce(nullif(btrim(regexp_replace(r.name, '^[^[:alnum:]]+', '')), ''), public.chat_vendor_code(r.vendor_channel)),
       coalesce(r.created_at, now())
from public.chat_rooms r
where r.vendor_channel is not null
on conflict (channel) do update set title = excluded.title;
