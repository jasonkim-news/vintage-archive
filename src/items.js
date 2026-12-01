// 기록과 사진을 Cloudflare KV(ARCHIVE)에 저장합니다.
//   item:<id>   기록 본문(JSON). 목록에 필요한 것만 metadata에 따로 적어 목록을 한 번에 읽습니다.
//   photo:<id>  사진 원본(바이트). metadata에 파일 종류를 적습니다.
import { json, fail, readJson, newId, isId } from './http.js';

export const RELIABILITY = ['높음', '중간', '중간 이하', '낮음'];
const TEXT_LIMITS = { title: 300, brand: 120, price: 80, source: 300, link: 1000, features: 4000, checks: 4000, memo: 4000 };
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
  return r;
}

const meta = (rec) => ({
  t: rec.title.slice(0, 120) || rec.brand.slice(0, 60),
  d: rec.date,
  b: rec.brand.slice(0, 60),
  r: rec.reliability,
  c: rec.photos[0] || '',
  u: rec.updatedAt,
  a: rec.ai ? 1 : 0,
});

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
      out.push({ id: k.name.slice(5), title: m.t || '', brand: m.b || '', date: m.d || '', reliability: m.r || '', cover: m.c || '', updatedAt: m.u || 0, ai: Boolean(m.a) });
    }
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  out.sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.updatedAt - a.updatedAt);
  return out;
}

async function deletePhotos(env, ids) {
  await Promise.all(ids.filter(isId).map((p) => env.ARCHIVE.delete(`photo:${p}`)));
}

export async function storePhoto(env, bytes, type) {
  const id = newId();
  await env.ARCHIVE.put(`photo:${id}`, bytes, { metadata: { type } });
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
    const rec = { id: newId(), createdAt: now, updatedAt: now, ...cleanRecord(body), ai: null };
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

// GET /api/photo/<id> : 사진 보기. 아이디를 짐작할 수 없어 접근 코드 없이 열립니다(img 태그가 코드를 못 보냄).
export async function handlePhotoGet({ env, id }) {
  if (!isId(id)) return new Response('not found', { status: 404 });
  const { value, metadata } = await env.ARCHIVE.getWithMetadata(`photo:${id}`, 'arrayBuffer');
  if (!value) return new Response('not found', { status: 404 });
  return new Response(value, {
    headers: { 'content-type': metadata?.type || 'image/jpeg', 'cache-control': 'private, max-age=31536000, immutable' },
  });
}

// 사진 바이트를 읽습니다(AI 보강·백업용).
export async function readPhoto(env, id) {
  if (!isId(id)) return null;
  const { value, metadata } = await env.ARCHIVE.getWithMetadata(`photo:${id}`, 'arrayBuffer');
  return value ? { bytes: value, type: metadata?.type || 'image/jpeg' } : null;
}
