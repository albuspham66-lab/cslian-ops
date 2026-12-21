// Edge Function: sync-variants-to-crm (v1) — deploy: Finance/Maison project (jggfmpihfisbusnbzyoi)
// Maison → CRM: màu, ảnh theo màu, TRẠNG THÁI (bảng product_variants, sale đọc được)
//               + SỐ LƯỢNG (bảng product_variant_qty, chỉ manager/leader đọc được trên CRM).
// Dùng đúng secret CRM_SERVICE_KEY đã có cho sync-product-to-crm. Không cần thêm secret mới.
// Cài đặt "Verify JWT": đặt giống sync-product-to-crm.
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
const STATUS = new Set(['in_stock', 'low', 'out']);
const S = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

async function upsert(table: string, rows: unknown[]) {
  const r = await fetch(`${CRM_URL}/rest/v1/${table}?on_conflict=sku,color`, {
    method: 'POST',
    headers: crmHeaders({ Prefer: 'resolution=merge-duplicates,return=minimal' }),
    body: JSON.stringify(rows),
  });
  if (!r.ok) throw new Error(`${table}: ${r.status} ${(await r.text()).slice(0, 200)}`);
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS, status: 200 });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!(await authorized(req))) return json({ error: 'Unauthorized' }, 401);
  if (!CRM_KEY) return json({ error: 'CRM_SERVICE_KEY not set' }, 500);

  let body: any;
  try { body = await req.json(); } catch { return json({ error: 'Invalid JSON' }, 400); }
  const rowsIn: any[] = Array.isArray(body?.rows) ? body.rows : [];
  const delIn: any[] = Array.isArray(body?.delete) ? body.delete : [];
  if (rowsIn.length > 500 || delIn.length > 500) return json({ error: 'Too many rows (max 500 per call)' }, 400);

  const now = new Date().toISOString();
  const rows: any[] = [], qtys: any[] = [];
  for (const r of rowsIn) {
    const sku = S(r?.sku, 60).toUpperCase(), color = S(r?.color, 120);
    if (!sku || !color) return json({ error: 'sku and color required' }, 400);
    const qty = r?.qty === null || r?.qty === undefined ? null : Number(r.qty);
    if (qty !== null && (!Number.isInteger(qty) || qty < 0)) return json({ error: `Bad qty for ${sku} / ${color}` }, 400);
    const date = typeof r?.stock_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.stock_date) ? r.stock_date : null;
    const img = typeof r?.image_url === 'string' && /^https:\/\//.test(r.image_url) ? r.image_url.slice(0, 600) : null;
    rows.push({
      sku, color, status: STATUS.has(r?.status) ? r.status : 'in_stock', image_url: img,
      note: S(r?.note, 300) || null, sort_order: Number.isInteger(r?.sort_order) ? r.sort_order : 0,
      stock_date: date, updated_at: now,
    });
    qtys.push({ sku, color, qty, updated_at: now });
  }

  try {
    let deleted = 0;
    for (const d of delIn) {
      const sku = S(d?.sku, 60).toUpperCase(), color = S(d?.color, 120);
      if (!sku || !color) continue;
      const r = await fetch(
        `${CRM_URL}/rest/v1/product_variants?sku=eq.${encodeURIComponent(sku)}&color=eq.${encodeURIComponent(color)}`,
        { method: 'DELETE', headers: crmHeaders({ Prefer: 'return=minimal' }) });
      if (!r.ok) throw new Error(`delete ${sku}/${color}: ${r.status} ${(await r.text()).slice(0, 200)}`);
      deleted++;
    }
    if (rows.length) {
      await upsert('product_variants', rows);       // trước: bảng cha
      await upsert('product_variant_qty', qtys);    // sau: bảng số lượng (FK → cha)
    }
    console.log('[sync-variants-to-crm] OK', { upserted: rows.length, deleted });
    return json({ ok: true, upserted: rows.length, deleted });
  } catch (e) {
    console.error('[sync-variants-to-crm] FAILED', e);
    return json({ error: 'CRM sync failed', detail: String((e as Error)?.message ?? e) }, 500);
  }
});
