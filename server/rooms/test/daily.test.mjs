// Runs against a local server: npx wrangler@4 dev --local --port 8799, then node test/daily.test.mjs [base]
// Plays random Evolution 2048 Dailies with the server's own replay, sends them, and checks what is refused.
import assert from 'node:assert/strict';
import { replay } from '../src/daily/evolution2048.js';

const BASE = process.argv[2] || 'http://127.0.0.1:8799';
const today = new Date().toISOString().slice(0, 10);
const url = `${BASE}/v1/daily/evolution2048/${today}`;
const key = () => Array.from({ length: 16 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(Math.random() * 36)]).join('');
const post = async (body, u = url) => {
  const r = await fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'capacitor://localhost' }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json(), headers: r.headers };
};
let n = 0;
const ok = (name) => console.log(`ok ${++n} ${name}`);

// a random finished game: add a direction that changes the board until no move is left
export function randomGame(date, bias = 0) {
  let m = '';
  for (;;) {
    const dirs = ['U', 'D', 'L', 'R'].sort(() => Math.random() - 0.5);
    if (bias && Math.random() < bias) dirs.sort((a, b) => 'DLRU'.indexOf(a) - 'DLRU'.indexOf(b)); // corner play scores higher
    let next = null;
    for (const d of dirs) {
      const got = replay(date, m + d);
      if (got !== 'bad_moves') { next = d; if (typeof got === 'object') return { m: m + d, ...got }; break; }
    }
    if (!next) throw new Error('stuck');
    m += next;
  }
}

const g = randomGame(today, 0.8);
let r = await post({ p: key(), m: g.m });
assert.equal(r.status, 200); assert.deepEqual(r.body.you, { s: g.s, g: g.g });
assert.equal(r.headers.get('access-control-allow-origin'), 'capacitor://localhost');
const n0 = r.body.n;
ok(`a finished game counts (${g.m.length} moves, score ${g.s}, stage ${g.g})`);

const p = key();
const h = randomGame(today);
r = await post({ p, m: h.m });
r = await post({ p, m: h.m });
assert.equal(r.body.n, n0 + 1);
r = await post({ p: key(), m: h.m });
assert.equal(r.body.n, n0 + 1);
ok('the same key or the same game counts once');

// playing the day's board again with the same key: only a higher score replaces mine
const q = key();
const games = [randomGame(today), randomGame(today), randomGame(today, 0.9)].sort((x, y) => x.s - y.s);
r = await post({ p: q, m: games[1].m });
assert.deepEqual(r.body.you, { s: games[1].s, g: games[1].g });
const n1 = r.body.n;
r = await post({ p: q, m: games[0].m });
assert.equal(r.body.you.s, games[1].s); assert.equal(r.body.n, n1);
r = await post({ p: q, m: games[2].m });
assert.equal(r.body.you.s, games[2].s); assert.equal(r.body.n, n1);
r = await post({ p: q, m: h.m });
assert.equal(r.body.you.s, games[2].s);
ok(`the same key again: the best game counts (${games.map((x) => x.s).join(' < ')}), still one player`);

r = await post({ p: key(), m: h.m.slice(0, -5) });
assert.equal(r.status, 422); assert.equal(r.body.error, 'not_over');
const i = h.m.length - 3, swap = { U: 'D', D: 'U', L: 'R', R: 'L' };
r = await post({ p: key(), m: h.m.slice(0, i) + swap[h.m[i]] + h.m.slice(i + 1) });
assert.equal(r.status, 422);
r = await post({ p: key(), m: 'X' + h.m });
assert.equal(r.status, 422);
r = await post({ p: 'short', m: h.m });
assert.equal(r.status, 400);
ok('an unfinished, changed or malformed game, or a bad key, is refused');

r = await post({ p: key(), m: g.m }, `${BASE}/v1/daily/evolution2048/2020-01-01`);
assert.equal(r.status, 410);
r = await post({ p: key(), m: g.m }, `${BASE}/v1/daily/evolution2048/2026-13-40`);
assert.equal(r.status, 410);
r = await post({ p: key(), m: g.m }, `${BASE}/v1/daily/nosuchgame/${today}`);
assert.equal(r.status, 404);
ok('an old or impossible date, or an unknown game, is refused');

const res = await fetch(`${url}?s=${g.s}`);
const st = await res.json();
assert.equal(st.n, n0 + 2); assert.ok(st.rank >= 1 && st.top >= 1 && st.top <= 100);
assert.equal(st.bins.reduce((a, b) => a + b, 0), st.n); assert.equal(st.bins.length, st.edges.length);
ok(`GET ?s= says where a score stands (rank ${st.rank} of ${st.n}, top ${st.top}%)`);

if (process.argv.includes('--fill')) {
  for (let k = 0; k < 40; k++) await post({ p: key(), m: randomGame(today, Math.random()).m });
  ok('40 more players for a preview');
}
