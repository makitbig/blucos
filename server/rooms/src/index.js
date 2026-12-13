// Blucos rooms: a tiny shared server for games played side by side (Petal Garden's Play together first).
// Design: petal-garden/docs/design/play-together-room.md. Deployed as a Cloudflare Worker on api.blucos.studio.
//
//   POST /v1/rooms/{game}/{code}/join   {p, n}        add or rename me (a finished or stale round resets first)
//   POST /v1/rooms/{game}/{code}/start  {p}           the host only: startAt = now + 4 s, unless a round is running
//   POST /v1/rooms/{game}/{code}/score  {p, s, done}  my score so far; it only goes up within a round
//   POST /v1/rooms/{game}/{code}/leave  {p, s?}       I left: out of the room, or, mid-round, done with my score so far
//   GET  /v1/rooms/{game}/{code}?p=                   the room, for polling (it also says I am still here)
// Every reply: { now, startAt, you, host, players: [{ n, s, done, left, late }] }  (you = my index, or -1; host = the index
// of the player who may press Start, or -1; left = left mid-round, score kept; late = joined mid-round, not in it)
//
// The host is whoever opened the room (its first player). They stay the host across rounds, even after the room
// resets; if they leave, the next player in line takes over, and while they are out of touch the next one stands in.
// Out of touch: no call for STALE (polling counts). Between rounds such a player is dropped (a phone that closed the
// app never says leave); mid-round they count as done, so the others' results and the next round need not wait.
//
// p is a random 16-character key the app makes for each match: not a device ID. Each room lives in its own
// Durable Object and deletes itself 10 minutes after its last write. Nothing is logged.
//
// The same server also answers /v1/daily/{game}/{date}: where a Daily Challenge score stands that day (src/daily/board.js),
// and /v1/mail/{game}/...: card mailboxes for friends who send each other cards in the app (src/mail/box.js).

import { DAILY, DailyBoard, dateOpen } from './daily/board.js';
import { mail, Mailbox } from './mail/box.js';
export { DailyBoard, Mailbox };

// A new game is added here. round: a round started longer ago than this is over (a phone that slept never says done).
const GAMES = {
  petalgarden: { maxScore: 5000, round: 3 * 60 * 1000 },        // a two-minute race
  starfall: { maxScore: 99999999, round: 30 * 60 * 1000 },      // a two-minute race, or endless (it speeds up without limit; about 6-13 minutes)
  evolution2048: { maxScore: 200000, round: 3 * 60 * 1000 },    // a two-minute race; merges add up fast, so the cap is roomy
  fossildig: { maxScore: 5000, round: 20 * 60 * 1000 },        // three boards in a row (2-6 minutes): bones 0-27, pickaxe broke 100 + bones, done 1000 + (3999 - seconds)
};
const MAX_PLAYERS = 8;
const NAME_MAX = 8;
const START_DELAY = 4000;          // every phone counts 3-2-1 toward the same startAt
const ROOM_TTL = 10 * 60 * 1000;   // a room is deleted 10 minutes after its last write
const STALE = 30 * 1000;           // every client polls at least every 3 s while in a room
// After a round the host may sit on the results screen, out of the room and no longer polling. The next round waits
// for them (nobody else may press Start) until they come back, leave, or have not been heard from for this long.
const HOST_WAIT = 90 * 1000;
const ORIGINS = ['capacitor://localhost', 'https://localhost', 'http://localhost', 'http://localhost:5188', 'http://localhost:5184', 'http://localhost:5180', 'http://localhost:5182', 'http://127.0.0.1:5182'];

const cors = (origin) => (ORIGINS.includes(origin) ? {
  'Access-Control-Allow-Origin': origin,
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
  Vary: 'Origin',
} : { Vary: 'Origin' });

const json = (body, status, origin) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors(origin) },
});

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin') || '';
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin) });
    const url = new URL(req.url);
    if (url.pathname.startsWith('/v1/daily/')) return daily(req, env, url, origin);
    if (url.pathname.startsWith('/v1/mail/')) {
      if (env.RL) {
        const { success } = await env.RL.limit({ key: req.headers.get('CF-Connecting-IP') || '' });
        if (!success) return json({ error: 'slow_down' }, 429, origin);
      }
      return mail(req, env, url, (body, status) => json(body, status, origin));
    }
    const m = url.pathname.match(/^\/v1\/rooms\/([a-z0-9]+)\/(\d{4})(?:\/(join|start|score|leave))?\/?$/);
    if (!m) return json({ error: 'not_found' }, 404, origin);
    const [, game, code, action] = m;
    if (!GAMES[game] || +code < 1000 || +code > 9999) return json({ error: 'not_found' }, 404, origin);
    if ((req.method === 'POST') !== Boolean(action) || !['GET', 'POST'].includes(req.method)) {
      return json({ error: 'method' }, 405, origin);
    }
    if (env.RL) {
      const ip = req.headers.get('CF-Connecting-IP') || '';
      const { success } = await env.RL.limit({ key: ip });
      if (!success) return json({ error: 'slow_down' }, 429, origin);
    }
    let body = {};
    if (action) {
      try { body = await req.json(); } catch { return json({ error: 'bad_json' }, 400, origin); }
      if (!body || typeof body !== 'object') return json({ error: 'bad_json' }, 400, origin);
    } else {
      body = { p: url.searchParams.get('p') || '' };
    }
    const stub = env.ROOMS.get(env.ROOMS.idFromName(`${game}:${code}`));
    const res = await stub.fetch('https://room/', {
      method: 'POST',
      body: JSON.stringify({ action: action || 'get', game, body }),
    });
    const out = await res.json();
    return json(out, res.status, origin);
  },
};

