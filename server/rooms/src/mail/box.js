// Card mailboxes: friends who play the same game send each other cards inside the app (Petal Garden first,
// 2026-12-13). Design: petal-garden/docs/design/card-mail.md.
//
// A mailbox number is 8 characters (no 0, O, 1, I), made at random by the app; with it the app keeps a random
// 32-character key, and only the key opens the box. No name, phone number, contact or device ID: a nickname the
// player picks (at most 10 characters), the friends they accepted, and cards on their way. A card is not a picture
// or free text: it names a card kind, a flower or garden, and a greeting from the game's fixed list, so the other
// phone draws it. A card waits here until its phone fetches it (then it is deleted), at most 30 days. A box no one
// has opened for 400 days deletes itself; the app can delete its box at any time (close). Nothing is logged.
//
//   POST /v1/mail/{game}/{me}/open     {k, n}        make my box, or check my key and set my nickname
//   POST /v1/mail/{game}/{me}/check    {k}           my friends, friend requests and cards waiting for me
//   POST /v1/mail/{game}/{me}/ack      {k, ids}      cards my phone has kept: delete them here
//   POST /v1/mail/{game}/{me}/accept   {k, who}      accept a friend request (both become friends)
//   POST /v1/mail/{game}/{me}/decline  {k, who, block}  turn a request down; block: that number may not ask again
//   POST /v1/mail/{game}/{me}/remove   {k, who}      stop being friends (on both sides)
//   POST /v1/mail/{game}/{me}/close    {k}           delete my box (my friends lose me as a friend)
//   POST /v1/mail/{game}/{to}/request  {from, k, n}  ask to be friends (k is my key, from my number)
//   POST /v1/mail/{game}/{to}/send     {from, k, c}  send a card to a friend

export const MAIL = {
  // t: card kind; f: what is on it; g: the greeting's index; m: birth month; s: season; d: a day; st: card background
  petalgarden: { kinds: ['flower', 'birthday', 'album'], greetings: 200 },
};
const NUM = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/;
const KEY = /^[A-Za-z0-9_-]{32}$/;
const NICK_MAX = 10;
const FRIENDS_MAX = 100, REQ_MAX = 30, CARDS_MAX = 200, BLOCK_MAX = 200;
const CARD_TTL = 30 * 864e5, BOX_TTL = 400 * 864e5;

export const okNum = (x) => typeof x === 'string' && NUM.test(x);
const okKey = (x) => typeof x === 'string' && KEY.test(x);
const nick = (n) => Array.from(String(n ?? '').replace(/[\u0000-\u001f\u007f-\u009f<>]/g, '').trim()).slice(0, NICK_MAX).join('');
const hash = async (k) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(k)))].map((b) => b.toString(16).padStart(2, '0')).join('');

// A card as sent: only these fields, each checked. null when anything is off.
export function cleanCard(game, c) {
  const G = MAIL[game];
  if (!c || typeof c !== 'object' || !G.kinds.includes(c.t)) return null;
  if (typeof c.f !== 'string' || !/^[a-z0-9-]{1,24}$/.test(c.f)) return null;
  if (!Number.isInteger(c.g) || c.g < -1 || c.g >= G.greetings) return null;
  const out = { t: c.t, f: c.f, g: c.g };
  if (c.m != null) { if (!Number.isInteger(c.m) || c.m < 1 || c.m > 12) return null; out.m = c.m; }
  if (c.s != null) { if (!Number.isInteger(c.s) || c.s < 1 || c.s > 99) return null; out.s = c.s; }
  if (c.d != null) { if (typeof c.d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(c.d)) return null; out.d = c.d; }
  if (c.st != null) { if (typeof c.st !== 'string' || !/^[a-z0-9-]{1,24}$/.test(c.st)) return null; out.st = c.st; }
  if (c.re === true) out.re = true;   // a reply to a card I got
  return out;
}

// The worker's part: checks the call, then talks to one box, or two when a call touches a friend's box too.
export async function mail(req, env, url, json) {
  const m = url.pathname.match(/^\/v1\/mail\/([a-z0-9]+)\/([A-Z0-9]{8})\/(open|check|ack|accept|decline|remove|close|request|send)\/?$/);
  if (!m || !MAIL[m[1]] || !okNum(m[2])) return json({ error: 'not_found' }, 404);
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  const [, game, num, action] = m;
  const text = await req.text();
  if (text.length > 4000) return json({ error: 'too_big' }, 413);
  let b;
  try { b = JSON.parse(text); } catch { return json({ error: 'bad_json' }, 400); }
  if (!b || typeof b !== 'object' || !okKey(b.k)) return json({ error: 'bad_key' }, 400);
  const box = (n) => env.MAIL.get(env.MAIL.idFromName(`${game}:${n}`));
  const call = async (n, op, body) => { const r = await box(n).fetch('https://mail/', { method: 'POST', body: JSON.stringify({ op, ...body }) }); return [r.status, await r.json()]; };
  const reply = ([status, out]) => json(out, status);

  if (action === 'request' || action === 'send') {   // from my box to another
    if (!okNum(b.from) || b.from === num) return json({ error: 'bad_from' }, 400);
    const [st, me] = await call(b.from, 'auth', { k: b.k });
    if (st !== 200) return json(me, st);
    if (action === 'request') return reply(await call(num, 'request', { from: b.from, n: me.n }));
    const c = cleanCard(game, b.c);
    if (!c) return json({ error: 'bad_card' }, 400);
    return reply(await call(num, 'card', { from: b.from, n: me.n, c }));
  }
  if (['accept', 'decline', 'remove'].includes(action) && !okNum(b.who)) return json({ error: 'bad_who' }, 400);
  const own = await call(num, action, { k: b.k, n: b.n, ids: b.ids, who: b.who, block: b.block === true });
  if (own[0] !== 200) return reply(own);
  const out = own[1];
  // the other side of a friendship, and my new nickname for my friends
  if (action === 'accept' && out.added) {
    const [st] = await call(b.who, 'friended', { who: num, n: out.n });
    if (st === 404) { await call(num, 'unfriend', { who: b.who }); return json({ error: 'gone' }, 404); }
  }
  if (action === 'remove') await call(b.who, 'unfriend', { who: num });
  if (action === 'close') await Promise.all((out.friends || []).map((f) => call(f, 'unfriend', { who: num })));
  if (action === 'open' && out.renamed) await Promise.all((out.friendNums || []).map((f) => call(f, 'rename', { who: num, n: out.n })));
  delete out.friendNums; delete out.renamed;
  return json(out, 200);
}

