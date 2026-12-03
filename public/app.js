// Bet Cave(빈티지 아카이브) 화면. 주소 뒤 #/ 로 화면을 나눕니다.
//   #/            목록(사진 카드 2열, 검색, 신뢰도 걸러 보기)
//   #/item/<id>   상세(사진 넘겨 보기, 기록, AI 부연 설명)
//   #/new         새 기록   #/edit/<id> 기록 고치기   #/settings 설정·백업
'use strict';

const RELIABILITY = ['높음', '중간', '중간 이하', '낮음'];
const CODE_KEY = 'va-code';
const app = document.getElementById('app');
const backBtn = document.getElementById('back');
const topRight = document.getElementById('top-right');
const titleEl = document.getElementById('title');

let config = { ready: true, locked: false, ai: false, search: false };
let listCache = null; // 목록은 한 번 받아 두고 저장·삭제 때 새로 받습니다
const listState = { q: '', r: '' };

// ---------- 작은 도우미 ----------
const ICONS = {
  back: '<path d="M15 5l-7 7 7 7"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  gear: '<circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="M13.5 6.5l4 4"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="1.8"/><path d="M21 16l-5-5-9 9"/>',
  spark: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
};
const icon = (name, size = 20) => {
  const s = document.createElement('span');
  s.style.display = 'inline-flex';
  s.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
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
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
const photoUrl = (id) => `/api/photo/${encodeURIComponent(id)}`;
const relClass = (r) => `pill r-${String(r).replace(/\s+/g, '-')}`;

let toastTimer;
function toast(msg, ms = 2600) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

function setTop({ title = 'Bet Cave', back = null, right = [] } = {}) {
  titleEl.firstElementChild.textContent = title;
  backBtn.hidden = !back;
  backBtn.replaceChildren(icon('back'));
  backBtn.onclick = back;
  topRight.replaceChildren(...right);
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

// ---------- 잠금 ----------
function showLock() {
  setTop({ title: 'Bet Cave' });
  const input = h('input', { type: 'password', inputmode: 'text', autocomplete: 'current-password', placeholder: '접근 코드' });
  const status = h('p', { class: 'status' });
  const go = async () => {
    localStorage.setItem(CODE_KEY, input.value.trim());
    try {
      await api('/api/check');
      route();
    } catch (e) { status.textContent = '코드가 맞지 않습니다.'; status.className = 'status err'; }
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  app.replaceChildren(h('div', { class: 'lock' },
    h('h2', null, '접근 코드'), h('p', null, '처음 한 번만 넣으면 이 기기에서 기억합니다.'),
    input, h('button', { class: 'btn primary wide', onclick: go }, '들어가기'), status));
  setTimeout(() => input.focus(), 50);
}

// ---------- 목록 ----------
async function showList() {
  setTop({ right: [h('a', { class: 'iconbtn', href: '#/settings', 'aria-label': '설정' }, icon('gear'))] });
  app.replaceChildren(h('p', { class: 'count' }, '불러오는 중…'));
  let items;
  try { items = await loadList(); } catch (e) { app.replaceChildren(h('p', { class: 'status err' }, e.message)); return; }

  const search = h('input', { type: 'search', placeholder: '제품명·브랜드 검색', value: listState.q });
  const chips = h('div', { class: 'chips' });
  const count = h('p', { class: 'count' });
  const grid = h('div', { class: 'grid' });
  const fab = h('a', { class: 'fab', href: '#/new' }, icon('plus', 22), '새 기록');

  const draw = () => {
    const q = listState.q.trim().toLowerCase();
    const shown = items.filter((it) => (!listState.r || it.reliability === listState.r) && (!q || `${it.title} ${it.brand || ''}`.toLowerCase().includes(q)));
    chips.replaceChildren(...['', ...RELIABILITY].map((r) => h('button', {
      class: 'chip', 'aria-pressed': String(listState.r === r),
      onclick: () => { listState.r = r; draw(); },
    }, r || '전체')));
    count.textContent = items.length ? `${shown.length}건` : '';
    if (!items.length) {
      app.replaceChildren(h('div', { class: 'empty' }, h('p', null, '아직 기록이 없습니다.'), h('a', { class: 'btn primary', href: '#/new' }, icon('plus'), '첫 기록 넣기')));
      return;
    }
    grid.replaceChildren(...shown.map((it) => h('a', { class: 'card', href: `#/item/${it.id}` },
      h('div', { class: 'ph' }, it.cover ? h('img', { src: photoUrl(it.cover), alt: '', loading: 'lazy' }) : icon('image', 28)),
      h('div', { class: 'body' },
        h('div', { class: 't' }, it.title || '(제목 없음)'),
        h('div', { class: 'm' }, it.date, it.reliability ? h('span', { class: relClass(it.reliability) }, it.reliability) : null,
          it.ai ? h('span', { class: 'ai-mark', title: 'AI 부연 설명 있음' }, icon('spark', 13), 'AI') : null)))));
  };
  search.addEventListener('input', () => { listState.q = search.value; draw(); });
  app.replaceChildren(h('div', { class: 'search' }, search), chips, count, grid, fab);
  draw();
}

// ---------- 상세 ----------
function aiSection(item, onDone) {
  const sec = h('section', { class: 'sec ai' });
  const btn = h('button', { class: 'btn', disabled: !config.ai }, icon('spark', 18), item.ai ? '다시 만들기' : '부연 설명 만들기');
  const status = h('p', { class: 'status' });
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    btn.replaceChildren(h('span', { class: 'spinner' }), '만드는 중');
    status.className = 'status';
    status.textContent = config.search ? '웹 검색으로 근거를 찾고 사진을 읽는 중입니다. 30초쯤 걸립니다.' : '사진과 기록을 읽는 중입니다.';
    try {
      const { item: saved } = await api('/api/enrich', { method: 'POST', body: { id: item.id } });
      listCache = null;
      onDone(saved);
    } catch (e) {
      status.className = 'status err';
      status.textContent = e.message;
      btn.disabled = false;
      btn.replaceChildren(icon('spark', 18), item.ai ? '다시 만들기' : '부연 설명 만들기');
    }
  });
  const head = h('div', { class: 'ai-head' }, h('h2', null, 'AI 부연 설명'), btn);
  sec.append(head);
  if (!config.ai) sec.append(h('p', { class: 'note' }, '서버에 Gemini 키를 넣으면 쓸 수 있습니다.'));
  const ai = item.ai;
  if (ai) {
    if (ai.summary) sec.append(h('p', null, ai.summary));
    if (ai.background) sec.append(h('div', { class: 'ai-sub' }, '배경'), h('p', null, ai.background));
    const list = (label, arr) => (arr && arr.length ? [h('div', { class: 'ai-sub' }, label), h('ul', null, arr.map((x) => h('li', null, x)))] : []);
    sec.append(...list('디테일', ai.details), ...list('연식·진품 확인 포인트', ai.dating), ...list('더 확인할 것', ai.checks));
    if (ai.reliability?.level) {
      sec.append(h('div', { class: 'ai-sub' }, 'AI가 본 신뢰도'),
        h('p', null, h('span', { class: relClass(ai.reliability.level) }, ai.reliability.level), ' ', ai.reliability.reason || ''));
    }
    if (ai.sources?.length) {
      sec.append(h('div', { class: 'ai-sub' }, '출처'),
        h('ol', { class: 'src', start: '1' }, ai.sources.map((s) => h('li', { value: String(s.n) }, h('a', { href: s.url, target: '_blank', rel: 'noopener' }, s.title)))));
    }
    const when = new Date(ai.at || Date.now()).toLocaleDateString('ko-KR');
    sec.append(h('p', { class: 'note' }, `${when} 작성 · [번호] 검색 출처, (사진) 사진에서 확인, (기록) 내 기록, (추정) 확인 안 된 내용${ai.searched ? (ai.searchedWith?.length ? ` · 검색 ${ai.searchedWith.map((n) => (n === 'exa' ? 'Exa' : 'Tavily')).join('·')}` : '') : ' · 웹 검색 없이 작성'}`));
  } else if (config.ai) {
    sec.append(h('p', { class: 'note' }, '사진과 기록을 바탕으로 브랜드 배경, 디테일, 연식 확인 포인트를 덧붙입니다. 직접 적은 칸은 그대로 둡니다.'));
  }
  sec.append(status);
  return sec;
}

async function showItem(id, { enrichNow = false } = {}) {
  setTop({ title: '기록', back: () => { location.hash = '#/'; } });
  app.replaceChildren(h('p', { class: 'count' }, '불러오는 중…'));
  let item;
  try { item = (await api(`/api/items/${id}`)).item; } catch (e) { app.replaceChildren(h('p', { class: 'status err' }, e.message)); return; }
  setTop({ title: '기록', back: () => { location.hash = '#/'; }, right: [h('a', { class: 'iconbtn', href: `#/edit/${id}` }, icon('edit', 18), '편집')] });

  const render = (it) => {
    const parts = [];
    if (it.photos.length) {
      const gal = h('div', { class: 'gallery' }, it.photos.map((p) => h('img', { src: photoUrl(p), alt: '', loading: 'lazy' })));
      const gc = h('p', { class: 'gcount' }, `1 / ${it.photos.length}`);
      gal.addEventListener('scroll', () => { gc.textContent = `${Math.round(gal.scrollLeft / gal.clientWidth) + 1} / ${it.photos.length}`; }, { passive: true });
      parts.push(gal, gc);
    }
    parts.push(h('div', { class: 'd-title' }, it.title || '(제목 없음)'));
    parts.push(h('div', { class: 'd-meta' },
      h('span', null, it.date),
      it.brand ? h('span', null, it.brand) : null,
      it.price ? h('span', null, it.price) : null,
      it.reliability ? h('span', { class: relClass(it.reliability) }, `신뢰도 ${it.reliability}`) : null));
    const sec = (label, text) => (text ? h('section', { class: 'sec' }, h('h2', null, label), h('p', null, text)) : null);
    parts.push(sec('원문 출처', it.source));
    if (it.link) parts.push(h('section', { class: 'sec' }, h('h2', null, '링크'), h('a', { href: it.link, target: '_blank', rel: 'noopener', style: 'word-break:break-all' }, it.link)));
    parts.push(sec('핵심 특징', it.features), sec('확인 필요 사항', it.checks), sec('메모', it.memo));
    const aiSec = aiSection(it, (saved) => { item = saved; render(saved); toast('부연 설명을 붙였습니다.'); });
    parts.push(aiSec);
    app.replaceChildren(...parts.filter(Boolean));
    return aiSec;
  };
  const aiSec = render(item);
  if (enrichNow && config.ai) aiSec.querySelector('.btn')?.click();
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

async function showEdit(id) {
  const isNew = !id;
  setTop({ title: isNew ? '새 기록' : '기록 고치기', back: () => { history.length > 1 ? history.back() : (location.hash = '#/'); } });
  let item = { date: new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10), title: '', brand: '', price: '', source: '', link: '', features: '', reliability: '', checks: '', memo: '', photos: [] };
  if (!isNew) {
    try { item = (await api(`/api/items/${id}`)).item; } catch (e) { app.replaceChildren(h('p', { class: 'status err' }, e.message)); return; }
  }
  const photos = [...item.photos];
  let rel = item.reliability;
  let busy = 0; // 올리는 중인 사진 수

  const f = {};
  const field = (key, label, kind = 'input', extra = {}) => {
    f[key] = kind === 'textarea'
      ? h('textarea', { class: extra.short ? 'short' : null, placeholder: extra.ph || null }, )
      : h('input', { type: extra.type || 'text', placeholder: extra.ph || null, inputmode: extra.inputmode || null });
    f[key].value = item[key] || '';
    return h('label', { class: 'field' }, h('span', null, label), f[key]);
  };

  // 링크 불러오기
  const linkInput = h('input', { type: 'url', placeholder: '판매 링크 붙여넣기', inputmode: 'url' });
  linkInput.value = isNew ? '' : (item.link || '');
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
      const fill = (key, val) => { if (val && !f[key].value.trim()) f[key].value = val; };
      fill('title', info.title);
      fill('brand', info.brand);
      fill('price', [info.price, info.availability].filter(Boolean).join(' · '));
      fill('source', info.source);
      f.link.value = info.url || url;
      const sellerText = [info.size ? `사이즈: ${info.size}` : '', info.description].filter(Boolean).join('\n');
      if (sellerText && !f.memo.value.includes(sellerText.slice(0, 40))) f.memo.value = [f.memo.value.trim(), `판매글\n${sellerText}`].filter(Boolean).join('\n\n');
      let got = 0;
      const imgs = (info.images || []).slice(0, 20 - photos.length);
      for (const [i, src] of imgs.entries()) {
        linkStatus.textContent = `사진 받는 중 ${i + 1} / ${imgs.length}`;
        try {
          const { id: pid } = await api('/api/photos/import', { method: 'POST', body: { url: src, referer: info.url || url } });
          photos.push(pid); got++; drawPhotos();
        } catch { /* 한 장 실패는 건너뜀 */ }
      }
      linkStatus.textContent = `불러왔습니다. 사진 ${got}장${imgs.length > got ? ` (못 받은 사진 ${imgs.length - got}장)` : ''}. 빈 칸만 채웠습니다.`;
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
    for (const [i, file] of files.entries()) {
      busy++;
      photoStatus.className = 'status';
      photoStatus.textContent = `사진 올리는 중 ${i + 1} / ${files.length}`;
      try {
        const blob = await resizePhoto(file);
        const { id: pid } = await api('/api/photos', { method: 'POST', raw: blob, type: 'image/jpeg' });
        photos.push(pid);
        drawPhotos();
      } catch (e) { photoStatus.className = 'status err'; photoStatus.textContent = `사진 한 장을 올리지 못했습니다: ${e.message}`; }
      finally { busy--; }
    }
    if (!busy && !photoStatus.classList.contains('err')) photoStatus.textContent = '';
  });
  function drawPhotos() {
    photoGrid.replaceChildren(
      ...photos.map((p, i) => h('div', { class: `p${i === 0 ? ' first' : ''}` },
        h('img', { src: photoUrl(p), alt: '' }),
        h('button', { type: 'button', class: 'x', 'aria-label': '사진 빼기', onclick: () => { photos.splice(i, 1); drawPhotos(); } }, icon('x', 14)),
        i > 0 ? h('button', { type: 'button', class: 'lead', onclick: () => { photos.unshift(...photos.splice(i, 1)); drawPhotos(); } }, '대표로') : null)),
      photos.length < 20 ? h('button', { type: 'button', class: 'add', onclick: () => fileInput.click() }, icon('plus', 22), '사진') : null);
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
    if (!body.title.trim() && !photos.length) { toast('제품명이나 사진을 넣어 주세요.'); return; }
    saveBtn.disabled = true;
    saveStatus.className = 'status';
    saveStatus.textContent = '저장하는 중…';
    try {
      const { item: saved } = isNew
        ? await api('/api/items', { method: 'POST', body })
        : await api(`/api/items/${id}`, { method: 'PUT', body });
      listCache = null;
      const enrich = config.ai && enrichBox.checked;
      history.replaceState(null, '', `#/item/${saved.id}`);
      showItem(saved.id, { enrichNow: enrich });
    } catch (e) {
      saveStatus.className = 'status err';
      saveStatus.textContent = e.message;
      saveBtn.disabled = false;
    }
  });

  const parts = [
    h('label', { class: 'field' }, h('span', null, '링크로 채우기'), h('div', { class: 'linkbox' }, linkInput, linkBtn)), linkStatus,
    h('div', { class: 'field' }, h('span', null, '사진'), photoGrid, fileInput, photoStatus),
    field('title', '제품명·연식·모델명', 'textarea', { short: true }),
    h('div', { class: 'row' }, field('brand', '브랜드'), field('price', '가격')),
    field('date', '등록일', 'input', { type: 'date' }),
    field('source', '원문 출처', 'input', { ph: '예: 후루츠패밀리, 판매자 아이디' }),
    field('link', '링크', 'input', { type: 'url' }),
    field('features', '핵심 특징', 'textarea'),
    h('div', { class: 'field' }, h('span', null, '신뢰도'), seg),
    field('checks', '확인 필요 사항', 'textarea'),
    field('memo', '메모', 'textarea', { ph: '실측, 구매가, 판매글 등' }),
  ];
  if (config.ai) parts.push(h('label', { class: 'check' }, enrichBox, isNew ? '저장하면 AI 부연 설명 만들기' : '저장하고 AI 부연 설명 다시 만들기'));
  parts.push(h('div', { class: 'bar' }, saveBtn, saveStatus));
  if (!isNew) {
    parts.push(h('button', {
      class: 'btn danger wide', type: 'button',
      onclick: async () => {
        if (!confirm('이 기록과 사진을 지웁니다. 되돌릴 수 없습니다. 지울까요?')) return;
        try { await api(`/api/items/${id}`, { method: 'DELETE' }); listCache = null; location.hash = '#/'; toast('지웠습니다.'); }
        catch (e) { toast(e.message); }
      },
    }, '이 기록 지우기'));
  }
  app.replaceChildren(...parts);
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
    const photos = [];
    for (const p of item.photos) {
      const res = await fetch(photoUrl(p));
      if (!res.ok) continue;
      const blob = await res.blob();
      photos.push({ id: p, type: blob.type || 'image/jpeg', data: await blobToB64(blob) });
    }
    entries.push({ item, photos });
  }
  const file = new Blob([JSON.stringify({ app: 'vintage-archive', version: 1, exportedAt: new Date().toISOString(), entries })], { type: 'application/json' });
  const a = h('a', { href: URL.createObjectURL(file), download: `빈티지아카이브-백업-${new Date().toISOString().slice(0, 10)}.json` });
  document.body.append(a); a.click(); a.remove();
  status.textContent = `백업 파일을 받았습니다 (${entries.length}건).`;
}

