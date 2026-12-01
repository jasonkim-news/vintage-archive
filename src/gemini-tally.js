// Gemini 호출 횟수 세기 — 컨트롤 타워가 GET /api/gemini-usage로 읽어 간다.
// 무료 한도는 태평양 시각 자정에 초기화되므로 날짜도 그 기준이다. 성공·실패를 모델별로 센다(실패도 한도에 들어갈 수 있음).
// 세는 데 실패해도 본래 기능에는 영향을 주지 않는다.
export function ptDay(now = Date.now()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date(now));
}

export async function tallyGemini(kv, model, ok, part = '') {
  if (!kv || !model) return;
  try {
    const key = 'gemini:' + ptDay();
    const cur = (await kv.get(key, 'json')) || {};
    const k = (part ? part + '|' : '') + model;
    const c = cur[k] || { ok: 0, fail: 0 };
    if (ok) c.ok++; else c.fail++;
    cur[k] = c;
    await kv.put(key, JSON.stringify(cur), { expirationTtl: 3 * 86400 });
  } catch { /* 세기 실패는 무시 */ }
}

// { day, counts: { "부분|모델": { ok, fail } } } — extra는 같은 날짜의 다른 집계(예: 수집 때 번역)를 더할 때
export async function geminiUsage(kv, extra = null) {
  const day = ptDay();
  const counts = (kv && (await kv.get('gemini:' + day, 'json').catch(() => null))) || {};
  if (extra && extra.day === day) {
    for (const [k, v] of Object.entries(extra.counts || {})) {
      const c = counts[k] || { ok: 0, fail: 0 };
      counts[k] = { ok: c.ok + (v.ok || 0), fail: c.fail + (v.fail || 0) };
    }
  }
  return { day, counts };
}
