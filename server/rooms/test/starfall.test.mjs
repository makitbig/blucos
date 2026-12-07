// Runs against a local server: npx wrangler@4 dev --local --port 8799, then node test/starfall.test.mjs [base]
// Starfall's Classic standing: best score of the day and of the month, numbers checked (src/daily/starfall.js).
import assert from 'node:assert/strict';

const BASE = process.argv[2] || 'http://127.0.0.1:8799';
const today = new Date().toISOString().slice(0, 10), month = today.slice(0, 7);
const key = () => Array.from({ length: 16 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(Math.random() * 36)]).join('');
const post = async (body, u = `${BASE}/v1/daily/starfall/${today}`) => {
  const r = await fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'capacitor://localhost' }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
const game = (t, f = 2) => ({ s: Math.round(10 * t * f), t, v: 1 + Math.floor(t / 30) });
let n = 0;
const ok = (name) => console.log(`ok ${++n} ${name}`);

const p = key();
let r = await post({ p, ...game(200) });
assert.equal(r.status, 200); assert.equal(r.body.you.s, 4000);
const n0 = r.body.n;
r = await post({ p, ...game(100) });
assert.equal(r.body.you.s, 4000); assert.equal(r.body.n, n0);
r = await post({ p, ...game(300) });
assert.equal(r.body.you.s, 6000); assert.equal(r.body.n, n0);
ok('one key counts once, with its best score of the day');

r = await post({ p: key(), ...game(200) }, `${BASE}/v1/daily/starfall/${month}`);
assert.equal(r.status, 200); assert.ok(r.body.n >= 1 && r.body.rank >= 1);
ok('the month board takes scores too');

for (const bad of [{ s: 100, t: 200, v: 7 }, { s: 999999, t: 30, v: 2 }, { s: 1000, t: 60, v: 1 }, { s: 0, t: 0, v: 1 }, { s: '9', t: 1, v: 1 }]) {
  r = await post({ p: key(), ...bad });
  assert.equal(r.status, 422, JSON.stringify(bad));
}
r = await post({ p: 'short', ...game(50) });
assert.equal(r.status, 400);
ok('numbers that do not fit together, or a bad key, are refused');

r = await post({ p: key(), ...game(50) }, `${BASE}/v1/daily/evolution2048/${month}`);
assert.equal(r.status, 404);
r = await post({ p: key(), ...game(50) }, `${BASE}/v1/daily/starfall/2020-01`);
assert.equal(r.status, 410);
r = await post({ p: key(), ...game(50) }, `${BASE}/v1/daily/starfall/2026-13`);
assert.equal(r.status, 410);
ok('a month for a game without months, an old or impossible month, is refused');

const st = await (await fetch(`${BASE}/v1/daily/starfall/${today}?s=5000`)).json();
assert.ok(st.n >= 1 && st.rank >= 1 && st.top <= 100); assert.equal(st.bins.reduce((a, b) => a + b, 0), st.n);
ok(`GET ?s= says where a score stands (rank ${st.rank} of ${st.n})`);
