// 서버 점검: node tests/app.test.mjs
import assert from 'node:assert/strict';
import { route } from '../src/worker.js';
import { parseListing, cleanLink, biggerImage, tidyLink } from '../src/link.js';
import { parseAnswer, searchQueries, searchProviders } from '../src/enrich.js';
import { parseCost, shopName } from '../src/items.js';

let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log('ok -', name); };

// 메모리로 흉내 낸 KV
function fakeKV() {
  const m = new Map();
  return {
    m,
    async put(k, v, o = {}) { m.set(k, { v, meta: o.metadata ?? null }); },
    async get(k, type) { const e = m.get(k); if (!e) return null; return type === 'json' ? JSON.parse(e.v) : e.v; },
    async getWithMetadata(k) { const e = m.get(k); return e ? { value: e.v, metadata: e.meta } : { value: null, metadata: null }; },
    async delete(k) { m.delete(k); },
    async list({ prefix }) { return { keys: [...m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name, metadata: m.get(name).meta })), list_complete: true }; },
  };
}
const env = (extra = {}) => ({ ARCHIVE: fakeKV(), APP_PASSCODE: 'pw', ASSETS: { fetch: () => new Response('page') }, ...extra });
const req = (path, { method = 'GET', body, code = 'pw', type } = {}) => new Request(`https://x.test${path}`, {
  method,
  headers: { 'x-access-code': code, ...(type ? { 'content-type': type } : body !== undefined ? { 'content-type': 'application/json' } : {}) },
  body: body === undefined ? undefined : (typeof body === 'string' || body instanceof Uint8Array ? body : JSON.stringify(body)),
});
const call = async (e, path, opts) => { const r = await route(req(path, opts), e); return { status: r.status, data: await r.json().catch(() => null), res: r }; };

const FF_HTML = `<html><head>
<meta data-rh="true" property="og:site_name" content="FruitsFamily"/>
<meta data-rh="true" property="og:title" content="LVC 1960 501ZXX 셀비지 데님 팬츠 | 후루츠패밀리"/>
<meta data-rh="true" property="og:image" content="https://image.production.fruitsfamily.com/public/product/resized%40width620/LvhW0oR1a-f60d9d5ffe37.jpg"/>
<meta data-rh="true" property="product:price:amount" content="200000"/>
<meta data-rh="true" property="product:price:currency" content="KRW"/>
<script type="application/ld+json">{"@context":"https://schema.org/","@type":"Product","name":"LVC 1960 501ZXX 셀비지 데님 팬츠","image":["https://image.production.fruitsfamily.com/public/product/resized%40width620/LvhW0oR1a-f60d9d5ffe37.jpg","https://image.production.fruitsfamily.com/public/product/resized%40width620/n_X-RdI-Qv-4561a3c3206a.jpg"],"description":"브랜드: Levi's® Vintage Clothing (LVC)\\n​모델명: 1960 501® Z Selvedge Jeans","size":"36","brand":{"@type":"Brand","name":"Levi's Vintage Clothing"}}</script>
</head><body>본문</body></html>`;

await test('후루츠패밀리 페이지에서 상품 정보를 읽는다', () => {
  const info = parseListing(FF_HTML, 'https://fruitsfamily.com/product/6jaz9/x');
  assert.equal(info.title, 'LVC 1960 501ZXX 셀비지 데님 팬츠');
  assert.equal(info.brand, "Levi's Vintage Clothing");
  assert.equal(info.price, '200,000원');
  assert.equal(info.source, '후루츠패밀리');
  assert.equal(info.size, '36');
  assert.equal(info.images.length, 2);
  assert.ok(info.images[0].includes('width1125'));
  assert.ok(!info.description.includes('​'));
  assert.ok(info.description.startsWith("브랜드: Levi's® Vintage Clothing (LVC)\n모델명"));
});

