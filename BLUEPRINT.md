# Thermal Boar Hunt — Architecture, Performance & Recreation Blueprint

> **Purpose:** Complete technical blueprint and self-contained LLM prompt for building or upgrading a 60 FPS WebGL **Thermal Vision Boar Hunting** simulator inspired by Pulsar Thermion / `ThermalFeed` ASMR night-hunting footage. Zero arcade fluff (no landing pages, points, or dashboards) — direct-to-optic immersion.

---

## 1. Tech Stack

- **Renderer & 3D**: `three` (`WebGLRenderer`, `EffectComposer`, `RenderPass`, `ShaderPass`, `GLTFLoader`, `SkeletonUtils`)
- **Language & Tooling**: TypeScript + Vite + Vitest
- **Audio**: **Real-Recording Sample + Web Audio API** — CC0 real recordings: the `.308 SUP` shot is the approved open-field variant `rifle_shot_wild.ogg` (RAW silenced shot `rifle_shot_sub.ogg` pitched +3 st with 7 balanced dry echoes baked in; no synthetic ting/bell/crack); `.300 SUB` uses the raw `rifle_shot_sub.ogg` low-passed. Bolt cycle (`bolt_unlock.ogg`, `bolt_pull.ogg`, `bolt_lock.ogg`, Mosin Nagant), magazine swap (`rifle_mag_out.ogg`, `rifle_mag_in.ogg`, Sauer 404), `.30` shell bounce takes (`shell_30_01.ogg`, `shell_30_02.ogg`, Danwardvs) with close-mic brass (`brass_casing_01.ogg`, `brass_casing_02.ogg`) as trace/fallback, plus real boar recordings (`boar_grunt.ogg`, `boar_squeal.ogg`) and separate CC0 night-nature environment recordings (`night_crickets.ogg`, `owl_hoot.ogg`, `grass_rustle.ogg`). Environment ambience is **never baked into gun/foley samples**; it stays on its own layer. Shared **Outdoor Field `ConvolverNode`** impulse response (bypassed for the baked-echo wild shot to avoid doubling), distance air-absorption, stereo panning, and discrete vocalization cooldown gates. Sources and licenses are listed in `public/sfx/CREDITS.md`; preserved draft renders/scripts live in `audio-lab/`.
- **3D Assets**: CC0 rigged wild boar (`public/models/wild-boar.glb`, ~6.3k tris / 398 KB) + CC0 instanced vegetation (`oak-tree.glb` 85 KB, `pine-tree.glb` 35 KB, `bush.glb` 40 KB) decimated via `gltf-transform` + `meshoptimizer`, stripping unused RGB textures.

---

## 2. Module Map

