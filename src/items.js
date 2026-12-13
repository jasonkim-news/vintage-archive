// 기록과 사진을 Cloudflare KV(ARCHIVE)에 저장합니다.
//   item:<id>   기록 본문(JSON). 목록에 필요한 것만 metadata에 따로 적어 목록을 한 번에 읽습니다.
//   photo:<id>  사진 원본(바이트). metadata에 파일 종류를 적습니다.
//               R2 저장소(PHOTOS)가 연결되어 있으면 새 사진은 R2에 넣습니다(KV 하루 쓰기 1,000회 한도를 아끼려고).
//               읽을 때는 R2를 먼저 보고, 없으면 예전 KV 사진을 읽어 R2로 옮겨 둡니다.
//   meta:lot    마지막으로 붙인 Lot 번호. 새 기록은 들인 순서대로 Lot 0001, 0002…를 받습니다.
//
// 기록 이름은 세 칸으로 나눠 통일합니다: 브랜드(brand) / 모델명·연식(model) / 품목(category).
// title은 예전 기록과 검색을 위해 남겨 두고, 비어 있으면 모델명·품목으로 채웁니다.
// 구매가는 숫자(cost, 원)로 저장해 장부에서 합계를 냅니다.
// 적정가(fair: { low, high }, 원)는 Tag & Trace 감정 결과를 옮겨 적는 칸으로, 장부에서 매입가와 비교합니다.
import { json, fail, readJson, newId, isId } from './http.js';

export const RELIABILITY = ['높음', '중간', '중간 이하', '낮음'];
const TEXT_LIMITS = { title: 300, brand: 120, model: 200, category: 80, size: 60, origin: 60, price: 80, source: 300, link: 1000, features: 4000, checks: 4000, memo: 4000 };
const MAX_PHOTOS = 20;
const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

const str = (v, max) => String(v == null ? '' : v).replace(/\r\n/g, '\n').trim().slice(0, max);
const today = () => new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10); // 한국 날짜

// 화면이 보낸 기록을 정해진 칸만 남겨 정리합니다. (AI 보강은 /api/enrich만 씁니다)
export function cleanRecord(input, old = null) {
  const r = {};
  for (const [k, max] of Object.entries(TEXT_LIMITS)) r[k] = str(input?.[k], max);
  r.date = /^\d{4}-\d{2}-\d{2}$/.test(input?.date) ? input.date : (old?.date || today());
  r.reliability = RELIABILITY.includes(input?.reliability) ? input.reliability : '';
  r.photos = (Array.isArray(input?.photos) ? input.photos : []).filter(isId).slice(0, MAX_PHOTOS);
  if (r.link && !/^https?:\/\//i.test(r.link)) r.link = '';
  r.cost = parseCost(input?.cost ?? (input?.cost === undefined ? r.price : null));
  if (r.cost != null) r.price = `${r.cost.toLocaleString('en-US')}원`;
  r.fair = parseFair(input?.fair === undefined ? old?.fair : input.fair);
  if (!r.title) r.title = [r.model, r.category].filter(Boolean).join(' ');
  return r;
}

// 구매가: 숫자 또는 "200,000원" 같은 글에서 원 단위 정수를 꺼냅니다. 없으면 null.
export function parseCost(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? Math.round(v) : null;
  const text = String(v);
  if (/[$€£¥]|달러|엔|USD|JPY|EUR/i.test(text)) return null; // 원화가 아닌 값은 합계에 넣지 않음
  const m = /(\d[\d,]*)\s*(만)?/.exec(text);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ''));
  if (!Number.isFinite(n)) return null;
  return m[2] ? n * 10000 : n;
}

// 적정가: "18만 ~ 22만원", "180,000원 ~ 220,000원", "20만" 또는 { low, high } → { low, high } (원). 없으면 null.
export function parseFair(v) {
  if (v == null || v === '') return null;
  let nums;
  if (typeof v === 'object') nums = [Number(v.low), Number(v.high)].filter((n) => Number.isFinite(n) && n > 0);
  else {
    const text = String(v);
    if (/[$€£¥]|달러|엔|USD|JPY|EUR/i.test(text)) return null;
    const found = [...text.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(만)?/g)].map((m) => ({ n: Number(m[1].replace(/,/g, '')), man: Boolean(m[2]) }));
    const anyMan = found.some((x) => x.man);
    nums = found.map((x) => (x.man || (anyMan && x.n < 10000) ? x.n * 10000 : x.n)).filter((n) => Number.isFinite(n) && n > 0);
  }
  if (!nums.length) return null;
  const pair = nums.slice(0, 2).map(Math.round);
  return { low: Math.min(...pair), high: Math.max(...pair) };
}