await test('JSON-LD가 없으면 og 태그로 읽는다', () => {
  const html = `<meta property="og:title" content="Levi&#x27;s 501 - 32 | Shop"><meta property="og:image" content="/img/a.jpg"><meta property="og:description" content="설명">`;
  const info = parseListing(html, 'https://www.example.com/p/1');
  assert.equal(info.title, "Levi's 501 - 32");
  assert.deepEqual(info.images, ['https://www.example.com/img/a.jpg']);
  assert.equal(info.description, '설명');
  assert.equal(info.source, 'example.com');
});

await test('링크의 추적용 꼬리를 뗀다', () => {
  assert.equal(tidyLink('https://fruitsfamily.com/product/6jaz9?af_dp=x&shortlink=idvonmii&pid=af_app_invites'), 'https://fruitsfamily.com/product/6jaz9');
  assert.equal(tidyLink('https://m.bunjang.co.kr/products/123?utm_source=a&original=1&fbclid=z'), 'https://m.bunjang.co.kr/products/123?original=1');
  assert.equal(tidyLink('https://www.ebay.com/itm/1?hash=item&_trkparms=x'), 'https://www.ebay.com/itm/1?hash=item&_trkparms=x');
});

await test('내부 주소는 거절한다', () => {
  assert.equal(cleanLink('http://localhost/x'), null);
  assert.equal(cleanLink('http://10.0.0.1/x'), null);
  assert.equal(cleanLink('https://a.com:8080/x'), null);
  assert.ok(cleanLink('https://fruitsfamilyapp.onelink.me/Agm2/idvonmii'));
  assert.equal(biggerImage('https://x.com/a.jpg'), 'https://x.com/a.jpg');
});

await test('접근 코드가 틀리면 막고, 사진 보기는 코드 없이 열린다', async () => {
  const e = env();
  assert.equal((await call(e, '/api/items', { code: 'no' })).status, 401);
  assert.equal((await call(e, '/api/config', { code: '' })).data.locked, true);
  const up = await call(e, '/api/photos', { method: 'POST', body: new Uint8Array([1, 2, 3]), type: 'image/jpeg' });
  assert.equal(up.status, 200);
  const r = await route(req(`/api/photo/${up.data.id}`, { code: '' }), e);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'image/jpeg');
  assert.equal((await call(e, '/api/photos', { method: 'POST', body: 'x', type: 'text/plain' })).status, 400);
});

await test('기록을 만들고, 목록·수정·삭제가 된다', async () => {
  const e = env();
  const p1 = (await call(e, '/api/photos', { method: 'POST', body: new Uint8Array([1]), type: 'image/png' })).data.id;
  const p2 = (await call(e, '/api/photos', { method: 'POST', body: new Uint8Array([2]), type: 'image/png' })).data.id;
  const made = await call(e, '/api/items', { method: 'POST', body: { title: ' LVC 501Z ', reliability: '중간 이하', photos: [p1, p2, '../bad'], link: 'javascript:alert(1)', ai: { fake: 1 } } });
  assert.equal(made.status, 200);
  const it = made.data.item;
  assert.equal(it.title, 'LVC 501Z');
  assert.deepEqual(it.photos, [p1, p2]);
  assert.equal(it.link, '');
  assert.equal(it.ai, null);
  assert.match(it.date, /^\d{4}-\d{2}-\d{2}$/);

  const list = (await call(e, '/api/items')).data.items;
  assert.equal(list.length, 1);
  assert.equal(list[0].cover, p1);
  assert.equal(list[0].reliability, '중간 이하');

  // AI 보강은 수정해도 남고, 뺀 사진은 저장소에서도 지워진다
  e.ARCHIVE.m.set(`item:${it.id}`, { v: JSON.stringify({ ...it, ai: { summary: 's' } }), meta: {} });
  const upd = await call(e, `/api/items/${it.id}`, { method: 'PUT', body: { ...it, title: '바꿈', photos: [p2], reliability: '없는값' } });
  assert.equal(upd.data.item.title, '바꿈');
  assert.equal(upd.data.item.reliability, '');
  assert.equal(upd.data.item.ai.summary, 's');
  assert.equal(e.ARCHIVE.m.has(`photo:${p1}`), false);

  assert.equal((await call(e, `/api/items/${it.id}`, { method: 'DELETE' })).status, 200);
  assert.equal(e.ARCHIVE.m.has(`photo:${p2}`), false);
  assert.equal((await call(e, `/api/items/${it.id}`)).status, 404);
});

