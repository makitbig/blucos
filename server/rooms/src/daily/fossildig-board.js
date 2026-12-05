// A copy of fossil-dig www/board.js (2026-12-05). The Daily board must come out exactly as in the app, so keep it the
// same as that file: copy it again whenever board.js changes. Only the last line differs (an ES module export).
// Board generation + logic solver. Pure functions, no DOM, so Node can test it.
// A board is generated after the first tap: the first cell and its neighbors are
// always safe, and we only accept boards where every bone can be reached by logic.
const Board = (() => {
  const nbCache = {};
  function neighbors(cols, rows) {
    const key = cols + 'x' + rows;
    if (nbCache[key]) return nbCache[key];
    const list = [];
    for (let i = 0; i < cols * rows; i++) {
      const x = i % cols, y = (i / cols) | 0, out = [];
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = x + dx, ny = y + dy;
        if (nx >= 0 && ny >= 0 && nx < cols && ny < rows) out.push(ny * cols + nx);
      }
      list.push(out);
    }
    return (nbCache[key] = list);
  }

  function shuffle(a, rng) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // Rocks only; bones are chosen later from the cells logic can reach.
  function place({ cols, rows, rocks, first }, rng) {
    const N = cols * rows, nb = neighbors(cols, rows);
    const bone = new Uint8Array(N), rock = new Uint8Array(N), num = new Int8Array(N);
    const safe = new Set([first, ...nb[first]]);
    const cand = [];
    for (let i = 0; i < N; i++) if (!safe.has(i)) cand.push(i);
    shuffle(cand, rng).slice(0, rocks).forEach(i => (rock[i] = 1));
    for (let i = 0; i < N; i++) num[i] = nb[i].reduce((s, n) => s + rock[n], 0);
    return { cols, rows, rock, bone, num, first, rocks };
  }

  // Plays the board from the first tap using only deductions a person can make:
  // single-cell rules and the subset rule. Returns which cells it could open.
  // simple: single-cell rules only (to tell which bones need the subset rule).
  function solve(b, start, simple = false) {
    const { cols, rows, rock, num } = b, N = cols * rows, nb = neighbors(cols, rows);
    const open = new Uint8Array(N), mine = new Uint8Array(N);
    const reveal = s => {
      if (open[s]) return;
      if (rock[s]) throw new Error('solver opened a rock at ' + s);
      const q = [s]; open[s] = 1;
      while (q.length) {
        const p = q.pop();
        if (num[p] === 0) for (const n of nb[p]) if (!open[n]) { open[n] = 1; q.push(n); }
      }
    };
    reveal(start == null ? b.first : start);
    let progress = true;
    while (progress) {
      progress = false;
      const cons = [];
      for (let i = 0; i < N; i++) {
        if (!open[i] || num[i] === 0) continue;
        const unk = nb[i].filter(n => !open[n] && !mine[n]);
        if (!unk.length) continue;
        const r = num[i] - nb[i].filter(n => mine[n]).length;
        if (r === 0) { unk.forEach(reveal); progress = true; }
        else if (r === unk.length) { unk.forEach(n => (mine[n] = 1)); progress = true; }
        else cons.push({ set: unk, r });
      }
      if (progress || simple) continue;
      // Subset rule: if A's unknowns sit inside B's, the leftover cells of B hold B.r - A.r rocks.
      for (const a of cons) for (const c of cons) {
        if (a === c || a.set.length >= c.set.length) continue;
        if (!a.set.every(x => c.set.includes(x))) continue;
        // Both constraints are a snapshot from this pass, so compare them as-is.
        const diff = c.set.filter(x => !a.set.includes(x));
        const todo = diff.filter(x => !open[x] && !mine[x]);
        if (!todo.length) continue;
        const dr = c.r - a.r;
        if (dr === 0) { todo.forEach(reveal); progress = true; }
        else if (dr === diff.length) { todo.forEach(n => (mine[n] = 1)); progress = true; }
      }
    }
    return open;
  }

  // Cells the first tap opens on its own (the cascade).
  function cascade(b, s) {
    const N = b.cols * b.rows, nb = neighbors(b.cols, b.rows), open = new Uint8Array(N);
    const q = [s]; open[s] = 1;
    while (q.length) {
      const p = q.pop();
      if (b.num[p] === 0) for (const n of nb[p]) if (!open[n]) { open[n] = 1; q.push(n); }
    }
    return open;
  }

  // Bones are scattered (fossils break apart), never in the first tap's cascade,
  // and only on cells a player can prove safe — so every bone needs deduction
  // and none needs a guess.
  function generate(opts, rng = Math.random) {
    const N = opts.cols * opts.rows;
    let rocks = opts.rocks;
    for (let attempt = 1; attempt <= 500; attempt++) {
      if (attempt % 100 === 0 && rocks > 6) rocks--;
      const b = place({ ...opts, rocks }, rng);
      const open = solve(b), first = cascade(b, b.first);
      let cand = [];
      let opened = 0;
      for (let i = 0; i < N; i++) { if (first[i]) opened++; else if (open[i]) cand.push(i); }
      // A first tap that clears half the board leaves little to deduce.
      if (opened > N * 0.4 && attempt < 200) continue;
      // Ask for some room so the bones can spread out instead of clumping.
      if (cand.length < opts.bones * 3) continue;
      shuffle(cand, rng);
      // opts.hard: at least this many bones only the subset rule reaches (the daily dig), so
      // the board can't be cleared with the easy rule alone. Bones needing it go first.
      if (opts.hard && attempt < 400) {
        const easy = solve(b, null, true);
        const tough = cand.filter(i => !easy[i]);
        if (tough.length < opts.hard) continue;
        cand = [...tough.slice(0, opts.hard), ...cand.filter(i => !tough.slice(0, opts.hard).includes(i))];
      }
      cand.slice(0, opts.bones).forEach(i => (b.bone[i] = 1));
      // Gems hide on other provable cells: a reward for clearing more than the bones.
      b.gem = new Uint8Array(N);
      cand.slice(opts.bones, opts.bones + (opts.gems || 0)).forEach(i => (b.gem[i] = 1));
      b.attempts = attempt;
      return b;
    }
    throw new Error('could not build a solvable board');
  }

  // Small seeded generator, so a date string always makes the same daily board.
  function seeded(text) {
    let h = 1779033703 ^ text.length;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 3432918353), h = (h << 13) | (h >>> 19);
    return () => {
      h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909);
      return ((h ^= h >>> 16) >>> 0) / 4294967296;
    };
  }

  return { generate, solve, cascade, neighbors, seeded };
})();

export default Board;
