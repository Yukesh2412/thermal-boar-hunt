import * as THREE from 'three';

export interface ThermalMaterialOptions {
  temperature: number; // 0.0 (coldest) .. 1.0 (hottest)
  coreTemperature?: number; // facing-camera core temp
  noiseScale?: number;
  noiseAmplitude?: number;
  transparent?: boolean;
  opacity?: number;
  side?: THREE.Side;
  skinned?: boolean;
  /** Anatomical wild-boar thermal heat map (vitals, spine insulation, cool hooves & wet snout) */
  extremityCooling?: boolean;
  /** Optional gentle wind sway for instanced grass */
  windSway?: boolean;
  /** Multi-biome terrain thermal variation (damp swales, grass, warm dirt trails) */
  terrainBiome?: boolean;
  /** Vertical heat gradient for real trees/bushes (warmer trunks, cooler canopy) */
  vegetationGradient?: boolean;
}

/**
 * Creates a temperature-encoded ShaderMaterial for thermal sensor rendering.
 * Optimized for 60 FPS WebGL with anatomical animal heat signatures,
 * skeletal skinning, wind sway, and multi-biome ground variation.
 */
export function createThermalMaterial(
  options: ThermalMaterialOptions
): THREE.ShaderMaterial {
  const {
    temperature,
    coreTemperature = temperature,
    noiseScale = 4.0,
    noiseAmplitude = 0.03,
    transparent = false,
    opacity = 1.0,
    side = THREE.FrontSide,
    skinned = false,
    extremityCooling = false,
    windSway = false,
    terrainBiome = false,
    vegetationGradient = false,
  } = options;

  const defines: Record<string, string> = {};
  if (extremityCooling) defines.USE_EXTREMITY_COOLING = '1';
  if (windSway) defines.USE_WIND_SWAY = '1';
  if (terrainBiome) defines.USE_TERRAIN_BIOME = '1';
  if (vegetationGradient) defines.USE_VEGETATION_GRADIENT = '1';

  return new THREE.ShaderMaterial({
    transparent,
    side,
    depthWrite: !transparent,
    defines,
    uniforms: {
      uTemp: { value: temperature },
      uCoreTemp: { value: coreTemperature },
      uNoiseScale: { value: noiseScale },
      uNoiseAmp: { value: noiseAmplitude },
      uOpacity: { value: opacity },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      #include <common>
      ${skinned ? '#include <skinning_pars_vertex>' : ''}
      uniform float uTime;

      varying vec3 vWorldPos;
      varying vec3 vLocalPos;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        vLocalPos = position;

        #include <beginnormal_vertex>
        ${skinned ? '#include <skinbase_vertex>' : ''}
        ${skinned ? '#include <skinnormal_vertex>' : ''}

        vec3 transformedNormal = objectNormal;
        vNormalView = normalize(normalMatrix * transformedNormal);

        #include <begin_vertex>
        ${skinned ? '#include <skinning_vertex>' : ''}

        #ifdef USE_WIND_SWAY
          float sway = sin(uTime * 1.9 + position.x * 3.0 + position.z * 2.0) * 0.085;
          transformed.x += sway * clamp(position.y, 0.0, 1.0);
        #endif

        vec4 worldPos = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          worldPos = instanceMatrix * worldPos;
        #endif
        worldPos = modelMatrix * worldPos;
        vWorldPos = worldPos.xyz;

        vec4 mvPosition = viewMatrix * worldPos;
        vViewDir = normalize(-mvPosition.xyz);

        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTemp;
      uniform float uCoreTemp;
      uniform float uNoiseScale;
      uniform float uNoiseAmp;
      uniform float uOpacity;

      varying vec3 vWorldPos;
      varying vec3 vLocalPos;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      // Fast procedural thermal micro-variation (zero 3D grid lookups)
      float fastThermalNoise(vec3 p) {
        float a = sin(p.x * 1.7 + sin(p.z * 1.3)) * cos(p.z * 1.9 + p.y * 2.1);
        float b = fract(sin(dot(floor(p * 3.0), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
        return a * 0.35 + (b - 0.5) * 0.65;
      }

      void main() {
        float facing = clamp(abs(dot(normalize(vNormalView), normalize(vViewDir))), 0.0, 1.0);
        // Stronger grazing-angle falloff gives natural 3D body contour in thermal vision
        float rimPower = ${extremityCooling ? '1.38' : '0.78'};
        float baseT = mix(uTemp, uCoreTemp, pow(facing, rimPower));

        #ifdef USE_VEGETATION_GRADIENT
          // Trees retain daytime warmth in lower trunks while upper leafy canopies cool fast at night
          float canopyMask = smoothstep(0.6, 3.2, vLocalPos.y);
          baseT = mix(0.28, 0.145, canopyMask);
        #endif

        #ifdef USE_EXTREMITY_COOLING
          // Local anatomical boar coordinates: y in [0..0.89], z in [-0.75..0.75] (+Z = snout)
          float y = vLocalPos.y;
          float z = vLocalPos.z;

          // 1. Thick bristle coat along back/spine insulates heat (mid-gray, not blown-out white)
          float spineMask = smoothstep(0.56, 0.82, y);
          float coatScale = mix(1.0, 0.68, spineMask);

          // 2. Cool lower legs/hooves (vascular dropoff toward ground)
          float legMask = smoothstep(0.06, 0.36, y);
          float legScale = mix(0.42, 1.0, legMask);

          // 3. Hot shoulder/neck/vitals core pocket (+Z = 0.05..0.44, mid height)
          float vitalsZ = exp(-pow((z - 0.22) / 0.26, 2.0));
          float vitalsY = exp(-pow((y - 0.50) / 0.16, 2.0));
          float vitalsBoost = vitalsZ * vitalsY * 0.24;

          // 4. Warm underbelly/armpit/groin thin-hair strip
          float bellyMask = exp(-pow((y - 0.34) / 0.09, 2.0)) * smoothstep(-0.45, 0.35, z);
          float bellyBoost = bellyMask * 0.14;

          // 5. Head/eye warmth vs distinctly cooler wet snout tip & rump/tail tip
          float eyeHeadBoost = exp(-pow((z - 0.48) / 0.14, 2.0)) * exp(-pow((y - 0.56) / 0.12, 2.0)) * 0.18;
          float wetSnoutCool = smoothstep(0.60, 0.74, z);
          float tailRumpCool = smoothstep(-0.48, -0.74, z);
          float tipScale = mix(1.0, 0.62, wetSnoutCool) * mix(1.0, 0.72, tailRumpCool);

          // 6. Subtle bristle/mud insulation mottling in local body space (moves with the boar)
          float coatPatch = sin(z * 14.0 + y * 9.0) * cos(vLocalPos.x * 16.0 - z * 7.0) * 0.065;
          float fineFur = sin(z * 42.0 + y * 28.0) * 0.025;

          baseT = (baseT * coatScale * legScale * tipScale) + vitalsBoost + bellyBoost + eyeHeadBoost + coatPatch + fineFur;
        #endif

        #ifdef USE_TERRAIN_BIOME
          // 1. Cool damp creek beds / low swales
          float swale = smoothstep(-1.35, 0.55, vWorldPos.y);
          baseT = mix(0.095, baseT, swale);

          // 2. Subtle agricultural crop/mower row striping common in real night hog fields
          float cropRows = sin(vWorldPos.x * 0.42 + vWorldPos.z * 0.06) * 0.014;
          baseT += cropRows * swale;

          // 3. Winding warmer hog-rooting dirt trail
          float trailWave = abs(sin(vWorldPos.x * 0.042 + sin(vWorldPos.z * 0.032) * 1.9));
          float dirtTrail = 1.0 - smoothstep(0.0, 0.13, trailWave);
          baseT = mix(baseT, 0.285, dirtTrail * 0.62);

          // 4. Patchy warm mud wallows & exposed soil pockets
          float wallow = smoothstep(0.68, 0.92, sin(vWorldPos.x * 0.085) * cos(vWorldPos.z * 0.075 + 0.8));
          baseT = mix(baseT, 0.30, wallow * 0.45);
        #endif

        float detail = fastThermalNoise(vWorldPos * uNoiseScale) * uNoiseAmp;

        float dist = length(cameraPosition - vWorldPos);
        float atmo = exp(-dist * 0.00055);
        float ambientT = 0.16;

        float finalT = mix(ambientT, clamp(baseT + detail, 0.0, 1.0), atmo);
        gl_FragColor = vec4(finalT, finalT, finalT, uOpacity);
      }
    `,
  });
}

export function setThermalTemperature(
  mat: THREE.ShaderMaterial,
  temp: number,
  coreTemp?: number
): void {
  mat.uniforms.uTemp.value = temp;
  mat.uniforms.uCoreTemp.value = coreTemp ?? temp;
}