await test('AI 답을 읽고, 쓰인 번호의 출처만 남긴다', () => {
  const sources = [{ n: 1, title: 'A', url: 'https://a', content: '' }, { n: 2, title: 'B', url: 'https://b', content: '' }];
  const ai = parseAnswer('```json\n{"summary":"요약 [2]","details":["가 (사진)",""],"dating":[],"checks":["품번 확인"],"reliability":{"level":"중간","reason":"이유"}}\n```', sources);
  assert.equal(ai.summary, '요약 [1]');
  assert.deepEqual(ai.details, ['가 (사진)']);
  assert.equal(ai.reliability.level, '중간');
  assert.deepEqual(ai.sources, [{ n: 1, title: 'B', url: 'https://b' }]);
  // 건너뛴 번호는 처음 나온 순서대로 1, 2, 3으로 다시 매기고, 없는 번호는 지운다
  const many = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ n, title: `S${n}`, url: `https://s/${n}`, content: '' }));
  const ai2 = parseAnswer('{"summary":"가 [6].","background":"나 [2] 다 [6], [9].","details":["라 [8]"],"dating":[],"checks":[],"reliability":{"level":"높음","reason":"마 [2]"}}', many);
  assert.equal(ai2.summary, '가 [1].');
  assert.equal(ai2.background, '나 [2] 다 [1].');
  assert.deepEqual(ai2.details, ['라 [3]']);
  assert.equal(ai2.reliability.reason, '마 [2]');
  assert.deepEqual(ai2.sources.map((x) => [x.n, x.title]), [[1, 'S6'], [2, 'S2'], [3, 'S8']]);
  assert.equal(parseAnswer('엉망', []), null);
  assert.equal(parseAnswer('{"reliability":{"level":"최고"}}', []).reliability.level, '');
  assert.deepEqual(searchQueries({ brand: "Levi's", title: 'LVC 501Z' }), ["Levi's LVC 501Z", "Levi's LVC 501Z history details"]);
});

await test('AI 보강 전체 흐름(검색·Gemini 흉내)', async () => {
  const e = env({ GEMINI_API_KEY: 'g', TAVILY_API_KEY: 't' });
  const pid = (await call(e, '/api/photos', { method: 'POST', body: new Uint8Array([9, 9]), type: 'image/jpeg' })).data.id;
  const it = (await call(e, '/api/items', { method: 'POST', body: { title: 'LVC 501Z', brand: "Levi's", photos: [pid] } })).data.item;
  const realFetch = globalThis.fetch;
  let geminiBody = null;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('tavily')) return new Response(JSON.stringify({ results: [{ title: 'LVC 501Z 소개', url: 'https://src', content: '1954 501Z' }] }));
    geminiBody = JSON.parse(opts.body);
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"summary":"LVC 복각 [1]","reliability":{"level":"중간","reason":"r"}}' }] } }] }));
  };
  try {
    const r = await call(e, '/api/enrich', { method: 'POST', body: { id: it.id } });
    assert.equal(r.status, 200);
    assert.equal(r.data.item.ai.summary, 'LVC 복각 [1]');
    assert.deepEqual(r.data.item.ai.sources, [{ n: 1, title: 'LVC 501Z 소개', url: 'https://src' }]);
    assert.equal(r.data.item.ai.searched, true);
    assert.equal(geminiBody.contents[0].parts[0].inline_data.mime_type, 'image/jpeg');
    assert.equal(r.data.item.title, 'LVC 501Z');
    const list = (await call(e, '/api/items')).data.items;
    assert.equal(list[0].ai, true);
  } finally { globalThis.fetch = realFetch; }
});

