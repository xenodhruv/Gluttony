<p align="center"><img src="docs/assets/banner.png" alt="Gluttony, the slither.io bot that eats everything" width="820"></p>

<p align="center">
  <a href="https://github.com/xenodhruv/Gluttony/releases/latest"><img src="https://img.shields.io/github/v/release/xenodhruv/Gluttony?color=ff5a2a&label=release" alt="Latest release"></a>
  <a href="https://github.com/xenodhruv/Gluttony/actions/workflows/ci.yml"><img src="https://github.com/xenodhruv/Gluttony/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
  <img src="https://img.shields.io/badge/dependencies-0-ffd166" alt="Zero dependencies">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-e5162f" alt="MIT license"></a>
</p>

**Gluttony is a free, open-source slither.io bot that plays the whole game by itself.** It eats, hunts, cuts off and encircles other snakes, escapes traps, reads the minimap and respawns. Install it, press Play, take your hand off the mouse.

<p align="center"><img src="docs/assets/gameplay.webp" alt="Slither.io bot Gluttony killing a bigger snake and eating its remains on a public server" width="800"></p>
<p align="center"><sub>A real game on a public server: a bigger snake crashes into the bot, which goes from 1,372 to 2,369 points in seconds. Lines show its plan. Other players' names are hidden.</sub></p>

## Install

**Chrome, Edge, Brave and other Chromium browsers**

1. **[Download gluttony-extension.zip](https://github.com/xenodhruv/Gluttony/releases/latest/download/gluttony-extension.zip)** and unzip it somewhere it can stay.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick the unzipped folder.
4. Open **http://slither.com/io** and press **Play**. That's it.

**Or as a userscript:** with [Tampermonkey](https://www.tampermonkey.net) installed, **[click here to install](https://github.com/xenodhruv/Gluttony/raw/main/dist/gluttony.user.js)**. It updates itself. Use one or the other, not both.

> [!TIP]
> Keep the game tab visible. Browsers pause hidden tabs, and a paused snake is a dead snake.

| Key | Does |
| --- | --- |
| `T` | bot on / off (you steer when it's off) |
| `V` | overlay on / off |
| `R` | auto-respawn on / off |

Your snake is called Gluttony and wears molten orange by default. Type any other name, or pick or build any other skin in the game's own menu, and yours is kept. Between games, press `R` first so it doesn't respawn while you choose.

## What it can do

- **Eat.** Plans a path through the actual pellets and sweeps whole trails, even in a crowd.
- **Hunt.** Picks the snake whose corpse is worth most, then cuts across its nose or coils around it.
- **Escape.** Always tracks the last moment it can still get out, and boosts when it must.
- **Read the room.** Learns how each nearby snake moves and how aggressive it is. Tiny pests are sidestepped, not chased.
- **Use the map.** Scouts the minimap for lone big snakes and busy areas.
- **Learn.** Tries different play styles between games and prefers the ones that score on your servers.

No neural net and no server: about 20 times a second it simulates its next moves in your browser and takes the best one. **[How it works →](docs/how-it-works.md)**

## How good is it?

The best life from each of its five test sessions on public servers in December 2026:

| Session | Best score | Best rank | Kills in that life | Ending |
| --- | --- | --- | --- | --- |
| 1 | 6,190 | 3 | 6 | died after about 4 min |
| 2 | 6,368 | 4 | 3 | alive when stopped, 10 min |
| 3 | 3,337 | 8 | 3 | alive when stopped, 8 min |
| 4 | 6,200 | 3 | 6 | died after about 4 min |
| 5 | 5,475 | 3 | 2 | alive when stopped, 7 min |

Servers had roughly 50 to 140 players. It died three times across all five. Sessions 1 and 2 ran on slightly earlier builds.

It is not unbeatable. It plays safe but can stall once it is big, and a close call can still end it. The [decisions](docs/decisions.md) page lists what was tried, what failed, and what is still weak.

## FAQ

**Does this slither.io bot still work?** It was last tested on live servers in December 2026. If a game update breaks it, the on-screen panel says what is missing; please [open an issue](https://github.com/xenodhruv/Gluttony/issues).

**Is it a hack?** No. It sees what your browser already receives and steers like a mouse would. No speed hacks, no fake players, no server tricks.

**Is it allowed?** The game may not welcome bots, so use it at your own risk and be a good sport.

**Does it collect anything?** No. What it learns stays in your browser.

## Build it yourself

Needs only [Node](https://nodejs.org) 22 or newer; there is nothing to `npm install`.

```sh
git clone https://github.com/xenodhruv/Gluttony.git
cd Gluttony
node build.js    # src/ -> extension/ and dist/
npm test
```

[How it works](docs/how-it-works.md) · [Decisions](docs/decisions.md) · [Changelog](CHANGELOG.md)

## License

[MIT](LICENSE) © 2026 [xenodhruv](https://github.com/xenodhruv). A fan project, not affiliated with slither.io or its makers.
