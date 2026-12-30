import * as THREE from 'three';

export const ThermalPostShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uPalette: { value: 0 }, // 0 = White-Hot, 1 = Black-Hot, 2 = Ironbow
    uAspect: { value: 16 / 9 },
    uScopeAmount: { value: 0.0 }, // 0 = unscoped / wide, 1 = full scope ADS
    uEyeReliefOffset: { value: new THREE.Vector2(0, 0) },
    uNucPulse: { value: 0.0 }, // 0..1 during shutter calibration
    uZoomFactor: { value: 1.5 },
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
    uniform float uZoomFactor;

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
      // Soft-knee thermal dynamic range so hot animal cores retain internal anatomical detail
      float x = clamp(t, 0.0, 1.0);
      float c = smoothstep(0.03, 0.99, x);
      // Gentle shoulder compression prevents 0.80..1.0 from clipping to flat solid white
      c = c / (c + (1.0 - c) * 0.72 + 0.08);
      c = pow(clamp(c, 0.0, 1.0), 0.96);

      if (pal == 1) {
        // Black-Hot: crisp dark charcoal-ink targets against cool slate-gray terrain
        float inv = 1.0 - c;
        return vec3(inv * 0.91, inv * 0.93, inv * 0.96);
      } else if (pal == 2) {
        return ironbow(c);
      }
      // White-Hot: cool deep-slate background, rich mid-gray bristle coat, crisp warm-white vitals
      return mix(vec3(0.04, 0.05, 0.07), vec3(0.95, 0.97, 0.99), c);
    }

    void main() {
      vec2 centered = vUv - 0.5;
      centered.x *= uAspect;

      // Subtle barrel distortion inside the optic tube
      float r2 = dot(centered, centered);
      vec2 distortedUv = vUv + (vUv - 0.5) * r2 * 0.12 * uScopeAmount;

      // Sample temperature + 4-tap neighbor sampling for both IR bloom & detail sharpening
      float temp = texture2D(tDiffuse, distortedUv).r;
      vec2 texel = vec2(0.0016, 0.0016 * uAspect);
      float n1 = texture2D(tDiffuse, distortedUv + vec2(texel.x, 0.0)).r;
      float n2 = texture2D(tDiffuse, distortedUv - vec2(texel.x, 0.0)).r;
      float n3 = texture2D(tDiffuse, distortedUv + vec2(0.0, texel.y)).r;
      float n4 = texture2D(tDiffuse, distortedUv - vec2(0.0, texel.y)).r;
      float neighborAvg = (n1 + n2 + n3 + n4) * 0.25;

      // Pulsar-style "Detail Boost" (unsharp mask) + restrained IR bloom only on true hotspots
      float detailBoost = (temp - neighborAvg) * 0.62;
      float hotBloom = max(0.0, neighborAvg - 0.84) * 0.14;
      temp = clamp(temp + detailBoost + hotBloom, 0.0, 1.0);

      // Micro-bolometer sensor grain + faint horizontal scanlines
      float grain = (hash12(distortedUv * 720.0 + fract(uTime * 17.0) * 100.0) - 0.5) * 0.026;
      float scanline = sin(distortedUv.y * 620.0) * 0.007;
      temp = clamp(temp + grain - scanline, 0.0, 1.0);

      // NUC shutter calibration pulse
      temp = mix(temp, 0.48, uNucPulse * 0.65);

      vec3 col = mapPalette(temp, uPalette);

      // Crisp thermal optic reticle when scoped in
      if (uScopeAmount > 0.25) {
        vec2 p = centered;
        float px = length(p);
        float lineThickness = 0.0018;

        // Crosshair with center gap
        float hLine = step(abs(p.y), lineThickness) * step(0.016, abs(p.x)) * step(abs(p.x), 0.24);
        float vLine = step(abs(p.x), lineThickness) * step(0.016, abs(p.y)) * step(abs(p.y), 0.24);

        // Center aiming dot
        float centerDot = step(px, 0.0032);

        // BDC / Mil-dot stadia ticks along lower vertical & horizontal axes
        float tickH = 0.0;
        for (int i = 1; i <= 4; i++) {
          float fi = float(i) * 0.045;
          tickH += step(abs(abs(p.x) - fi), 0.0015) * step(abs(p.y), 0.008);
          tickH += step(abs(p.y + fi), 0.0015) * step(abs(p.x), 0.009 + float(i) * 0.002);
        }

        float reticleMask = clamp(hLine + vLine + centerDot + tickH, 0.0, 1.0) * smoothstep(0.25, 0.75, uScopeAmount);
        // Contrast-adaptive reticle color (black on Black-Hot/White-Hot highlight, bright cyan/amber otherwise)
        vec3 reticleCol = (uPalette == 1) ? vec3(0.05, 0.95, 0.45) : vec3(0.95, 0.25, 0.18);
        col = mix(col, reticleCol, reticleMask * 0.88);
      }

      // Scope tube vignette + eye-relief shadow (responsive to portrait & landscape mobile screens)
      float maxFitRadius = min(0.45, uAspect * 0.46);
      float scopeRadius = mix(1.25, maxFitRadius, uScopeAmount);
      vec2 eyePos = centered - uEyeReliefOffset;
      float eyeDist = length(eyePos);
      float vignette = 1.0 - smoothstep(scopeRadius - 0.025, scopeRadius + 0.015, eyeDist);

      // Subtle outer ocular ring when scoped
      float ring = smoothstep(scopeRadius - 0.02, scopeRadius - 0.005, eyeDist) *
                   (1.0 - smoothstep(scopeRadius - 0.005, scopeRadius + 0.01, eyeDist));
      col = mix(col, vec3(0.06, 0.07, 0.08), ring * uScopeAmount * 0.7);
      col *= mix(0.88, 1.0, vignette);
      col *= mix(1.0, vignette, uScopeAmount * 0.97);

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};
