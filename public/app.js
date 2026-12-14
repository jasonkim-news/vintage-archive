// Bet Cave 화면 — "올드 케이브 장부" 디자인. 주소 뒤 #/ 로 화면을 나눕니다.
//   #/            아카이브(가죽 패치 로고, 사진 카드 2열, 검색, 신뢰도 걸러 보기)
//   #/item/<id>   상세(사진, 브랜드/모델명/품목, 행택 정보 칸, FIELD NOTE = AI 부연 설명)
//   #/new         새 구매 기록   #/edit/<id> 기록 고치기
//   #/ledger      구매 장부(합계, 달별, 브랜드·구매처·품목별, 신뢰도)
//   #/settings    설정·백업(장부 화면 오른쪽 위 톱니바퀴)
// 기록 이름은 세 칸으로 통일합니다: 브랜드 / 모델명·연식 / 품목. Lot 번호는 서버가 들인 순서대로 붙입니다.
'use strict';

const RELIABILITY = ['높음', '중간', '중간 이하', '낮음'];
const CODE_KEY = 'va-code';
const app = document.getElementById('app');
const tabbar = document.getElementById('tabbar');

let config = { ready: true, locked: false, ai: false, search: false };
let listCache = null; // 목록은 한 번 받아 두고 저장·삭제 때 새로 받습니다
const listState = { q: '', r: '' };
const ledgerState = { year: null, by: 'brand' };

// ---------- 작은 도우미 ----------
const ICONS = {
  back: '<path d="M15 5l-7 7 7 7"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="M21 16l-5-5-9 9"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
};
const icon = (name, size = 20, sw = 1.8) => {
  const s = document.createElement('span');
  s.style.display = 'inline-flex';
  s.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
  return s;
};

// h('div', {class:'x', onclick}, 자식...) — 글은 항상 textContent로 넣습니다.
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false || kid === '') continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
const photoUrl = (id) => `/api/photo/${encodeURIComponent(id)}`;

// 작은 사진(목록·썸네일용). R2를 쓸 때만 있고, 아직 없으면 큰 사진을 보여 준 뒤 그 사진으로 만들어 올려 둡니다(다음부터는 작은 사진).
const THUMB_MAX = 480;
const thumbTried = new Set();
async function makeThumb(source) {
  const bmp = await createImageBitmap(source);
  const scale = Math.min(1, THUMB_MAX / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.8));
}
async function uploadThumb(id, source) {
  if (config.photoStore !== 'r2' || thumbTried.has(id) || (config.locked && !localStorage.getItem(CODE_KEY))) return;
  thumbTried.add(id);
  try {
    const blob = await makeThumb(source);
    if (blob) await api(`/api/photo/${encodeURIComponent(id)}/thumb`, { method: 'POST', raw: blob, type: 'image/jpeg' });
  } catch { /* 작은 사진은 없어도 큰 사진으로 보입니다 */ }
}
function thumbImg(id, attrs = {}) {
  if (config.photoStore !== 'r2') return h('img', { src: photoUrl(id), alt: '', decoding: 'async', ...attrs });
  const img = h('img', { src: `${photoUrl(id)}?s=t`, alt: '', decoding: 'async', ...attrs });
  img.addEventListener('error', () => {
    if (img.dataset.full) return;
    img.dataset.full = '1';
    img.addEventListener('load', () => { createImageBitmap(img).then((b) => uploadThumb(id, b)).catch(() => {}); }, { once: true });
    img.src = photoUrl(id);
  }, { once: true });
  return img;
}
const lotText = (n) => `Lot ${String(n || 0).padStart(4, '0')}`;
const won = (n) => (n == null ? '' : `${Math.round(n).toLocaleString('ko-KR')}원`);
const shortDate = (d) => (d ? d.slice(2).replace(/-/g, '.') : '');
const shopName = (s) => String(s || '').split(/[,(·]/)[0].trim();
const fairText = (f) => (!f ? '' : f.low === f.high ? won(f.low) : `${won(f.low)} ~ ${won(f.high)}`);
const today = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);

let toastTimer;
function toast(msg, ms = 2600) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

// 하단 메뉴: 아카이브·장부 화면에서만 보입니다.
function setTab(name) {
  tabbar.hidden = !name;
  for (const a of tabbar.querySelectorAll('[data-tab]')) {
    if (a.dataset.tab === name) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
}

function topBar({ back, title, center, right } = {}) {
  return h('header', { class: 'bar-top' },
    h('button', { type: 'button', class: 'iconbtn', 'aria-label': '뒤로', onclick: back || (() => history.back()) }, icon('back')),
    center || h('h1', null, title || ''),
    right || h('span', { class: 'iconbtn', 'aria-hidden': 'true' }));
}

// 여러 개를 n개씩 동시에 처리하고, 결과는 넣은 순서대로 돌려줍니다.
async function inOrder(list, n, fn) {
  const out = new Array(list.length);
  let next = 0;
  const worker = async () => { while (next < list.length) { const i = next++; out[i] = await fn(list[i], i); } };
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, worker));
  return out;
}

async function api(path, { method = 'GET', body, raw, type } = {}) {
  const headers = { 'x-access-code': localStorage.getItem(CODE_KEY) || '' };
  let payload;
  if (raw) { payload = raw; headers['content-type'] = type; }
  else if (body !== undefined) { payload = JSON.stringify(body); headers['content-type'] = 'application/json'; }
  let res;
  try { res = await fetch(path, { method, headers, body: payload }); }
  catch { throw new Error('인터넷 연결을 확인해 주세요.'); }
  let data = {};
  try { data = await res.json(); } catch { /* 빈 응답 */ }
  if (res.status === 401) { showLock(); throw new Error('접근 코드가 필요합니다.'); }
  if (!res.ok) throw new Error(data.error || `오류 (${res.status})`);
  return data;
}

async function loadList(force = false) {
  if (!listCache || force) listCache = (await api('/api/items')).items;
  return listCache;
}

