# Pet's Hamsterfeinde 🐹⚡

A Nintendo-DS-style 3D hamster care game for the browser, built with plain HTML + [Three.js](https://threejs.org/).

Care for your very own hamsters — feed them, give them water, clean the cage, buy toys and build
a bigger cage for up to four hamsters. Pet them the right way to earn pocket money.

…or don't. Grab them, swing them around and throw them across the room. Take them to a friend's
house and harass the friend's hamster. Open the car window on the drive over. Every hamster has
100 HP, and it remembers what you did.

**Play it:** https://therealufobird.github.io/Pets-Hamsterfeinde/

## Controls (mouse first, touch works too)

| Action | How |
| --- | --- |
| Look at a hamster | Click it |
| Pick up to pet | Hold the left mouse button on a hamster, release without moving |
| Throw | Hold on a hamster, swing the mouse, let go |
| Feed / water | Drag food from the bag onto the food bowl, water onto the bottle |
| Treats | Drag a treat out of the bag and throw it into the cage (or at a hamster…) |
| Rotate / zoom camera | Drag on empty space / mouse wheel |
| Build | Build button → place, move, rotate or store cage items |

## Running locally

No build step. Serve the folder with any static server, e.g.

```
node dev/serve.js
```

then open http://localhost:8080/ . Test pages for each module live in `dev/`.

## Project layout

```
index.html          entry, import map for three
js/core/            renderer (low-res DS look), scene stack, event bus
js/gfx/             procedural low-poly models, pixel textures, FX
js/game/            state, save/load, simulation, hamster AI, shop data
js/world/           physics, hamster entities, grab/throw, petting, car ride
js/ui/ + css/       Nintendo-style UI
js/audio/           WebAudio sound effects (assets/sounds, see CREDITS.md)
js/scenes/          title, home / friend cage scene, shop flow
docs/ARCHITECTURE.md  module contract
```

All 3D models and textures are generated procedurally in code. Sound credits are in
[CREDITS.md](CREDITS.md). Three.js is MIT licensed (`lib/THREE_LICENSE`).

*No real hamsters were harmed. Please be nice to real ones.*