// 구매처 이름만 짧게 (예: "후루츠패밀리, 판매자 …" → "후루츠패밀리")
export const shopName = (source) => String(source || '').split(/[,(·]/)[0].trim();

// 목록·장부에 필요한 것만 metadata에 적습니다(KV 제한 1KB 안쪽으로 짧게).
const meta = (rec) => ({
  t: (rec.model || rec.title || '').slice(0, 80),
  b: (rec.brand || '').slice(0, 40),
  k: (rec.category || '').slice(0, 20),
  s: shopName(rec.source).slice(0, 20),
  p: rec.cost ?? null,
  l: rec.lot || 0,
  d: rec.date,
  r: rec.reliability,
  c: rec.photos[0] || '',
  u: rec.updatedAt,
  a: rec.ai ? 1 : 0,
  f: rec.fair ? [rec.fair.low, rec.fair.high] : null,
});

async function nextLot(env) {
  const n = Number(await env.ARCHIVE.get('meta:lot')) || 0;
  await env.ARCHIVE.put('meta:lot', String(n + 1));
  return n + 1;
}
export async function bumpLot(env, lot) {
  const n = Number(await env.ARCHIVE.get('meta:lot')) || 0;
  if (lot > n) await env.ARCHIVE.put('meta:lot', String(lot));
}

export async function saveRecord(env, rec) {
  await env.ARCHIVE.put(`item:${rec.id}`, JSON.stringify(rec), { metadata: meta(rec) });
}
export async function loadRecord(env, id) {
  return isId(id) ? env.ARCHIVE.get(`item:${id}`, 'json') : null;
}

async function listItems(env) {
  const out = [];
  let cursor;
  do {
    const page = await env.ARCHIVE.list({ prefix: 'item:', cursor });
    for (const k of page.keys) {
      const m = k.metadata || {};
      out.push({
        id: k.name.slice(5), model: m.t || '', brand: m.b || '', category: m.k || '', shop: m.s || '',
        cost: typeof m.p === 'number' ? m.p : null, lot: m.l || 0,
        date: m.d || '', reliability: m.r || '', cover: m.c || '', updatedAt: m.u || 0, ai: Boolean(m.a),
        fair: Array.isArray(m.f) ? { low: m.f[0], high: m.f[1] } : null,
      });
    }
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  // 예전 기록(Lot 번호·새 칸 없음)은 한 번만 고쳐 저장합니다: 들인 날짜 순서로 Lot 번호를 붙이고, 구매가 숫자와 목록 정보를 채웁니다.
  const old = out.filter((it) => !it.lot).sort((a, b) => (a.date || '').localeCompare(b.date || '') || a.updatedAt - b.updatedAt);
  for (const it of old) {
    const rec = await loadRecord(env, it.id);
    if (!rec) continue;
    rec.lot = await nextLot(env);
    if (rec.cost === undefined) rec.cost = parseCost(rec.price);
    await saveRecord(env, rec);
    Object.assign(it, { lot: rec.lot, cost: rec.cost ?? null, model: (rec.model || rec.title || '').slice(0, 80), shop: shopName(rec.source).slice(0, 20), category: rec.category || '' });
  }
  out.sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.updatedAt - a.updatedAt);
  return out;
}

// ---------- 사진 저장소 ----------
export const photoStore = (env) => (env.PHOTOS ? 'r2' : 'kv');

export async function putPhotoBytes(env, id, bytes, type) {
  if (env.PHOTOS) await env.PHOTOS.put(`photo/${id}`, bytes, { httpMetadata: { contentType: type } });
  else await env.ARCHIVE.put(`photo:${id}`, bytes, { metadata: { type } });
}

// R2에 있으면 내용을 그대로 흘려 보내고(메모리에 다 올리지 않음), 없으면 예전 KV 사진을 읽어 R2로 옮겨 둡니다.
export async function readPhoto(env, id) {
  if (!isId(id)) return null;
  if (env.PHOTOS) {
    const obj = await env.PHOTOS.get(`photo/${id}`);
    if (obj) return { body: obj.body, type: obj.httpMetadata?.contentType || 'image/jpeg', size: obj.size };
  }
  const { value, metadata } = await env.ARCHIVE.getWithMetadata(`photo:${id}`, 'arrayBuffer');
  if (!value) return null;
  const type = metadata?.type || 'image/jpeg';
  // KV 쪽은 지우지 않습니다(지우기도 KV 하루 쓰기 한도를 씁니다). 대신 R2로 옮겼다는 표시를 R2에 남깁니다.
  if (env.PHOTOS) await env.PHOTOS.put(`photo/${id}`, value, { httpMetadata: { contentType: type }, customMetadata: { fromKv: '1' } }).catch(() => {});
  return { body: value, type, size: value.byteLength };
}

// 목록·썸네일용 작은 사진(긴 변 480px). 화면이 처음 큰 사진을 받았을 때 만들어 올려 둡니다. R2에만 둡니다.
export async function readThumb(env, id) {
  if (!env.PHOTOS || !isId(id)) return null;
  const obj = await env.PHOTOS.get(`thumb/${id}`);
  return obj ? { body: obj.body, type: 'image/jpeg', size: obj.size } : null;
}

async function deletePhotos(env, ids) {
  const ok = ids.filter(isId);
  if (!ok.length) return;
  if (env.PHOTOS) {
    // KV에서 옮겨 온 사진만 KV 원본도 지웁니다. R2에 바로 올린 사진은 KV에 없으니 지우기(=KV 쓰기)를 하지 않습니다.
    const heads = await Promise.all(ok.map((p) => env.PHOTOS.head(`photo/${p}`).catch(() => null)));
    const kvToo = ok.filter((p, i) => !heads[i] || heads[i].customMetadata?.fromKv);
    await env.PHOTOS.delete([...ok.map((p) => `photo/${p}`), ...ok.map((p) => `thumb/${p}`)]);
    await Promise.all(kvToo.map((p) => env.ARCHIVE.delete(`photo:${p}`)));
    return;
  }
  await Promise.all(ok.map((p) => env.ARCHIVE.delete(`photo:${p}`)));
}

export async function storePhoto(env, bytes, type) {
  const id = newId();
  await putPhotoBytes(env, id, bytes, type);
  return id;
}

export function photoTypeOk(type, size) {
  return PHOTO_TYPES.includes(type) && size > 0 && size <= MAX_PHOTO_BYTES;
}

// /api/items, /api/items/<id>
export async function handleItems({ request, env, id }) {
  if (!id) {
    if (request.method === 'GET') return json(200, { items: await listItems(env) });
    if (request.method !== 'POST') return fail(405, '지원하지 않는 요청입니다.');
    const { body, res } = await readJson(request, 64 * 1024);
    if (res) return res;
    const now = Date.now();
    const rec = { id: newId(), createdAt: now, updatedAt: now, lot: await nextLot(env), ...cleanRecord(body), ai: null };
    await saveRecord(env, rec);
    return json(200, { item: rec });
  }

  const old = await loadRecord(env, id);
  if (!old) return fail(404, '기록을 찾을 수 없습니다.');
  if (request.method === 'GET') return json(200, { item: old });
  if (request.method === 'PUT') {
    const { body, res } = await readJson(request, 64 * 1024);
    if (res) return res;
    const rec = { ...old, ...cleanRecord(body, old), updatedAt: Date.now() };
    if (body?.clearAi) rec.ai = null;
    await saveRecord(env, rec);
    // 기록에서 뺀 사진은 저장소에서도 지웁니다.
    await deletePhotos(env, (old.photos || []).filter((p) => !rec.photos.includes(p)));
    return json(200, { item: rec });
  }
  if (request.method === 'DELETE') {
    await env.ARCHIVE.delete(`item:${id}`);
    await deletePhotos(env, old.photos || []);
    return json(200, { ok: true });
  }
  return fail(405, '지원하지 않는 요청입니다.');
}

// POST /api/photos : 사진 한 장(바이트 그대로) → { id }
export async function handlePhotoUpload({ request, env }) {
  if (request.method !== 'POST') return fail(405, '지원하지 않는 요청입니다.');
  const type = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const bytes = await request.arrayBuffer();
  if (!photoTypeOk(type, bytes.byteLength)) return fail(400, '사진은 JPG·PNG·WEBP, 8MB 이하만 올릴 수 있습니다.');
  return json(200, { id: await storePhoto(env, bytes, type) });
}

// GET /api/photo/<id>[?s=t] : 사진 보기(s=t면 작은 사진). 아이디를 짐작할 수 없어 접근 코드 없이 열립니다(img 태그가 코드를 못 보냄).
export async function handlePhotoGet({ env, id, thumb = false }) {
  const p = thumb ? await readThumb(env, id) : await readPhoto(env, id);
  if (!p) return new Response('not found', { status: 404, headers: { 'cache-control': 'no-store' } });
  return new Response(p.body, {
    headers: { 'content-type': p.type, 'content-length': String(p.size), 'cache-control': 'private, max-age=31536000, immutable' },
  });
}

// POST /api/photo/<id>/thumb : 작은 사진 올리기(JPG, 300KB 이하). 원본이 있는 사진에만 받습니다.
export async function handleThumbUpload({ request, env, id }) {
  if (request.method !== 'POST') return fail(405, '지원하지 않는 요청입니다.');
  if (!env.PHOTOS) return fail(409, '작은 사진은 R2 저장소에서만 씁니다.');
  if (!isId(id) || !(await env.PHOTOS.head(`photo/${id}`))) return fail(404, '사진을 찾을 수 없습니다.');
  const type = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const bytes = await request.arrayBuffer();
  if (type !== 'image/jpeg' || !bytes.byteLength || bytes.byteLength > 300 * 1024) return fail(400, '작은 사진은 JPG, 300KB 이하만 됩니다.');
  await env.PHOTOS.put(`thumb/${id}`, bytes, { httpMetadata: { contentType: 'image/jpeg' } });
  return json(200, { ok: true });
}
