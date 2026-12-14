# Bottle Sea — Full Build Prompt

Build **Bottle Sea**: an interactive **Three.js + TypeScript + Vite** browser experience featuring a continuous, unbroken **50-second single-take drone flight** over a photoreal Mediterranean coastline that smoothly pulls back in the final 10 seconds to reveal the exact same live world sealed inside a corked clear glass bottle resting on a sunlit wooden windowsill.

---

## 1. Continuous 50-Second Single-Take Film (`CameraDirector.ts`)

Choreograph a smooth `C²` Catmull-Rom spline camera flight with **zero cuts and zero fades**, where something new enters frame every 3–4 seconds, featuring dynamic FOV (`46° → 51°` inside the sea, narrowing to `36°` for DSLR macro framing on the windowsill), banking drone roll, subtle flight micro-turbulence, and live wave-clearance clamping:

| Time | Act | Camera & Visual Beats |
|---|---|---|
| **0–12 s** | Sunlit Cliffs, Sea Stacks & Natural Arch | Fast low aerial sweep over deep cobalt-to-turquoise water toward sunlit coastal limestone cliffs, solid craggy offshore sea stacks, a natural stone sea arch, tight lacy breaking white surf, fine spray, and soaring gulls. The first frame must already stop the scroll. |
| **12–25 s** | Headland Lighthouse & Fishing Village | Rise and bank around the headland bluff past a weathered red-and-white striped masonry lighthouse (verdigris copper dome, iron gallery railing, rotating brass Fresnel lantern, courtyard parapet wall, keeper's cottage) into a sheltered crescent harbour of tightly packed 2- and 3-story pastel Provençal townhouses, terracotta tile roofs, a stone church campanile, sandstone quay seawall, oak timber fishing jetty, and moored wooden boats. |
| **25–40 s** | Golden-Hour Wave Skim | Drop low over open swells flying directly into the low WSW golden sun — blazing molten-gold specular wave glitter, translucent backlit emerald wave crests, sunlit spray, and a banking turn sweeping back to frame the full coastline. |
| **40–50 s** | Unbroken Glass Reveal | Pull smoothly backward through the curved bottle wall with no cut or fade — the outer horizon ocean retracts cleanly into the glass meniscus, a brief optical lens bend and thin specular glass rim sweep across the viewport, lighting shifts into warm morning daylight, and the camera holds for 2.8 s framing the corked clear glass bottle lying horizontally on a sunlit oak windowsill in a quiet room. |

---

## 2. One Shared World & Real Scale Continuity (`OceanMath.ts`)

- Build the entire coastline, cliffs, arch, sea stacks, lighthouse, harbour village, boats, gulls, and interior ocean strictly inside one shared mathematical bottle cavity (`BOTTLE_INNER_RADIUS = 55`, `BOTTLE_CENTER_Y = 8`, `BOTTLE_BASE_X = -116`, `BOTTLE_SHOULDER_START_X = 86`, `BOTTLE_NECK_START_X = 116`, `BOTTLE_LIP_X = 146`).
- Bake coastal bathymetry (depth, wave calm factor, shoreline proximity) into a shared `DataTexture`.
- Evaluate the exact same **12-component directional Gerstner wave spectrum** on both GPU (ocean surface + underwater bottle wall vertices) and CPU (bobbing fishing boats, spray heights, low wave-skim camera clearance).
- During `0–40 s`, extend the ocean seamlessly to the horizon using an outer ocean skirt sharing the identical wave shader; during `39.4–44.2 s` retract the skirt smoothly into the bottle rim while revealing the curved underwater water cross-section wall (`BackSide`, Beer-Lambert depth gradient, slanted underwater sunbeams, curved liquid meniscus).

---

## 3. CC0 Poly Haven Photogrammetry, 1K PBR & 2K HDRI (`assetLoader.ts`)

Use free **CC0 Poly Haven** assets (fully credited in `README.md`), decimated via Blender CLI into lightweight single-mesh GLBs with embedded JPEG PBR maps and loaded asynchronously in parallel with bottom-center bounding-box normalization:

- **3D Photogrammetry Cliffs & Coastal Rocks:** `coastal_cliff_01`, `coastal_cliff_02`, `coastal_cliff_04`, `coast_rocks_01`, `coast_rocks_02`, `coast_rocks_05`, `namaqualand_boulder_02` — strictly clean single-mesh solid scans placed at natural unstretched proportions with flat undersides grounded below water (zero floating rocks, zero shredded meshes, zero protruding thin edges).
- **3D Windowsill Prop:** `book_encyclopedia_set_01.glb` placed on the left side of the oak sill.
- **1K Photoscanned PBR Texture Sets** (`diff`, `nor_gl`, `arm`): `cliff_side`, `aerial_grass_rock`, `coast_sand_04`, `clay_roof_tiles_03`, `beige_wall_001`, `large_sandstone_blocks_01`, `oak_wood_planks`, `bark_brown_02`.
- **2K Coastal Sky HDRI:** `kloofendal_48d_partly_cloudy_puresky.hdr`, with raw linear radiance clamped to `<= 18.0` before `PMREMGenerator` conversion (`scene.environment`) so FP16 specular reflections never overflow to `Infinity`/`NaN`.

---

## 4. Core Rendering Systems

### Spectral Ocean & Real-Time Planar Reflections (`OceanSystem.ts`)
- Render a seamless **36-harmonic periodic JONSWAP `HalfFloat`** normal, elevation, and Jacobian folding tile every frame (`384×384` live, `512×512` record), sampled at 3 rotated incommensurate scales + near-camera capillary wind wavelets with grazing-distance horizon anti-aliasing.
- Render a real-time **mirrored planar reflection pass** across `y = 0` (`640×360` live, `1280×720` record) reflecting the actual cliffs, lighthouse, village, boats, and clouds, with `NaN`/`Inf` texel sanitization and polarized shallow-cove clarity.
- Combine Beer-Lambert spectral depth extinction over a sunlit sandy/caustic seabed, backlit emerald wave-crest subsurface scattering, multi-lobe GGX sun glitter, and tight lacy rock-hugging shoreline surf (no open-water foam blotches).

### Photogrammetry Cliffs & Triplanar Terrain (`TerrainSystem.ts`)
- Interlock the 3D photogrammetry cliff walls, natural sea arch, sea stacks, and low tidal reefs seamlessly with an undulating coastal terrain mesh shaded via **3-axis world-space triplanar PBR** (`cliff_side` color-graded to sunlit coastal limestone without duplicate sRGB gamma, `aerial_grass_rock` on plateau tops, `coast_sand_04` in coves, glossy dark wet splash zone at `y < 2.2 m`, and a smooth underwater abyss floor curve inside the bottle).
- Populate cliff tops and hillside slopes with ~2,100 instanced 6-plane volumetric Mediterranean coastal garrigue scrub clusters (with upward-blended normals to prevent dark backfaces), gnarled stone/olive pines (`bark_brown_02` curved `TubeGeometry` trunks), and Tuscan cypresses.

### 3D Recessed Harbour Village, Lighthouse & Fleet (`VillageSystem.ts`)
- Assemble 22 tightly packed 2- and 3-story Mediterranean townhouses curving along a dressed sandstone promenade seawall (`large_sandstone_blocks_01` with wet tidal waterline darkening), stepped retaining terraces, iron bollards, street lanterns, breakwater mole, and an oak timber fishing jetty.
- Give every house true **3D architectural depth**: stone foundation plinth, sun-drenched pastel Provençal limewash over `beige_wall_001` stucco, real `clay_roof_tiles_03` pitched gable roofs with overhangs and chimneys, projecting 3D stone sills, white frames/muntins, recessed reflective glass panes, slightly ajar angled 3D painted wooden shutters casting shadows, wrought-iron Juliet balconies, timber doors, canvas awnings, muted cafe umbrellas, and terracotta olive planters.
- Crown the upper terrace with a stone church campanile, place the weathered red-and-white striped lighthouse (verdigris copper dome, rotating brass Fresnel optic, courtyard parapet, keeper's cottage) on the headland, and moor 10 sleek 3.2:1 lofted wooden *pointu* and trawler boats bobbing on exact live waves.

### Unified Sky & Volumetric Clouds (`SkySystem.ts`)
- Use one unified WSW directional sun casting `PCFSoftShadowMap` shadows (`2048` live, `4096` record), paired with sky-tinted hemisphere fill and indoor morning bounce light.
- Render a linear-space Rayleigh + tightened Mie sky dome (vivid Mediterranean blue → rich amber/violet golden hour without blowing out white) with raymarched 3D cumulus clouds (`12` steps live, `28` steps record) featuring multi-octave billow erosion and silver-lining forward scattering.

### Living Wildlife & Particles (`LifeSystem.ts`)
- 20 anatomical 3D Herring Gulls (sculpted torso, splayed tail, 6-station cambered swept airfoil wings with two-joint elbow/wrist flapping shader, silver-grey mantle, white underside, charcoal wingtips, yellow beak) soaring in coastal flocks.
- Fine speckled cliff-surf and wave-crest spindrift mist, plus gently drifting golden morning room dust motes during the reveal.

### Hand-Blown Glass Bottle & Sunlit Morning Room (`BottleRoomSystem.ts`)
- Lathe-profiled double-shell clear soda-lime glass bottle (outer `FrontSide` + inner `BackSide` + delicate interior sky air veil) with hand-blown waviness, IOR 1.52 Fresnel, thick sea-green edge absorption at the punt base, shoulder, and rolled lip, and curved windowpane specular reflections, sealed by a normal-mapped natural cork stopper.
- Worn `oak_wood_planks` bullnose windowsill with animated shader-projected refractive water caustics, bottle contact shadow, and window mullion shadows.
- Quiet sunlit room with `beige_wall_001` lime-plaster walls, painted vintage sash woodwork, gently billowing translucent woven linen curtain, subtle additive morning sunbeams, out-of-focus DSLR morning sky + sunlit garden bokeh outside the window, the 3D encyclopedia book set on the left, and a lathe-turned speckled stoneware coffee mug on the right.

### Flicker-Free Post-Processing Pipeline (`PostFX.ts`)
- Full-resolution `HalfFloatType` MSAA `EffectComposer` (`2×` live, `4×` record) with:
  1. `RenderPass`
  2. **Pre-bloom FP16 `NaN`/`Inf` 4-neighbor sanitizer pass** (prevents any single degenerate triangle tangent or HDR spike from expanding across `UnrealBloomPass` into rectangular flashes)
  3. Selective high-threshold `UnrealBloomPass` (`threshold = 1.12`)
  4. Grading pass with brief glass-crossing optical barrel curvature + subtle rim chromatic dispersion, calibrated exposure, Narkowicz ACES Filmic tone mapping, and sRGB output encoding (`renderer` uses `NoToneMapping` + `LinearSRGBColorSpace` to avoid double tone-mapping)

---

## 5. Interactive Controls, Procedural Sound & UI

### UI & Controls (`index.html`, `main.ts`)
- Minimal low-anchored intro pill (`Loading coastal scans…` → `▶ Play Bottle Sea` once ready), compact frosted-glass bottom toolbar (Play/Pause, timeline scrubber, **Pull Back to Sill / Fly Into Bottle** toggle, Replay, Sound toggle), mobile directional touch pad in free-fly mode, and keyboard shortcuts:
  - `Space` — Play / pause film (or rise in free-fly)
  - `B` — Smoothly fly between windowsill orbit and inside-bottle free-fly anytime
  - `WASD` / Arrows + `Q` / `E` + `Shift` — Free-fly drone inside the bottle
  - Drag / Scroll — Steer drone in free-fly or orbit/zoom on the windowsill
  - `1`–`6` — Jump to composed camera presets (`hero`, `cliffs`, `village`, `waves`, `transition`, `bottle`)
  - `R` replay · `M` mute · `H` hide UI
- URL query options: `?hud=0` (hides all UI), `?autoplay=1`, `?cam=<preset>`, `?t=<seconds>`, `?record=1` (ultra recording quality).

### Synthesized Web Audio (`AudioSystem.ts`)
- 100% code-generated Web Audio: velocity-reactive drone wind, layered ocean swells, foamy cliff surf, and FM-formant gull calls routed through a low-pass glass barrier filter dropping smoothly from `16.5 kHz` to `320 Hz` as the camera exits the bottle, transitioning into quiet morning room ambience and a soft `1 Hz` mantel clock tick-tock.
- Render the exact same 50 s stereo soundtrack offline via `OfflineAudioContext` for MP4 muxing.

---

## 6. Verification, Recording & Documentation

- **Reference Photos (`refs/`):** Curate 16 real Wikimedia Commons reference photos across the four visual acts (cliffs, lighthouse/village, golden waves, glass bottle on windowsill) with `refs/CREDITS.md` and `refs/OBSERVATIONS.md`.
- **Visual Verification (`scripts/world-check.mjs`):** Launch Playwright + real Chrome GPU to capture all 6 key angles, verify 0 console/page errors, exposure/clipping metrics, live playback progression, interactive windowsill transitions, and inspect every shot against `refs/`.
- **1080p60 Film Recorder (`scripts/record-film.mjs`):** Render 5 ultra `1920×1080` PNG hero stills (`media/01-*.png`..`05-*.png`), synthesize the 50 s stereo WAV offline, capture 3,000 frames at `1920×1080 @ 60fps` (`?hud=0&record=1`) with equal-weight 2-tap GPU shutter motion blur, and pipe into FFmpeg to export `media/bottle-sea-film.mp4` (`H.264 + AAC`). Run a full 3,000-frame `ffmpeg signalstats` scan to confirm zero single-frame flicker.
- **Docs & Local Server:** Write `README.md` with controls, technical overview, screenshots, and full CC0 Poly Haven + Wikimedia Commons credits; keep `PROGRESS.md` up to date; serve locally via Vite preview without pushing to GitHub.
