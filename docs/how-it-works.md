# How Gluttony works

Gluttony is a **search-based** slither.io bot. There is no neural network and no recorded human play: about 20 times a second it looks at the board, imagines what could happen next, and picks the move that eats most without losing the way out. A decision takes a few milliseconds.

## The files

| File | Job |
| --- | --- |
| `src/brain.js` | All decisions. Knows nothing about the page, so it also runs in the simulator. |
| `src/learn.js` | Picks a play style for each life and learns which ones score. |
| `src/hud.js` | The panel, its buttons and the pop-ups. Shows what it is given, decides nothing. |
| `src/adapter.js` | The only file that touches the game: reads its variables, steers, draws over it. |
| `sim/` | An offline arena with the live game's movement formulas, and a benchmark. |
| `build.js` | Joins `src/` into `extension/bot.js` and `dist/gluttony.user.js`. |

If a game update breaks the bot, the panel lists the missing variables, and the fix belongs in `src/adapter.js`.

## One decision

1. **Index** every visible body, for exact distance checks.
2. **Predict** where each nearby head may go. For every snake it learns which guesses come true and how aggressive that snake is.
3. **Flood** the area: which space do we reach first, and for each spot, what is the latest moment we can still leave it?
4. **Plan a meal**: search about 3 seconds of drivable paths over the actual pellets.
5. **Pick a goal** by payoff per second: escape, dodge, feast, hunt, encircle or roam.
6. **Simulate** about 36 moves, half of them boosting, with 7 follow-ups each. Score each on death risk, space, food and kill chance. Best one wins.

While roaming it reads the minimap for big snakes on their own and for busy areas.

## Hunting

It actively chases between 60 and 120 segments (about 1,000 to 2,600 points). Smaller, leftovers pay better. Bigger, it turns too slowly to chase safely, so it encircles and takes easy kills.

- **Whom:** the snake whose corpse is worth most per second, after rivals, distance and the chance it escapes. Never one under 25 segments.
- **How:** pass close, get ahead, turn sharply across its nose (*cut*). Prey that is half shut in or dawdling gets ringed by our body (*coil*).
- **When to stop:** 14 seconds without progress, then that snake is left alone for 25.
- **Pests:** when big, it sidesteps tiny snakes instead of burning body to flee. When three or more close in, it runs.

## Learning

Each life is played in one of four styles: balanced, greedy, careful or hunter. Styles that score better on *your* servers get picked more often, unless the player pins one in the panel. It needs dozens of games to mean anything. Lives where you took the wheel or switched style halfway don't count. Everything stays in your browser's local storage.

## What you see on screen

By default, only what a player needs: a glowing line for the plan (orange when boosting), a red ring on the prey, a red **!** on snakes that are after us.

`X` turns on **X-ray view**, for the curious and for debugging. Thin lines are the moves it is weighing, red ones being deadly. Green or yellow is the chosen one, pink the planned meal. Other snakes show their most likely move and how they behave: `attacker` (red), `neutral` (orange), `calm` (blue). The bottom line has its mode, risk, style, ping and thinking time.

## The world it sees

`brain.decide(world)` returns `{ ang, boost, mode, risk, debug }`. Units are world pixels, seconds and radians.

```js
{
  t, me, snakes,          // me and each snake: { id, x, y, ang, wang, sp, sc, pts: [[x, y], ...] }, me also has score, len
  foods, preys,           // { x, y, sz }
  map: { cx, cy, R },     // centre and radius of the arena
  minimap: { data, sz },  // or null
  latency,                // seconds from decision to effect
  mamu, spangdv, msl      // the game's turning and spacing constants
}
```

## Working on it

Node 22 or newer, no dependencies.

```sh
node build.js                                  # after editing src/, then reload the extension
npm test                                       # adapter against a stand-in page, and the style picker
node sim/bench.js --live --seeds 24            # lives matched to recordings of real servers
node sim/bench.js --live --start 110           # the same, starting big
node sim/bench.js --scene feast --rivals 12    # one dead snake, twelve hungry rivals
node sim/bench.js --scene hunt --skill 2       # one alert prey: how often do we kill it?
node sim/bench.js --scene pests                # ten tiny snakes against a big us
node sim/bench.js --live --brain old/brain.js  # another version on the same seeds
node test/live.js --ext --secs 60              # the real game in a throwaway headless Chrome
```

Every setting is in `DEFAULTS` at the top of `src/brain.js`; try one with `--opt '{"aggression":2}'`. Read [Decisions](decisions.md) before tuning: it lists what has already failed.
