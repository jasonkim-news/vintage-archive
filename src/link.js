// 판매 링크를 읽어 제목·브랜드·가격·설명·사진 주소를 꺼냅니다.
// 1순위: 페이지에 들어 있는 상품 정보(JSON-LD Product), 2순위: og 태그, 3순위: 본문 글자.
// 그래도 비면 Tavily 키가 있을 때만 Tavily로 한 번 더 읽습니다.
import { json, fail, readJson } from './http.js';
import { storePhoto, photoTypeOk } from './items.js';

const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const SITE_NAMES = {
  'fruitsfamily.com': '후루츠패밀리',
  'bunjang.co.kr': '번개장터',
  'm.bunjang.co.kr': '번개장터',
  'kream.co.kr': '크림',
  'grailed.com': 'Grailed',
  'ebay.com': 'eBay',
  'jp.mercari.com': '메르카리',
  'mercari.com': '메르카리',
  'page.auctions.yahoo.co.jp': '야후옥션',
  'auctions.yahoo.co.jp': '야후옥션',
  'buyee.jp': 'Buyee',
  'vinted.com': 'Vinted',
  'depop.com': 'Depop',
};

// 공개 웹 주소만 받습니다. (내부 주소·IP·포트 지정은 거절)
export function cleanLink(raw) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (u.port || u.username || u.password) return null;
  const h = u.hostname.toLowerCase();
  if (!h.includes('.') || /^[\d.]+$/.test(h) || h.includes(':') || /(^|\.)(localhost|local|internal|lan)$/.test(h)) return null;
  u.hash = '';
  return u.toString();
}

// 저장할 링크에서 광고·추적용 꼬리를 뗍니다. 상품 페이지 주소만 쓰는 사이트는 물음표 뒤를 통째로 뗍니다.
const QUERY_FREE_HOSTS = ['fruitsfamily.com', 'kream.co.kr', 'grailed.com', 'depop.com', 'vinted.com', 'jp.mercari.com'];
const TRACKING = /^(utm_|af_|fbclid$|gclid$|igsh|igshid$|shortlink$|pid$|c$|deep_link_|source_caller$|onelink_id$|is_retargeting$|ref$|ref_$|share_|si$|_branch|mc_)/i;
export function tidyLink(raw) {
  let u;
  try { u = new URL(raw); } catch { return raw; }
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  if (QUERY_FREE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) u.search = '';
  else for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
  u.hash = '';
  return u.toString();
}

export function decodeEntities(s) {
  return String(s || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

// 보이지 않는 글자(폭 없는 공백 등)를 지우고 줄을 다듬습니다.
const tidy = (s) => decodeEntities(s).replace(/[​‌‍﻿]/g, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).join('\n');

function metaContent(html, key) {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${key.replace(/[.:]/g, '\\$&')}["'][^>]*>`, 'i');
  const tag = re.exec(html)?.[0];
  if (!tag) return '';
  const m = /content=("([^"]*)"|'([^']*)')/i.exec(tag);
  return m ? (m[2] ?? m[3] ?? '') : '';
}

function findProduct(node) {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) { for (const n of node) { const p = findProduct(n); if (p) return p; } return null; }
  const t = node['@type'];
  if (t === 'Product' || (Array.isArray(t) && t.includes('Product'))) return node;
  if (node['@graph']) return findProduct(node['@graph']);
  return null;
}

const asList = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
const imgUrl = (v) => (typeof v === 'string' ? v : v && typeof v === 'object' ? v.url || v.contentUrl || '' : '');

// 사이트별로 더 큰 사진 주소로 바꿉니다.
export function biggerImage(url) {
  return String(url).replace(/(image\.production\.fruitsfamily\.com\/public\/product\/resized%40width)\d+/i, '$11125');
}

function formatPrice(amount, currency) {
  const n = Number(String(amount ?? '').replace(/[^\d.]/g, ''));
  if (!amount || !Number.isFinite(n) || n <= 0) return '';
  const cur = String(currency || '').toUpperCase();
  if (!cur || cur === 'KRW') return `${Math.round(n).toLocaleString('en-US')}원`;
  if (cur === 'JPY') return `${Math.round(n).toLocaleString('en-US')}엔`;
  if (cur === 'USD') return `${n.toLocaleString('en-US')}달러`;
  return `${n.toLocaleString('en-US')} ${cur}`;
}

function bodyText(html) {
  return tidy(String(html)
    .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h\d|tr|section)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]+/g, ' ')).slice(0, 3000);
}

