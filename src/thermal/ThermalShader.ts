import * as THREE from 'three';

/**
 * Final thermal sensor pass.
 *
 * Keeps the cheap RGBA8 pipeline and native-DOM reticle, and restores the
 * pixel-accurate detail boost (unsharp mask) that gives thermal targets their
 * crisp silhouettes. Unlike the old fixed-UV filter, the neighbor offsets are
 * one scene-target texel so sharpening strength stays consistent at any
 * render resolution.
 */
export const ThermalPostShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uPalette: { value: 0 }, // 0 = White-Hot, 1 = Black-Hot, 2 = Ironbow
    uAspect: { value: 16 / 9 },
    uScopeAmount: { value: 0.0 }, // 0 = unscoped / wide, 1 = full scope ADS
    uEyeReliefOffset: { value: new THREE.Vector2(0, 0) },
    uNucPulse: { value: 0.0 }, // 0..1 during shutter calibration
    uTexelSize: { value: new THREE.Vector2(1 / 1280, 1 / 720) },
  },

  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,

  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform int uPalette;
    uniform float uAspect;
    uniform float uScopeAmount;
    uniform vec2 uEyeReliefOffset;
    uniform float uNucPulse;
    uniform vec2 uTexelSize;

    varying vec2 vUv;

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    vec3 ironbow(float t) {
      t = clamp(t, 0.0, 1.0);
      if (t < 0.22) {
        return mix(vec3(0.03, 0.02, 0.09), vec3(0.28, 0.04, 0.45), t / 0.22);
      } else if (t < 0.48) {
        return mix(vec3(0.28, 0.04, 0.45), vec3(0.84, 0.12, 0.15), (t - 0.22) / 0.26);
      } else if (t < 0.76) {
        return mix(vec3(0.84, 0.12, 0.15), vec3(0.98, 0.72, 0.08), (t - 0.48) / 0.28);
      }
      return mix(vec3(0.98, 0.72, 0.08), vec3(1.0, 1.0, 0.96), (t - 0.76) / 0.24);
    }

    vec3 mapPalette(float t, int pal) {
      // Soft-knee thermal dynamic range so hot animal cores retain internal detail.
      float x = clamp(t, 0.0, 1.0);
      float c = smoothstep(0.03, 0.99, x);
      c = c / (c + (1.0 - c) * 0.72 + 0.08);
      c = pow(clamp(c, 0.0, 1.0), 0.96);

      if (pal == 1) {
        float inv = 1.0 - c;
        return vec3(inv * 0.91, inv * 0.93, inv * 0.96);
      } else if (pal == 2) {
        return ironbow(c);
      }
      return mix(vec3(0.04, 0.05, 0.07), vec3(0.95, 0.97, 0.99), c);
    }

    void main() {
      vec2 centered = vUv - 0.5;
      centered.x *= uAspect;

      // Subtle barrel distortion inside the optic tube.
      float r2 = dot(centered, centered);
      vec2 distortedUv = vUv + (vUv - 0.5) * r2 * 0.12 * uScopeAmount;

      // Central temperature + 4-tap local contrast sharpening. Offsets are in
      // scene-target texels, so edges stay crisp at every adaptive resolution.
      float temp = texture2D(tDiffuse, distortedUv).r;
      vec2 texel = uTexelSize;
      float n1 = texture2D(tDiffuse, distortedUv + vec2(texel.x, 0.0)).r;
      float n2 = texture2D(tDiffuse, distortedUv - vec2(texel.x, 0.0)).r;
      float n3 = texture2D(tDiffuse, distortedUv + vec2(0.0, texel.y)).r;
      float n4 = texture2D(tDiffuse, distortedUv - vec2(0.0, texel.y)).r;
      float neighborAvg = (n1 + n2 + n3 + n4) * 0.25;

      // Pulsar-style detail boost + restrained bloom on true hotspots.
      float detailBoost = (temp - neighborAvg) * 0.62;
      float hotBloom = max(0.0, neighborAvg - 0.84) * 0.14;
      temp = clamp(temp + detailBoost + hotBloom, 0.0, 1.0);

      // Micro-bolometer sensor grain + faint horizontal scanlines.
      float grain = (hash12(distortedUv * 720.0 + fract(uTime * 17.0) * 100.0) - 0.5) * 0.026;
      float scanline = sin(distortedUv.y * 620.0) * 0.007;
      temp = clamp(temp + grain - scanline, 0.0, 1.0);

      // NUC shutter calibration pulse.
      temp = mix(temp, 0.48, uNucPulse * 0.65);

      vec3 col = mapPalette(temp, uPalette);

      // Scope tube vignette + eye-relief shadow (responsive to portrait & landscape).
      float maxFitRadius = min(0.45, uAspect * 0.46);
      float scopeRadius = mix(1.25, maxFitRadius, uScopeAmount);
      vec2 eyePos = centered - uEyeReliefOffset;
      float eyeDist = length(eyePos);
      float vignette = 1.0 - smoothstep(scopeRadius - 0.025, scopeRadius + 0.015, eyeDist);

      // Subtle outer ocular ring when scoped.
      float ring = smoothstep(scopeRadius - 0.02, scopeRadius - 0.005, eyeDist) *
                   (1.0 - smoothstep(scopeRadius - 0.005, scopeRadius + 0.01, eyeDist));
      col = mix(col, vec3(0.06, 0.07, 0.08), ring * uScopeAmount * 0.7);
      col *= mix(0.88, 1.0, vignette);
      col *= mix(1.0, vignette, uScopeAmount * 0.97);

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};