await test('백업 되살리기는 아이디·사진·AI를 그대로 넣는다', async () => {
  const e = env();
  const id = 'AAAAAAAAAAAAAAAAAAAAAA';
  const pid = 'BBBBBBBBBBBBBBBBBBBBBB';
  const r = await call(e, '/api/restore', { method: 'POST', body: { item: { id, title: '복원', photos: [pid], ai: { summary: 'x' } }, photos: [{ id: pid, type: 'image/jpeg', data: btoa('abc') }] } });
  assert.equal(r.status, 200);
  const got = (await call(e, `/api/items/${id}`)).data.item;
  assert.equal(got.title, '복원');
  assert.equal(got.ai.summary, 'x');
  assert.equal(e.ARCHIVE.m.has(`photo:${pid}`), true);
});

await test('링크 읽기(사이트 흉내)', async () => {
  const e = env();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { const r = new Response(FF_HTML, { headers: { 'content-type': 'text/html; charset=utf-8' } }); Object.defineProperty(r, 'url', { value: 'https://fruitsfamily.com/product/6jaz9?af_dp=x&shortlink=idvonmii' }); return r; };
  try {
    const r = await call(e, '/api/link', { method: 'POST', body: { url: 'https://fruitsfamilyapp.onelink.me/Agm2/idvonmii' } });
    assert.equal(r.status, 200);
    assert.equal(r.data.url, 'https://fruitsfamily.com/product/6jaz9');
    assert.ok(!r.data.url.includes('?'));
    assert.equal(r.data.images.length, 2);
  } finally { globalThis.fetch = realFetch; }
});

await test('검색은 Exa 먼저, 실패하면 Tavily로 넘긴다', async () => {
  assert.deepEqual(searchProviders({ EXA_API_KEY: 'e', TAVILY_API_KEY: 't' }), ['exa', 'tavily']);
  assert.deepEqual(searchProviders({ TAVILY_API_KEY: 't' }), ['tavily']);
  assert.deepEqual(searchProviders({ EXA_API_KEY: 'e', TAVILY_API_KEY: 't', SEARCH_ORDER: 'tavily,exa' }), ['tavily', 'exa']);
  const e = env({ GEMINI_API_KEY: 'g', TAVILY_API_KEY: 't', EXA_API_KEY: 'x' });
  const it = (await call(e, '/api/items', { method: 'POST', body: { title: 'LVC 501Z' } })).data.item;
  const realFetch = globalThis.fetch;
  const calls = [];
  let exaOk = true;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('exa.ai')) { calls.push('exa'); return exaOk ? new Response(JSON.stringify({ results: [{ title: 'E', url: `https://e/${calls.length}`, highlights: ['h1', 'h2'] }] })) : new Response('{}', { status: 402 }); }
    if (u.includes('tavily')) { calls.push('tavily'); return new Response(JSON.stringify({ results: [{ title: 'T', url: `https://t/${calls.length}`, content: 'c' }] })); }
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"summary":"s [1] [2]"}' }] } }] }));
  };
  try {
    let r = await call(e, '/api/enrich', { method: 'POST', body: { id: it.id } });
    assert.deepEqual(calls, ['exa', 'exa']);
    assert.deepEqual(r.data.item.ai.searchedWith, ['exa']);
    calls.length = 0; exaOk = false;
    r = await call(e, '/api/enrich', { method: 'POST', body: { id: it.id } });
    assert.deepEqual(calls, ['exa', 'tavily', 'tavily']); // Exa가 한 번 실패하면 남은 검색어는 바로 Tavily로
    assert.deepEqual(r.data.item.ai.searchedWith, ['tavily']);
    assert.equal(r.data.item.ai.sources.length, 2);
    assert.deepEqual((await call(e, '/api/config')).data.searchProviders, ['exa', 'tavily']);
  } finally { globalThis.fetch = realFetch; }
});

