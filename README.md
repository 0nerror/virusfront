# Silicon Siege

A real-time strategy game set inside a computer. You run System Defense against four malware factions:
Virulence, Lockdown, Phantom and Zero Day. Built with TypeScript, Three.js and Vite as a static site.

Repository: https://github.com/0nerror/silicon-siege

## Status

Playable: the full four-mission campaign, skirmish against any of the four factions on five maps, and survival.

- **Initial Infection** opens with optional guided training for people new to the genre: camera, selecting, moving,
  mining, building, training, groups, attacking and repairing. Each step waits until it has really been done.
- **Memory Wars** is a contest over three memory sectors against the cloaked Phantom faction.
- **Hostile Takeover** starts without a base. Lockdown has sealed yours along with five installations, and deletes them
  one by one unless you recover them, or pay.
- **Zero Day** is the finale. The enemy grows resistant to the damage you use most, raids you with echoes of the earlier
  factions, and guards a core that rewrites itself as you break it.

| Part | State |
| --- | --- |
| Simulation, enemy commander, modes, saves | Working, tested |
| Renderer, HUD, menus, controls | Working, tested in Chromium with real mouse and keyboard input |
| Audio | Working, measured in Chromium |
| Campaign | Complete: four missions, three difficulties each |

Known limits: tested only in Chromium so far, without a graphics card, so frame rate on real hardware is unmeasured.
No touch controls. Some browsers reserve Ctrl+number for tabs; Alt+number also sets a control group.

## Set up

Needs Node.js 20 or newer and Git.

```bash
git clone https://github.com/0nerror/silicon-siege.git
```
```bash
cd silicon-siege && npm ci
```
```bash
npm run dev
```

Then open the address it prints. The assets are copied into place automatically. Development also serves
`/assets.html`, which lines up every unit on the board (`?set=walk` and `?set=buildings` show the rest).

| Command | What it does |
| --- | --- |
| `npm run dev` | Copies assets and starts the development server |
| `npm run build` | Copies assets, checks types and writes the static site to `dist/` |
| `npm run preview` | Serves `dist/` locally |
| `npm run play:check` | Plays the game in Chromium and checks the result. Set `CHROMIUM` if your browser is not found. Add `-- folder` for screenshots |
| `npm test` | Runs every test |
| `npm run typecheck` | Checks types |
| `npm run assets:check` | Validates the kit: missing files, atlas sizes, alpha, damaged models |
| `npm run assets:sync` | Copies runtime assets into `public/` |
| `npm run audio:check` | Renders the audio in Chromium and measures it. Set `CHROMIUM` to your browser binary if it is not found. Add `-- preview.wav` to save a sample |
| `npm run sim -- [faction\|all] [easy\|normal\|hard] [matches] [map]` | Plays AI-vs-AI matches in the terminal |
| `npx tsx tools/autoplay.ts initial_infection\|memory_wars\|hostile_takeover\|zero_day\|survival [seed] [easy\|normal\|hard]` | Lets the AI play your side, to check pacing |
| `npx tsx tools/show-map.ts [map]` | Prints a map as text |

## Asset kit

The game was first called VIRUSFRONT. The art kit, the asset paths and the browser storage keys keep that name, so the kit
stays untouched and existing saves still load.

The original art lives in `virusfront-kit/` and is never modified. `npm run assets:sync` copies only the runtime
files into `public/assets/virusfront/`, which Git ignores; `dev` and `build` run it for you.

## Publish

`dist/` is a plain static site with relative paths, so any static host or subfolder works. Nothing is published
automatically. To use GitHub Pages: in the repository settings, open Pages and set the source to GitHub Actions,
then run the "Publish to Pages" workflow by hand from the Actions tab. Pages sites are public. On a private
repository Pages needs a paid GitHub plan; otherwise upload `dist/` to a host that suits you.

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
- `src/render/` Three.js stage, terrain, instanced models, animation and effects
- `src/ui/` HUD, input, minimap, menus, settings and saves
- `src/audio/` mixer, synthesized effects, music, and the director that maps game events to sound
- `scripts/` asset sync and validation
- `tools/` developer utilities
- `docs/DESIGN.md` rules and architecture

## License

Free to play, use, copy, share and change, for anything noncommercial. **You may not sell this or use it to make money.**
If you share a copy, include the license or a link to it, and keep the copyright notice.

Copyright 2026 0nerror. [PolyForm Noncommercial License 1.0.0](LICENSE.txt). The three.js library is other people's work
under its own free license and is not covered by this one; see [THIRD-PARTY.txt](THIRD-PARTY.txt).
