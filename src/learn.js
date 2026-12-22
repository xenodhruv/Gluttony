/*
 * Learns between games: every life is played in one of a few styles, and the
 * styles that score better on the user's own servers get picked more often
 * (Thompson sampling). Scores vary wildly from life to life, so this takes
 * dozens of games to mean anything. Pure logic, no DOM; the adapter stores it.
 */
const SlitherLearn = (function () {
  'use strict';
  // Small variations around the tuned defaults, so exploring never plays badly.
  const STYLES = {
    balanced: {},
    greedy: { fear: 2, greed: 1.3, threat: 26 },
    careful: { fear: 5, threat: 36, trap: 50 },
    hunter: { hunger: 1.5, shy: 0.2, aggression: 1.4 },
  };
  const FADE = 0.985;      // old games slowly count for less; servers change
  const PRIOR_N = 2;       // start as if every style had two average games
  const NOISE = 0.9;       // typical spread of log-score between lives

  function create(saved) {
    const names = Object.keys(STYLES), stat = {};
    for (const k of names) {
      const o = saved && saved[k];
      stat[k] = o && isFinite(o.n) && isFinite(o.sum) && o.n >= 0 ? { n: +o.n, sum: +o.sum, games: +o.games || 0 } : { n: 0, sum: 0, games: 0 };
    }
    const value = (score) => Math.log(Math.max(0, score) + 100);
    const overall = () => { let n = 0, s = 0; for (const k of names) { n += stat[k].n; s += stat[k].sum; } return n ? s / n : value(1500); };
    const mean = (k, all) => (stat[k].sum + PRIOR_N * all) / (stat[k].n + PRIOR_N);
    return {
      stat,
      // Draw a plausible value for each style and play the best draw.
      pick(rand = Math.random) {
        const all = overall(); let best = null, bv = -Infinity;
        for (const k of names) {
          const g = Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
          const v = mean(k, all) + g * NOISE / Math.sqrt(stat[k].n + PRIOR_N);
          if (v > bv) { bv = v; best = k; }
        }
        return best;
      },
      record(k, score) {
        if (!stat[k]) return;
        for (const q of names) { stat[q].n *= FADE; stat[q].sum *= FADE; }
        stat[k].n++; stat[k].sum += value(score); stat[k].games++;
      },
      // Best so far, once there is enough to say anything.
      favourite() {
        const all = overall(); let best = null, total = 0;
        for (const k of names) { total += stat[k].games; if (!best || mean(k, all) > mean(best, all)) best = k; }
        return total >= 12 ? best : null;
      },
      typical(k) { return Math.round(Math.exp(mean(k, overall())) - 100); },
      games: () => names.reduce((s, k) => s + stat[k].games, 0),
      save: () => stat,
    };
  }
  return { create, STYLES };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = SlitherLearn;
