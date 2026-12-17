// Edge Function: push-notify  — deploy lên OPS/Maison (jggfmpihfisbusnbzyoi), TẮT "Verify JWT"
//  GET  → { publicKey }  (Portal lấy khoá công khai VAPID)
//  POST → Database Webhook của bảng chat_messages (INSERT) → gửi Web Push cho người có quyền kênh, trừ người gửi
// Secrets cần đặt: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (vd mailto:you@domain), PUSH_WEBHOOK_SECRET
// (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY có sẵn)
import webpush from "npm:web-push@3.6.7";

const URL_ = Deno.env.get("SUPABASE_URL") ?? "";
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const PUB = Deno.env.get("VAPID_PUBLIC_KEY") ?? "";
const PRIV = Deno.env.get("VAPID_PRIVATE_KEY") ?? "";
const SUBJ = Deno.env.get("VAPID_SUBJECT") ?? "mailto:admin@example.com";
const SECRET = Deno.env.get("PUSH_WEBHOOK_SECRET") ?? "";
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type, authorization, apikey, x-webhook-secret", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const json = (d: unknown, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" };

if (PUB && PRIV) webpush.setVapidDetails(SUBJ, PUB, PRIV);

function vendorLabel(ch: string) { return ch === "neoba" ? "NeoBa" : ch.startsWith("rs:") ? ch.slice(3) : ch; }

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method === "GET") return json({ publicKey: PUB });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  if (!PUB || !PRIV || !SECRET) return json({ error: "VAPID/WEBHOOK secrets chưa đặt" }, 500);
  if (req.headers.get("x-webhook-secret") !== SECRET) return json({ error: "Unauthorized" }, 401);

  let p: any; try { p = await req.json(); } catch { return json({ error: "Invalid JSON" }, 400); }
  const m = p?.record;
  if (!m || p?.type !== "INSERT" || !m.channel) return json({ ok: true, skipped: true });
  if (m.channel !== "neoba" && !String(m.channel).startsWith("rs:")) return json({ ok: true, skipped: "channel" });

  const r = await fetch(`${URL_}/rest/v1/rpc/push_targets`, { method: "POST", headers: H, body: JSON.stringify({ p_channel: m.channel, p_sender: m.sender_id ? String(m.sender_id) : "" }) });
  if (!r.ok) return json({ error: "push_targets: " + (await r.text()) }, 500);
  const targets: any[] = await r.json();
  if (!targets.length) return json({ ok: true, sent: 0 });

  const zm = /^@zipcode[ \t]+([^\n]+)\n((?:[^\n|]+\|[^\n|]*\|[ \t]*\d+[ \t]*(?:\n|$))+)/i.exec(String(m.body ?? ""));
  let text = zm ? `📋 Đơn Zipcode ${zm[1].trim()} · ${zm[2].trim().split("\n").length} SKU` : String(m.body ?? "").replace(/\s+/g, " ").trim();
  if (!text && Array.isArray(m.attachments) && m.attachments.length) text = "📎 Đã gửi tệp đính kèm";
  if (text.length > 120) text = text.slice(0, 117) + "…";
  const payload = JSON.stringify({
    title: `${m.sender_name || "Maison"} · ${vendorLabel(m.channel)}`,
    body: text || "Tin nhắn mới",
    tag: "chat-" + m.channel,
    url: "/cslian-ops/maison-vendor.html",
  });

  let sent = 0; const dead: string[] = [];
  await Promise.all(targets.map(async (t) => {
    try {
      await webpush.sendNotification({ endpoint: t.endpoint, keys: { p256dh: t.p256dh, auth: t.auth } }, payload, { TTL: 86400 });
      sent++;
    } catch (e: any) {
      if (e?.statusCode === 404 || e?.statusCode === 410) dead.push(t.endpoint);
    }
  }));
  if (dead.length) {
    await fetch(`${URL_}/rest/v1/push_subscriptions?endpoint=in.(${dead.map((x) => `"${x.replace(/"/g, "")}"`).join(",")})`, { method: "DELETE", headers: H });
  }
  return json({ ok: true, sent, removed: dead.length });
});
