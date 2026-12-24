# Claude implementation prompt — VIRUSFRONT: System Under Siege

You are the lead game engineer building a complete browser-based original real-time strategy game. I am supplying a separate validated original art kit. Examine and use the included manifest.json, models/, sprites/, vfx/ and ui/ before making any rendering decisions. Do not generate replacement primitive units or use the concept board as an image atlas. It is an art reference only. Every player and opponent entity visible during gameplay should use a real asset or an explicitly defined runtime variant based on a real asset.

## Vision
An old-school isometric real-time strategy experience inspired by the strategic gameplay of classic base-building RTS games, with its own visual identity, story and user interface. The battlefield is literally the inside of a computer: circuit-board pathways, memory banks, processing cores, server racks and network relays. The player controls System Defense and fights four malware factions. The game is a fictional simulation; cybersecurity concepts inspire mechanics, not actual hacking instructions. It must be a proper RTS, not tower defense, not a clicker and not a static mockup.

## Technology
Build with Three.js, TypeScript and Vite. Use HTML and CSS for a polished dark industrial HUD, Web Audio for sound, and local storage or IndexedDB for settings/saves. Static deploy to GitHub Pages using a relative Vite base. No server, paid API, external asset CDN or backend. Keep a data-driven fixed-timestep simulation independent of rendering. Use reproducible seeded randomness, a world entity registry, spatial grid for nearby queries, navigation grid and A* or a similarly robust pathfinder, queues, broad-phase collision and local avoidance, and pooling for repeated VFX. Use only original art; do not copy copyrighted game graphics or interfaces. Build unit, building, technology and faction definitions as typed data. Add tests for the simulation and asset loading.

## Asset integration is mandatory
1. Extract the supplied kit. Copy manifest.json, models/, sprites/, vfx/ and ui/ under public/assets/virusfront/; use import.meta.env.BASE_URL for URL construction. Verify each declared path loads before gameplay. Do not ship raw reference art as a texture.
2. Read README.md and docs/validation.json. Start with the asset inspector (preview.html) if needed. The 47 original GLBs are static meshes with materials and named transform nodes; they do not contain baked skeletal animation. Load them with GLTFLoader, cache shared geometries/materials, clone objects or instance repeated assets. Their convention is local +Z forward and Y up; fit these to the navigation footprints. Preserve faction materials and emissive accents. Use sensible shadows, directional key lighting, cool fill, warm accents and subtle bloom. Do not overexpose the battlefield.
3. Recommended rendering mode: actual 3D terrain, props and buildings; choose either GLB units with transform animations or sprite units using the validated isometric PNG atlases. Sprite mode is useful for performance and the classic RTS look. Use an orthographic camera at a fixed elevation approximately 35 degrees; yaw/panning and zoom should not distort sprite heading. Do not rotate sprite planes in place; update texture frame and facing instead.
4. PNG atlases are straight-alpha RGBA. The manifest has frameWidth, frameHeight, anchor (normalized top-left), pixelsPerWorldUnit, directions and per-state texture, columns, rows, framesPerDirection, fps and loop. The atlas layout is direction rows, time columns. Unit rows are S, SE, E, NE, N, NW, W, SW, relative to screen heading. S points down. Derive heading from the projected movement/aim vector, using atan2(screen dx, screen dy) quantized to 45-degree sectors. Camera/view movement must not rewrite a unit's world heading. Structures and terrain have one fixed render.
5. For a chosen atlas row r and column c, sample [c*frameWidth, r*frameHeight, frameWidth, frameHeight] in top-left coordinates. In a Three.js UV convention with bottom-left origin, v0=1-(r+1)/rows and u0=c/columns; inset by about half a texel to avoid neighboring-frame bleed. Use appropriate sRGB, no mipmaps for direct unpadded atlas sampling, and nearest or linear within a cell. Use alphaTest or carefully sorted alpha/transparent materials, depth-test and draw-order handling. Never draw entire atlas as one sprite. A per-instance UV transform, custom shader attribute or cached per-frame material is preferred to mutating a shared texture offset.
6. Place a billboard so image anchor aligns with its projected world ground origin. Scale using frameWidth/pixelsPerWorldUnit and frameHeight/pixelsPerWorldUnit in camera-plane world units. Anchor.y differs by asset class; read it. Draw a separate contact shadow, team ring and health bar at the actual ground location. Flying units should have independent hover height and ground shadow. Buildings use 256px cells and units 128px.
7. Use elapsed simulation time to select animation frames. Loop only loop=true animations. Attack is a finite recoil pose; sync the weapon effect/sound to actual simulation fire, not frame polling. Use idle if no requested atlas exists and honor runtimeFallbacks. The sprites include actual locomotion/recoil where specified. For wheeled movement and hovers, animate wheels/hover/trails in 3D or use idle in sprite mode, adding runtime exhaust and movement feedback. For damage use hit flash/color pulse and packet_impact; for death use controlled shrink/fade or collapse plus electrical_explosion/corruption_burst. Construction uses rising build mask/scaffold and construction_sparks. Do not invent nonexistent sprite frames. VFX frames are additive single-row textures with their own timing. Use single projectile sprites or glowy trails and impact handlers. HUD icons are supplied individually. Validate all sprites visually on the actual dark board.
8. GLBs have named transform nodes such as Hip_, Knee_, Arm_, WeaponPivot, Wheel, FlightBody, DroneBody and Scanner. Inspect each hierarchy before animating; there may be Blender-generated numeric suffixes. Apply procedural rotation/recoil or use sprites rather than assuming skinned animations exist. Use world-space targeting and simulation-driven attacks. Add a simple art test scene (one building, worker, infantry, flyer, spider, VFX) before implementing the complete game.

