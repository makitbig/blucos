// Starfall's Classic standing (2026-12-04, user): the ordinary Classic game, ranked by the best score of the day and
// of the month. Classic deals random pieces and has items and one continue, so the server cannot play it again; it
// checks that the numbers the app sends fit together instead (starfall: www/game.js, Engine.points in www/engine.js):
//   s  the score. Every clear scores n * 10 * chain * (1 + floor((level - 1) / 2)) for n stars.
//   t  the stars cleared in the game; the level is 1 + floor(t / 30).
//   v  the level reached.
// So s is at least 10 * t (every star scores at least 10) and at most 10 * t * CHAIN * the last level's factor.
// Returns { s, g } (g = the level) or an error string.
const CHAIN = 12;              // a longer chain than this in a real game has not been seen; it leaves plenty of room
const MAX_SCORE = 99999999;    // the room server's cap for Starfall

export function check(body) {
  const { s, t, v } = body || {};
  if (![s, t, v].every(Number.isInteger) || s < 1 || t < 1 || v < 1 || s > MAX_SCORE) return 'bad_numbers';
  if (v !== 1 + Math.floor(t / 30)) return 'bad_level';
  if (s < 10 * t || s > 10 * t * CHAIN * (1 + Math.floor((v - 1) / 2))) return 'bad_score';
  return { s, g: v };
}
