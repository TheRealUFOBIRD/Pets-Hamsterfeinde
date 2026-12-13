# Blockbench models

Cage items and the cage are modelled in **Blockbench** and exported to `.glb` files that the game
loads at startup (`js/gfx/models.js`). Anything without a model falls back to the old procedural
look, so models can be added one at a time.

## Files

| What | Blockbench source | Game export |
|---|---|---|
| item `<type>` | `assets/models/src/items/<type>.bbmodel` | `assets/models/items/<type>.glb` |
| cage tier `N` (0–3) | `assets/models/src/cage/cage_tN.bbmodel` | `assets/models/cage/cage_tN.glb` |

After exporting, run `node tools/model-manifest.cjs`: the game only loads models listed in
`assets/models/manifest.json`.

Preview: `http://localhost:8080/dev/model-view.html?m=items/wheel` shows 4 views next to a golden
hamster for scale. Add `&item=1` to see it through `createItem()` (the in-game path, with the
procedural bits that stay: shadow, food, water). `?cage=0` shows a cage tier through `createCage()`.

## Conventions

- **Format:** Blockbench "Generic Model" (`free`).
- **Scale:** 16 Blockbench px = 1 game unit (the glTF export divides by 16). A golden hamster is
  about 1.0 unit long and 0.45 high.
- **Origin:** the item stands on y = 0 and is centred where the procedural builder in
  `js/gfx/items.js` centres it; +Z is the item's front (door, opening). Keep each item inside its
  `footprint` and roughly matching its `colliderBoxes` and use points: hamsters walk to those
  spots, climb onto those boxes and sit in those places.
- **Look:** Nintendo DS era, like the references: low poly, chunky and clean, with small
  hand-painted pixel textures (16–64 px per texture, nearest filtering, no photos). Bright, toy-like
  plastic colours where the old model had them, and warm wood. Simple shading painted into the
  texture (darker edges and undersides, light top edges).
- **Glass / see-through parts:** put `glass` in the element name, e.g. `bottle_glass`.
- **Cut-outs:** a texture's alpha channel cuts holes (alpha < 0.5 is not drawn).
- **Animated parts** are Blockbench groups with fixed names. The group's **pivot (origin)** must be
  exactly at the procedural model's pivot, because the game moves the group's children into its own
  animated node:
  - `wheel`: group `spinner`, pivot at the axle (x 0, y = CYH from items.js, z 0). It spins around X.
  - `ball`: group `spinner`, pivot at the ball centre (0, 0.36 units = 5.76 px, 0). It rolls.
  - `seesaw`: group `pivot`, pivot at (0, 0.46 units = 7.36 px, 0). It tilts around Z.
- **Kept procedural, so don't model them:** the blob shadow, the food pellets in `food_bowl` (fill
  level and colour) and the water column in `water_bottle` (water level). Model the empty bowl and
  the empty bottle.
- **Cage:** see the cage section in `js/gfx/cage.js`. The floor (swappable bedding texture) and
  the dirt stay procedural; the tray, rim, bars and top frame are modelled per tier.
