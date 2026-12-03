// 실행: node tests/exa-tally.test.mjs — Exa 검색 횟수·비용 세기와 /api/exa-usage
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import { tallyExa, exaUsage, kstMonth } from '../src/exa-tally.js';

const m = new Map();
const kv = { get: async (k, t) => (m.has(k) ? (t === 'json' ? JSON.parse(m.get(k)) : m.get(k)) : null), put: async (k, v) => m.set(k, v) };
await tallyExa(kv, true, 0.005);
await tallyExa(kv, true, 0.005);
await tallyExa(kv, false);
const u = await exaUsage(kv);
assert.equal(u.month, kstMonth());
assert.deepEqual(u.total, { calls: 2, fail: 1, cost: 0.01 });
assert.deepEqual(u.thisMonth, { calls: 2, fail: 1, cost: 0.01 });
await tallyExa({ get: async () => { throw new Error('x'); } }, true, 1);   // 저장 실패는 조용히
const r = await worker.fetch(new Request('https://x.test/api/exa-usage'), { ARCHIVE: kv, APP_PASSCODE: 'secret' });
assert.equal(r.status, 200);
assert.equal((await r.json()).total.calls, 2);
console.log('PASS Exa 검색 횟수·비용 세기 4가지');
