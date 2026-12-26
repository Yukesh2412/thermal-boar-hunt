# Thermal Boar Hunt — Architecture, Performance & Recreation Blueprint

> **Purpose:** Complete technical blueprint and self-contained LLM prompt for building or upgrading a 60 FPS WebGL **Thermal Vision Boar Hunting** simulator inspired by Pulsar Thermion / `ThermalFeed` ASMR night-hunting footage. Zero arcade fluff (no landing pages, points, or dashboards) — direct-to-optic immersion.

---

## 1. Tech Stack

- **Renderer & 3D**: `three` (`WebGLRenderer`, `EffectComposer`, `RenderPass`, `ShaderPass`, `GLTFLoader`, `SkeletonUtils`)
- **Language & Tooling**: TypeScript + Vite + Vitest
- **Audio**: **Hybrid Sample + Procedural Web Audio API** — real CC0 recordings (`public/sfx/boar_grunt.ogg`, `boar_squeal.ogg`, `rifle_fire.ogg`, `bolt_chamber.wav`, `mag_reload.wav`) decoded into `AudioBuffer`s and shaped via suppressor lowpass, distance air-absorption, stereo panning, and 2-tap woodline echoes (with procedural synthesis fallbacks).
- **3D Assets**: CC0 rigged wild boar (`public/models/wild-boar.glb`, ~6.3k tris / 398 KB) + CC0 instanced vegetation (`oak-tree.glb` 85 KB, `pine-tree.glb` 35 KB, `bush.glb` 40 KB) decimated via `gltf-transform` + `meshoptimizer`, stripping unused RGB textures.

---

## 2. Module Map

| File | Responsibility |
| :--- | :--- |
| `src/types.ts` | Core enums & interfaces (`ThermalPalette`, `BoarBehaviorState`, `HitZone`, `RifleConfig`, `RifleStatus`) |
| `src/thermal/ThermalMaterial.ts` | Temperature-encoded `ShaderMaterial` supporting `SkinnedMesh` (`#include <skinning_vertex>`), instanced wind sway (`USE_WIND_SWAY`), anatomical extremity cooling (`USE_EXTREMITY_COOLING`), and fast procedural micro-noise |
| `src/thermal/ThermalShader.ts` | Post-processing FLIR `ShaderPass`: White-Hot / Black-Hot / Ironbow palettes, unsharp-mask detail boost, IR bloom, micro-bolometer grain, NUC shutter pulse, scope barrel distortion, Mil-Dot/BDC reticle, and recoil eye-relief vignette |
| `src/ballistics/Ballistics.ts` | External ballistics solver (`computeZeroPitch`, `stepBallisticState` with gravity + quadratic drag + wind, `intersectSegmentSphere`) |
| `src/weapons/SuppressedRifle.ts` | 3D suppressed bolt-action rifle, `.308 SUP` (760 m/s) vs `.300 SUB` (320 m/s, `T`) ammo toggle, suppressor thermal heating/cooling, 3-stage bolt cycling (`B`), magazine reload (`R`), hot brass ejection & cooling, zoom (`1.5x–12x`), heartbeat breath hold (`Shift`), and zeroing (`50–200m`) |
| `src/animals/BoarSimulation.ts` | `GLTFLoader` + `SkeletonUtils.clone` sounder AI (`GRAZING`, `ALERT`, `FLEEING`, `WOUNDED`, `DOWNED`), 4-zone hitboxes (`HEAD` instant drop, `VITALS` collapse + arterial spray, `BODY` hunched struggle, `LIMBS` 3-legged limping run), momentum skid/tumble, thermal blood shards & cooling ground blood spills, breath vapor, and post-mortem cooling |
| `src/audio/AsmrAudioEngine.ts` | Hybrid real-sample + procedural Web Audio ASMR & spatial foley: real rifle/bolt/mag/boar recordings shaped with suppressor filtering, air-absorption lowpass, stereo panner, 2-tap woodline echo, heartbeat pulse, and night crickets/wind |
| `src/world/NightField.ts` | Deterministic terrain (`getTerrainHeight(x, z)` with distant ridgeline), multi-biome thermal ground (`USE_TERRAIN_BIOME` cool swales + warm hog trails), wind-swaying crossed-blade grass, instanced `oak-tree.glb` / `pine-tree.glb` / `bush.glb`, fence posts, hay bales, fallen logs, and warm field rocks |
| `src/ui/OpticHud.ts` | Minimal Pulsar-style edge telemetry (`WH/BH/IR`, zoom, zero, wind, `LRF`, chamber/mag) |
| `src/main.ts` | Game loop, PointerLock, breathing sway, projectile stepping, stereo pan calculation, and LRF raycasting |