// /v1/daily/{game}/{date}: POST my finished Daily, GET ?s= where a score stands (src/daily/board.js).
// A game with months: true also has /v1/daily/{game}/{YYYY-MM}.
async function daily(req, env, url, origin) {
  const m = url.pathname.match(/^\/v1\/daily\/([a-z0-9]+)\/(\d{4}-\d{2}(?:-\d{2})?)\/?$/);
  if (!m || !DAILY[m[1]] || (m[2].length === 7 && !DAILY[m[1]].months)) return json({ error: 'not_found' }, 404, origin);
  const [, game, date] = m;
  if (!['GET', 'POST'].includes(req.method)) return json({ error: 'method' }, 405, origin);
  if (!dateOpen(date, Date.now())) return json({ error: 'closed' }, 410, origin);
  if (env.RL) {
    const { success } = await env.RL.limit({ key: req.headers.get('CF-Connecting-IP') || '' });
    if (!success) return json({ error: 'slow_down' }, 429, origin);
  }
  let body = {};
  if (req.method === 'POST') {
    const text = await req.text();
    if (text.length > 60000) return json({ error: 'too_big' }, 413, origin);
    try { body = JSON.parse(text); } catch { return json({ error: 'bad_json' }, 400, origin); }
    if (!body || typeof body !== 'object') return json({ error: 'bad_json' }, 400, origin);
  }
  const s = Number(url.searchParams.get('s'));
  const stub = env.DAILY.get(env.DAILY.idFromName(`${game}:${date}`));
  const res = await stub.fetch('https://daily/', { method: 'POST', body: JSON.stringify({ game, date, method: req.method, body, s }) });
  return json(await res.json(), res.status, origin);
}

const cleanName = (n) => Array.from(String(n ?? '').replace(/[\u0000-\u001f\u007f-\u009f<>]/g, '').trim()).slice(0, NAME_MAX).join('');
const okKey = (p) => typeof p === 'string' && /^[A-Za-z0-9_-]{16}$/.test(p);

export class Room {
  constructor(ctx) {
    this.ctx = ctx;
    this.room = null;   // { startAt, hostP, players: [{ p, n, s, done, left, late, t, j }] }  t: last call, j: last join
  }

  async load(now) {
    if (!this.room) {
      this.room = (await this.ctx.storage.get('room')) || { startAt: null, players: [] };
      // after a restart nobody has been heard from yet: give everyone a fresh STALE window
      for (const x of this.room.players) x.t = now;
      if (this.room.hostP === undefined) this.room.hostP = this.room.players[0] ? this.room.players[0].p : null;
    }
    return this.room;
  }

  async save() {
    await this.ctx.storage.put('room', this.room);
    await this.ctx.storage.setAlarm(Date.now() + ROOM_TTL);
  }

  async alarm() {
    this.room = null;
    await this.ctx.storage.deleteAll();
  }

  away(x, now) { return x.left || now - x.t > STALE; }

  // after a round, who is back in the waiting room for the next one: joined during it, or came back (join) since it began.
  // Whoever is still on the results screen plays the next round only once they press Again.
  waiting(x, now) { return !this.away(x, now) && (x.late || x.j > this.room.startAt); }

  host(now) {
    const r = this.room;
    const h = r.players.findIndex((x) => x.p === r.hostP && !this.away(x, now));
    if (h >= 0) return h;
    // 2026-12-12 (user): after a round a friend who pressed Again first became the host and could start alone. The
    // host still on the results screen is not in the room, but still the host for a while: nobody may start yet
    if (r.hostP && !r.players.some((x) => x.p === r.hostP) && now - (r.hostT || 0) < HOST_WAIT) return -1;
    return r.players.findIndex((x) => !this.away(x, now));
  }

