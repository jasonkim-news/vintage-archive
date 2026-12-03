import { tallyGemini } from './gemini-tally.js';
import { tallyExa } from './exa-tally.js';
// AI 보강: 사용자가 넣은 기록과 사진을 바탕으로 부연 설명을 덧붙입니다.
// 1) 검색 키(Exa·Tavily)가 있으면 웹 검색 2회로 근거를 모읍니다. 2) Gemini가 사진·기록·검색 결과를 읽고 JSON으로 정리합니다.
// 사용자가 적은 칸은 고치지 않고, 결과는 기록의 ai 칸에 따로 저장합니다.
import { json, fail, readJson } from './http.js';
import { loadRecord, saveRecord, readPhoto, RELIABILITY } from './items.js';

const MAX_PHOTOS_TO_AI = 4;
const DEFAULT_MODEL = 'gemini-3.5-flash-lite';

export const SYSTEM = `너는 빈티지 의류 아카이브 기록을 보강하는 조수다. 사용자가 적은 기록과 사진을 바탕으로 부연 설명을 붙인다.
규칙:
- 사용자 기록은 고치거나 반복하지 않는다. 기록에 없는 설명을 덧붙인다.
- 문장마다 근거를 끝에 붙인다. 검색 결과에서 확인한 사실은 [번호], 사진에서 직접 보이는 것은 (사진), 사용자 기록에서 온 것은 (기록), 그 밖의 일반 지식이나 짐작은 (추정).
- 검색 결과에 없는 연도·품번·생산 정보는 지어내지 않는다. 모르면 그 항목을 비운다.
- 판매자의 주장과 확인된 사실을 구분한다. 판매자 표기는 확인된 사실로 쓰지 않는다.
- 한국어로, 짧은 문장으로 쓴다. 브랜드명·모델명·품번은 원래 표기를 써도 된다. 이모지는 쓰지 않는다.
- 아래 JSON만 출력한다.
{
  "summary": "이 물건이 무엇인지 한두 문장",
  "background": "브랜드·라인·모델의 배경 2~4문장",
  "details": ["디테일·소재·봉제 등 특징 해설, 항목당 한 문장"],
  "dating": ["연식·생산 시기·진품을 가늠하는 확인 포인트, 항목당 한 문장"],
  "checks": ["아직 확인이 필요한 것, 항목당 한 문장"],
  "reliability": { "level": "높음 | 중간 | 중간 이하 | 낮음", "reason": "그렇게 본 이유 한 문장" }
}`;

function b64(bytes) {
  const u8 = new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
}

export function searchQueries(rec) {
  const base = [rec.brand, rec.model || rec.title].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!base) return [];
  return [base, `${base} history details`];
}

