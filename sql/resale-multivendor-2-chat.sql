-- Chat Maison ↔ vendor theo từng vendor: channel 'neoba' (NeoBa) hoặc 'rs:<MÃ>' (vendor mua đứt khác)
-- Idempotent. Chạy 1 lần trong Supabase SQL Editor (project timekeeping).
drop policy if exists p_all on public.chat_messages;
create policy p_all on public.chat_messages for all
  using (public.can_resale(case when channel='neoba' then 'NEOBA' when channel like 'rs:%' then substr(channel,4) else '' end))
  with check (public.can_resale(case when channel='neoba' then 'NEOBA' when channel like 'rs:%' then substr(channel,4) else '' end));