// ---------- 가죽 패치 로고 ----------
// 리바이스 허리 패치를 오마주한 Bet Cave 패치(독자 그림: 동굴과 박쥐). 고정된 SVG라 innerHTML로 넣습니다.
const PATCH_SVG = `<svg viewBox="0 0 350 170" role="img" aria-label="Bet Cave Archives 가죽 패치">
<defs>
<radialGradient id="pe" cx="50%" cy="48%" r="62%"><stop offset="55%" stop-color="#3B200C" stop-opacity="0"/><stop offset="100%" stop-color="#3B200C" stop-opacity=".38"/></radialGradient>
<filter id="pg" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="3" seed="7"/><feColorMatrix values="0 0 0 0 .22  0 0 0 0 .12  0 0 0 0 .05  0 0 0 .32 -.08"/></filter>
<filter id="pc" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".018 .06" numOctaves="2" seed="11"/><feColorMatrix values="0 0 0 0 .25  0 0 0 0 .14  0 0 0 0 .06  0 0 0 .6 -.32"/></filter>
<filter id="pi" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency=".05" numOctaves="2" seed="3" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale=".8" result="d"/><feTurbulence type="fractalNoise" baseFrequency="1.1" numOctaves="1" seed="5" result="s"/><feColorMatrix in="s" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -1.4 2.1" result="m"/><feComposite in="d" in2="m" operator="in"/></filter>
<clipPath id="ph"><path d="M7 9 C60 5 120 8 175 6 C235 4 290 8 344 7 C346 40 343 90 345 128 C344 145 346 155 343 164 C280 166 220 163 175 165 C120 167 60 164 6 165 C4 140 7 100 5 70 C4 45 6 25 7 9 Z"/></clipPath>
<path id="pa" d="M36 50 Q175 14 314 50"/>
<path id="pb" d="M0 2 C-4 -2 -10 -8 -30 -6 C-24 -2 -24 2 -20 6 C-16 3 -12 4 -10 8 C-7 5 -4 6 -2 9 L0 6 L2 9 C4 6 7 5 10 8 C12 4 16 3 20 6 C24 2 24 -2 30 -6 C10 -8 4 -2 0 2 Z M-3 0 L-4.5 -6 L-1.5 -3 L1.5 -3 L4.5 -6 L3 0 C2 3 -2 3 -3 0 Z"/>
</defs>
<g transform="rotate(-0.8 175 85)">
<g clip-path="url(#ph)"><rect width="350" height="170" fill="#C99D6A"/><rect width="350" height="170" filter="url(#pc)"/><rect width="350" height="170" filter="url(#pg)"/><rect width="350" height="170" fill="url(#pe)"/></g>
<path d="M15 16 C80 13 130 15 175 14 C230 12 285 15 336 15 C338 50 336 110 337 156 C280 158 220 156 175 157 C120 159 70 157 14 157 C13 120 15 60 15 16 Z" fill="none" stroke="#4A2A12" stroke-width="1.6" stroke-dasharray="5 3.6"/>
<g filter="url(#pi)" fill="#6B1810">
<text font-family="'Old Standard TT',serif" font-weight="700" font-size="23" letter-spacing=".8" text-anchor="middle"><textPath href="#pa" startOffset="50%">BET CAVE ARCHIVES</textPath></text>
<path d="M120 58 L230 58 L240 66 L230 74 L120 74 L110 66 Z" fill="none" stroke="#6B1810" stroke-width="1.8"/>
<path d="M110 66 L96 59 L100 66 L96 73 Z M240 66 L254 59 L250 66 L254 73 Z"/>
<text x="175" y="70.5" text-anchor="middle" font-family="'IM Fell English SC',serif" font-size="12.5" letter-spacing="3">ORIGINAL</text>
<g transform="translate(175 108) scale(1.22)">
<path d="M-62 26 C-58 4 -44 -14 -22 -20 C-6 -25 10 -24 26 -18 C46 -10 58 6 62 26 Z"/>
<path d="M-34 26 C-32 10 -20 -2 0 -3 C20 -2 32 10 34 26 Z" fill="#C99D6A"/>
<path d="M-30 12 L-26 19 L-23 10 L-18 18 L-13 6 L-9 15 L-4 4 L0 13 L5 4 L9 15 L14 6 L18 17 L23 9 L27 18 L31 12 C26 2 14 -3 0 -3 C-14 -3 -26 2 -30 12 Z"/>
<use href="#pb" transform="translate(0 12) scale(.42)"/><use href="#pb" transform="translate(-84 -8) scale(.36) rotate(-14)"/><use href="#pb" transform="translate(84 -12) scale(.3) rotate(12)"/><use href="#pb" transform="translate(50 -25) scale(.22) rotate(-6)"/>
<path d="M-80 26 L80 26" stroke="#6B1810" stroke-width="1.4"/>
</g>
</g>
<g filter="url(#pi)" fill="#22140A">
<text x="50" y="154" text-anchor="end" font-family="'IM Fell English SC',serif" font-size="11" fill="#6B1810">LOT</text>
<text x="54" y="154" font-family="'Special Elite',monospace" font-size="13" transform="rotate(-1.5 54 154)">0001</text>
<text x="240" y="154" font-family="'Special Elite',monospace" font-size="12" transform="rotate(1 240 154)">ACQ. 2026</text>
</g>
</g>
</svg>`;
function patch() {
  const d = document.createElement('div');
  d.className = 'brand';
  d.innerHTML = PATCH_SVG;
  return d;
}
const selvedge = () => h('div', { class: 'selvedge', 'aria-hidden': 'true' });