// 웹 검색 제공자. 키가 있는 것만 쓰고, SEARCH_ORDER 순서대로(기본: Exa 먼저, Tavily 예비) 시도합니다.
// 앞 제공자가 한도 초과·키 오류·서버 오류로 실패하면 그 검색어는 다음 제공자로 넘깁니다.
// 이렇게 하면 Exa 무료 크레딧을 먼저 쓰고, Tag & Trace와 함께 쓰는 Tavily 크레딧은 아껴 둡니다.
const PROVIDERS = {
  exa: {
    key: (env) => env.EXA_API_KEY,
    async search(env, query) {
      const res = await fetch('https://api.exa.ai/search', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': env.EXA_API_KEY },
        body: JSON.stringify({ query, type: 'fast', numResults: 5, contents: { highlights: { maxCharacters: 900 } } }),
      });
      if (!res.ok) { await tallyExa(env.ARCHIVE, false); throw new Error(`exa ${res.status}`); }
      const data = await res.json();
      await tallyExa(env.ARCHIVE, true, data?.costDollars?.total);
      return (Array.isArray(data?.results) ? data.results : []).map((r) => ({
        title: r.title, url: r.url,
        content: Array.isArray(r.highlights) ? r.highlights.join(' … ') : String(r.text || r.summary || ''),
      }));
    },
  },
  tavily: {
    key: (env) => env.TAVILY_API_KEY,
    async search(env, query) {
      const res = await fetch('https://api.tavily.com/search', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${env.TAVILY_API_KEY}` },
        body: JSON.stringify({ query, search_depth: 'basic', max_results: 5 }),
      });
      if (!res.ok) throw new Error(`tavily ${res.status}`);
      const data = await res.json();
      return (Array.isArray(data?.results) ? data.results : []).map((r) => ({ title: r.title, url: r.url, content: r.content }));
    },
  },
};

export function searchProviders(env) {
  const order = String(env.SEARCH_ORDER || 'exa,tavily').split(',').map((s) => s.trim().toLowerCase());
  for (const name of Object.keys(PROVIDERS)) if (!order.includes(name)) order.push(name);
  return order.filter((name) => PROVIDERS[name] && PROVIDERS[name].key(env));
}

async function webSearch(env, queries) {
  const providers = searchProviders(env);
  if (!providers.length || !queries.length) return { sources: [], used: [] };
  const down = new Set(); // 이번 요청에서 실패한 제공자는 다음 검색어에서 건너뜁니다
  const used = [];
  const results = [];
  for (const query of queries) {
    for (const name of providers) {
      if (down.has(name)) continue;
      try {
        results.push(...await PROVIDERS[name].search(env, query));
        if (!used.includes(name)) used.push(name);
        break;
      } catch { down.add(name); }
    }
  }
  const seen = new Set();
  const sources = [];
  for (const r of results) {
    const url = String(r?.url || '');
    if (!url || seen.has(url)) continue;
    seen.add(url);
    sources.push({ n: sources.length + 1, title: String(r.title || url).slice(0, 160), url, content: String(r.content || '').slice(0, 900) });
    if (sources.length >= 8) break;
  }
  return { sources, used };
}

export function recordText(rec) {
  const rows = [
    ['구매일', rec.date], ['브랜드', rec.brand], ['모델명·연식', rec.model || rec.title], ['품목', rec.category],
    ['사이즈', rec.size], ['생산', rec.origin], ['구매가', rec.price], ['구매처', rec.source], ['링크', rec.link], ['핵심 특징', rec.features], ['신뢰도', rec.reliability],
    ['확인 필요 사항', rec.checks], ['메모', rec.memo],
  ];
  return rows.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join('\n');
}

const cleanList = (v) => (Array.isArray(v) ? v : []).map((x) => String(x || '').trim()).filter(Boolean).slice(0, 10).map((x) => x.slice(0, 400));

export function parseAnswer(text, sources) {
  let obj;
  const raw = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  try { obj = JSON.parse(raw); } catch {
    const m = /\{[\s\S]*\}/.exec(raw);
    if (!m) return null;
    try { obj = JSON.parse(m[0]); } catch { return null; }
  }
  const level = String(obj?.reliability?.level || '').trim();
  const ai = {
    summary: String(obj?.summary || '').trim().slice(0, 600),
    background: String(obj?.background || '').trim().slice(0, 1200),
    details: cleanList(obj?.details),
    dating: cleanList(obj?.dating),
    checks: cleanList(obj?.checks),
    reliability: { level: RELIABILITY.includes(level) ? level : '', reason: String(obj?.reliability?.reason || '').trim().slice(0, 300) },
  };
  // 답에 쓰인 출처만 남기고, 글에 처음 나온 순서대로 1, 2, 3… 으로 번호를 다시 매깁니다.
  // (검색 결과 8개 중 몇 개만 쓰이면 1, 2, 6처럼 번호가 건너뛰기 때문)
  // 제목·주소는 모델이 아니라 검색 결과에서 채우고, 검색 결과에 없는 번호 표시는 지웁니다.
  const byN = new Map(sources.map((src) => [src.n, src]));
  const texts = [ai.summary, ai.background, ...ai.details, ...ai.dating, ...ai.checks, ai.reliability.reason];
  const order = [];
  for (const t of texts) for (const m of t.matchAll(/\[(\d+)\]/g)) {
    const n = Number(m[1]);
    if (byN.has(n) && !order.includes(n)) order.push(n);
  }
  const renumber = (t) => t
    .replace(/(,\s*)?\[(\d+)\]/g, (all, comma, d) => (order.includes(Number(d)) ? `${comma || ''}[${order.indexOf(Number(d)) + 1}]` : ''))
    .replace(/\s+([.,])/g, '$1').replace(/\s{2,}/g, ' ').trim();
  ai.summary = renumber(ai.summary);
  ai.background = renumber(ai.background);
  ai.details = ai.details.map(renumber);
  ai.dating = ai.dating.map(renumber);
  ai.checks = ai.checks.map(renumber);
  ai.reliability.reason = renumber(ai.reliability.reason);
  ai.sources = order.map((n, i) => ({ n: i + 1, title: byN.get(n).title, url: byN.get(n).url }));
  return ai;
}

async function callGemini(env, parts) {
  const models = [env.GEMINI_MODEL || DEFAULT_MODEL, ...String(env.GEMINI_FALLBACK_MODEL || '').split(',').map((s) => s.trim()).filter(Boolean)];
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: SYSTEM }] },
    contents: [{ role: 'user', parts }],
    generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 4096 },
  });
  let lastError = 'AI 응답을 받지 못했습니다.';
  for (let attempt = 0; attempt < 4; attempt++) {
    const model = models[attempt % models.length];
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 90000);
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST', signal: ctl.signal,
        headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
        body,
      });
      await tallyGemini(env.ARCHIVE, model, res.ok, '부연 설명');
      if (res.ok) {
        const data = await res.json();
        const text = (data?.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('');
        if (text.trim()) return { text, model };
        lastError = 'AI가 답을 만들지 못했습니다.';
      } else if ([429, 500, 502, 503, 504].includes(res.status)) {
        lastError = res.status === 429 ? 'Gemini 무료 사용 한도에 걸렸습니다. 잠시 뒤 다시 눌러 주세요.' : 'AI 서버가 붐빕니다. 1~2분 뒤 다시 눌러 주세요.';
      } else {
        let detail = '';
        try { detail = (await res.json())?.error?.message || ''; } catch { /* 무시 */ }
        throw new Error(`AI 요청이 거부되었습니다 (${res.status}) ${detail}`.trim());
      }
    } catch (err) {
      if (err?.name !== 'AbortError' && /거부/.test(String(err?.message))) throw err;
      lastError = err?.name === 'AbortError' ? 'AI 응답이 너무 늦어 멈췄습니다. 다시 눌러 주세요.' : lastError;
    } finally { clearTimeout(timer); }
    await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
  }
  throw new Error(lastError);
}

// POST /api/enrich { id }
export async function handleEnrich({ request, env }) {
  if (request.method !== 'POST') return fail(405, '지원하지 않는 요청입니다.');
  if (!env.GEMINI_API_KEY) return fail(500, '서버에 Gemini 키가 설정되어 있지 않습니다.');
  const { body, res } = await readJson(request, 2048);
  if (res) return res;
  const rec = await loadRecord(env, body?.id);
  if (!rec) return fail(404, '기록을 찾을 수 없습니다.');
  const text = recordText(rec);
  if (!text && !rec.photos?.length) return fail(400, '사진이나 내용을 먼저 넣어 주세요.');

  const [{ sources, used }, photos] = await Promise.all([
    webSearch(env, searchQueries(rec)),
    Promise.all((rec.photos || []).slice(0, MAX_PHOTOS_TO_AI).map((p) => readPhoto(env, p))),
  ]);

  const parts = [];
  for (const p of photos.filter(Boolean)) parts.push({ inline_data: { mime_type: p.type, data: b64(p.bytes) } });
  parts.push({ text: `사용자 기록\n${text || '(글 없음, 사진만 있음)'}` });
  parts.push({ text: sources.length
    ? `검색 결과\n${sources.map((s) => `[${s.n}] ${s.title}\n${s.url}\n${s.content}`).join('\n\n')}`
    : '검색 결과: 없음. 검색 근거가 없으니 [번호] 표시는 쓰지 말고, 사실 확인이 안 된 내용은 (추정)으로 표시한다.' });

  let answer;
  try { answer = await callGemini(env, parts); } catch (err) { return fail(503, String(err?.message || err)); }
  const ai = parseAnswer(answer.text, sources);
  if (!ai) return fail(502, 'AI 답을 읽지 못했습니다. 다시 눌러 주세요.');
  ai.at = Date.now();
  ai.model = answer.model;
  ai.searched = sources.length > 0;
  ai.searchedWith = used;

  const fresh = (await loadRecord(env, rec.id)) || rec; // 보강하는 동안 고친 내용이 있으면 그것을 살립니다
  const saved = { ...fresh, ai };
  await saveRecord(env, saved);
  return json(200, { item: saved });
}
