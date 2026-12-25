import * as THREE from 'three';

export interface WeatherUniforms {
  uTime: { value: number };
  uSnowAmount: { value: number };
  uWetness: { value: number };
  uRainIntensity: { value: number };
  uNightFactor: { value: number };
  uWindowWarmth: { value: number };
}

export const weatherUniforms: WeatherUniforms = {
  uTime: { value: 0 },
  uSnowAmount: { value: 0 },
  uWetness: { value: 0 },
  uRainIntensity: { value: 0 },
  uNightFactor: { value: 0 },
  uWindowWarmth: { value: 1.0 },
};

export interface WeatherShaderOptions {
  snowScale?: number;
  wetScale?: number;
  puddleScale?: number;
  key?: string;
}

/**
 * Injects physically-coupled snow accumulation and rain wetness/puddles
 * into standard/physical Three.js materials via onBeforeCompile.
 */
export function applyWeatherShader(
  material: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial,
  opts: WeatherShaderOptions = {}
): void {
  const snowScale = opts.snowScale ?? 1.0;
  const wetScale = opts.wetScale ?? 0.85;
  const puddleScale = opts.puddleScale ?? 0.65;
  const cacheKey = opts.key ?? `weather_${snowScale}_${wetScale}_${puddleScale}`;

  material.customProgramCacheKey = () => cacheKey;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSnowAmount = weatherUniforms.uSnowAmount;
    shader.uniforms.uWetness = weatherUniforms.uWetness;
    shader.uniforms.uWTime = weatherUniforms.uTime;
    shader.uniforms.uSnowScale = { value: snowScale };
    shader.uniforms.uWetScale = { value: wetScale };
    shader.uniforms.uPuddleScale = { value: puddleScale };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWeatherWPos;
        varying vec3 vWeatherWNorm;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 wPosWeather = vec4( transformed, 1.0 );
        #ifdef USE_INSTANCING
          wPosWeather = instanceMatrix * wPosWeather;
        #endif
        wPosWeather = modelMatrix * wPosWeather;
        vWeatherWPos = wPosWeather.xyz;
        vec3 wNormWeather = objectNormal;
        #ifdef USE_INSTANCING
          wNormWeather = mat3( instanceMatrix ) * wNormWeather;
        #endif
        vWeatherWNorm = normalize( mat3( modelMatrix ) * wNormWeather );`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uSnowAmount;
        uniform float uWetness;
        uniform float uWTime;
        uniform float uSnowScale;
        uniform float uWetScale;
        uniform float uPuddleScale;
        varying vec3 vWeatherWPos;
        varying vec3 vWeatherWNorm;

        float wHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }
        float wNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = wHash(i);
          float b = wHash(i + vec2(1.0, 0.0));
          float c = wHash(i + vec2(0.0, 1.0));
          float d = wHash(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float wUp = clamp(vWeatherWNorm.y, 0.0, 1.0);
        float wN1 = wNoise(vWeatherWPos.xz * 0.14);
        float wN2 = wNoise(vWeatherWPos.xz * 0.48 + vec2(13.7, 9.2));
        float wWet = clamp(uWetness * uWetScale, 0.0, 1.0);
        if (wWet > 0.01) {
          float wetDarken = mix(1.0, 0.62, wWet * (0.45 + 0.55 * wUp));
          diffuseColor.rgb *= wetDarken;
        }
        float wSnowAmt = clamp(uSnowAmount * uSnowScale, 0.0, 1.0);
        if (wSnowAmt > 0.01) {
          float snowSlope = smoothstep(0.42, 0.84, wUp + (wN2 - 0.5) * 0.22);
          float snowPatch = smoothstep(0.18, 0.65, wN1 * 0.65 + wN2 * 0.35 + wSnowAmt * 0.65 - 0.15);
          float snowMask = clamp(snowSlope * snowPatch * smoothstep(0.02, 0.45, wSnowAmt), 0.0, 1.0);
          vec3 snowCol = mix(vec3(0.84, 0.88, 0.94), vec3(0.95, 0.97, 1.0), wN2);
          diffuseColor.rgb = mix(diffuseColor.rgb, snowCol, snowMask * 0.94);
        }`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float rUp = clamp(vWeatherWNorm.y, 0.0, 1.0);
        float rWet = clamp(uWetness * uWetScale, 0.0, 1.0);
        if (rWet > 0.01) {
          float pN = wNoise(vWeatherWPos.xz * 0.11 + vec2(4.2, -7.1));
          float puddle = smoothstep(0.42, 0.72, pN + rWet * 0.18) * smoothstep(0.85, 0.98, rUp) * uPuddleScale;
          float dampRough = mix(roughnessFactor, 0.24, rWet * 0.78);
          roughnessFactor = mix(dampRough, 0.06, clamp(puddle * rWet, 0.0, 1.0));
        }
        float rSnow = clamp(uSnowAmount * uSnowScale, 0.0, 1.0);
        if (rSnow > 0.01) {
          float rSnowMask = smoothstep(0.48, 0.85, rUp) * smoothstep(0.05, 0.5, rSnow);
          roughnessFactor = mix(roughnessFactor, 0.58, rSnowMask * 0.9);
        }`
      );
  };
  material.needsUpdate = true;
}
