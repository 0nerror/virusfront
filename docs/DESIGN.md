# Design notes

## Architecture

`Simulation` runs at a fixed 20 ticks per second and owns a `World`: plain serializable state plus derived
indexes (navigation grid, spatial hash, fog). Humans and AI both change the game only through
`Simulation.issue(owner, command)`, which returns `{ ok, reason }`; the HUD shows `reason` on disabled buttons.
Each tick returns events (fire, impact, death, alert...) for the renderer and audio. The simulation never reads them.

The same seed and commands always give the same match, and a loaded save continues exactly like the original.
Randomness comes only from the seeded generator in the state. Anything added to unit state must be plain data.

A renderer must ask `world.apparent(player, entity)` and `world.canSee(player, entity)` rather than read `entity.def`,
or it will give away Trojan Probes and cloaked units.

## Rules

- **Economy.** Miners carry 6 CPU or 5 DATA; a node takes 3 at a time and runs out. CPU Clusters and Memory
  Extractors are drop-offs that speed up nearby mining by 25%. Nothing gives free income.
- **Costs** are paid when queued. Cancelled units, research and untouched sites refund in full; a site with work
  done refunds 75%.
- **Bandwidth** counts queued units, so production cannot pass the cap. Losing supply pauses the next unit.
- **Placement** needs vision, flat open ground, build coverage, and must not seal off any path.
- **Elevation.** Ground units cannot see up onto higher ground. Flyers and structures can.
- **Damage** is `max(damage x type multiplier - armor, 25% of it)`. The table is in `src/data/balance.ts`.
- **Defeat.** A player with no core survives while a worker and the price of a new core remain. Enemy commanders
  are out as soon as their last core falls. In Survival, losing every core ends the run.
- **Difficulty** changes decision speed, economy size and coordination. Enemies pay the same prices, obey the same
  supply cap and see only through their own fog. Survival waves are spawned by a script, not an economy.

## Factions

- **Virulence** spreads corruption: +15% speed and healing for it, -10% speed and no building for others. Firewall Arrays burn it away.
- **Lockdown** locks structures after a visible 3 s channel. Kill or immobilize the caster, or clear the lock with Patch Pulse.
- **Phantom** cloaks and disguises. Packet Sniffer, Rootkit Hunter, scans and Heuristic Analysis reveal it.
- **Zero Day** weights its army by what it has seen (between half and double its normal mix), prefers the route with
  fewest known turrets, and its units build up to 30% resistance to repeated damage types.

## Rendering

- Units are the kit's GLB models, not its sprite sheets: they turn smoothly, cast shadows and stay sharp when zoomed.
  The sprites serve as HUD portraits.
- `assets.ts` merges each model into one mesh per moving pivot and stores its material values as vertex attributes,
  so every copy of a part is one draw call. `pose.ts` animates the named pivots.
- The ground is real geometry. Its texture is photographed from the kit's tile models at start-up, then blended by tile
  type and corruption in the shader, which also moves packets along the traces.
- Models keep their own faction paint. Only shared structures and miners used by an enemy are recolored.
- Fog is one texture sampled by every lit material. Hidden entities are never drawn, picked, logged or shown on the minimap.
- Graphics quality (Low, Medium, High) and render resolution are player settings.

## Kit facts the code relies on

- `malware_spore`, `ransom_drone`, `phantom_manta` and `zero_wraith` fly; the other enemy units walk.
- Footprints: cores 5x5; factories, SOC and Sandbox Facility 4x4; clusters, extractors and hub 3x3; the rest 2x2.
- glTF mesh nodes reuse pivot names, so pivots are the named nodes that have no mesh.

## Campaign

`src/sim/missions.ts` holds every mission. Their state lives in `mode.objectives` and `mode.flags` as plain numbers,
so saves and replays need nothing extra.

**Guided training** (Initial Infection). `src/ui/tutorial.ts` watches the player and decides when a step is done,
because looking around and selecting are not commands. It reports each step with a `training` command. The simulation
uses that to set the scene (a practice target, a small attack, something to repair) and to keep the enemy commander
asleep. When training ends, the enemy's banked resources are cut back to a normal start.

**Memory Wars** (`heap_exchange` map).
- A sector is captured by 10 seconds of armed presence with no enemy there. Cloaked units count. Contested sectors freeze.
- Two or more held sectors restore the heap for the player, or overwrite it for Phantom. Overwriting it fully is a defeat.
- Each held sector gives its owner 1 DATA every 2 seconds.
- Raiding parties are drawn from the enemy's own trained army. Only the two early saboteurs are scripted.
- The Gateway cannot be harmed until the heap is restored.

**Hostile Takeover** (`vault_district` map).
- A third player, the escrow, owns sealed structures and their garrisons. It never thinks, builds or earns, and it
  counts as defeated from the start so it cannot hold up a victory. Structures tagged `seized` do nothing and cannot be targeted.
- A seal breaks after 8 seconds with one of your units within 3.5 cells and no armed enemy unit or live gun within 7.
  Patch Bots count double. Locked structures of yours change hands the same way in 6 seconds, except the kernel.
- The player starts with a squad only. The enemy commander and the clock start when the kernel is recovered.
- Three of five installations are needed. Each releases 300 CPU and 60 DATA once. The furthest one still sealed is deleted
  whenever the clock runs out, unless its seal is being broken at that moment. Losing three is a defeat.
- The `ransom` command adds 90 seconds and gives the price to the enemy. Lockdown runs few miners, so that money matters.
- The third fragment locks every Lockdown structure for 85 to 120 seconds and makes the vault vulnerable.
- Raids are drawn from the enemy's own army. Garrison sizes, clock and raids scale with difficulty (`SITES`, `TERMS`).

**Zero Day** (`origin_chamber` map). The rules for learning are in `src/sim/learning.ts`; they run only while the mission sets its flags.
- Each hit by the player teaches Zero Day that damage type. Everything on its side, echoes and structures included, then
  resists it, up to 25, 35 or 45% by difficulty. It forgets about 8 points a minute. Polymorphic Detection halves the effect.
- A kill gives two samples if its damage type is less than 12% known, otherwise one.
- Echoes are scripted raids by three extra players (Virulence, Lockdown, Phantom), sized by `DOUBT`. They are the campaign's
  only recurring free units. Zero Day's own commander pays for its army as usual.
- Enough samples start the patch. It compiles only while an unlocked kernel stands, and raids come faster until it is done.
- The patch removes all echoes, clears and ends learning, cuts Zero Day's units to 30% health and makes the Nexus vulnerable.
- At two thirds and one third of its health the Nexus becomes immune to the type that hurt it most since the last rewrite,
  slows nearby units and gains a few defenders. One hit can never skip a phase.

## Music

`src/audio/music.ts` plays a written score: four eight-bar sections over one theme, on synthesized strings, bass,
bells, brass, pads and drums. Each faction has its own mode, key and tempo. Intensity follows the fighting and adds
players: a light groove while building, driven bass and snare on contact, brass and full percussion in battle.
