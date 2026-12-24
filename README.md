# VIRUSFRONT: System Under Siege

A real-time strategy game set inside a computer. You run System Defense against four malware factions:
Virulence, Lockdown, Phantom and Zero Day. Built with TypeScript, Three.js and Vite as a static site.

Repository: https://github.com/0nerror/virusfront

## Status

| Part | State |
| --- | --- |
| Simulation: economy, building, production, research, combat, abilities, fog, stealth | Working, tested |
| Enemy commander (all four factions, three difficulties) | Working, tested |
| Modes: skirmish, survival, first campaign mission | Rules working, tested |
| Save and load | Working, tested |
| Audio: 37 layered effects, adaptive music, ambience, limiter | Working, measured in Chromium; not yet connected to a playable screen |
| Asset sync and validation | Working; not yet run on the real kit |
| Renderer, HUD, menus, input | **Not started: needs `virusfront-kit/`** |

There is nothing to open in a browser yet.

## Asset kit

The original art lives in `virusfront-kit/` in the project root and is tracked in Git. It is **not in the
repository yet**. From the computer that has it:

```bash
git clone https://github.com/0nerror/virusfront.git
```
```bash
cp -r /path/to/virusfront-kit virusfront/
```
```bash
cd virusfront && npm ci && npm run assets:check
```
```bash
git add virusfront-kit && git commit -m "Add original asset kit" && git push
```

`npm run assets:sync` copies the runtime files into `public/assets/virusfront/`, which Git ignores. The kit
itself is never modified.

## Set up

Needs Node.js 20 or newer and Git.

```bash
git clone https://github.com/0nerror/virusfront.git
```
```bash
cd virusfront && npm ci
```

| Command | What it does |
| --- | --- |
| `npm test` | Runs every test |
| `npm run typecheck` | Checks types |
| `npm run assets:check` | Validates the kit: missing files, atlas sizes, alpha, damaged models |
| `npm run assets:sync` | Copies runtime assets into `public/` |
| `npm run audio:check` | Renders the audio in Chromium and measures it. Set `CHROMIUM` to your browser binary if it is not found. Add `-- preview.wav` to save a sample |
| `npm run sim -- [faction\|all] [easy\|normal\|hard] [matches] [map]` | Plays AI-vs-AI matches in the terminal |
| `npx tsx tools/autoplay.ts campaign\|survival [seed]` | Lets the AI play your side, to check pacing |
| `npx tsx tools/show-map.ts [map]` | Prints a map as text |

## Working from several computers

```bash
git pull --rebase
```
```bash
git add -A && git commit -m "Describe the change"
```
```bash
git push
```

## Layout

- `src/data/` typed definitions: units, structures, abilities, research, factions, maps, balance
- `src/sim/` the deterministic game, with no rendering or browser code
- `src/audio/` mixer, synthesized effects, music, and the director that maps game events to sound
- `scripts/` asset sync and validation
- `tools/` developer utilities
- `docs/DESIGN.md` rules and architecture
