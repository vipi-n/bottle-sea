# Bottle Sea

A 50-second continuous drone flight over a sunlit coastal sea, built in three.js. For the first forty seconds it flies low over turquoise surf, coastal cliffs and sea stacks, a red-and-white headland lighthouse, a terraced Mediterranean fishing village and golden-hour waves toward the low sun. In the last ten seconds the camera pulls back without a cut or a fade: the horizon curves, glass appears at the edge of the frame, and the entire sea — cliffs, lighthouse, village, bobbing boats, waves and gulls — turns out to be sealed inside a corked glass bottle lying on a wooden windowsill in morning light.

The GPU spectral ocean, planar mirror reflections, volumetric cumulus clouds, 3D recessed coastal village, wooden fishing boats, gulls, glass bottle, water caustics, synthesized soundtrack and interface are built in code, paired with free CC0 Poly Haven 3D coastal photogrammetry scans, 1K photoscanned PBR materials and a 2K coastal sky HDRI. See [PROMPT.md](PROMPT.md) for the complete build specification prompt.

![The reveal: the entire living coastal sea sealed inside a corked glass bottle on a sunlit oak windowsill](media/05-bottle-reveal.png)

*Captured directly from the running build at 1920×1080 by `scripts/record-film.mjs`. Nothing in it is composited and nothing is retouched.*

## Running it locally

```
npm install
npm run dev       # live development server on http://127.0.0.1:5175
npm run build     # typecheck and build dist/
npm run preview   # serve the production build on http://127.0.0.1:4175
```

Open the page and press **Play Bottle Sea** to watch the 50-second continuous take with synthesized sound. Browsers hold audio until your first click or key. Once the film finishes on the windowsill, drag to orbit the bottle or click **Fly Into Bottle** to take control of the drone inside the miniature sea.

![Opening drone shot over turquoise surf, coastal photogrammetry cliffs and sunlit sea stacks](media/01-hero-cliffs.png)

## Controls

| Key or action | What it does |
|---|---|
| **Space** | Play / pause the 50-second film (or rise upward in free-fly) |
| **B** or **Pull Back to Sill / Fly Into Bottle** | Smoothly pull out through the glass to the wooden windowsill, or dive back inside the bottle anytime |
| **WASD** / **Arrows** + **Q** / **E** | Free-fly the drone around inside the bottle (hold **Shift** for faster flight) |
| **Drag** | Steer the drone in free-fly, or orbit around the bottle on the windowsill |
| **Scroll** | Zoom closer or further on the windowsill |
| **1** to **6** | Jump to composed shots: cliffs, sea arch, village, golden waves, glass crossing, bottle reveal |
| **R** | Replay the 50-second film from the start |
| **M** | Sound on and off |
| **H** | Hide or show the interface |

On a touch screen, drag to steer or orbit and use the on-screen directional pad in free-fly mode.

| URL option | Effect |
|---|---|
| `hud=0` | Hides every piece of UI for clean fullscreen playback or recording |
| `autoplay=1` | Starts the 50-second film immediately |
| `cam=<name>` | Starts on a named shot: `hero`, `cliffs`, `village`, `waves`, `transition`, `bottle` |
| `t=<seconds>` | Opens paused at an exact timestamp (`0..50`) |
| `record=1` | Ultra frame-by-frame recording mode (4096 shadows, higher-res ocean, reflections and cloud steps, temporal motion blur) |

## The 50-second continuous take

| Time | Beat | What happens |
|---|---|---|
| **0–12 s** | Sunlit cliffs & sea arch | Fast low flight over deep cobalt-to-turquoise surf, photogrammetry limestone cliffs, coastal sea stacks, natural rock arch, lacy shore foam and wheeling gulls |
| **12–25 s** | Headland lighthouse & village | Curves around the bluff past the weathered striped lighthouse, verdigris copper dome and rotating Fresnel lantern into a sheltered Provençal cove of 3D-shuttered pastel houses, terracotta roofs, stone quay and moored fishing boats |
| **25–40 s** | Golden waves | Drops low over long rolling swells into the low golden sun — molten gold specular glitter, translucent backlit emerald wave crests and a banking pass through sunlit spray |
| **40–50 s** | The bottle reveal | Pulls smoothly backward through the curved glass into a quiet sunlit room, revealing the exact same live sea sealed inside a corked clear glass bottle resting on an oak windowsill with dancing water caustics |

![Headland red-and-white lighthouse overlooking the sunlit limestone bluff and village](media/02-lighthouse-headland.png)

