# SILICON SIEGE
## Motherboard art overhaul

This is the game’s **motherboard-native art library**, not the game executable. Every model has been rebuilt around recognizable electronics: routed copper traces, exposed silicon dies, solder joints, DIMM-style memory, connector pins, ceramic chip packages and heat sinks. They are intentionally consistent in scale, viewpoint, faction color and sprite layout. The approved painted concept art is included separately as a visual target; it is not an atlas and should never be drawn as a unit.

### What's included
- 11 System Defense units, including the Data Miner worker.
- Three combat units in each of four enemy factions (12 total).
- 10 player structures and 4 enemy headquarters.
- 10 terrain tiles and props.
- One self-contained GLB per asset, with editable model-building source for Blender.
- Transparent PNG atlas files with actual, fixed-size rendered cells.
- Actual multiframe walking/locomotion and/or attack-recoil poses where the manifest lists them.
- Procedurally authored effect atlases and HUD icons.
- Machine-readable manifest and automated validation results.
- Browser asset inspector, full development prompt and source scripts.

### Inspect before integration
Unzip this directory. From its root:

    python3 -m http.server 8000

Open http://localhost:8000/preview.html in a browser. Pick a unit, heading and animation and test the alpha over several backgrounds. The inspector reads the actual atlas manifest; it is not a game engine. For offline review, open docs/asset_preview.jpg. Use docs/CLAUDE_BUILD_PROMPT.md for the development instructions.

### Integration
1. Copy manifest.json, models/, sprites/, vfx/ and ui/ to your web project's public/assets/virusfront/ directory.
2. Load manifest.json and use only its paths. Asset IDs are stable snake_case strings.
3. Prefer real GLB models for the 3D terrain/buildings and, optionally, units. For an old-school RTS look, use pre-rendered billboards for units. Do not mix different sprite sheets or concept-art crops with these built-in models unless the visual mismatch is intentional.
4. Use the sprite metadata for the cell bounds, anchor, direction count, and animation FPS. Do not use a single hardcoded scale or anchor across asset types.
5. Use VFX atlases and runtime effects for damage, death, construction, hovering, projectiles, scanning and shields; a model file is not a skeletal animation rig.
6. Review docs/validation.json for the measured asset counts and clipping/alpha checks.

### Sprite contract
Transparent straight-alpha PNG, origin at upper-left. Units use 128x128 cells; structures/props use 256x256. Direction rows, time columns. For eight rows, use S, SE, E, NE, N, NW, W, SW. S points toward the bottom of the screen. Screen-relative heading is determined after projecting a movement vector through the active camera. Fixed assets have one row. Every animation has its own texture path and frame count. Anchors in manifest are normalized top-left coordinates; multiply by cell size. Real ground origin is projected at the anchor. Sprite scale is 36 pixels per model world unit; size billboards by cell size / 36, not by object's bounding box.

Use the actual metadata per asset. For missing movement/attack atlas, use idle sprite plus runtime effects; do not claim those are fully animated atlases. Attack poses provide recoil only; weapon effects/hit detection are simulation driven. Damage and destruction are not bespoke frame sequences. Units and targets must remain legible in a battle.

### Models
GLB is glTF 2.0, Y up, front local +Z. Blender source local -Y transforms to GLB +Z. Each file uses mesh materials including emissive accents, and some articulated parts such as Hip_1, Knee_1, WeaponPivot and FlightBody are named nodes. No skeletal rig and no baked GLB animation clips. Use named child transforms for procedural animation or the sprite atlases. The models share an original design language but are not exact reproductions of the earlier AI-painted concepts.

### Source files
source/build_models.py loads source/motherboard_art.py and can rebuild all GLBs and raw sprite frames using Blender 4.3+.

    blender -b -t 7 -P source/build_models.py -- /absolute/path/to/kit
    python3 source/package_assets.py /absolute/path/to/kit

Python build requires Pillow and NumPy. Raw renders are intentionally not duplicated inside this distribution: final atlases retain the individual frame pixels. Selective model rebuilding supports --only followed by comma-separated asset IDs. If regenerating atlases, keep every raw frame or rebuild all first. Blender render files are generated; the package does not require Blender or Python at runtime. The model script is the editable source rather than a .blend scene.

### Reference
reference/approved-concept.png is the previously approved concept artwork. reference/legacy_spam_blocker_v2.zip is the earlier experimental extraction; leave it out of the game unless you intentionally replace the matching new asset and validate its animation. It is preserved for continuity, not represented as part of the validated current runtime kit.

### Usage
The new model designs, rendered sprites, VFX, icons and source scripts were generated for this project. No StarCraft, Command & Conquer, or other commercial game assets are included. Use the new art and choose the final game name/branding independently. The earlier reference images are illustrative original AI concepts, not an assertion of a trademark clearance.

### Known limitations
This is an initial asset release rather than finished commercial game art. No motion-captured animation, bespoke death sequences, voiceover or music, hand-painted texture maps, baked skeletal rigs, animated building construction, or integrated RTS engine is shipped. Some motion is stylized and simple. Actual rendering, scale, frame selection, draw order, performance and gameplay must be tested in the game engine. The mesh files are static poses with named transform nodes; the sprite atlas animations are independent from them.