| File | Responsibility |
| :--- | :--- |
| `src/types.ts` | Core enums & interfaces (`ThermalPalette`, `BoarBehaviorState`, `HitZone`, `RifleConfig`, `RifleStatus`) |
| `src/thermal/ThermalMaterial.ts` | Temperature-encoded `ShaderMaterial` supporting `SkinnedMesh` (`#include <skinning_vertex>`), instanced wind sway (`USE_WIND_SWAY`), multi-zone anatomical boar heat signature (`USE_EXTREMITY_COOLING`: cool spine bristle insulation, hot neck/vitals/belly/eye pockets, cool wet snout & dark hooves, grazing-angle rim falloff), and multi-biome terrain (`USE_TERRAIN_BIOME`) |
| `src/thermal/ThermalShader.ts` | Post-processing FLIR `ShaderPass`: White-Hot / Black-Hot / Ironbow palettes with soft-knee IR dynamic range (prevents solid-white clipping), Pulsar-style detail boost, restrained hot-spot IR bloom, micro-bolometer grain, NUC shutter pulse, scope barrel distortion, Mil-Dot/BDC reticle, and recoil eye-relief vignette |
| `src/ballistics/Ballistics.ts` | External ballistics solver (`computeZeroPitch`, `stepBallisticState` with gravity + quadratic drag + wind, `intersectSegmentSphere`) |
| `src/weapons/SuppressedRifle.ts` | 3D suppressed bolt-action rifle, `.308 SUP` (760 m/s) vs `.300 SUB` (320 m/s, `T`) ammo toggle, suppressor thermal heating/cooling, 3-stage bolt cycling (`B`), magazine reload (`R`), hot brass ejection & cooling, long-range zoom (`1.5x–20x`), heartbeat breath hold (`Shift`), and zeroing (`50–400m`) |
| `src/animals/BoarSimulation.ts` | `GLTFLoader` + `SkeletonUtils.clone` sounder AI (`GRAZING`, `ALERT`, `FLEEING`, `WOUNDED`, `DOWNED`) with sounder cohesion & 230m long-range sounder, terrain-slope alignment, turn-bank leaning, smooth acceleration, `AnimationAction` weight-safe blending, staggered reaction delays, near-miss bullet whiz startle, 4-zone hitboxes (`HEAD` instant drop, `VITALS` collapse + arterial spray, `BODY` hunched struggle, `LIMBS` 3-legged limping zig-zag run), forward tumble/skid on high-speed takedowns, discrete vocalization scheduling, thermal blood shards & cooling ground blood spills, breath vapor, and post-mortem cooling |
| `src/audio/AsmrAudioEngine.ts` | Real-recording + Web Audio ASMR & spatial foley: approved dry open-field `.308 SUP` shot (`rifle_shot_wild.ogg`, RAW +3 st + balanced echoes, playbackRate 1, no reverb doubling) with held-back procedural fallback, low-passed `.300 SUB` shot (`rifle_shot_sub.ogg`), `.300 SUB` Doppler bullet zip, real bolt/reload/mag foley, `.30` shell-bounce takes (`shell_30_01/02.ogg`) + close-mic brass trace/fallback, zone-aware visceral `BOAR` impacts (bone/hide slap + wet cavitation thump) & `DIRT` impacts (turf thud + gravel spray + stone ricochet), close-mic breath inhale/exhale, ADS cheek-weld brush, 3-tick turret clicks, real `night_crickets.ogg` / `owl_hoot.ogg` / `grass_rustle.ogg`, boar recordings, shared `ConvolverNode` outdoor field reverb, air-absorption lowpass, stereo panner, discrete grunt/squeal cooldown gating, and heartbeat pulse |
| `src/world/NightField.ts` | Deterministic `1000m × 1000m` (`160×160` grid) ranch terrain (`getTerrainHeight(x, z)` + `getTerrainNormal(x, z)`) with winding drainage swale, crop-row striping, warm mud wallows & distant ridgeline; 3,600 clustered 4-blade wind-swaying grass tufts; 145 instanced `oak-tree.glb` / `pine-tree.glb` with trunk-to-canopy thermal gradients (`USE_VEGETATION_GRADIENT`); 115 wind-swaying `bush.glb` clusters; railed mid-field fence line; hay bales; fallen logs; and warm field rocks |
| `src/ui/OpticHud.ts` | Responsive Pulsar-style edge telemetry (`clamp()` sizing + safe-area insets, `WH/BH/IR`, zoom, zero, wind, `LRF` up to `900m`, chamber/mag) |
| `src/ui/MobileControls.ts` | Seamless mobile touch controls: `FS`/`EXIT` fullscreen toggle (with landscape orientation lock), vertical continuous zoom slider (`1.5x–20x`, responsive height), drag-to-aim, 2-finger pinch-to-zoom, haptic vibration (`navigator.vibrate`), and safe-area thumb-edge buttons |
| `src/main.ts` | Game loop (`far: 1200`), PointerLock + mobile touch input, breathing sway, projectile stepping (`5.5s` max age), near-miss whiz checks, stereo pan calculation, and LRF raycasting (`900m`) |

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
