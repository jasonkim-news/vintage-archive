// Exa 검색 횟수·비용 세기 — Mentat Ops가 GET /api/exa-usage로 읽어 간다.
// Exa 응답의 costDollars.total(그 요청에 쓴 달러)을 더해 누적과 달별(한국 시각)로 남긴다. 실패도 따로 센다.
// 세는 데 실패해도 검색에는 영향을 주지 않는다.
const KEY = 'exa:usage';
export function kstMonth(now = Date.now()) {
  return new Date(now + 9 * 3600e3).toISOString().slice(0, 7);
}
const blank = () => ({ calls: 0, fail: 0, cost: 0 });

export async function tallyExa(kv, ok, cost = 0) {
  if (!kv) return;
  try {
    const u = (await kv.get(KEY, 'json')) || { total: blank(), months: {} };
    const m = kstMonth();
    const month = u.months[m] || (u.months[m] = blank());
    for (const c of [u.total, month]) {
      if (ok) { c.calls++; c.cost = Math.round((c.cost + (Number(cost) || 0)) * 1e6) / 1e6; } else c.fail++;
    }
    // 최근 6개월만 남김
    const keep = Object.keys(u.months).sort().slice(-6);
    u.months = Object.fromEntries(keep.map((k) => [k, u.months[k]]));
    u.updatedAt = new Date().toISOString();
    await kv.put(KEY, JSON.stringify(u));
  } catch { /* 세기 실패는 무시 */ }
}

export async function exaUsage(kv) {
  const u = (kv && (await kv.get(KEY, 'json').catch(() => null))) || { total: blank(), months: {} };
  const m = kstMonth();
  return { month: m, total: u.total, thisMonth: u.months[m] || blank(), updatedAt: u.updatedAt || null };
}