// ---------- 잠금 ----------
function showLock() {
  setTab(null);
  const input = h('input', { type: 'password', autocomplete: 'current-password', placeholder: '접근 코드', 'aria-label': '접근 코드' });
  const status = h('p', { class: 'status' });
  const go = async () => {
    localStorage.setItem(CODE_KEY, input.value.trim());
    try { await api('/api/check'); route(); }
    catch { status.textContent = '코드가 맞지 않습니다.'; status.className = 'status err'; }
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  app.replaceChildren(h('div', { class: 'lock' }, patch(),
    h('p', null, '처음 한 번만 넣으면 이 기기에서 기억합니다.'),
    input, h('button', { class: 'btn primary wide', onclick: go }, '들어가기'), status));
  setTimeout(() => input.focus(), 50);
}

// ---------- 아카이브(목록) ----------
function card(it) {
  return h('a', { class: 'card', href: `#/item/${it.id}` },
    h('div', { class: 'ph' }, it.cover ? thumbImg(it.cover, { loading: 'lazy' }) : icon('image', 28)),
    h('span', { class: 'lot' }, lotText(it.lot)),
    h('div', { class: 'body' },
      h('span', { class: 'b' }, it.brand || '브랜드 미입력'),
      h('span', { class: 'm' }, it.model || '(모델명 없음)'),
      h('span', { class: 'k' }, h('span', null, it.category || shortDate(it.date)), it.reliability ? h('span', { class: 'rel' }, it.reliability) : null)));
}

async function showList() {
  setTab('list');
  // 패치를 누르면 맨 위로 올라가면서 목록을 서버에서 새로 불러옵니다.
  const brand = h('button', { type: 'button', class: 'brand-btn', 'aria-label': '목록 새로고침' }, patch());
  const top = [brand, selvedge()];
  app.replaceChildren(...top, h('p', { class: 'count' }, '불러오는 중…'));
  let items;
  try { items = await loadList(); } catch (e) { app.replaceChildren(...top, h('p', { class: 'count status err' }, e.message)); return; }

  const search = h('input', { type: 'search', placeholder: 'Lot 번호·브랜드·모델명', value: listState.q, 'aria-label': '검색' });
  const chips = h('div', { class: 'chips' });
  const count = h('p', { class: 'count' });
  const grid = h('div', { class: 'grid' });

  const draw = () => {
    const nextLot = Math.max(0, ...items.map((it) => it.lot || 0)) + 1;
    const q = listState.q.trim().toLowerCase().replace(/^lot\s*/, '');
    const shown = items.filter((it) => (!listState.r || it.reliability === listState.r)
      && (!q || `${it.brand} ${it.model} ${it.category} ${String(it.lot).padStart(4, '0')}`.toLowerCase().includes(q)))
      .sort((a, b) => (b.lot || 0) - (a.lot || 0));
    chips.replaceChildren(...['', ...RELIABILITY].map((r) => h('button', {
      type: 'button', class: 'chip', 'aria-pressed': String(listState.r === r), onclick: () => { listState.r = r; draw(); },
    }, r || '전체')));
    count.textContent = q || listState.r ? `${shown.length}점` : '';
    const empty = (q || listState.r) ? null : h('a', { class: 'empty-card', href: '#/new' },
      h('div', { class: 'ph' }, lotText(nextLot)), h('div', { class: 'body' }, '다음 구매'));
    grid.replaceChildren(...[...shown.map(card), empty].filter(Boolean));
  };

  let refreshing = false;
  brand.addEventListener('click', async () => {
    if (refreshing) return;
    refreshing = true;
    brand.classList.add('pressed');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    try {
      const [fresh] = await Promise.all([loadList(true), new Promise((r) => setTimeout(r, 450))]);
      items = fresh;
      draw();
      toast('새로 불러왔습니다.', 1600);
    } catch (e) { toast(e.message); }
    finally { brand.classList.remove('pressed'); refreshing = false; }
  });

  search.addEventListener('input', () => { listState.q = search.value; draw(); });
  app.replaceChildren(...top,
    h('div', { class: 'tools' }, h('label', { class: 'search' }, icon('search', 16), search), chips),
    count, grid);
  draw();
}

// ---------- 상세 ----------
function fieldNote(item, onDone) {
  const sec = h('section', { class: 'note' });
  const label = () => (item.ai ? '다시 만들기' : '만들기');
  const btn = h('button', { type: 'button', class: 'btn small', disabled: !config.ai }, label());
  const status = h('p', { class: 'status' });
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    btn.replaceChildren(h('span', { class: 'spinner' }), '쓰는 중');
    status.className = 'status';
    status.textContent = config.search ? '웹에서 근거를 찾고 사진을 읽는 중입니다. 30초쯤 걸립니다.' : '사진과 기록을 읽는 중입니다.';
    try {
      const { item: saved } = await api('/api/enrich', { method: 'POST', body: { id: item.id } });
      listCache = null;
      onDone(saved);
    } catch (e) {
      status.className = 'status err';
      status.textContent = e.message;
      btn.disabled = false;
      btn.replaceChildren(label());
    }
  });
  sec.append(h('div', { class: 'note-head' }, h('h3', null, 'FIELD NOTE'), btn));
  const ai = item.ai;
  if (!config.ai) sec.append(h('p', { class: 'fine' }, '서버에 Gemini 키를 넣으면 쓸 수 있습니다.'));
  if (ai) {
    if (ai.summary) sec.append(h('p', null, ai.summary));
    if (ai.background) sec.append(h('div', { class: 'sub' }, '배경'), h('p', null, ai.background));
    const list = (title, arr) => (arr && arr.length ? [h('div', { class: 'sub' }, title), h('ul', null, arr.map((x) => h('li', null, x)))] : []);
    sec.append(...list('디테일', ai.details), ...list('연식·진품 확인 포인트', ai.dating), ...list('더 확인할 것', ai.checks));
    if (ai.reliability?.level) sec.append(h('div', { class: 'sub' }, `AI가 본 신뢰도 · ${ai.reliability.level}`), ai.reliability.reason ? h('p', null, ai.reliability.reason) : null);
    if (ai.sources?.length) {
      sec.append(h('div', { class: 'sub' }, '출처'),
        h('ol', { class: 'src' }, ai.sources.map((s) => h('li', { value: String(s.n) }, h('a', { href: s.url, target: '_blank', rel: 'noopener' }, s.title)))));
    }
    const by = ai.searchedWith?.length ? ` · 검색 ${ai.searchedWith.map((n) => (n === 'exa' ? 'Exa' : 'Tavily')).join('·')}` : (ai.searched ? '' : ' · 웹 검색 없이 작성');
    sec.append(h('p', { class: 'fine' }, `${new Date(ai.at || Date.now()).toLocaleDateString('ko-KR')} 작성${by} · [번호] 출처, (사진) 사진에서 확인, (기록) 내 기록, (추정) 확인 안 된 내용`));
  } else if (config.ai) {
    sec.append(h('p', { class: 'fine' }, '사진과 기록을 읽고 브랜드 배경, 디테일, 연식 확인 포인트를 덧붙입니다. 직접 적은 칸은 그대로 둡니다.'));
  }
  sec.append(status);
  return sec;
}