![Terraced pastel Mediterranean fishing village and moored wooden boats in the turquoise harbour](media/03-fishing-village.png)

![Skimming low over backlit emerald and golden-glitter ocean waves into the low sun](media/04-golden-waves.png)

## How it works

- **One world, real scale continuity.** The coastline, photogrammetry cliffs, sea arch, lighthouse, harbour village, boats and interior ocean all live inside the bottle's exact mathematical cavity (`OceanMath.ts`). During the first 40 seconds, a seamless outer ocean skirt shares the identical spectral wave shader and extends to the horizon; during `39.4–44.2 s` it retracts smoothly into the curved glass meniscus while the underwater Beer-Lambert cross-section wall, hand-blown soda-glass bottle, natural cork and sunlit morning room enter frame.
- **GPU spectral ocean & real-time planar mirror reflections.** Twelve macro Gerstner waves run identically on GPU and CPU (so bobbing fishing boats, surf spray and low wave-crest camera passes track the exact water surface), layered with a live 36-harmonic periodic JONSWAP `HalfFloat` spectral normal & folding tile rendered every frame (`OceanSystem.ts`), a real-time planar mirror reflection pass reflecting the actual cliffs, village, boats and sky, Beer-Lambert depth absorption, backlit crest subsurface scattering and multi-lobe GGX sun glitter.
- **Photogrammetry cliffs, 3D architecture & HDRI IBL.** Decimated CC0 Poly Haven 3D coastal cliff and rock scans interlock seamlessly with a triplanar photoscanned limestone/turf terrain shader (`TerrainSystem.ts`). Every harbour townhouse is assembled with true 3D recessed reflective windows, projecting stone sills, slightly ajar wooden shutters, wrought-iron Juliet balconies and real clay roof tile PBR (`VillageSystem.ts`), lit by a 2K coastal sky PMREM HDRI and one unified directional sun.
- **Synthesized sound.** Built purely with Web Audio (`AudioSystem.ts`): velocity-reactive drone wind, layered ocean swells, foamy cliff surf and FM-formant gull calls pass through a low-pass glass barrier filter that drops from 16.5 kHz to 320 Hz as the camera crosses the glass, handing over to quiet morning room air and a 1 Hz mantel clock tick-tock. The same synth renders offline via `OfflineAudioContext` for `media/bottle-sea-film.mp4`.

## Visual verification

Built and checked across eight browser verification rounds (`npm run check`, Playwright + real Chrome GPU) comparing renders side by side against 16 real Wikimedia Commons photographs:

- **Zero console/page errors, zero must-fix exposure/clipping issues**, live playback and interactive windowsill/free-fly transitions verified automatically.
- **What still differs from the reference photos:** the coastal headland terrain mesh beneath the photogrammetry scans is lighter geometrically than lidar terrain at close inspection, the harbour village uses repeating 3D townhouse modules rather than unique centuries-old stonework, and the clear glass bottle uses analytical window-pane reflections and edge absorption rather than path-traced multi-bounce refraction so the scene stays interactive in real time.

## Re-rendering the film

```
npm run build
npm run record
```

`scripts/record-film.mjs` launches Chrome at 1920×1080 in `?hud=0&record=1`, saves the five hero PNG stills, renders the 50-second procedural soundtrack offline, and pipes 3,000 shutter-blurred frames into `ffmpeg` to produce `media/bottle-sea-film.mp4`.

## Credits

