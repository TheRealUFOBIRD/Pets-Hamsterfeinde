# Credits

## Sound effects (`assets/sounds/`)

Every sound is **CC0 / public domain**, so no attribution is required. We credit the authors anyway, with thanks.
Each file comes as `.ogg` (Ogg Vorbis) and `.mp3` (a fallback for browsers that can't decode Ogg).
We converted all files to mono at 44.1 kHz, trimmed the silence and normalised the peaks. A few were also pitch-shifted or turned into loops, as the table says.
We checked each license on its OpenGameArt source page (December 2026).

| File(s) | Source | Author | License |
|---|---|---|---|
| `ui_click` (click_001), `ui_hover` (tick_002), `ui_open` (open_001), `ui_close` (close_001), `ui_error` (error_006), `ui_confirm` (confirmation_001), `remove` (minimize_003) | [Interface Sounds](https://opengameart.org/content/interface-sounds) | Kenney (kenney.nl) | CC0 |
| `cash` (handleCoins), `pet_rub` (cloth1), `door` (doorOpen_1), `place` (bookPlace1) | [50 RPG sound effects](https://opengameart.org/content/50-rpg-sound-effects) | Kenney (kenney.nl) | CC0 |
| `squeak_hurt` (Pain, pitched ×1.2), `squeak_angry` (Attack, pitched ×1.15), `death` (Death, pitched ×1.1) | [Squeaky Rat](https://opengameart.org/content/squeaky-rat) | Iwan "qubodup" Gabovitch | CC0 |
| `squeak_scared` (mouse-2) | [Mouse Imitation](https://opengameart.org/content/mouse-imitation) | antumdeluge | CC0 |
| `eat_crunch` (crunch.4) | [7 Eating Crunches](https://opengameart.org/content/7-eating-crunches) | StarNinjas | CC0 |
| `bite` | [Crunchy Bite](https://opengameart.org/content/crunchy-bite) | fvcalderan | CC0 |
| `drink` (bubble_02), `splash` (splash_03) | [40 CC0 water / splash / slime SFX](https://opengameart.org/content/40-cc0-water-splash-slime-sfx) | rubberduck | CC0 |
| `rustle` (paper_01) | [100 CC0 SFX](https://opengameart.org/content/100-cc0-sfx) | rubberduck | CC0 |
| `impact_hard` (sfx100v2_hit_01) | [100 CC0 SFX #2](https://opengameart.org/content/100-cc0-sfx-2) | rubberduck | CC0 |
| `glass_bonk` (bfh1_glass_hit_01), `bars_hit` (bfh1_metal_hit_01) | [75 CC0 breaking / falling / hit SFX](https://opengameart.org/content/75-cc0-breaking-falling-hit-sfx) | rubberduck | CC0 |
| `impact_soft` (wet_towel_on_floor-02; also used for `bounce`) | [12 wet towel hitting/falling/punching floor sounds](https://opengameart.org/content/12-wet-towel-hittingfallingpunching-floor-sounds) | Iwan "qubodup" Gabovitch | CC0 |
| `whoosh` (swish-9) | [Swishes Sound Pack](https://opengameart.org/content/swishes-sound-pack) | artisticdude | CC0 |
| `car_engine` (car_engine_loop_1, made seamless with a crossfade), `car_horn` (car_horn_0) | [Car sound effects pack](https://opengameart.org/content/car-sound-effects-pack-low-quality) | ggbotnet | CC0 |
| `wind` (made seamless with a crossfade) | [Wind Woosh Loop](https://opengameart.org/content/wind-whoosh-loop) | sketchman3 | CC0 |
| `zap` (crackle layer: crackleelectricityloop) | [Electricity game sound pack](https://opengameart.org/content/electricity-game-sound-pack) | faxcorp | CC0 |

### Original sounds made for this game (CC0)

We synthesized these procedurally with a small Node script. They are original works, released as **CC0**:
`squeak_happy`, `squeak_happy2`, `squeak_sad`, `squeak_short`, `squeak_scared2`, `purr` (a loop of happy hamster chatter),
`wheel` (loop), `window_roll`, `coin`, `heart`, `sparkle`, `levelup`, `newday`, `friend_angry`, `friend_happy`,
and the electric "bzzt" layer in `zap`.

There is no music yet.

## Textures

- `assets/textures/hamster_fur.png`: grey fur-detail map made from the photo
  "Golden hamster side 1.jpg" by Adamjennison111 at English Wikipedia,
  https://commons.wikimedia.org/wiki/File:Golden_hamster_side_1.jpg ,
  licensed CC BY 2.5 (https://creativecommons.org/licenses/by/2.5/).
  Changes: hamster cut out, eye and ear painted over, flank unrolled, colour and
  lighting removed so only fur-strand detail remains. Breed colours are applied in code.
