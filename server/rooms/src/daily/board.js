// Daily Challenge standing: where today's score sits among everyone's, with no names and no accounts.
//
//   POST /v1/daily/{game}/{date}   {p, m}   my finished Daily: p a random 16-character key the app makes for that day
//                                           only, m the moves. The server plays the board again from the moves and
//                                           counts the score it gets; a score that does not come out is refused.
//                                           The app can play the day's board again: a later game with the same key
//                                           counts only if it scores higher (my best of the day).
//   GET  /v1/daily/{game}/{date}?s=        where score s stands now (nothing is stored)
// Reply: { n, rank, top, bins, edges, you }
//   n everyone counted for that date, rank 1 + how many scored higher, top = ceil(100 * rank / n) (the "top 12%"),
//   bins how many fall between each pair of edges (the last bin is open-ended), you { s, g } the score counted (POST).
//
// What is kept: per date, my best score, the key and a hash of its moves (so the same game counts once). No name,
// no device ID, no IP address. Each date is its own Durable Object and deletes itself at 00:00 UTC two days after
// the date ends everywhere (the date first starts at UTC+14 and last ends at UTC-12).
//
// Best-score boards (best: true, Starfall's Classic): no moves to play again. The app sends its numbers {p, s, ...}
// after every game and check(body) -> { s, g } | 'error' tests them; p is the app's random key for that day (or that
// month) only, and the board keeps the best score sent under it. With months: true a board also takes a month,
// /v1/daily/{game}/{YYYY-MM}, which deletes itself three days after the month ends (UTC).

import { replay as evolution2048 } from './evolution2048.js';
import { replay as fossildig, toScore as fossilScore } from './fossildig.js';
import { check as starfall } from './starfall.js';

// A new game's Daily is added here: replay(date, moves) -> { s, g } | 'error', and the score edges for the bars
export const DAILY = {
  evolution2048: { replay: evolution2048, edges: [0, 1000, 2000, 3000, 4000, 6000, 8000, 12000, 16000, 24000, 32000] },
  // Fossil Dig ranks a time: s = 1,000,000 - ms, so the edges are times from slow to fast (5:00 or more ... 0:20 or less)
  fossildig: { replay: fossildig, edges: [0, ...[300, 180, 120, 90, 60, 45, 30, 20].map((sec) => fossilScore(sec * 1000))] },
  starfall: { check: starfall, best: true, months: true, edges: [0, 500, 1000, 2000, 3000, 5000, 7500, 10000, 15000, 20000, 30000, 50000] },
};

const DAY = 24 * 60 * 60 * 1000;
const okKey = (p) => typeof p === 'string' && /^[A-Za-z0-9_-]{16}$/.test(p);

// A date's (or month's) first and last moment in UTC: [start, end), or null for an impossible one
function span(date) {
  const month = date.length === 7, d0 = Date.parse(date + (month ? '-01' : '') + 'T00:00:00Z');
  if (Number.isNaN(d0) || new Date(d0).toISOString().slice(0, date.length) !== date) return null;
  const end = new Date(d0);
  if (month) end.setUTCMonth(end.getUTCMonth() + 1); else end.setUTCDate(end.getUTCDate() + 1);
  return [d0, end.getTime()];
}
// When a date's board can be sent: from its start at UTC+14 until a day after its end at UTC-12
// (a game started late in the evening can be finished after midnight). A month: the same around its first and last day.
export function dateOpen(date, now) {
  const sp = span(date);
  return !!sp && now >= sp[0] - 14 * 60 * 60 * 1000 && now < sp[1] + DAY + 12 * 60 * 60 * 1000;
}
const deleteAt = (date) => span(date)[1] + 3 * DAY;

async function sha(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf).slice(0, 12), (x) => x.toString(16).padStart(2, '0')).join('');
}

export class DailyBoard {
  constructor(ctx) {
    this.ctx = ctx;
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS scores (p TEXT PRIMARY KEY, h TEXT UNIQUE, s INTEGER NOT NULL, g INTEGER NOT NULL)');
  }

  stats(game, s) {
    const n = this.sql.exec('SELECT COUNT(*) AS n FROM scores').one().n;
    const above = this.sql.exec('SELECT COUNT(*) AS n FROM scores WHERE s > ?', s).one().n;
    const { edges } = DAILY[game];
    const bins = edges.map(() => 0);
    for (const row of this.sql.exec('SELECT s, COUNT(*) AS c FROM scores GROUP BY s')) {
      let i = edges.length - 1;
      while (i > 0 && row.s < edges[i]) i--;
      bins[i] += row.c;
    }
    const rank = above + 1;
    return { n, rank, top: n ? Math.max(1, Math.ceil((100 * rank) / Math.max(n, rank))) : 0, bins, edges };
  }

  async fetch(req) {
    const { game, date, method, body, s } = await req.json();
    const reply = (status, out) => new Response(JSON.stringify(out), { status });
    // the table exists from the first call, so the clean-up is set from the first call too
    if (!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(deleteAt(date));
    if (method === 'GET') {
      if (!Number.isInteger(s) || s < 0) return reply(400, { error: 'bad_score' });
      return reply(200, this.stats(game, s));
    }
    if (!okKey(body.p)) return reply(400, { error: 'bad_key' });
    if (DAILY[game].best) return this.best(game, body, reply);
    const got = DAILY[game].replay(date, body.m);
    if (typeof got === 'string') return reply(422, { error: got });
    const h = await sha(body.m);
    const mine = this.sql.exec('SELECT s, g FROM scores WHERE p = ?', body.p).toArray()[0];
    if (mine) {
      // the same game sent again counts once; a new game of the day replaces mine only when it scores higher.
      // A game someone else already sent (same moves hash) is not taken over.
      if (got.s > mine.s && !this.sql.exec('SELECT 1 FROM scores WHERE h = ?', h).toArray().length) {
        this.sql.exec('UPDATE scores SET h = ?, s = ?, g = ? WHERE p = ?', h, got.s, got.g, body.p);
        return reply(200, { ...this.stats(game, got.s), you: got });
      }
      return reply(200, { ...this.stats(game, mine.s), you: mine });
    }
    this.sql.exec('INSERT OR IGNORE INTO scores (p, h, s, g) VALUES (?, ?, ?, ?)', body.p, h, got.s, got.g);
    return reply(200, { ...this.stats(game, got.s), you: got });
  }

  // A best-score board: the key's best so far, raised when this game beat it
  best(game, body, reply) {
    const got = DAILY[game].check(body);
    if (typeof got === 'string') return reply(422, { error: got });
    const mine = this.sql.exec('SELECT s, g FROM scores WHERE p = ?', body.p).toArray()[0];
    if (!mine) this.sql.exec('INSERT INTO scores (p, h, s, g) VALUES (?, NULL, ?, ?)', body.p, got.s, got.g);
    else if (got.s > mine.s) this.sql.exec('UPDATE scores SET s = ?, g = ? WHERE p = ?', got.s, got.g, body.p);
    const you = mine && mine.s >= got.s ? mine : got;
    return reply(200, { ...this.stats(game, you.s), you });
  }

  async alarm() {
    await this.ctx.storage.deleteAll();
  }
}