Built with [three.js](https://threejs.org) (MIT), Vite, Playwright, Blender CLI and FFmpeg.

### CC0 3D Photogrammetry Scans, PBR Materials & HDRI ([Poly Haven](https://polyhaven.com), CC0 1.0 Public Domain)

| Asset | Type | Source |
|---|---|---|
| `coastal_cliff_01`, `coastal_cliff_02`, `coastal_cliff_04` | 3D Photogrammetry Cliffs (decimated GLB) | [Poly Haven](https://polyhaven.com/models) (CC0) |
| `coast_rocks_01`, `coast_rocks_02`, `coast_rocks_05` | 3D Photogrammetry Coastal Reefs (decimated GLB) | [Poly Haven](https://polyhaven.com/models) (CC0) |
| `namaqualand_boulder_02` | 3D Photogrammetry Rock Monolith (decimated GLB) | [Poly Haven](https://polyhaven.com/models) (CC0) |
| `book_encyclopedia_set_01` | 3D Vintage Encyclopedia Books (decimated GLB) | [Poly Haven](https://polyhaven.com/models) (CC0) |
| `cliff_side`, `aerial_grass_rock`, `coast_sand_04` | 1K Photoscanned Coastal PBR Textures | [Poly Haven](https://polyhaven.com/textures) (CC0) |
| `clay_roof_tiles_03`, `beige_wall_001`, `large_sandstone_blocks_01` | 1K Photoscanned Architecture PBR Textures | [Poly Haven](https://polyhaven.com/textures) (CC0) |
| `oak_wood_planks`, `bark_brown_02` | 1K Photoscanned Timber & Bark PBR Textures | [Poly Haven](https://polyhaven.com/textures) (CC0) |
| `kloofendal_48d_partly_cloudy_puresky` | 2K Equirectangular Coastal Sky HDRI | [Poly Haven](https://polyhaven.com/hdris) (CC0) |

### Reference Photography (local visual targets only — not bundled in build)

All reference photographs are from Wikimedia Commons (licence texts: https://creativecommons.org/licenses/):

| Reference | Author | Licence |
|---|---|---|
| [Algarve in Portugal](https://commons.wikimedia.org/wiki/File%3AAlgarve_in_Portugal.jpg) | Nomadicdanes | CC BY-SA 3.0 |
| [Portugal - Algarve - arch in the cliffs (25151655793)](https://commons.wikimedia.org/wiki/File%3APortugal_-_Algarve_-_arch_in_the_cliffs_(25151655793).jpg) | muffinn from Worcester, UK | CC BY 2.0 |
| [Portugal - Algarve - arch in the cliffs (25778269795)](https://commons.wikimedia.org/wiki/File%3APortugal_-_Algarve_-_arch_in_the_cliffs_(25778269795).jpg) | muffinn from Worcester, UK | CC BY 2.0 |
| [Portugal - Algarve - cliffs near Lagos](https://commons.wikimedia.org/wiki/File%3APortugal_-_Algarve_-_cliffs_near_Lagos_(25151424773).jpg) | muffinn from Worcester, UK | CC BY 2.0 |
| [Farol Ponta da Piedade 02](https://commons.wikimedia.org/wiki/File%3AFarol_Ponta_da_Piedade_02.jpg) | Tony Bowden | CC BY-SA 2.0 |
| [Beachy Head and Lighthouse, East Sussex](https://commons.wikimedia.org/wiki/File%3ABeachy_Head_and_Lighthouse%2C_East_Sussex%2C_England_-_April_2010_crop_horizon_corrected.jpg) | Diliff, Papa Lima Whiskey | CC BY-SA 3.0 |
| [Rubh' a' Mhail lighthouse](https://commons.wikimedia.org/wiki/File%3ARubh'_a'_Mhail_lighthouse_(14207038833).jpg) | Odd Wellies | CC BY 2.0 |
| [Cassis harbour](https://commons.wikimedia.org/wiki/File%3ACassis_harbour.jpg) | Astronautilus | CC BY 2.0 |
| [Cassis harbour, Provence, France](https://commons.wikimedia.org/wiki/File%3ACassis_harbour%2C_Provence%2C_France_(6052513013).jpg) | Michal Osmenda | CC BY-SA 2.0 |
| [Yellow sea light](https://commons.wikimedia.org/wiki/File%3AYellow_sea_light.jpg) | Pdpics | CC BY-SA 3.0 |
| [Tel aviv port at dusk](https://commons.wikimedia.org/wiki/File%3ATel_aviv_port_at_dusk.jpg) | Someone35 | CC BY-SA 3.0 |
| [Beaches of Tel Aviv-Yaffo](https://commons.wikimedia.org/wiki/File%3ABeaches_of_Tel_Aviv-Yaffo.jpg) | Yair Haklai | CC BY-SA 3.0 |
| [Nelson's Ship in a Bottle 03](https://commons.wikimedia.org/wiki/File%3ANelson's_Ship_in_a_Bottle_03.jpg) | Mike Peel | CC BY-SA 4.0 |
| [Dülmen, Alte Brennerei Löhning](https://commons.wikimedia.org/wiki/File%3AD%C3%BClmen%2C_Alte_Brennerei_L%C3%B6hning_--_2015_--_8677-81.jpg) | Dietmar Rabich | CC BY-SA 4.0 |
| [Jenever bottles](https://commons.wikimedia.org/wiki/File%3AJenever_bottles_(11582691854).jpg) | Paul van de Velde | CC BY 2.0 |
| [2009-365-331 False Blues](https://commons.wikimedia.org/wiki/File%3A2009-365-331_False_Blues_(4167222995).jpg) | cogdogblog | CC BY 2.0 |

## Licence

MIT. See [LICENSE](LICENSE).