async function showItem(id, { enrichNow = false } = {}) {
  setTab(null);
  app.replaceChildren(topBar({ back: () => { location.hash = '#/'; } }), h('p', { class: 'count' }, '불러오는 중…'));
  let item;
  try { item = (await api(`/api/items/${id}`)).item; } catch (e) { app.replaceChildren(topBar({ back: () => { location.hash = '#/'; } }), h('p', { class: 'count status err' }, e.message)); return; }

  const render = (it) => {
    const parts = [topBar({
      back: () => { location.hash = '#/'; },
      center: h('span', { class: 'lot big' }, lotText(it.lot)),
      right: h('a', { class: 'iconbtn', href: `#/edit/${it.id}` }, '편집'),
    })];
    if (it.photos.length) {
      const gal = h('div', { class: 'gallery' }, it.photos.map((p, i) => h('img', { src: photoUrl(p), alt: `사진 ${i + 1}`, loading: i ? 'lazy' : 'eager' })));
      const n = h('span', { class: 'n' }, `1 / ${it.photos.length}`);
      const thumbs = it.photos.map((p, i) => h('button', {
        type: 'button', 'aria-label': `사진 ${i + 1}`, 'aria-current': String(i === 0),
        onclick: () => gal.scrollTo({ left: i * gal.clientWidth, behavior: 'smooth' }),
      }, thumbImg(p, { loading: 'lazy' })));
      gal.addEventListener('scroll', () => {
        const i = Math.round(gal.scrollLeft / gal.clientWidth);
        n.textContent = `${i + 1} / ${it.photos.length}`;
        thumbs.forEach((b, j) => b.setAttribute('aria-current', String(i === j)));
      }, { passive: true });
      parts.push(h('div', { class: 'media' }, h('div', { class: 'frame' }, gal, it.photos.length > 1 ? h('div', { class: 'thumbs' }, thumbs, n) : null)));
    }
    parts.push(h('div', { class: 'name' },
      it.brand ? h('span', { class: 'b' }, it.brand) : null,
      h('h2', null, it.model || it.title || '(모델명 없음)'),
      it.category ? h('span', { class: 'k' }, it.category) : null));
    const facts = [['구매일', shortDate(it.date)], ['구매가', it.cost != null ? won(it.cost) : it.price], ['적정가', fairText(it.fair)], ['구매처', shopName(it.source)],
      ['사이즈', it.size], ['생산', it.origin], ['신뢰도', it.reliability]].filter(([, v]) => v);
    if (facts.length) parts.push(h('div', { class: 'tag' }, h('dl', null, facts.map(([k, v]) => h('div', null, h('dt', null, k), h('dd', { style: k === '신뢰도' ? 'color:#A8322B;font-weight:800' : null }, v))))));
    const sec = (label, text) => (text ? h('section', { class: 'sec' }, h('h3', null, label), h('p', null, text)) : null);
    parts.push(sec('핵심 특징', it.features), sec('확인 필요 사항', it.checks));
    if (it.source && it.source !== shopName(it.source)) parts.push(sec('구매 정보', it.source));
    if (it.link) parts.push(h('section', { class: 'sec' }, h('h3', null, '링크'), h('a', { href: it.link, target: '_blank', rel: 'noopener' }, it.link)));
    parts.push(sec('메모', it.memo));
    const note = fieldNote(it, (saved) => { item = saved; render(saved); toast('FIELD NOTE를 붙였습니다.'); });
    parts.push(note);
    // 컴퓨터 화면: 사진은 왼쪽에 고정, 정보는 오른쪽. 휴대폰에서는 지금처럼 위아래로.
    const [top, ...rest] = parts.filter(Boolean);
    const media = rest[0]?.classList?.contains('media') ? rest.shift() : null;
    app.replaceChildren(top, h('div', { class: media ? 'detail' : 'detail solo' }, media, h('div', { class: 'info' }, rest)));
    return note;
  };
  const note = render(item);
  if (enrichNow && config.ai) note.querySelector('.btn')?.click();
}

// ---------- 입력·편집 ----------
async function resizePhoto(file) {
  const bmp = await createImageBitmap(file);
  const max = 1600;
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.86));
}

// "200,000원", "20만" 같은 글에서 원 단위 숫자를 꺼냅니다.
function parseCost(text) {
  const t = String(text || '');
  if (/[$€£¥]|달러|엔|USD|JPY/i.test(t)) return '';
  const m = /(\d[\d,]*)\s*(만)?/.exec(t);
  if (!m) return '';
  const n = Number(m[1].replace(/,/g, ''));
  return Number.isFinite(n) ? String(m[2] ? n * 10000 : n) : '';
}

