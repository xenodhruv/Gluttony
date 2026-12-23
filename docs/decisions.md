# Decisions

Why Gluttony is the way it is, and what was tried and dropped.

| Decision | Why |
| --- | --- |
| **Search, not a neural net** | Slither.io's rules are simple enough to simulate, so search plays well at once, runs on any CPU, and every move can be explained. A trained net would need a GPU, a lot of games and a model download. |
| **One pure brain, one adapter** | The same code plays the live game and the simulator. A game update can only break one file. |
| **No dependencies** | Clone it in five years and it still builds. |
| **Built files are committed** | The userscript installs straight from GitHub. CI checks they match `src/`. |
| **Reads the page, never the network** | It steers through the same variables a mouse sets. No game code is copied here. |
| **The panel speaks to players** | The first one was a debug readout. Players want to know what it is doing, how to take over and how to hide it. Everything else lives behind X-ray view. |
| **Learning is small** | Four styles and a running score each. A life is one noisy number, so anything finer would learn noise. |
| **MIT** | Anyone can use, fork and learn from it. |

## What testing taught

- **Survival beats everything.** Judge a change by lives kept and by *kept avg* (a dead snake counts as 0). Average gain hides deaths.
- **Chasing pays only from 60 to 120 segments.** Bigger, every chasing style lost 1 to 7 of 40 lives, against 0 to 1 without.
- **Never ignore the prey's head.** Doing so to press the attack halved the kills.
- **Calm around tiny snakes is good, until there are three.** Hence the swarm rule.
- **Hunting did not raise the average score.** Over 180 unseen simulated lives, v1.4 matched v1.3 on survival (176 vs 177) and points. It gets more kills at mid-size (2.5 vs 1.4 per life).

## Tried and dropped

- Sprinting to far-off deaths seen on the minimap: about 290 points worse.
- Roaming towards busier areas, or refusing to travel while food is thin: no better, or worse.
- A higher price on danger: survives brawls, but eats less.

## Testing traps

- Single lives vary by thousands of points. Fewer than 40 seeds per version proves nothing.
- Use `--live`. `--big` has far too many deaths and flatters pure eating.
- Compare from a frozen copy of `src/` and `sim/`: workers load the files as they run.
- Check tiny and huge snakes separately. A false-danger bug once hid at 170+ segments.
- A laptop on battery slows the bot several-fold.

## Known weak spots

- Above roughly 3,000 points it can roam safely for minutes without growing.
- Alert snakes are very hard to kill one on one.
- It can still die in a close call. Nothing here is unbeatable.