## Core player assets and gameplay
Create a Command Kernel headquarters, start with four Data Miners and enough CPU to establish production. Use resource nodes that can be depleted. A worker must navigate, collect and return resources to a valid drop-off, or construct a placed structure. Resource spending and build queues must be atomic.

### Economy
- Processing Cycles (CPU): primary currency, harvested at processor_node, used for units and construction.
- Data Shards (DATA): advanced tech and units, harvested at memory_bank.
- Bandwidth (BW): supply cap, increased by Command Kernels and network_relays. Never allow production to bypass it.
- CPU Cluster and Memory Extractor are drop-offs/efficiency upgrades, not free infinite primary income unless a documented tech permits a small passive bonus.
- Network relay can provide build coverage within a defined radius; placement checks valid walkable ground, player vision, distance, occupancy and enough resources. Preserve traversable paths.

### Player units (IDs map exactly to the manifest)
Use these as starting balance targets; adjust by playtesting.
| Unit asset ID | CPU | DATA | BW | Purpose |
|---|---:|---:|---:|---|
| data_miner | 50 | 0 | 1 | Gather, construct, repair limited |
| spam_blocker | 70 | 0 | 1 | Basic fast interceptor infantry |
| firewall_trooper | 115 | 15 | 2 | Heavy infantry, deployable short-lived barrier |
| port_scanner | 80 | 20 | 1 | Fast recon, scan radius |
| umbrella_interceptor | 130 | 45 | 2 | Flight, aerial interception and rapid response |
| quarantine_drone | 110 | 40 | 2 | Timed containment slow/immobilize |
| patch_bot | 85 | 25 | 1 | Active repair with cooldown and range |
| packet_sniffer | 90 | 30 | 1 | Scout/detection, reveal cloaked threats |
| sandbox_unit | 210 | 80 | 4 | Heavy containment vehicle, area protection |
| rootkit_hunter | 190 | 65 | 3 | Elite anti-structure/detection infantry |
| ddos_sinkhole | 250 | 100 | 4 | Long range artillery/deflection ability |

Units need meaningful cost, HP, armor, speed, attack type, damage, cooldown, range, vision, production time, supply, ground/air eligibility and ability cooldown. Distinguish weapons visually and mechanically. Implement support orders, attack-move and stop/hold. Use formation destinations and separation/steering to avoid unit stacking, with a budget on route replans. Ranged units stop in range rather than overlap targets. Units must respond to the order queue and not abandon explicit move orders. Flying units have separate pathing and target rules.

### Player buildings
- command_kernel: primary base, workers, drop-off, supply.
- cpu_cluster: processor resource collection support.
- memory_extractor: memory resource collection support.
- packet_factory: basic combat production, queue/rally.
- firewall_array: anti-ground/air defense, upgradeable.
- security_operations_center: research and advanced production.
- network_relay: build coverage and bandwidth.
- sandbox_facility: specialist containment, unlock advanced units.
- encryption_node: shield/structure resistance support.
- threat_intelligence_hub: recon/detection research.
Use original GLBs (buildings correspond exactly to asset IDs), costs, HP, construction time, production queues, damage and destruction effects. Reuse real player structures with an explicit faction material variant for generic enemy production buildings when necessary; use each enemy's own unique core model. Enemy resource nodes use the same terrain props.

## Enemy factions
- Virulence (infection_core, worm_runner, infection_brood, malware_spore): cheap swarm and spread tiles of corruption, contest resources, rapid pressure.
- Lockdown (ransom_vault, encryptor, cipher_siege, ransom_drone): high armor, slow siege, temporarily lock down structures and production with clear telegraph and counters.
- Phantom (phantom_gateway, rootkit_stalker, phantom_manta, trojan_probe): stealth, decoy, sabotage. No visibility through fog; scanning unmasking and detection must matter.
- Zero Day (zero_nexus, zero_hydra, zero_titan, zero_wraith): adaptive AI that adjusts composition and routes based on observed player units and defense. Adaptation should be bounded, readable and fair.

Enemy AI should harvest, construct, expand, produce, scout, defend and attack, subject to an economy and supply cap. Difficulty adjusts build-order speed, decision frequency, coordination and aggression, not infinite resources or fake damage. Implement a state machine with finite actions and cooldowns. Clear mission and skirmish victory/defeat conditions: win by destroying required enemy cores; lose when player has no Command Kernel and no means to recover per mode.