// HTML에서 상품 정보를 꺼냅니다(테스트하기 쉽게 따로 둡니다).
export function parseListing(html, pageUrl) {
  let product = null;
  for (const m of String(html).matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try { product = findProduct(JSON.parse(m[1].trim())); } catch { /* 깨진 JSON은 건너뜀 */ }
    if (product) break;
  }
  const host = (() => { try { return new URL(pageUrl).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; } })();
  const siteName = SITE_NAMES[host] || tidy(metaContent(html, 'og:site_name')) || host;

  const ogTitle = tidy(metaContent(html, 'og:title') || (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] || ''));
  // 제목 끝의 " | 사이트명" 꼬리를 뗍니다.
  const title = tidy(product?.name || '') || ogTitle.replace(/\s+\|\s+[^|]{1,30}$/, '').trim() || ogTitle;

  const brand = tidy(typeof product?.brand === 'string' ? product.brand : product?.brand?.name || metaContent(html, 'product:brand'));
  const offer = asList(product?.offers)[0] || {};
  const price = formatPrice(offer.price ?? offer.lowPrice ?? metaContent(html, 'product:price:amount'), offer.priceCurrency || metaContent(html, 'product:price:currency'));
  const availability = /OutOfStock|SoldOut/i.test(String(offer.availability || '')) ? '품절' : '';
  const description = tidy(product?.description || metaContent(html, 'og:description') || metaContent(html, 'description'));

  const images = [];
  for (const v of [...asList(product?.image), metaContent(html, 'og:image')]) {
    let u = imgUrl(v);
    if (!u) continue;
    try { u = new URL(decodeEntities(u), pageUrl).toString(); } catch { continue; }
    u = biggerImage(u);
    if (!images.includes(u)) images.push(u);
  }
  return {
    url: tidyLink(pageUrl),
    title,
    brand,
    price,
    availability,
    description: description || bodyText(html),
    source: siteName,
    images: images.slice(0, 12),
    size: tidy(product?.size || ''),
  };
}

async function tavilyText(env, url) {
  if (!env.TAVILY_API_KEY) return '';
  try {
    const res = await fetch('https://api.tavily.com/extract', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${env.TAVILY_API_KEY}` },
      body: JSON.stringify({ urls: [url], extract_depth: 'advanced', format: 'text' }),
    });
    if (!res.ok) return '';
    const data = await res.json();
    return tidy(data?.results?.[0]?.raw_content || '').slice(0, 3000);
  } catch { return ''; }
}

// POST /api/link { url }
export async function handleLink({ request, env }) {
  if (request.method !== 'POST') return fail(405, '지원하지 않는 요청입니다.');
  const { body, res } = await readJson(request, 4096);
  if (res) return res;
  const url = cleanLink(body?.url);
  if (!url) return fail(400, '링크 주소를 확인해 주세요. https://로 시작하는 주소여야 합니다.');
  let page;
  try {
    page = await fetch(url, { headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml', 'accept-language': 'ko-KR,ko;q=0.9,en;q=0.8,ja;q=0.7' }, redirect: 'follow' });
  } catch { page = null; }
  let info = null;
  if (page && page.ok && /html/i.test(page.headers.get('content-type') || '')) {
    const finalUrl = cleanLink(page.url) || url;
    info = parseListing(await page.text(), finalUrl);
  }
  if (!info || (!info.title && !info.images.length)) {
    const text = await tavilyText(env, url);
    if (!text) return fail(422, '이 링크는 읽지 못했습니다. 사진과 내용을 직접 넣어 주세요.');
    info = { url: tidyLink(url), title: '', brand: '', price: '', availability: '', description: text, source: '', images: [], size: '' };
  }
  return json(200, info);
}

// POST /api/photos/import { url, referer? } : 판매 페이지의 사진을 서버가 받아 저장합니다.
export async function handlePhotoImport({ request, env }) {
  if (request.method !== 'POST') return fail(405, '지원하지 않는 요청입니다.');
  const { body, res } = await readJson(request, 4096);
  if (res) return res;
  const url = cleanLink(body?.url);
  if (!url) return fail(400, '사진 주소가 올바르지 않습니다.');
  const headers = { 'user-agent': UA, accept: 'image/avif,image/webp,image/jpeg,image/png,*/*' };
  const ref = cleanLink(body?.referer);
  if (ref) headers.referer = ref;
  let r;
  try { r = await fetch(url, { headers, redirect: 'follow' }); } catch { return fail(502, '사진을 받지 못했습니다.'); }
  if (!r.ok) return fail(502, `사진을 받지 못했습니다 (${r.status}).`);
  const type = (r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const bytes = await r.arrayBuffer();
  if (!photoTypeOk(type, bytes.byteLength)) return fail(415, '받은 파일이 사진이 아니거나 너무 큽니다.');
  return json(200, { id: await storePhoto(env, bytes, type) });
}
