// Cloudflare Worker 진입점.
// /api/* 만 코드로 처리하고, 나머지는 public 폴더의 화면 파일을 그대로 돌려줍니다.
import { json, fail, checkAccess } from './http.js';
import { handleItems, handlePhotoUpload, handlePhotoGet, handleThumbUpload, photoStore } from './items.js';
import { handleLink, handlePhotoImport } from './link.js';
import { handleEnrich, searchProviders } from './enrich.js';
import { handleRestore } from './backup.js';
import { geminiUsage } from './gemini-tally.js';
import { exaUsage } from './exa-tally.js';

// 화면에 필요한 것만 알려 줍니다(키 값은 내보내지 않음).
function config(env) {
  return json(200, {
    ready: Boolean(env.ARCHIVE),
    locked: Boolean(env.APP_PASSCODE),
    ai: Boolean(env.GEMINI_API_KEY),
    search: searchProviders(env).length > 0,
    searchProviders: searchProviders(env),
    photoStore: photoStore(env),
  });
}

export async function route(request, env) {
  const { pathname } = new URL(request.url);
  if (!pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
  if (pathname === '/api/config') return config(env);
  // 컨트롤 타워용: 오늘(태평양 시각) Gemini 호출 횟수만 알려 줌(내용·키 없음)
  if (pathname === '/api/gemini-usage') return json(200, await geminiUsage(env.ARCHIVE));
  // Mentat Ops용: Exa 검색 횟수·비용(누적, 이번 달)
  if (pathname === '/api/exa-usage') return json(200, await exaUsage(env.ARCHIVE));
  if (!env.ARCHIVE) return fail(500, '저장소(ARCHIVE)가 연결되어 있지 않습니다.');

  const photo = /^\/api\/photo\/([A-Za-z0-9_-]+)$/.exec(pathname);
  if (photo && request.method === 'GET') return handlePhotoGet({ env, id: photo[1], thumb: new URL(request.url).searchParams.get('s') === 't' });

  const denied = checkAccess(request, env);
  if (denied) return denied;

  if (pathname === '/api/check') return json(200, { ok: true });
  if (pathname === '/api/items') return handleItems({ request, env });
  const item = /^\/api\/items\/([A-Za-z0-9_-]+)$/.exec(pathname);
  if (item) return handleItems({ request, env, id: item[1] });
  if (pathname === '/api/photos') return handlePhotoUpload({ request, env });
  const thumb = /^\/api\/photo\/([A-Za-z0-9_-]+)\/thumb$/.exec(pathname);
  if (thumb) return handleThumbUpload({ request, env, id: thumb[1] });
  if (pathname === '/api/photos/import') return handlePhotoImport({ request, env });
  if (pathname === '/api/link') return handleLink({ request, env });
  if (pathname === '/api/enrich') return handleEnrich({ request, env });
  if (pathname === '/api/restore') return handleRestore({ request, env });
  return fail(404, '없는 주소입니다.');
}

export default {
  async fetch(request, env) {
    try { return await route(request, env); }
    catch (err) { return fail(500, `서버 오류: ${String(err?.message || err).slice(0, 200)}`); }
  },
};
