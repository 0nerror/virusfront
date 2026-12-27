# Motherboard art direction

This overhaul uses modeled electronics instead of conventional sci-fi vehicle skins. The renderer merges glTF material values into vertex attributes, so details are actual low-poly geometry rather than texture maps that would be discarded by that pipeline.

- **System Defense:** green board carriers, silver/tin contacts and cyan diagnostic emitters. Unit silhouettes communicate their function: spam filter grille, firewall shield, patch-tool arms, port-scanning ring, umbrella canopy.
- **Malware:** blackened or red board carriers, corroded contact fingers, crystalline breakouts and faction-specific emission colors. Worms are elongated segmented ribbons; ransomware units use lock-shaped bodies.
- **Environment:** routed copper, solder-mask substrate, pads, vias, tiny surface-mounted passives, RAM modules, processor packages, fans, electrolytic capacitors and bus connectors.
- All existing asset IDs, faction IDs, model orientations, atlas schema and gameplay definitions stay intact. Art is intentionally stylized and optimized for overhead RTS viewing rather than photorealistic.

## Regenerate

From the repository root:

    blender -b -t 6 -P virusfront-kit/source/build_models.py -- "$PWD/virusfront-kit"
    python3 virusfront-kit/source/package_assets.py "$PWD/virusfront-kit"
    npm run assets:check
    npm run build

The contact sheet at `virusfront-kit/docs/asset_preview.jpg` is generated from the actual sprites, not promotional concept art. The original art remains in Git history.