async function restoreBackup(file, status) {
  const data = JSON.parse(await file.text());
  if (data?.app !== 'vintage-archive' || !Array.isArray(data.entries)) throw new Error('이 앱의 백업 파일이 아닙니다.');
  for (const [i, entry] of data.entries.entries()) {
    status.textContent = `되살리는 중 ${i + 1} / ${data.entries.length}`;
    await api('/api/restore', { method: 'POST', body: entry });
  }
  listCache = null;
  status.textContent = `${data.entries.length}건을 되살렸습니다. 같은 기록은 백업 내용으로 덮어씁니다.`;
}

function showSettings() {
  setTop({ title: '설정', back: () => { location.hash = '#/'; } });
  const status = h('p', { class: 'status' });
  const run = (fn) => async () => { status.className = 'status'; try { await fn(); } catch (e) { status.className = 'status err'; status.textContent = e.message; } };
  const fileIn = h('input', { type: 'file', accept: 'application/json,.json', hidden: true });
  fileIn.addEventListener('change', run(async () => { const file = fileIn.files[0]; fileIn.value = ''; if (file) await restoreBackup(file, status); }));
  const state = (ok) => (ok ? '연결됨' : '없음');
  app.replaceChildren(
    h('section', { class: 'sec' }, h('h2', null, '서버 상태'), h('ul', { class: 'list-plain' },
      h('li', null, h('span', null, 'AI 부연 설명 (Gemini)'), h('span', null, state(config.ai))),
      h('li', null, h('span', null, '웹 검색 근거'), h('span', null, config.searchProviders?.length ? config.searchProviders.map((n) => (n === 'exa' ? 'Exa' : 'Tavily')).join(' → ') : '없음')),
      h('li', null, h('span', null, '접근 코드'), h('span', null, config.locked ? '걸려 있음' : '없음')))),
    h('section', { class: 'sec' }, h('h2', null, '백업'),
      h('p', { class: 'note', style: 'margin:0 0 10px' }, '기록과 사진을 파일 하나로 받아 둡니다. 되살리면 같은 기록은 백업 내용으로 바뀝니다.'),
      h('div', { class: 'row' },
        h('button', { class: 'btn', onclick: run(() => makeBackup(status)) }, '백업 받기'),
        h('button', { class: 'btn', onclick: () => fileIn.click() }, '되살리기')), fileIn, status),
    config.locked ? h('button', { class: 'btn wide', onclick: () => { localStorage.removeItem(CODE_KEY); showLock(); } }, '이 기기에서 잠그기') : null,
  );
}

// ---------- 시작 ----------
function route() {
  const hash = location.hash || '#/';
  let m;
  window.scrollTo(0, 0);
  if ((m = /^#\/item\/([\w-]+)$/.exec(hash))) return showItem(m[1]);
  if ((m = /^#\/edit\/([\w-]+)$/.exec(hash))) return showEdit(m[1]);
  if (hash === '#/new') return showEdit(null);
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
