// Edge Function: sync-product-images-to-crm (v1) — deploy: Finance/Maison project (jggfmpihfisbusnbzyoi)
// Maison → CRM: ảnh đại diện sản phẩm của vendor mua đứt (C&T / NeoBa). Cập nhật products.image_url của SKU đã có trên CRM; nếu item có `create` và SKU CHƯA có thì tạo mới sản phẩm (không ghi đè tên/giá của SKU đã có).
// Body: { items: [{ sku, image_url }] }  (image_url = null để xoá ảnh). Dùng lại secret CRM_SERVICE_KEY đã có. Verify JWT: giống sync-variants-to-crm.
const CRM_URL = 'https://ajsakaddylbpppxlidfe.supabase.co';
const CRM_KEY = Deno.env.get('CRM_SERVICE_KEY') ?? '';
const SB_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SB_ANON = Deno.env.get('SUPABASE_ANON_KEY') ?? '';

// Chỉ admin Maison (vendor_profiles.role='admin') hoặc manager/admin/ceo trong profiles được gọi.
async function authorized(req: Request): Promise<boolean> {
  const token = (req.headers.get('Authorization') ?? '').replace('Bearer ', '').trim();
  if (!token) return false;
  const h = { apikey: SB_ANON, Authorization: `Bearer ${token}` };
  const u = await fetch(`${SB_URL}/auth/v1/user`, { headers: h });
  if (!u.ok) return false;
  const id = (await u.json())?.id; if (!id) return false;
  const [vp, pf] = await Promise.all([
    fetch(`${SB_URL}/rest/v1/vendor_profiles?id=eq.${id}&select=role&limit=1`, { headers: h }).then(r => r.json()).catch(() => []),
    fetch(`${SB_URL}/rest/v1/profiles?id=eq.${id}&select=role&limit=1`, { headers: h }).then(r => r.json()).catch(() => []),
  ]);
  return vp?.[0]?.role === 'admin' || ['manager', 'admin', 'ceo'].includes(pf?.[0]?.role);
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, apikey, x-client-info',
};
function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}
function crmHeaders(extra: Record<string, string> = {}) {
  return { apikey: CRM_KEY, Authorization: `Bearer ${CRM_KEY}`, 'Content-Type': 'application/json', ...extra };
}
const S = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS, status: 200 });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!(await authorized(req))) return json({ error: 'Unauthorized' }, 401);
  if (!CRM_KEY) return json({ error: 'CRM_SERVICE_KEY not set' }, 500);
  let body: any;
  try { body = await req.json(); } catch { return json({ error: 'Invalid JSON' }, 400); }
  const items: any[] = Array.isArray(body?.items) ? body.items : [];
  if (items.length > 500) return json({ error: 'Too many items (max 500 per call)' }, 400);
  const now = new Date().toISOString();
  let updated = 0; const missing: string[] = []; const created: string[] = [];
  try {
    for (const it of items) {
      const sku = S(it?.sku, 60).toUpperCase();
      if (!sku) continue;
      const img = typeof it?.image_url === 'string' && /^https:\/\//.test(it.image_url) ? it.image_url.slice(0, 600) : null;
      const r = await fetch(`${CRM_URL}/rest/v1/products?sku=eq.${encodeURIComponent(sku)}`, {
        method: 'PATCH', headers: crmHeaders({ Prefer: 'return=representation' }),
        body: JSON.stringify({
          image_url: img, updated_at: now,
          // chỉ khi client chủ động gửi giá (nút "Push prices to CRM")
          ...(Number.isFinite(Number(it?.price)) && Number(it.price) > 0 ? { price: Number(it.price) } : {}),
          ...(typeof it?.is_active === 'boolean' && Number(it?.price) > 0 ? { is_active: it.is_active } : {}),
        }),
      });
      if (!r.ok) throw new Error(`${sku}: ${r.status} ${(await r.text()).slice(0, 200)}`);
      const rows = await r.json();
      if (Array.isArray(rows) && rows.length) { updated += rows.length; continue; }
      const c = it?.create;
      if (c && typeof c === 'object' && S(c.name, 300)) {
        const ins = await fetch(`${CRM_URL}/rest/v1/products`, {
          method: 'POST', headers: crmHeaders({ Prefer: 'return=minimal' }),
          body: JSON.stringify({
            sku, name: S(c.name, 300), brand: S(c.brand, 60) || null, price: Math.max(0, Number(c.price) || 0),
            description: S(c.description, 500) || null, variant: S(c.variant, 500) || null,
            image_url: img, is_active: c.is_active !== false, in_stock: true, created_at: now, updated_at: now,
          }),
        });
        if (!ins.ok) throw new Error(`${sku}: create ${ins.status} ${(await ins.text()).slice(0, 200)}`);
        created.push(sku);
      } else missing.push(sku);
    }
    console.log('[sync-product-images-to-crm] OK', { updated, created, missing });
    return json({ ok: true, updated, created, missing });
  } catch (e) {
    console.error('[sync-product-images-to-crm] FAILED', e);
    return json({ error: 'CRM sync failed', detail: String((e as Error)?.message ?? e) }, 500);
  }
});
