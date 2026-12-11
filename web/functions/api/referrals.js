// GET /api/referrals?code=xxxxxxxx — ile osób zapisało się z danego linku polecającego. Bez danych osobowych.
const CODE = /^[a-z0-9]{8}$/;
const json = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});

export async function onRequestGet({ request, env }) {
  const code = new URL(request.url).searchParams.get('code') || '';
  if (!CODE.test(code)) return json(400, { ok: false, error: 'bad_code' });
  try {
    const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM signups WHERE referred_by = ?1').bind(code).first();
    return json(200, { ok: true, count: row?.n ?? 0 });
  } catch {
    return json(503, { ok: false, error: 'storage_unavailable' });
  }
}
