// 백업 되살리기: 백업 파일의 기록 한 건(사진 포함)을 아이디와 AI 보강까지 그대로 다시 넣습니다.
// 백업 파일 만들기는 화면이 기록과 사진을 차례로 받아 직접 만듭니다.
import { json, fail, readJson, isId } from './http.js';
import { cleanRecord, saveRecord, photoTypeOk, bumpLot } from './items.js';

function fromB64(s) {
  const bin = atob(String(s || ''));
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return u8.buffer;
}

// POST /api/restore { item, photos: [{ id, type, data(base64) }] }
export async function handleRestore({ request, env }) {
  if (request.method !== 'POST') return fail(405, '지원하지 않는 요청입니다.');
  const { body, res } = await readJson(request, 60 * 1024 * 1024);
  if (res) return res;
  const src = body?.item;
  if (!src || !isId(src.id)) return fail(400, '백업 기록 형식이 아닙니다.');
  for (const p of Array.isArray(body.photos) ? body.photos : []) {
    if (!isId(p?.id)) continue;
    let bytes;
    try { bytes = fromB64(p.data); } catch { continue; }
    if (!photoTypeOk(p.type, bytes.byteLength)) continue;
    await env.ARCHIVE.put(`photo:${p.id}`, bytes, { metadata: { type: p.type } });
  }
  const rec = {
    id: src.id,
    createdAt: Number(src.createdAt) || Date.now(),
    updatedAt: Number(src.updatedAt) || Date.now(),
    ...cleanRecord(src),
    ai: src.ai && typeof src.ai === 'object' ? src.ai : null,
  };
  if (Number.isInteger(src.lot) && src.lot > 0) { rec.lot = src.lot; await bumpLot(env, src.lot); }
  await saveRecord(env, rec);
  return json(200, { id: rec.id });
}