  view(p, now) {
    const r = this.room;
    const running = this.running(now);
    return {
      now,
      startAt: r.startAt,
      you: r.players.findIndex((x) => x.p === p),
      host: this.host(now),
      players: r.players.map((x) => ({ n: x.n, s: x.s, done: x.done || (running && this.away(x, now)), left: !!x.left, late: !!x.late })),
    };
  }

  // the round is over: long ago, or everyone still here has finished (players who left or went quiet count as done)
  over(now, game) {
    const r = this.room;
    if (r.startAt == null) return false;
    return now - r.startAt > GAMES[game].round || r.players.every((x) => x.done || this.away(x, now));
  }

  running(now) { return this.room.startAt != null && !this.overNow; }

  // between rounds, drop whoever left or went quiet; true when something changed
  tidy(now) {
    const r = this.room;
    if (r.startAt != null && !this.overNow) return false;
    const keep = r.players.filter((x) => !this.away(x, now));
    if (keep.length === r.players.length) return false;
    r.players = keep;
    return true;
  }

  async fetch(req) {
    const { action, game, body } = await req.json();
    const now = Date.now();
    const r = await this.load(now);
    const p = body.p;
    this.overNow = this.over(now, game);
    const me0 = okKey(p) && r.players.find((x) => x.p === p);
    if (me0 && !me0.left) me0.t = now;
    if (okKey(p) && p === r.hostP) r.hostT = now;   // the host was heard from, in the room or on the results screen
    const reply = (status = 200, extra = {}) => new Response(JSON.stringify({ ...this.view(p, now), ...extra }), { status });
    if (action === 'get') {
      if (this.tidy(now)) await this.save();
      return reply();
    }
    if (!okKey(p)) return reply(400, { error: 'bad_key' });

    if (action === 'join') {
      if (this.overNow) {
        // a new round: the results screens rejoin one by one; those already waiting (joined mid-round) stay. hostP is kept
        r.players = r.players.filter((x) => this.waiting(x, now));
        r.startAt = null;
        for (const x of r.players) { x.late = false; x.done = false; x.s = 0; }
        this.overNow = false;
      }
      this.tidy(now);
      if (!r.hostP) r.hostP = p;   // a fresh room: whoever opened it
      const me = r.players.find((x) => x.p === p);
      if (me) { me.n = cleanName(body.n); me.left = false; me.t = now; me.j = now; }
      else if (r.players.length >= MAX_PLAYERS) return reply(409, { error: 'full' });
      else {
        // joining while a round runs: I watch from the waiting room and play the next one, so nobody waits for me
        const late = r.startAt != null;
        const x = { p, n: cleanName(body.n), s: 0, done: late, late, left: false, t: now, j: now };
        if (p === r.hostP) r.players.unshift(x); else r.players.push(x);
      }
      await this.save();
      return reply();
    }

    const me = r.players.find((x) => x.p === p);
    if (!me && action === 'leave' && p === r.hostP) {   // the host leaves from the results screen: the next in line takes over
      const next = r.players.find((x) => !this.away(x, now));
      r.hostP = next ? next.p : null;
      await this.save();
      return reply();
    }
    if (!me) return reply(404, { error: 'not_in_room' });

    if (action === 'leave') {
      if (this.running(now) && !me.late) {
        // my score stays in this round's results; s, if sent, is my score at the moment I left
        const s = body.s;
        if (Number.isInteger(s) && s >= 0 && s <= GAMES[game].maxScore) me.s = Math.max(me.s, s);
        me.left = true;
        me.done = true;
      }
      else r.players = r.players.filter((x) => x !== me);
      if (r.hostP === p) {
        const next = r.players.find((x) => !this.away(x, now));
        r.hostP = next ? next.p : null;
      }
      await this.save();
      return reply();
    }

    if (action === 'start') {
      if (r.startAt != null && !this.overNow) return reply();   // already running: everyone joins that one
      if (r.players.indexOf(me) !== this.host(now)) return reply(403, { error: 'not_host' });
      r.players = r.players.filter((x) => (r.startAt == null ? !this.away(x, now) : this.waiting(x, now)));
      if (r.players.indexOf(me) < 0) r.players.unshift(me);   // the host pressing Start is in, of course
      r.startAt = now + START_DELAY;
      this.overNow = false;
      for (const x of r.players) { x.s = 0; x.done = false; x.late = false; }
      await this.save();
      return reply();
    }

    if (action === 'score') {
      const s = body.s;
      if (!Number.isInteger(s) || s < 0 || s > GAMES[game].maxScore) return reply(400, { error: 'bad_score' });
      me.s = Math.max(me.s, s);
      if (body.done === true) me.done = true;
      await this.save();
      return reply();
    }
    return reply(404, { error: 'not_found' });
  }
}