async function showEdit(id) {
  setTab(null);
  const isNew = !id;
  const goBack = () => { location.hash = isNew ? '#/' : `#/item/${id}`; };
  let item = { date: today(), brand: '', model: '', category: '', size: '', origin: '', cost: null, price: '', source: '', link: '', features: '', reliability: '', checks: '', memo: '', photos: [] };
  if (!isNew) {
    try { item = (await api(`/api/items/${id}`)).item; } catch (e) { app.replaceChildren(topBar({ back: goBack, title: '기록 고치기' }), h('p', { class: 'count status err' }, e.message)); return; }
  }
  item.fairText = fairText(item.fair);
  const photos = [...(item.photos || [])];
  let rel = item.reliability || '';
  let busy = 0; // 올리는 중인 사진 수

  const f = {};
  const field = (key, label, { area = false, type = 'text', ph = '', mode = null, hint = '' } = {}) => {
    f[key] = area ? h('textarea', { placeholder: ph || null }) : h('input', { type, placeholder: ph || null, inputmode: mode });
    f[key].value = item[key] ?? '';
    return h('label', { class: 'field' }, h('span', null, label, hint ? h('small', null, hint) : null), f[key]);
  };

  // 링크로 채우기
  const linkInput = h('input', { type: 'url', placeholder: '판매 링크 붙여넣기', inputmode: 'url', 'aria-label': '판매 링크' });
  const linkStatus = h('p', { class: 'status' });
  const linkBtn = h('button', { class: 'btn', type: 'button' }, '불러오기');
  linkBtn.addEventListener('click', async () => {
    const url = linkInput.value.trim();
    if (!url) { linkInput.focus(); return; }
    linkBtn.disabled = true;
    linkStatus.className = 'status';
    linkStatus.textContent = '링크를 읽는 중…';
    try {
      const info = await api('/api/link', { method: 'POST', body: { url } });
      const fill = (key, val) => { if (val && !String(f[key].value).trim()) f[key].value = val; };
      fill('brand', info.brand);
      fill('model', info.title); // 판매글 제목을 모델명 칸에 넣습니다. 품목은 직접 나눠 적어 주세요.
      setTimeout(drawNameHint);
      fill('size', info.size);
      fill('cost', parseCost(info.price));
      fill('source', info.source);
      f.link.value = info.url || url;
      const sellerText = info.description || '';
      if (sellerText && !f.memo.value.includes(sellerText.slice(0, 40))) f.memo.value = [f.memo.value.trim(), `판매글\n${sellerText}`].filter(Boolean).join('\n\n');
      const imgs = (info.images || []).slice(0, 20 - photos.length);
      let done = 0;
      linkStatus.textContent = `사진 받는 중 0 / ${imgs.length}`;
      // 세 장씩 동시에 받고, 순서는 판매 페이지 순서 그대로 둡니다
      const ids = await inOrder(imgs, 3, async (src) => {
        try { return (await api('/api/photos/import', { method: 'POST', body: { url: src, referer: info.url || url } })).id; }
        catch { return null; } // 한 장 실패는 건너뜀
        finally { linkStatus.textContent = `사진 받는 중 ${++done} / ${imgs.length}`; }
      });
      const got = ids.filter(Boolean).length;
      photos.push(...ids.filter(Boolean).slice(0, 20 - photos.length)); drawPhotos();
      linkStatus.textContent = `불러왔습니다. 사진 ${got}장${imgs.length > got ? ` (못 받은 사진 ${imgs.length - got}장)` : ''}. 빈 칸만 채웠으니 모델명과 품목을 나눠 다듬어 주세요.`;
    } catch (e) {
      linkStatus.className = 'status err';
      linkStatus.textContent = e.message;
    } finally { linkBtn.disabled = false; }
  });

  // 사진
  const photoGrid = h('div', { class: 'photos' });
  const fileInput = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true });
  const photoStatus = h('p', { class: 'status' });
  fileInput.addEventListener('change', async () => {
    const files = [...fileInput.files].slice(0, 20 - photos.length);
    fileInput.value = '';
    photoStatus.className = 'status';
    let done = 0;
    busy++;
    photoStatus.textContent = `사진 올리는 중 0 / ${files.length}`;
    try {
      // 줄이기·올리기를 세 장씩 동시에, 순서는 고른 순서 그대로
      const ids = await inOrder(files, 3, async (file) => {
        try {
          const blob = await resizePhoto(file);
          const { id } = await api('/api/photos', { method: 'POST', raw: blob, type: 'image/jpeg' });
          await uploadThumb(id, blob);
          return id;
        } catch (e) { photoStatus.className = 'status err'; photoStatus.textContent = `사진 한 장을 올리지 못했습니다: ${e.message}`; return null; }
        finally { if (!photoStatus.classList.contains('err')) photoStatus.textContent = `사진 올리는 중 ${++done} / ${files.length}`; }
      });
      photos.push(...ids.filter(Boolean).slice(0, 20 - photos.length));
      drawPhotos();
    } finally { busy--; }
    if (!busy && !photoStatus.classList.contains('err')) photoStatus.textContent = '';
  });
  function drawPhotos() {
    photoGrid.replaceChildren(...[
      ...photos.map((p, i) => h('div', { class: `p${i === 0 ? ' first' : ''}` },
        thumbImg(p),
        h('button', { type: 'button', class: 'x', 'aria-label': '사진 빼기', onclick: () => { photos.splice(i, 1); drawPhotos(); } }, icon('x', 14, 2)),
        i > 0 ? h('button', { type: 'button', class: 'lead', onclick: () => { photos.unshift(...photos.splice(i, 1)); drawPhotos(); } }, '대표로') : null)),
      photos.length < 20 ? h('button', { type: 'button', class: 'add', onclick: () => fileInput.click() }, icon('plus', 22), '사진') : null].filter(Boolean));
  }
  drawPhotos();

  // 신뢰도
  const seg = h('div', { class: 'seg' });
  const drawSeg = () => seg.replaceChildren(...RELIABILITY.map((r) => h('button', { type: 'button', 'aria-pressed': String(rel === r), onclick: () => { rel = rel === r ? '' : r; drawSeg(); } }, r)));
  drawSeg();

  const enrichBox = h('input', { type: 'checkbox' });
  enrichBox.checked = isNew;
  const saveStatus = h('p', { class: 'status' });
  const saveBtn = h('button', { class: 'btn primary wide', type: 'button' }, '저장');
  saveBtn.addEventListener('click', async () => {
    if (busy) { toast('사진을 올리는 중입니다. 잠시만 기다려 주세요.'); return; }
    const body = { photos, reliability: rel };
    for (const k of Object.keys(f)) body[k] = f[k].value;
    const cost = String(body.cost || '').replace(/[^\d]/g, '');
    body.cost = cost ? Number(cost) : null;
    body.fair = body.fairText.trim() || null;
    delete body.fairText;
    body.price = '';
    body.title = '';
    if (!body.model.trim() && !body.brand.trim() && !photos.length) { toast('브랜드나 모델명, 사진을 넣어 주세요.'); return; }
    saveBtn.disabled = true;
    saveStatus.className = 'status';
    saveStatus.textContent = '저장하는 중…';
    try {
      const { item: saved } = isNew
        ? await api('/api/items', { method: 'POST', body })
        : await api(`/api/items/${id}`, { method: 'PUT', body });
      listCache = null;
      history.replaceState(null, '', `#/item/${saved.id}`);
      showItem(saved.id, { enrichNow: config.ai && enrichBox.checked });
    } catch (e) {
      saveStatus.className = 'status err';
      saveStatus.textContent = e.message;
      saveBtn.disabled = false;
    }
  });

  // 상품명 형식 제안: 브랜드 / 모델명·연식 / 품목을 정한 표기로 맞춥니다.
  const nameHint = h('div', { class: 'namehint', hidden: true });
  let knownItems = [];
  const drawNameHint = () => {
    const now = { brand: f.brand.value, model: f.model.value, category: f.category.value };
    const want = tidyName(now, knownItems);
    const diff = ['brand', 'model', 'category'].some((k) => want[k] !== now[k] && want[k] !== now[k].trim());
    nameHint.hidden = !diff;
    if (!diff) return;
    nameHint.replaceChildren(
      h('div', null, h('span', { class: 'lbl' }, '이름 형식 제안'), h('b', null, [want.brand, want.model, want.category].filter(Boolean).join(' / '))),
      h('button', { type: 'button', class: 'btn small', onclick: () => { for (const k of ['brand', 'model', 'category']) f[k].value = want[k]; drawNameHint(); } }, '맞추기'));
  };
  const form = h('div', { class: 'form' },
    h('label', { class: 'field' }, h('span', null, '링크로 채우기'), h('div', { class: 'linkbox' }, linkInput, linkBtn)), linkStatus,
    h('div', { class: 'field' }, h('span', null, '사진'), photoGrid, fileInput, photoStatus),
    field('brand', '브랜드', { ph: "예: Levi's Vintage Clothing" }),
    field('model', '모델명·연식', { ph: '예: 1960 501ZXX' }),
    field('category', '품목', { ph: '예: 셀비지 데님 팬츠' }),
    nameHint,
    h('div', { class: 'row' }, field('size', '사이즈', { ph: 'W36 L32' }), field('origin', '생산', { ph: '일본' })),
    h('div', { class: 'row' }, field('date', '구매일', { type: 'date' }), field('cost', '구매가', { mode: 'numeric', ph: '200000', hint: '원' })),
    field('fairText', '적정가', { ph: '예: 18만 ~ 22만원', hint: 'Tag & Trace 감정 결과' }),
    field('source', '구매처', { ph: '예: 후루츠패밀리, 판매자 아이디' }),
    field('link', '링크', { type: 'url' }),
    field('features', '핵심 특징', { area: true }),
    h('div', { class: 'field' }, h('span', null, '신뢰도'), seg),
    field('checks', '확인 필요 사항', { area: true }),
    field('memo', '메모', { area: true, ph: '실측, 판매글 원문 등' }),
    config.ai ? h('label', { class: 'check' }, enrichBox, isNew ? '저장하면 FIELD NOTE 쓰기' : '저장하고 FIELD NOTE 다시 쓰기') : null,
    h('div', { class: 'savebar' }, saveBtn, saveStatus),
    isNew ? null : h('button', {
      class: 'btn danger wide', type: 'button',
      onclick: async () => {
        if (!confirm('이 기록과 사진을 지웁니다. 되돌릴 수 없습니다. 지울까요?')) return;
        try { await api(`/api/items/${id}`, { method: 'DELETE' }); listCache = null; location.hash = '#/'; toast('지웠습니다.'); }
        catch (e) { toast(e.message); }
      },
    }, '이 기록 지우기'));
  if (f.cost.value === 'null') f.cost.value = '';
  for (const k of ['brand', 'model', 'category']) f[k].addEventListener('change', drawNameHint);
  loadList().then((list) => { knownItems = list.filter((it) => it.id !== id); drawNameHint(); }).catch(() => {});
  app.replaceChildren(topBar({ back: goBack, title: isNew ? '새 구매 기록' : `${lotText(item.lot)} 고치기` }), form);
}

