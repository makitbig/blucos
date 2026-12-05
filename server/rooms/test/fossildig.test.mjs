// No server needed: node test/fossildig.test.mjs
// Checks that the server builds the same Daily board as the app (fossil-dig www/board.js, if that repo sits next
// to blucos) and that replay() counts a finished run and refuses the rest.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import Board from '../src/daily/fossildig-board.js';
import { replay, boardFor } from '../src/daily/fossildig.js';

let n = 0;
const ok = (name) => console.log(`ok ${++n} ${name}`);
const dates = ['2026-12-05', '2026-12-25', '2027-01-01', '2027-03-14'];

const appBoard = new URL('../../../../fossil-dig/www/board.js', import.meta.url).pathname;
if (existsSync(appBoard)) {
  const App = createRequire(import.meta.url)(appBoard);
  for (const d of dates) {
    const a = App.generate({ cols: 8, rows: 12, bones: 9, rocks: 22, hard: 3, gems: 0, first: 44 }, App.seeded('fossil-dig ' + d));
    const b = boardFor(d);
    assert.deepEqual([...b.rock], [...a.rock]); assert.deepEqual([...b.bone], [...a.bone]);
  }
  ok('the same boards as the app');
} else console.log('skip: fossil-dig/www/board.js not found next to blucos');

// A run as the app sends it: the middle first, then every safe cell holding a bone that is still closed, 600 ms apart
function run(date, gap = 600) {
  const b = boardFor(date), open = Board.cascade(b, 44), digs = [[44, 0]];
  let t = 0;
  for (let i = 0; i < 96; i++) if (b.bone[i] && !open[i]) { t += gap; digs.push([i, t]); }
  return { b, digs, t };
}
const enc = (scans, digs) => `${scans};${digs.map(([i, t]) => `${i}@${t}`).join(',')}`;

for (const d of dates) {
  const { digs, t } = run(d);
  assert.deepEqual(replay(d, enc(0, digs)), { s: 1000000 - t, g: t });
  assert.deepEqual(replay(d, enc(2, digs)), { s: 1000000 - t - 20000, g: t + 20000 });
}
ok('a finished run counts, each magnifier adds 10 s');

{
  const d = dates[0], { b, digs } = run(d);
  assert.equal(replay(d, enc(0, digs.slice(0, -1))), 'not_over');
  const rock = b.rock.findIndex((r) => r);
  assert.equal(replay(d, enc(0, [...digs.slice(0, 2), [rock, 99999], ...digs.slice(2).map(([i, t]) => [i, t + 99999])])), 'rock');
  assert.equal(replay(d, enc(0, run(d, 50).digs)), 'too_fast');
  assert.equal(replay(d, enc(0, run(d, 200000).digs)), 'too_slow');
  assert.equal(replay(d, enc(0, digs.slice(1))), 'bad_moves');
  assert.equal(replay(d, enc(0, [digs[0], ...digs.slice(1).reverse()])), 'bad_moves');
  assert.equal(replay(d, 'hello'), 'bad_moves');
  assert.equal(replay(d, enc(0, digs) + ',96@1'), 'bad_moves');
}
ok('refused: unfinished, a rock, too fast, too slow, not from the middle, time going back, junk');