## Research
Create a data-driven tech tree with real cost, duration and prerequisites, queued research and actual effects: Heuristic Analysis (unknown/stealth detection), Deep Packet Inspection (range), Behavioral Analysis (recon), Polymorphic Detection (anti-adaptive resistance), Kernel Hardening (build HP), Quantum Encryption (shields), Distributed Processing (production speed), Zero Trust Architecture (sabotage resilience), AI Threat Prediction (better automated targeting) and Autonomous Response (defense rate or efficiency). Avoid duplicate effects and document what each upgrade changes.

## Battlefield & graphics
Use circuit_tile, highway_tile, corruption_tile, security_tile, processor_node, memory_bank, server_rack, capacitor, cooling_fan and data_conduit. Ground should read as a vast dark motherboard with actual geometry, warm copper traces, cyan flow, distinct resource areas, obstacles, bridges, narrow paths and open tactical spaces. Tile GLBs can be aligned in a grid at consistent spacing; make traces join or add lines in the ground shader. Procedurally add moving packets along the tracks, ambient light, subtle environmental animation and emissive highlights. Model GLBs are the base art; upgrade the visual finish with scene lighting, shadows, shader effects, small panel-detail decals, and surface texture if useful. No giant flickering glow or excessive fog. Use contact shadows, readable faction team colors, path indicators, selection rings and health indicators. Design one attractive, readable start map with several contested expansions, multiple attack routes and different terrain elevations or chokepoints.

## HUD and controls
Design a distinctive dark, blue-accented industrial interface; do not copy a proprietary UI. Resource counters and alerts at top, large battlefield, minimap bottom left, context-sensitive selection and commands at bottom right/center. Include selected unit health, status, production and research progress, building placement ghost, cost and prerequisite tooltips, disabled reasons, mission objectives and alert log. Use supplied icons and portraits. In minimap, show actual explored/visible terrain and detected enemy contacts. No visible buttons without working behavior.
- Left click selects, shift modifies selection, drag box-selects, double click selects nearby same type.
- Right click context move/attack/gather/repair. A attack-move, S stop, H headquarters, B build, G production, M minimap, Space recent alert, 1–9 control groups (Ctrl+number assign, Shift+number additive).
- Middle-drag and edge scroll pan, wheel zoom; prevent page scroll while playing. Support keyboard and clickable commands. Right-click rally points from factories. Shift queues orders.
- Fog of war: unexplored, explored but unseen, visible. Real visibility grid and detection abilities, not just visual overlay. Enemies cannot be clicked or targeted in fog unless a game rule allows it.
- Include pause, speed, settings, restart, victory/defeat, controls help, and local saves.

## Campaign and modes
Implement an initial tutorial campaign mission, 'Initial Infection': establish economy, produce defenses, scout, eliminate a small infection nest and destroy infection_core. Give a brief original story and evolving objectives. Campaign arcs: Initial Infection, Memory Wars, Hostile Takeover, Zero Day; add later missions only once the first one is complete and playable.
- Skirmish: choose enemy faction, map and AI difficulty; fully playable victory and defeat.
- Survival: escalating waves with time to expand between them; core destruction ends run.
- Save/load includes simulation tick, entities, queues, resources, AI and fog, not just UI state. Use versioned schema.

## Sound
Prioritize audio from day one. The previous project suffered from weak effects and monotonous music. Use dynamic original synthesized or properly licensed music with multiple motifs and intensity transitions. Provide clear layered, weighty sounds: data interception burst, firewall arc discharge, heavy cannon bass/transient, aerial thrust, electrical crack and digital destruction, scan pulse, repair, UI alerts and a restrained cooling fan/electronics bed. Sound must communicate action. Use Web Audio gain buses, panning, spatial attenuation, polyphony caps, variation and compressor/limiter to avoid clipping. Audio must start after user gesture. Separate volume sliders for effects, music, ambience and master. Do not require external services.

## Milestones and acceptance criteria
1. Asset smoke test: validate file paths, 3D orientation, scale, alpha, atlas direction mapping and real playback; check models do not have missing resources. Demonstrate a few units and a building over an actual motherboard tile. Establish visual baseline.
2. Simulation: worker completes gather-return cycle, selection, multi-select, pathfinding around obstacles, group movement, collision, attack and defeat.
3. Base economy: place buildings, spend resources, build queues, rally points, supply cap; no fake commands. Validate invalid placement, cancellation and refund policy.
4. Combat: all player and enemy definitions, ability effects, projectiles/recoil/audio, fog and technology.
5. AI & modes: at least one functional AI opponent that uses an economy, tutorial mission, skirmish, then survival. Polish and add all factions.
6. Final: main menu, mission briefing, settings/save, sound and visual polish, build + tests, static GitHub Pages deploy instructions.
7. Stress-test 100–200 units (use profiling and pooling/instancing, not a false performance guarantee), multiple browsers, resizing, pathfinding deadlocks, save reload, loss and win, sound unlock, production, fog. Report what was actually tested and any remaining limitations.

Do not deliver a static mock-up or leave major controls as placeholders. Implement and test vertical slices, keep the repository organized, and stop to fix regressions. Preserve original art assets. Deliver runnable source code, README, npm scripts and test instructions. The game should be deep, enjoyable, visually compelling and have satisfying audio, not a coding demonstration.