export class Mailbox {
  constructor(ctx) { this.ctx = ctx; this.b = undefined; }

  async load() {
    if (this.b === undefined) this.b = (await this.ctx.storage.get('box')) || null;
    if (this.b) {   // cards older than 30 days are gone
      const old = Date.now() - CARD_TTL;
      this.b.cards = this.b.cards.filter((x) => x.at > old);
    }
    return this.b;
  }

  async save(touch) {
    if (touch) this.b.at = Date.now();
    await this.ctx.storage.put('box', this.b);
    await this.ctx.storage.setAlarm(this.b.at + BOX_TTL);
  }

  async alarm() {
    const b = await this.load();
    if (b && Date.now() - b.at < BOX_TTL) return this.ctx.storage.setAlarm(b.at + BOX_TTL);
    this.b = null;
    await this.ctx.storage.deleteAll();
  }

  state() {
    const b = this.b;
    return {
      n: b.n,
      friends: Object.entries(b.friends).map(([num, n]) => ({ num, n })),
      requests: Object.entries(b.req).map(([num, x]) => ({ num, n: x.n, at: x.at })),
      cards: b.cards.map(({ id, from, n, c, at }) => ({ id, from, n, c, at })),
    };
  }

  async fetch(req) {
    const q = await req.json(), op = q.op, now = Date.now();
    const res = (out, status = 200) => new Response(JSON.stringify(out), { status });
    let b = await this.load();

    if (op === 'open') {
      const kh = await hash(q.k);
      if (!b) { b = this.b = { kh, n: nick(q.n), at: now, friends: {}, req: {}, blocked: [], cards: [] }; await this.save(true); return res(this.state()); }
      if (b.kh !== kh) return res({ error: 'wrong_key' }, 403);
      const n = nick(q.n), renamed = n !== b.n;
      b.n = n;
      await this.save(true);
      return res({ ...this.state(), renamed, friendNums: Object.keys(b.friends) });
    }
    if (!b) return res({ error: 'no_box' }, 404);

    // calls from another box (the worker has checked the caller's key)
    if (op === 'request') {
      if (b.blocked.includes(q.from)) return res({ ok: true });   // said no before: it looks sent, nothing arrives
      if (b.friends[q.from] != null) return res({ ok: true, already: true });
      b.req[q.from] = { n: nick(q.n), at: now };
      const all = Object.entries(b.req).sort((x, y) => x[1].at - y[1].at);
      while (all.length > REQ_MAX) delete b.req[all.shift()[0]];
      await this.save(false);
      return res({ ok: true });
    }
    if (op === 'card') {
      if (b.friends[q.from] == null) return res({ error: 'not_friend' }, 403);
      const id = crypto.randomUUID().slice(0, 12);
      b.cards.push({ id, from: q.from, n: nick(q.n), c: q.c, at: now });
      if (b.cards.length > CARDS_MAX) b.cards.splice(0, b.cards.length - CARDS_MAX);
      await this.save(false);
      return res({ ok: true, id });
    }
    if (op === 'friended') { b.friends[q.who] = nick(q.n); delete b.req[q.who]; await this.save(false); return res({ ok: true }); }
    if (op === 'unfriend') { delete b.friends[q.who]; delete b.req[q.who]; await this.save(false); return res({ ok: true }); }
    if (op === 'rename') { if (b.friends[q.who] != null) { b.friends[q.who] = nick(q.n); await this.save(false); } return res({ ok: true }); }

    // calls with my own key
    if (b.kh !== await hash(q.k)) return res({ error: 'wrong_key' }, 403);
    if (op === 'auth') return res({ n: b.n });
    if (op === 'check') { await this.save(true); return res(this.state()); }
    if (op === 'ack') {
      const ids = Array.isArray(q.ids) ? q.ids : [];
      b.cards = b.cards.filter((x) => !ids.includes(x.id));
      await this.save(true);
      return res(this.state());
    }
    if (op === 'accept') {
      if (!b.req[q.who]) return res({ error: 'no_request' }, 404);
      if (Object.keys(b.friends).length >= FRIENDS_MAX) return res({ error: 'too_many' }, 409);
      b.friends[q.who] = b.req[q.who].n;
      delete b.req[q.who];
      await this.save(true);
      return res({ ...this.state(), added: true });
    }
    if (op === 'decline') {
      delete b.req[q.who];
      if (q.block && !b.blocked.includes(q.who)) { b.blocked.push(q.who); if (b.blocked.length > BLOCK_MAX) b.blocked.shift(); }
      await this.save(true);
      return res(this.state());
    }
    if (op === 'remove') { delete b.friends[q.who]; await this.save(true); return res(this.state()); }
    if (op === 'close') {
      const friends = Object.keys(b.friends);
      this.b = null;
      await this.ctx.storage.deleteAll();
      return res({ ok: true, friends });
    }
    return res({ error: 'not_found' }, 404);
  }
}
