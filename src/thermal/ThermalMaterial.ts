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
  /** Optional anatomical vertical heat gradient (cools lower legs/extremities) */
  extremityCooling?: boolean;
  /** Optional gentle wind sway for instanced grass */
  windSway?: boolean;
  /** Multi-biome terrain thermal variation (damp swales, grass, warm dirt trails) */
  terrainBiome?: boolean;
}

/**
 * Creates a temperature-encoded ShaderMaterial for thermal sensor rendering.
 * Optimized for 60 FPS WebGL with optional skeletal skinning and wind sway.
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
  } = options;

  const defines: Record<string, string> = {};
  if (extremityCooling) defines.USE_EXTREMITY_COOLING = '1';
  if (windSway) defines.USE_WIND_SWAY = '1';
  if (terrainBiome) defines.USE_TERRAIN_BIOME = '1';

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
          float sway = sin(uTime * 1.9 + position.x * 3.0 + position.z * 2.0) * 0.08;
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
        float baseT = mix(uTemp, uCoreTemp, pow(facing, 0.72));

        #ifdef USE_EXTREMITY_COOLING
          float legMask = smoothstep(0.05, 0.34, vLocalPos.y);
          float tipMask = 1.0 - smoothstep(0.55, 0.78, abs(vLocalPos.z)) * 0.22;
          baseT *= mix(0.74, 1.0, legMask) * tipMask;
        #endif

        #ifdef USE_TERRAIN_BIOME
          // Cool damp low swales/creek beds, warmer exposed hog-rooting trails
          float swale = smoothstep(-1.1, 0.6, vWorldPos.y);
          float trailWave = abs(sin(vWorldPos.x * 0.045 + sin(vWorldPos.z * 0.035) * 1.8));
          float dirtTrail = 1.0 - smoothstep(0.0, 0.14, trailWave);
          baseT = mix(0.11, baseT, swale);
          baseT = mix(baseT, 0.27, dirtTrail * 0.65);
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
