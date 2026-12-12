// Runs against a local server: npx wrangler@4 dev --local --port 8799, then node test/rooms.test.mjs [base] [game]
import assert from 'node:assert/strict';

const BASE = process.argv[2] || 'http://127.0.0.1:8799';
const code = String(1000 + Math.floor(Math.random() * 9000));
const game = process.argv[3] || "petalgarden";
const room = `${BASE}/v1/rooms/${game}/${code}`;
const key = () => Array.from({ length: 16 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(Math.random() * 36)]).join('');
const post = async (action, body, origin = 'capacitor://localhost') => {
  const r = await fetch(`${room}/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json(), headers: r.headers };
};
const get = async (p) => { const r = await fetch(`${room}?p=${p}`); return { status: r.status, body: await r.json() }; };
let n = 0;
const ok = (name) => console.log(`ok ${++n} ${name}`);

const a = key(), b = key();
let r = await post('join', { p: a, n: '영희' });
assert.equal(r.status, 200); assert.equal(r.body.you, 0); assert.equal(r.body.startAt, null);
assert.equal(r.headers.get('access-control-allow-origin'), 'capacitor://localhost');
ok('join, CORS for the app');

r = await post('join', { p: b, n: '  <b>엄마</b>\u0007가나다라마바사 ' });
assert.equal(r.body.you, 1); assert.equal(r.body.players[1].n, 'b엄마/b가나다');
assert.ok(!('p' in r.body.players[0]));
ok('second join, name cleaned and cut to 8, keys never returned');

r = await post('join', { p: a, n: 'Younghee' });
assert.equal(r.body.players.length, 2); assert.equal(r.body.players[0].n, 'Younghee');
ok('join again renames');

r = await post('score', { p: key(), s: 10 });
assert.equal(r.status, 404);
r = await post('join', { p: 'short' });
assert.equal(r.status, 400);
ok('unknown player and bad key refused');

r = await post('start', { p: a });
const startAt = r.body.startAt;
assert.ok(startAt - r.body.now >= 3900 && startAt - r.body.now <= 4100);
r = await post('start', { p: b });
assert.equal(r.body.startAt, startAt);
ok('start sets startAt = now + 4 s once');

r = await post('score', { p: a, s: 300 });
r = await post('score', { p: a, s: 200 });
assert.equal(r.body.players[0].s, 300);
r = await post('score', { p: b, s: { starfall: 100000000, evolution2048: 200001, fossildig: 5001 }[game] ?? 5001 });
assert.equal(r.status, 400);
r = await post('score', { p: b, s: 12.5 });
assert.equal(r.status, 400);
ok('score only goes up, 0..5000 integers');

r = await post('score', { p: a, s: 1240, done: true });
r = await get(b);
assert.equal(r.body.you, 1); assert.deepEqual(r.body.players.map((x) => [x.s, x.done]), [[1240, true], [0, false]]);
r = await get('');
assert.equal(r.body.you, -1);
ok('polling');

const late = key(); // joins mid-round, as does 'again'
r = await post('join', { p: late, n: 'late' });
assert.equal(r.body.players.length, 3); assert.equal(r.body.players[2].late, true); assert.equal(r.body.players[2].done, true);
ok('join during a running round: in the waiting room, not in that round');

r = await post('join', { p: key(), n: 'again' });
assert.equal(r.body.players.length, 4); assert.equal(r.body.startAt, startAt);
ok('round not reset while someone is still playing');

await post('score', { p: b, s: 980, done: true });
r = await post('join', { p: a, n: 'A' });
assert.equal(r.body.startAt, null); assert.deepEqual(r.body.players.map((x) => x.n), ['A', 'late', 'again']);
assert.equal(r.body.host, 0); assert.equal(r.body.you, 0);
ok('round over: the host rejoins first in line, the waiting player stays, the rest rejoin themselves');

r = await post('start', { p: late });
assert.equal(r.status, 403); assert.equal(r.body.error, 'not_host');
ok('only the host starts');

r = await post('leave', { p: a });
assert.deepEqual(r.body.players.map((x) => x.n), ['late', 'again']); assert.equal(r.body.host, 0);
r = await post('start', { p: late });
assert.equal(r.status, 200); assert.ok(r.body.startAt > r.body.now);
ok('the host leaves the waiting room: the next player takes over');

r = await post('join', { p: a, n: 'A' });
r = await post('leave', { p: late, s: 42 });
assert.equal(r.body.players[0].left, true); assert.equal(r.body.players[0].done, true); assert.equal(r.body.players[0].s, 42); assert.equal(r.body.host, 1);
ok('leaving mid-round keeps my score and counts as done');

r = await post('leave', { p: key() });
assert.equal(r.status, 404);
r = await post('join', { p: key(), n: 'B' });
assert.notEqual(r.body.startAt, null);
ok('a round is not over while someone still plays');

// fill the room
const fill = [];
for (let i = (await get('')).body.players.length; i < 8; i++) fill.push((await post('join', { p: key(), n: `p${i}` })).status);
r = await post('join', { p: key(), n: 'ninth' });
assert.equal(r.status, 409); assert.equal(r.body.error, 'full');
ok('at most 8 players');

r = await fetch(`${BASE}/v1/rooms/unknown/${code}`);
assert.equal(r.status, 404);
r = await fetch(`${BASE}/v1/rooms/petalgarden/0999`);
assert.equal(r.status, 404);
r = await fetch(`${room}/join`);
assert.equal(r.status, 405);
r = await fetch(`${room}/join`, { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } });
assert.equal(r.headers.get('access-control-allow-origin'), null);
ok('unknown game, bad code, wrong method, foreign origin');

// a finished round resets on the next join
const code2room = `${BASE}/v1/rooms/petalgarden/${code === '9999' ? '1000' : String(+code + 1)}`;
const j = (action, body) => fetch(`${code2room}/${action}`, { method: 'POST', body: JSON.stringify(body) }).then((x) => x.json());
const x = key(), y = key();
await j('join', { p: x }); await j('join', { p: y }); await j('start', { p: x });
await j('score', { p: x, s: 5, done: true }); await j('score', { p: y, s: 7, done: true });
const z = key();
const after = await j('join', { p: z, n: 'next' });
assert.equal(after.startAt, null); assert.equal(after.players.length, 1); assert.equal(after.you, 0);
ok('a finished round resets on the next join');

// out of touch: dropped between rounds (STALE is 30 s; only run with --slow)
if (process.argv.includes('--slow')) {
  const r3 = `${BASE}/v1/rooms/${game}/${code === '9998' ? '1001' : String(+code - 1)}`;
  const k = (action, body) => fetch(`${r3}/${action}`, { method: 'POST', body: JSON.stringify(body) }).then((x) => x.json());
  const h = key(), q = key();
  await k('join', { p: h }); await k('join', { p: q });
  for (let i = 0; i < 7; i++) { await new Promise((res) => setTimeout(res, 5000)); await fetch(`${r3}?p=${h}`); }
  const left = await fetch(`${r3}?p=${h}`).then((x) => x.json());
  assert.equal(left.players.length, 1); assert.equal(left.you, 0);
  ok('a player who went quiet is dropped from the waiting room');
}

// Again while another still plays: I am back in line; whoever stays on the results screen is not in the next round
{
  const r4 = `${BASE}/v1/rooms/${game}/${code === '9997' ? '1002' : String(+code - 2)}`;
  const k = (action, body) => fetch(`${r4}/${action}`, { method: 'POST', body: JSON.stringify(body) }).then((x) => x.json());
  const h = key(), q = key(), w = key();
  await k('join', { p: h, n: 'H' }); await k('join', { p: q, n: 'Q' }); await k('join', { p: w, n: 'W' }); await k('start', { p: h });
  await k('score', { p: h, s: 5, done: true });
  let v = await k('join', { p: h, n: 'H' });
  assert.deepEqual(v.players.map((x) => x.n), ['H', 'Q', 'W']); assert.notEqual(v.startAt, null);
  await k('score', { p: q, s: 6, done: true }); await k('score', { p: w, s: 7, done: true });
  v = await k('start', { p: h });
  assert.deepEqual(v.players.map((x) => x.n), ['H']);
  ok('Again keeps me once; the next round is whoever came back');
  v = await k('join', { p: q, n: 'Q' });
  assert.equal(v.players[1].late, true);
}

{ // 2026-12-12 (user): after a round, a friend who presses Again first must not become the host and start alone
  const r5 = `${BASE}/v1/rooms/${game}/${String(1000 + ((+code + 2) % 9000))}`;
  const k = (action, body) => fetch(`${r5}/${action}`, { method: 'POST', body: JSON.stringify(body) }).then((x) => x.json().then((j) => ({ status: x.status, ...j })));
  const h = key(), f = key();
  await k('join', { p: h, n: 'H' }); await k('join', { p: f, n: 'F' }); await k('start', { p: h });
  await k('score', { p: h, s: 5, done: true }); await k('score', { p: f, s: 6, done: true });
  let v = await k('join', { p: f, n: 'F' });   // the friend presses Again first; the host is still on the results screen
  assert.deepEqual(v.players.map((x) => x.n), ['F']); assert.equal(v.host, -1);
  v = await k('start', { p: f });
  assert.equal(v.status, 403); assert.equal(v.startAt, null);
  v = await k('join', { p: h, n: 'H' });   // the host presses Again: first in line, and the host again
  assert.deepEqual(v.players.map((x) => x.n), ['H', 'F']); assert.equal(v.host, 0);
  ok('after a round only the host may start the next one, even if a friend came back first');
  await k('start', { p: h });
  await k('score', { p: h, s: 5, done: true }); await k('score', { p: f, s: 6, done: true });
  v = await k('join', { p: f, n: 'F' }); assert.equal(v.host, -1);
  v = await k('leave', { p: h });   // the host leaves from the results screen: the friend takes over
  assert.equal(v.status, 200);
  v = await k('start', { p: f });
  assert.notEqual(v.startAt, null);
  ok('the host leaving from the results screen hands over the room');
}

console.log(`all ${n} passed`);
