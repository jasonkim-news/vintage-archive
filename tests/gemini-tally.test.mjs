// 실행: node tests/gemini-tally.test.mjs — Gemini 호출 횟수 세기와 /api/gemini-usage
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import { tallyGemini, geminiUsage, ptDay } from '../src/gemini-tally.js';

const m = new Map();
const kv = { get: async (k, t) => (m.has(k) ? (t === 'json' ? JSON.parse(m.get(k)) : m.get(k)) : null), put: async (k, v) => m.set(k, v) };
await tallyGemini(kv, 'gemini-3.5-flash-lite', true);
await tallyGemini(kv, 'gemini-3.5-flash-lite', false);
await tallyGemini(kv, 'gemini-3.8-flash', true);
const u = await geminiUsage(kv);
assert.equal(u.day, ptDay());
assert.deepEqual(u.counts['gemini-3.5-flash-lite'], { ok: 1, fail: 1 });
assert.deepEqual(u.counts['gemini-3.8-flash'], { ok: 1, fail: 0 });
await tallyGemini({ get: async () => { throw new Error('x'); } }, 'm', true);   // 저장 실패는 조용히 넘어감
const r = await worker.fetch(new Request('https://x.test/api/gemini-usage'), { ARCHIVE: kv, APP_PASSCODE: 'secret' });
assert.equal(r.status, 200);
assert.equal((await r.json()).counts['gemini-3.8-flash'].ok, 1);
console.log('PASS Gemini 호출 횟수 세기 4가지');
