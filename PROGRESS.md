# Bottle Sea — Progress Log

## Status: DONE (v3.4 Photogrammetry + PBR + 2K HDRI Release)

### Completed Milestones
- [x] Curated 16 real Wikimedia Commons reference photographs (`refs/{cliffs,village,waves,bottle}/`, `refs/CREDITS.md`, `refs/OBSERVATIONS.md`).
- [x] Downloaded and decimated (Blender 5.2.2 CLI) CC0 Poly Haven 3D coastal photogrammetry scans (`coastal_cliff_01/02/04.glb`, `coast_rocks_01/02/05.glb`, `namaqualand_boulder_02.glb`, `book_encyclopedia_set_01.glb`), eight 1K photoscanned PBR texture sets, and 2K coastal sky HDRI (`kloofendal_48d_partly_cloudy_puresky.hdr`).
- [x] GPU 36-harmonic periodic JONSWAP `HalfFloat` spectral ocean tile + real-time planar mirror reflections + Beer-Lambert shallow turquoise/cobalt optics + smooth oceanic bottle cross-section (`src/systems/OceanSystem.ts`).
- [x] Real CC0 3D photogrammetry coastal cliffs, grounded unstretched sea stacks, natural sea arch, seamless triplanar limestone/turf/sand terrain shader & lush coastal vegetation (`src/systems/TerrainSystem.ts`).
- [x] True 3D recessed Provençal village architecture (3D windows, frames, sills, ajar shutters, iron balconies, clay roof tiles, sun-drenched pastel limewash), weathered copper-dome headland lighthouse, stone quay, timber jetty & moored wooden fishing fleet (`src/systems/VillageSystem.ts`).
- [x] Hand-blown glass bottle, fractured natural cork, Poly Haven oak windowsill with animated water caustics, 3D Encyclopedia book stack, speckled ceramic mug & sunlit morning window (`src/systems/BottleRoomSystem.ts`).
- [x] Passed `world-check` v3.4 (`run-2026-12-13T12-37-17`): 0 console/page errors, 0 must-fix issues, visually verified all 6 shots against `refs/`.
- [x] Rendered final 1920×1080 60fps 50-second film with synthesized stereo soundtrack (`media/bottle-sea-film.mp4`) and 5 ultra 1920×1080 PNG hero stills (`media/01-*.png`..`05-*.png`).
- [x] Updated `README.md` with full CC0 Poly Haven + Wikimedia Commons attribution.
- [x] Live local production server running on `http://127.0.0.1:4175/`.
