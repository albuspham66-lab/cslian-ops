// Edge function: sync-variants-to-crm  (deploy trên project Maison jggfmpihfisbusnbzyoi)
// Maison (manager/ceo) → CRM: màu, ảnh theo màu, trạng thái (sale thấy) + số lượng (bảng riêng, chỉ manager/leader đọc).
// Secrets cần có (đặt trong Edge Functions → Secrets của project Maison, KHÔNG ghi vào code):
//   CRM_URL           = https://ajsakaddylbpppxlidfe.supabase.co
//   CRM_SERVICE_KEY   = service_role key của project CRM
// Nếu function sync-product-to-crm đang dùng secret tên khác thì đổi 2 tên bên dưới cho khớp.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
const STATUS = new Set(["in_stock", "low", "out"]);
const S = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  try {
    // 1) chỉ manager/ceo của Maison
    const auth = req.headers.get("Authorization") || "";
    const me = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: auth } },
      auth: { persistSession: false },
    });
    const { data: u } = await me.auth.getUser();
    if (!u?.user) return json({ error: "unauthorized" }, 401);
    const { data: prof } = await me.from("profiles").select("role").eq("id", u.user.id).single();
    if (!prof || !["manager", "ceo"].includes(prof.role)) return json({ error: "forbidden" }, 403);

    // 2) validate
    const body = await req.json().catch(() => null);
    const rowsIn = Array.isArray(body?.rows) ? body.rows : [];
    const delIn = Array.isArray(body?.delete) ? body.delete : [];
    if (rowsIn.length > 500 || delIn.length > 500) return json({ error: "too many rows (max 500)" }, 400);
    const now = new Date().toISOString();
    const rows: any[] = [], qtys: any[] = [];
    for (const r of rowsIn) {
      const sku = S(r?.sku, 60).toUpperCase(), color = S(r?.color, 120);
      if (!sku || !color) return json({ error: "sku/color required" }, 400);
      const status = STATUS.has(r?.status) ? r.status : "in_stock";
      const qty = r?.qty === null || r?.qty === undefined ? null : Number(r.qty);
      if (qty !== null && (!Number.isInteger(qty) || qty < 0)) return json({ error: `bad qty for ${sku} ${color}` }, 400);
      const date = typeof r?.stock_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.stock_date) ? r.stock_date : null;
      const img = typeof r?.image_url === "string" && /^https:\/\//.test(r.image_url) ? r.image_url.slice(0, 600) : null;
      rows.push({ sku, color, status, image_url: img, note: S(r?.note, 300) || null,
        sort_order: Number.isInteger(r?.sort_order) ? r.sort_order : 0, stock_date: date, updated_at: now });
      qtys.push({ sku, color, qty, updated_at: now });
    }

    // 3) ghi sang CRM bằng service role
    const crmUrl = Deno.env.get("CRM_URL"), crmKey = Deno.env.get("CRM_SERVICE_KEY");
    if (!crmUrl || !crmKey) return json({ error: "CRM secrets missing" }, 500);
    const crm = createClient(crmUrl, crmKey, { auth: { persistSession: false } });

    let deleted = 0;
    for (const d of delIn) {
      const sku = S(d?.sku, 60).toUpperCase(), color = S(d?.color, 120);
      if (!sku || !color) continue;
      const { error } = await crm.from("product_variants").delete().eq("sku", sku).eq("color", color);
      if (error) return json({ error: "crm delete: " + error.message }, 502);
      deleted++;
    }
    if (rows.length) {
      const a = await crm.from("product_variants").upsert(rows, { onConflict: "sku,color" });
      if (a.error) return json({ error: "crm variants: " + a.error.message }, 502);
      const b = await crm.from("product_variant_qty").upsert(qtys, { onConflict: "sku,color" });
      if (b.error) return json({ error: "crm qty: " + b.error.message }, 502);
    }
    return json({ ok: true, upserted: rows.length, deleted });
  } catch (e) {
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});
