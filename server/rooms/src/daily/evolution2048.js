// Evolution 2048's Daily Challenge, played again on the server from the moves the app sends.
// It must match the app exactly (evolution-2048: www/daily.js seeded(), hash(); www/game.js spawn(), move()):
//   - a 4x4 board; the generator is mulberry32 seeded with FNV-1a of 'evo2048:' + the date (YYYY-MM-DD)
//   - spawn: a free cell picked as free[floor(rand() * free.length)] (row by row), then level 1, or 2 when rand() >= 0.9
//   - two spawns to start, one after every move that changes the board
//   - a merge makes level + 1 (up to 14) and scores 2^(level + 1); two or more merges in one move add
//     round(gained * 0.25 * (merges - 1))
//   - the game ends when no move is left. No undo, no items in the Daily.
// moves: one letter per move that changed the board, U D L R. Returns { s, g } (score, top stage) or an error string.

const SIZE = 4;
const MAX_LEVEL = 14;
export const MAX_MOVES = 40000;

function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash(str) {
  let h = 2166136261;
  for (const ch of str) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// cell coordinates of each line, listed from the wall the tiles move toward (as lines() in game.js)
function lines(dir) {
  const out = [];
  for (let i = 0; i < SIZE; i++) {
    const line = [];
    for (let j = 0; j < SIZE; j++) {
      if (dir === 'L') line.push([i, j]);
      if (dir === 'R') line.push([i, SIZE - 1 - j]);
      if (dir === 'U') line.push([j, i]);
      if (dir === 'D') line.push([SIZE - 1 - j, i]);
    }
    out.push(line);
  }
  return out;
}

function canMove(b) {
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      const v = b[r][c];
      if (!v) return true;
      if (c + 1 < SIZE && b[r][c + 1] === v && v < MAX_LEVEL) return true;
      if (r + 1 < SIZE && b[r + 1][c] === v && v < MAX_LEVEL) return true;
    }
  }
  return false;
}

export function replay(date, moves) {
  if (typeof moves !== 'string' || !/^[UDLR]*$/.test(moves)) return 'bad_moves';
  if (moves.length > MAX_MOVES) return 'bad_moves';
  const rand = seeded(hash('evo2048:' + date));
  let b = Array.from({ length: SIZE }, () => Array(SIZE).fill(0));
  let score = 0, top = 1;
  const spawn = () => {
    const free = [];
    for (let r = 0; r < SIZE; r++) for (let c = 0; c < SIZE; c++) if (!b[r][c]) free.push([r, c]);
    if (!free.length) return;
    const [r, c] = free[Math.floor(rand() * free.length)];
    b[r][c] = rand() < 0.9 ? 1 : 2;
  };
  spawn();
  spawn();
  for (const dir of moves) {
    const next = Array.from({ length: SIZE }, () => Array(SIZE).fill(0));
    let moved = false, gained = 0, merges = 0;
    for (const line of lines(dir)) {
      const tiles = [];
      for (const [r, c] of line) if (b[r][c]) tiles.push({ v: b[r][c], r, c });
      let k = 0;
      for (let i = 0; i < tiles.length; i++, k++) {
        const [tr, tc] = line[k];
        const t = tiles[i], u = tiles[i + 1];
        if (u && u.v === t.v && t.v < MAX_LEVEL) {
          next[tr][tc] = t.v + 1;
          gained += 2 ** (t.v + 1);
          merges++;
          top = Math.max(top, t.v + 1);
          moved = true;
          i++;
        } else {
          if (t.r !== tr || t.c !== tc) moved = true;
          next[tr][tc] = t.v;
        }
      }
    }
    if (!moved) return 'bad_moves';   // the app never records a move that changed nothing
    b = next;
    score += gained;
    if (merges >= 2) score += Math.round(gained * 0.25 * (merges - 1));
    spawn();
  }
  // top stage counts merges only, as gameMax does in the app (a spawned 2 is not "reached")
  if (canMove(b)) return 'not_over';  // the app sends a Daily only once no move is left
  return { s: score, g: top };
}
