// 여러 API가 함께 쓰는 응답 도우미, 접근 코드 확인, 본문 크기 제한.
export const jsonHeaders = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
export const json = (status, body) => new Response(JSON.stringify(body), { status, headers: jsonHeaders });
export const fail = (status, error) => json(status, { error });

// 길이가 같으면 글자 위치와 상관없이 같은 시간이 걸리게 비교합니다.
function sameText(a, b) {
  let diff = a.length ^ b.length;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

// APP_PASSCODE를 넣어 둔 서버에서 코드가 안 맞으면 401 응답을, 통과하면 null을 돌려줍니다.
export function checkAccess(request, env) {
  if (!env.APP_PASSCODE) return null;
  const given = request.headers.get('x-access-code') || '';
  return sameText(given, String(env.APP_PASSCODE)) ? null : fail(401, '접근 코드가 맞지 않습니다.');
}

// 본문을 읽으면서 크기를 직접 확인합니다. (content-length가 없거나 거짓이어도 막힙니다)
export async function readJson(request, maxBytes) {
  if (Number(request.headers.get('content-length') || 0) > maxBytes) return { res: fail(413, '보낸 내용이 너무 큽니다.') };
  let text;
  try { text = await request.text(); } catch { return { res: fail(400, '요청 형식이 올바르지 않습니다.') }; }
  if (text.length > maxBytes) return { res: fail(413, '보낸 내용이 너무 큽니다.') };
  try { return { body: JSON.parse(text) }; } catch { return { res: fail(400, '요청 형식이 올바르지 않습니다.') }; }
}

// 추측할 수 없는 22자 아이디 (기록·사진 공용)
export function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export const isId = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{16,32}$/.test(s);
