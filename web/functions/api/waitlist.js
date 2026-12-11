// POST /api/waitlist — zapis na listę oczekujących (Cloudflare Pages Function + D1).
// Przyjmuje FormData lub JSON: email, editor, consent, source, lang, ref (kod polecającego), company (pułapka na boty).
// Zwraca własny kod polecający zapisanej osoby.

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,63}$/;
const EDITORS = new Set(['', 'VS Code', 'Cursor', 'Windsurf', 'JetBrains', 'Zed', 'Neovim / Vim', 'Inny', 'Other']);

const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

async function readBody(request) {
  const type = request.headers.get('content-type') || '';
  if (type.includes('application/json')) return await request.json();
  const form = await request.formData();
  return Object.fromEntries(form.entries());
}

const clip = (v, n) => String(v ?? '').trim().slice(0, n);
const CODE = /^[a-z0-9]{8}$/;
// Zmieniasz treść zgody w formularzu? Podbij wersję.
const CONSENT_VERSION = { pl: 'pl-2026-12-11-v1', en: 'en-2026-12-11-v1' };
function newCode() {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (x) => abc[x % abc.length]).join('');
}

export async function onRequestPost({ request, env }) {
  if (Number(request.headers.get('content-length') || 0) > 10_000) return json(413, { ok: false, error: 'too_large' });

  let body;
  try {
    body = await readBody(request);
  } catch {
    return json(400, { ok: false, error: 'bad_request' });
  }

  // Bot wypełnił ukryte pole: udajemy sukces, nic nie zapisujemy.
  if (clip(body.company, 200)) return json(200, { ok: true });

  const email = clip(body.email, 320).toLowerCase();
  if (!EMAIL.test(email)) return json(400, { ok: false, error: 'invalid_email' });
  if (!['tak', 'yes', 'on', 'true'].includes(clip(body.consent, 10).toLowerCase())) {
    return json(400, { ok: false, error: 'consent_required' });
  }
  const editor = EDITORS.has(clip(body.editor, 40)) ? clip(body.editor, 40) : '';
  const source = clip(body.source, 120);
  const lang = clip(body.lang, 8);
  const country = clip(request.headers.get('cf-ipcountry'), 2);
  const ref = clip(body.ref, 16).toLowerCase();

  try {
    let referredBy = '';
    if (CODE.test(ref)) {
      const owner = await env.DB.prepare('SELECT email FROM signups WHERE ref_code = ?1').bind(ref).first();
      if (owner && owner.email !== email) referredBy = ref;
    }
    await env.DB.prepare(
      `INSERT INTO signups (email, editor, source, lang, country, consent_at, ref_code, referred_by, consent_version)
       VALUES (?1, ?2, ?3, ?4, ?5, datetime('now'), ?6, ?7, ?8)
       ON CONFLICT(email) DO NOTHING`,
    ).bind(email, editor, source, lang, country, newCode(), referredBy, CONSENT_VERSION[lang === 'en' ? 'en' : 'pl']).run();
    let row = await env.DB.prepare('SELECT ref_code FROM signups WHERE email = ?1').bind(email).first();
    if (row && !row.ref_code) {
      await env.DB.prepare('UPDATE signups SET ref_code = ?1 WHERE email = ?2 AND ref_code IS NULL').bind(newCode(), email).run();
      row = await env.DB.prepare('SELECT ref_code FROM signups WHERE email = ?1').bind(email).first();
    }
    // Ta sama odpowiedź dla nowego i istniejącego adresu.
    return json(200, { ok: true, code: row?.ref_code || null });
  } catch (err) {
    console.error('waitlist insert failed', err);
    return json(503, { ok: false, error: 'storage_unavailable' });
  }
}

export function onRequest() {
  return json(405, { ok: false, error: 'method_not_allowed' });
}