---

## 3. Performance Budgets (60 FPS WebGL)

1. **GLB Decimation**: Keep skinned animal meshes under **10,000 triangles** (~400 KB) and strip RGB textures when using a thermal shader.
2. **Pixel Ratio**: Cap `renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25))` — authentic to 640×480 / 1024×768 thermal sensors and saves ~60% fragment work on HiDPI screens.
3. **Fragment Shader ALU**: Avoid multi-octave 3D `valueNoise` per pixel; use fast trigonometric + single hash detail.
4. **Shared Materials & Pooling**: Reuse a single `ShaderMaterial` for dust/smoke particles and cap active particles (`<= 48`).

---

## 4. Master Prompt for Future LLM Recreation / Upgrades

Copy and paste the prompt below into any coding LLM to recreate or extend this project:

```text
Build a 60 FPS WebGL Thermal Vision Boar Hunting simulator in TypeScript + Three.js + Vite + Vitest with zero arcade fluff (no landing page, no points/score, no dashboard — open directly into the thermal optic).

Requirements:
1. True Thermal Imaging Pipeline:
   - Render scene temperature (0.0..1.0) via a custom ShaderMaterial supporting Three.js SkinnedMesh (#include <skinning_pars_vertex>, #include <skinning_vertex>), instanced wind sway, and anatomical extremity cooling (torso/head hotter than hooves/snout).
   - Post-process with EffectComposer + ShaderPass: White-Hot, Black-Hot, and Ironbow palettes, unsharp-mask detail boost, hot-target IR bloom, micro-bolometer noise, NUC shutter calibration pulse, Mil-Dot/BDC reticle, and recoil eye-relief vignette.
   - Cap devicePixelRatio <= 1.25 and use fast procedural fragment noise for 60 FPS.

2. Physical ASMR Rifle & Ballistics:
   - Suppressed bolt-action rifle with realistic external ballistics (gravity, quadratic drag, wind drift, iterative zeroing 50m–200m).
   - Manual bolt cycle (B) ejecting hot brass that cools on the terrain, reload (R), variable zoom (1.5x–12x), breath hold (Shift), and suppressor heat buildup/cooldown.

3. Rigged Wild Boar Sounder Simulation:
   - Load a decimated (<10k tris) CC0 rigged wild-boar.glb with idle, walk, run, sniff, and death animations via GLTFLoader + SkeletonUtils.clone.
   - Implement GRAZING, ALERT, FLEEING, WOUNDED (limping/suffering with erratic speed & squeals before collapse), and DOWNED (forward momentum skid/tumble if shot while sprinting + gradual thermal cooling).
   - Use anatomical hit spheres (HEAD, VITALS, BODY) and spawn thermal dust/breath puffs.

4. Procedural ASMR Web Audio & Distance Echoing:
   - Synthesize all audio with Web Audio API: suppressed shot + treeline echo, metallic bolt/mag/NUC clicks, boar squeals (shot/wounded) and grunts (alert/flee), delayed meaty vs dirt impacts, and night crickets/wind.
   - Route distant sounds through a distance-attenuated air-absorption lowpass filter, stereo panner, and 2-tap woodline echo.

5. Realistic Night Field:
   - Rolling terrain height function shared across world, boars, and ballistics; wind-swaying grass, multi-tier woodline trees, fence posts, hay bales, and warm boulders.
```