await test('Lot 번호·구매가 숫자·예전 기록 고치기', async () => {
  assert.equal(parseCost('200,000원 · 품절'), 200000);
  assert.equal(parseCost('20만원'), 200000);
  assert.equal(parseCost('$120'), null);
  assert.equal(parseCost(''), null);
  assert.equal(parseCost(150000), 150000);
  assert.equal(shopName('후루츠패밀리, 판매자 minsu6540 (매물 등록)'), '후루츠패밀리');
  const e = env();
  // 예전 방식 기록(Lot·cost 없음)을 직접 넣어 둔다
  e.ARCHIVE.m.set('item:OLDOLDOLDOLDOLDOLDOLD1', { v: JSON.stringify({ id: 'OLDOLDOLDOLDOLDOLDOLD1', title: '예전 기록', brand: 'LVC', price: '200,000원 · 품절', source: '후루츠패밀리, 판매자 x', date: '2026-12-01', reliability: '중간', photos: [], updatedAt: 1 }), meta: { t: '예전 기록', d: '2026-12-01', r: '중간', u: 1 } });
  let list = (await call(e, '/api/items')).data.items;
  assert.equal(list[0].lot, 1);
  assert.equal(list[0].cost, 200000);
  assert.equal(list[0].shop, '후루츠패밀리');
  const made = (await call(e, '/api/items', { method: 'POST', body: { brand: "Levi's", model: '1960 501ZXX', category: '데님 팬츠', size: 'W36', cost: 180000 } })).data.item;
  assert.equal(made.lot, 2);
  assert.equal(made.price, '180,000원');
  assert.equal(made.title, '1960 501ZXX 데님 팬츠');
  list = (await call(e, '/api/items')).data.items;
  const got = list.find((x) => x.id === made.id);
  assert.deepEqual([got.model, got.brand, got.category, got.cost, got.lot], ['1960 501ZXX', "Levi's", '데님 팬츠', 180000, 2]);
  // 고쳐도 Lot은 그대로, 구매가를 비우면 null
  const upd = (await call(e, `/api/items/${made.id}`, { method: 'PUT', body: { ...made, cost: null, price: '' } })).data.item;
  assert.equal(upd.lot, 2);
  assert.equal(upd.cost, null);
});


await test('영어 문장이 섞이면 골라냄(브랜드·품번은 괜찮음)', async () => {
  const { foreignLines } = await import('../src/enrich.js');
  const ai = { summary: "Levi's Vintage Clothing 501ZXX 생지입니다 (기록).", background: 'This model was made for the East Coast market [1].', details: ['PC9 A0367-0004 라벨 (사진)'], dating: [], checks: [], reliability: { reason: '라벨 확인' } };
  assert.deepEqual(foreignLines(ai), ['This model was made for the East Coast market [1].']);
});