// ---------- 상품명 형식 맞춤 ----------
// 기록 이름은 브랜드 / 모델명·연식 / 품목 세 칸. 저장 전에 같은 브랜드·품목은 같은 표기로, 연식은 모델명 앞으로 정리해 제안합니다.
const BRAND_ALIASES = {
  lvc: "Levi's Vintage Clothing", 'levisvintageclothing': "Levi's Vintage Clothing", levis: "Levi's", 'levistrauss': "Levi's",
  rrl: 'RRL', 'doublerl': 'RRL', polo: 'Polo Ralph Lauren', 'poloralphlauren': 'Polo Ralph Lauren', ralphlauren: 'Ralph Lauren',
  lee: 'Lee', wrangler: 'Wrangler', carhartt: 'Carhartt', patagonia: 'Patagonia', championreverseweave: 'Champion', champion: 'Champion',
  barbour: 'Barbour', filson: 'Filson', redwing: 'Red Wing', 'llbean': 'L.L.Bean', 'thenorthface': 'The North Face', tnf: 'The North Face',
};
const nameKey = (t) => String(t || '').toLowerCase().normalize('NFKC').replace(/[\s'’`.\-_&®™·]/g, '');
const squash = (t) => String(t || '').replace(/\s+/g, ' ').trim();

function tidyName({ brand, model, category }, items = []) {
  const known = (get) => { const m = new Map(); for (const it of items) { const v = squash(get(it)); if (v && !m.has(nameKey(v))) m.set(nameKey(v), v); } return m; };
  const brands = known((it) => it.brand);
  const cats = known((it) => it.category);
  let b = squash(brand);
  if (b) b = BRAND_ALIASES[nameKey(b)] || brands.get(nameKey(b)) || b;
  let m = squash(model);
  // 모델명 앞에 브랜드를 또 적은 경우 뺍니다 (예: "LVC 1960 501ZXX" → "1960 501ZXX").
  if (b && m) {
    const words = m.split(' ');
    for (let n = Math.min(4, words.length - 1); n >= 1; n--) {
      const head = nameKey(words.slice(0, n).join(' '));
      if (head === nameKey(b) || BRAND_ALIASES[head] === b) { m = words.slice(n).join(' '); break; }
    }
  }
  // 연식(1960, 1950s, 50년대 등)은 맨 앞으로.
  const yr = /(?:^|\s)((?:19|20)\d{2}s?|\d0년대|\d0s)(?=\s|$)/.exec(m);
  if (yr && m.indexOf(yr[1]) > 0) m = squash(`${yr[1]} ${m.replace(yr[0], ' ')}`);
  // 숫자가 섞인 품번은 대문자로 (501zxx → 501ZXX).
  m = m.split(' ').map((w) => (/\d/.test(w) && /^[\w-]+$/.test(w) && !/^\d+(s|년대)?$/.test(w) ? w.toUpperCase() : w)).join(' ');
  let c = squash(category);
  if (c) c = cats.get(nameKey(c)) || c;
  return { brand: b, model: m, category: c };
}

// ---------- 구매 장부 ----------
async function showLedger() {
  setTab('ledger');
  const head = h('header', { class: 'ledger-head' }, h('h1', null, '구매 장부'),
    h('a', { class: 'iconbtn', href: '#/settings', 'aria-label': '설정' }, icon('gear', 20, 1.6)));
  app.replaceChildren(head, h('p', { class: 'count' }, '불러오는 중…'));
  let items;
  try { items = await loadList(); } catch (e) { app.replaceChildren(head, h('p', { class: 'count status err' }, e.message)); return; }
  if (!items.length) { app.replaceChildren(head, h('div', { class: 'empty' }, h('p', null, '아직 들인 물건이 없습니다.'), h('a', { class: 'btn primary', href: '#/new' }, '첫 구매 기록'))); return; }

  const priced = items.filter((it) => it.cost != null);
  const total = priced.reduce((s, it) => s + it.cost, 0);
  const avg = priced.length ? total / priced.length : null;
  const years = [...new Set(items.map((it) => (it.date || '').slice(0, 4)).filter(Boolean))].sort().reverse();
  if (!ledgerState.year || !years.includes(ledgerState.year)) ledgerState.year = years[0];

  const sum = h('dl', { class: 'sum' },
    h('div', null, h('dt', null, '들인 물건'), h('dd', { class: 'big' }, `${items.length}점`)),
    h('div', null, h('dt', null, '총 구매가'), h('dd', null, won(total))),
    h('div', null, h('dt', null, '평균'), h('dd', null, avg == null ? '-' : won(avg))));

  // 달별
  const monthBlock = h('section', { class: 'block' });
  const drawMonths = () => {
    const y = ledgerState.year;
    const per = Array.from({ length: 12 }, () => ({ n: 0, sum: 0 }));
    for (const it of items) if ((it.date || '').startsWith(y)) { const m = Number(it.date.slice(5, 7)) - 1; if (m >= 0 && m < 12) { per[m].n++; per[m].sum += it.cost || 0; } }
    const max = Math.max(...per.map((p) => p.sum), 1);
    monthBlock.replaceChildren(
      h('div', { class: 'block-head' }, h('h2', null, `${y}년 달별 구매`),
        years.length > 1 ? h('div', { class: 'years' }, years.slice(0, 4).map((yy) => h('button', { type: 'button', 'aria-pressed': String(yy === y), onclick: () => { ledgerState.year = yy; drawMonths(); } }, yy))) : h('span', { class: 'unit' }, '단위 만원')),
      h('div', { class: 'chart', role: 'img', 'aria-label': per.map((p, i) => `${i + 1}월 ${p.n}점 ${won(p.sum)}`).join(', ') },
        per.map((p) => h('div', { class: `bar${p.n ? ' on' : ''}`, style: `height:${p.n ? Math.max(8, Math.round((p.sum / max) * 88)) : 2}px` }, p.n ? h('b', null, p.sum ? String(Math.round(p.sum / 10000)) : `${p.n}점`) : null))),
      h('div', { class: 'months' }, per.map((p, i) => h('span', { class: p.n ? 'on' : null }, String(i + 1)))));
  };
  drawMonths();

  // 브랜드·구매처·품목별
  const KEYS = { brand: ['브랜드', (it) => it.brand], year: ['연도', (it) => (it.date ? `${it.date.slice(0, 4)}년` : '')], shop: ['구매처', (it) => it.shop], category: ['품목', (it) => it.category] };
  const byBlock = h('section', { class: 'block' });
  const drawBy = () => {
    const [, get] = KEYS[ledgerState.by];
    const groups = new Map();
    for (const it of items) {
      const k = (get(it) || '').trim() || '미입력';
      const g = groups.get(k) || { name: k, n: 0, sum: 0 };
      g.n++; g.sum += it.cost || 0;
      groups.set(k, g);
    }
    const rows = [...groups.values()].sort(ledgerState.by === 'year' ? (a, b) => b.name.localeCompare(a.name) : (a, b) => b.sum - a.sum || b.n - a.n);
    byBlock.replaceChildren(
      h('div', { class: 'segtabs', role: 'tablist', 'aria-label': '나눠 보기' }, Object.entries(KEYS).map(([key, [label]]) => h('button', {
        type: 'button', role: 'tab', 'aria-selected': String(ledgerState.by === key), onclick: () => { ledgerState.by = key; drawBy(); },
      }, label))),
      h('ol', { class: 'rank' }, rows.map((g, i) => h('li', null,
        h('span', { class: 'no' }, String(i + 1)),
        h('span', { class: 'nm' }, g.name),
        h('span', { class: 'v' }, h('b', null, g.sum ? won(g.sum) : '-'), `${g.n}점 · ${Math.round((total ? g.sum / total : g.n / items.length) * 100)}%`)))));
  };
  drawBy();

  const relCount = Object.fromEntries(RELIABILITY.map((r) => [r, items.filter((it) => it.reliability === r).length]));
  const relBlock = h('section', { class: 'block' }, h('div', { class: 'block-head' }, h('h2', null, '신뢰도')),
    h('div', { class: 'relbar' }, RELIABILITY.map((r) => h('span', { class: relCount[r] ? 'on' : null }, `${r} ${relCount[r]}`))));
  const unpriced = items.length - priced.length;

  // 적정가 대비 매입가: 구매가와 적정가(Tag & Trace)를 둘 다 적은 물건만 비교합니다. 적정가는 범위의 가운데 값으로 셉니다.
  const both = items.filter((it) => it.cost != null && it.fair);
  const mid = (f) => (f.low + f.high) / 2;
  let fairBlock;
  if (both.length) {
    const costSum = both.reduce((a, it) => a + it.cost, 0);
    const fairSum = both.reduce((a, it) => a + mid(it.fair), 0);
    const gap = fairSum - costSum;
    const pct = (it) => Math.round((it.cost / mid(it.fair)) * 100);
    fairBlock = h('section', { class: 'block' },
      h('div', { class: 'block-head' }, h('h2', null, '적정가 대비 매입가'), h('span', { class: 'unit' }, `${both.length}점 비교`)),
      h('dl', { class: 'sum fair' },
        h('div', null, h('dt', null, '매입가 합계'), h('dd', null, won(costSum))),
        h('div', null, h('dt', null, '적정가 합계'), h('dd', null, won(fairSum))),
        h('div', null, h('dt', null, gap >= 0 ? '싸게 산 금액' : '비싸게 산 금액'), h('dd', { class: gap >= 0 ? 'good' : 'bad' }, won(Math.abs(gap))))),
      h('ol', { class: 'rank' }, both.sort((a, b) => pct(a) - pct(b)).map((it) => h('li', null,
        h('span', { class: 'no' }, `${pct(it)}%`),
        h('a', { class: 'nm', href: `#/item/${it.id}` }, [it.brand, it.model].filter(Boolean).join(' ') || lotText(it.lot)),
        h('span', { class: 'v' }, h('b', null, won(it.cost)), `적정가 ${fairText(it.fair)}`)))),
      h('p', { class: 'fine' }, '퍼센트는 적정가 가운데 값 대비 매입가입니다. 100%보다 낮으면 싸게 산 것입니다.'));
  } else {
    fairBlock = h('section', { class: 'block' }, h('div', { class: 'block-head' }, h('h2', null, '적정가 대비 매입가')),
      h('p', { class: 'fine' }, '기록 고치기에서 적정가 칸에 Tag & Trace 감정 결과를 적으면 여기서 매입가와 비교합니다.'));
  }

  app.replaceChildren(...[head, sum, unpriced ? h('p', { class: 'count' }, `구매가를 안 적은 물건 ${unpriced}점은 합계에서 빠져 있습니다.`) : null, monthBlock, byBlock, fairBlock, relBlock].filter(Boolean));
}

// ---------- 설정·백업 ----------
const blobToB64 = (blob) => new Promise((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(String(r.result).split(',')[1] || '');
  r.onerror = rej;
  r.readAsDataURL(blob);
});

async function makeBackup(status) {
  const items = await loadList(true);
  const entries = [];
  for (const [i, it] of items.entries()) {
    status.textContent = `백업 만드는 중 ${i + 1} / ${items.length}`;
    const { item } = await api(`/api/items/${it.id}`);
    const photos = (await inOrder(item.photos, 4, async (p) => {
      const res = await fetch(photoUrl(p));
      if (!res.ok) return null;
      const blob = await res.blob();
      return { id: p, type: blob.type || 'image/jpeg', data: await blobToB64(blob) };
    })).filter(Boolean);
    entries.push({ item, photos });
  }
  const file = new Blob([JSON.stringify({ app: 'vintage-archive', version: 1, exportedAt: new Date().toISOString(), entries })], { type: 'application/json' });
  const a = h('a', { href: URL.createObjectURL(file), download: `BetCave-백업-${today()}.json` });
  document.body.append(a); a.click(); a.remove();
  status.textContent = `백업 파일을 받았습니다 (${entries.length}점).`;
}

async function restoreBackup(file, status) {
  const data = JSON.parse(await file.text());
  if (data?.app !== 'vintage-archive' || !Array.isArray(data.entries)) throw new Error('이 앱의 백업 파일이 아닙니다.');
  for (const [i, entry] of data.entries.entries()) {
    status.textContent = `되살리는 중 ${i + 1} / ${data.entries.length}`;
    await api('/api/restore', { method: 'POST', body: entry });
  }
  listCache = null;
  status.textContent = `${data.entries.length}점을 되살렸습니다. 같은 기록은 백업 내용으로 바뀝니다.`;
}

function showSettings() {
  setTab(null);
  const status = h('p', { class: 'status' });
  const run = (fn) => async () => { status.className = 'status'; try { await fn(); } catch (e) { status.className = 'status err'; status.textContent = e.message; } };
  const fileIn = h('input', { type: 'file', accept: 'application/json,.json', hidden: true });
  fileIn.addEventListener('change', run(async () => { const file = fileIn.files[0]; fileIn.value = ''; if (file) await restoreBackup(file, status); }));
  const providers = config.searchProviders?.length ? config.searchProviders.map((n) => (n === 'exa' ? 'Exa' : 'Tavily')).join(' → ') : '없음';
  app.replaceChildren(...[
    topBar({ back: () => { location.hash = '#/ledger'; }, title: '설정' }),
    h('section', { class: 'panel' }, h('h2', null, '서버 상태'), h('ul', { class: 'kv' },
      h('li', null, h('span', null, '사진 저장소'), h('span', null, config.photoStore === 'r2' ? 'R2' : 'KV (하루 쓰기 1,000회)')),
      h('li', null, h('span', null, 'FIELD NOTE (Gemini)'), h('span', null, config.ai ? '연결됨' : '없음')),
      h('li', null, h('span', null, '웹 검색 근거'), h('span', null, providers)),
      h('li', null, h('span', null, '접근 코드'), h('span', null, config.locked ? '걸려 있음' : '없음')))),
    h('section', { class: 'panel' }, h('h2', null, '백업'),
      h('p', { class: 'fine', style: 'margin:0 0 10px' }, '기록과 사진을 파일 하나로 받아 둡니다. 되살리면 같은 기록은 백업 내용으로 바뀝니다.'),
      h('div', { class: 'row' },
        h('button', { class: 'btn', type: 'button', onclick: run(() => makeBackup(status)) }, '백업 받기'),
        h('button', { class: 'btn', type: 'button', onclick: () => fileIn.click() }, '되살리기')), fileIn, status),
    config.locked ? h('div', { class: 'panel', style: 'background:transparent;border:0;padding:0' }, h('button', { class: 'btn wide', type: 'button', onclick: () => { localStorage.removeItem(CODE_KEY); showLock(); } }, '이 기기에서 잠그기')) : null,
  ].filter(Boolean));
}

// ---------- 시작 ----------
function route() {
  const hash = location.hash || '#/';
  let m;
  window.scrollTo(0, 0);
  // 컴퓨터 화면에서는 목록·상세만 넓게 씁니다(입력·장부·설정은 읽기 편한 폭 그대로).
  app.classList.toggle('wide', hash === '#/' || hash.startsWith('#/item/'));
  if ((m = /^#\/item\/([\w-]+)$/.exec(hash))) return showItem(m[1]);
  if ((m = /^#\/edit\/([\w-]+)$/.exec(hash))) return showEdit(m[1]);
  if (hash === '#/new') return showEdit(null);
  if (hash === '#/ledger') return showLedger();
  if (hash === '#/settings') return showSettings();
  return showList();
}

(async function boot() {
  try { config = await (await fetch('/api/config')).json(); } catch { /* 오프라인이면 기본값 */ }
  if (config.locked && !localStorage.getItem(CODE_KEY)) showLock();
  else route();
  window.addEventListener('hashchange', route);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
})();