await test('R2가 연결되면 사진은 R2에, 예전 KV 사진은 읽을 때 R2로 옮김', async () => {
  const objs = new Map();
  const R2 = {
    async put(k, v, o = {}) { objs.set(k, { v: v instanceof ArrayBuffer ? v : (v.buffer ?? v), type: o.httpMetadata?.contentType, meta: o.customMetadata || {} }); },
    async get(k) { const e = objs.get(k); return e ? { body: e.v, size: e.v.byteLength, arrayBuffer: async () => e.v, httpMetadata: { contentType: e.type }, customMetadata: e.meta } : null; },
    async head(k) { const e = objs.get(k); return e ? { size: e.v.byteLength, customMetadata: e.meta } : null; },
    async delete(ks) { for (const k of [].concat(ks)) objs.delete(k); },
  };
  const e = env({ PHOTOS: R2 });
  const up = await call(e, '/api/photos', { method: 'POST', body: new Uint8Array([1, 2, 3]), type: 'image/jpeg' });
  assert.equal(up.status, 200);
  assert.ok(objs.has(`photo/${up.data.id}`));
  assert.ok(![...e.ARCHIVE.m.keys()].some((k) => k.startsWith('photo:')));
  await e.ARCHIVE.put('photo:OLDphotoAAAAAAAAAAAAAA', new Uint8Array([9]).buffer, { metadata: { type: 'image/png' } });
  const g = await route(req('/api/photo/OLDphotoAAAAAAAAAAAAAA'), e);
  assert.equal(g.status, 200);
  assert.equal(g.headers.get('content-type'), 'image/png');
  assert.ok(objs.has('photo/OLDphotoAAAAAAAAAAAAAA'));
  const cfg = await call(e, '/api/config');
  assert.equal(cfg.data.photoStore, 'r2');

  // 작은 사진: 없으면 404, 올리면 받아 줌, 기록에서 사진을 빼면 함께 지움. R2에 바로 올린 사진은 KV 지우기를 하지 않음.
  const id = up.data.id;
  assert.equal((await route(req(`/api/photo/${id}?s=t`), e)).status, 404);
  const t = await call(e, `/api/photo/${id}/thumb`, { method: 'POST', body: new Uint8Array([7, 7]), type: 'image/jpeg' });
  assert.equal(t.status, 200);
  assert.equal((await route(req(`/api/photo/${id}?s=t`), e)).status, 200);
  const big = await call(e, `/api/photo/${id}/thumb`, { method: 'POST', body: new Uint8Array(400 * 1024), type: 'image/jpeg' });
  assert.equal(big.status, 400);
  const { data: made } = await call(e, '/api/items', { method: 'POST', body: { brand: 'RRL', photos: [id, 'OLDphotoAAAAAAAAAAAAAA'] } });
  const deletes = [];
  const del = e.ARCHIVE.delete.bind(e.ARCHIVE);
  e.ARCHIVE.delete = async (k) => { deletes.push(k); return del(k); };
  await call(e, `/api/items/${made.item.id}`, { method: 'PUT', body: { brand: 'RRL', photos: [] } });
  assert.ok(!objs.has(`photo/${id}`) && !objs.has(`thumb/${id}`));
  assert.deepEqual(deletes, ['photo:OLDphotoAAAAAAAAAAAAAA']);
});

await test('적정가를 글에서 읽고, 목록에 함께 내보내며, 고칠 때 빠뜨리면 그대로 둠', async () => {
  const { parseFair } = await import('../src/items.js');
  assert.deepEqual(parseFair('18~22만원'), { low: 180000, high: 220000 });
  assert.deepEqual(parseFair('적정가: 120,000원 ~ 150,000원'), { low: 120000, high: 150000 });
  assert.equal(parseFair('$200'), null);
  const e = env();
  const { data } = await call(e, '/api/items', { method: 'POST', body: { brand: 'LVC', model: '1960 501ZXX', cost: 200000, fair: '20만 ~ 26만원' } });
  assert.deepEqual(data.item.fair, { low: 200000, high: 260000 });
  await call(e, `/api/items/${data.item.id}`, { method: 'PUT', body: { brand: 'LVC', model: '1960 501ZXX', cost: 200000 } });
  const list = await call(e, '/api/items');
  assert.deepEqual(list.data.items[0].fair, { low: 200000, high: 260000 });
  await call(e, `/api/items/${data.item.id}`, { method: 'PUT', body: { brand: 'LVC', model: '1960 501ZXX', cost: 200000, fair: null } });
  assert.equal((await call(e, '/api/items')).data.items[0].fair, null);
});

console.log(`\n${passed}개 통과`);
