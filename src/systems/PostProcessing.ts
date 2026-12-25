import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

const TiltShiftShader = {
  uniforms: {
    tDiffuse: { value: null },
    uDir: { value: new THREE.Vector2(1.0, 0.0) },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uFocusY: { value: 0.5 },
    uFocusBand: { value: 0.24 },
    uBlurAmount: { value: 1.0 },
    uEnabled: { value: 1.0 },
    uVignette: { value: 0.0 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform vec2 uDir;
    uniform vec2 uResolution;
    uniform float uFocusY;
    uniform float uFocusBand;
    uniform float uBlurAmount;
    uniform float uEnabled;
    uniform float uVignette;
    varying vec2 vUv;

    void main() {
      vec4 base = texture2D(tDiffuse, vUv);
      if (uEnabled < 0.5 || uBlurAmount < 0.01) {
        gl_FragColor = base;
        return;
      }

      float dist = abs(vUv.y - uFocusY);
      float blurMask = smoothstep(uFocusBand * 0.5, uFocusBand * 0.5 + 0.36, dist);
      float radius = blurMask * uBlurAmount * 1.55;

      vec2 stepUv = uDir / max(uResolution, vec2(1.0)) * radius;

      // 13-tap dense Gaussian kernel eliminates dotted/grid artifacts on bright night highlights
      vec4 sum = vec4(0.0);
      sum += texture2D(tDiffuse, vUv - 6.0 * stepUv) * 0.011;
      sum += texture2D(tDiffuse, vUv - 5.0 * stepUv) * 0.025;
      sum += texture2D(tDiffuse, vUv - 4.0 * stepUv) * 0.048;
      sum += texture2D(tDiffuse, vUv - 3.0 * stepUv) * 0.079;
      sum += texture2D(tDiffuse, vUv - 2.0 * stepUv) * 0.112;
      sum += texture2D(tDiffuse, vUv - 1.0 * stepUv) * 0.141;
      sum += base * 0.168;
      sum += texture2D(tDiffuse, vUv + 1.0 * stepUv) * 0.141;
      sum += texture2D(tDiffuse, vUv + 2.0 * stepUv) * 0.112;
      sum += texture2D(tDiffuse, vUv + 3.0 * stepUv) * 0.079;
      sum += texture2D(tDiffuse, vUv + 4.0 * stepUv) * 0.048;
      sum += texture2D(tDiffuse, vUv + 5.0 * stepUv) * 0.025;
      sum += texture2D(tDiffuse, vUv + 6.0 * stepUv) * 0.011;

      if (uVignette > 0.5) {
        float vig = 1.0 - smoothstep(0.45, 0.96, length(vUv - 0.5) * 1.25);
        sum.rgb *= mix(0.86, 1.0, vig);
        // Subtle miniature film saturation pop
        float luma = dot(sum.rgb, vec3(0.299, 0.587, 0.114));
        sum.rgb = mix(vec3(luma), sum.rgb, 1.08);
      }

      gl_FragColor = sum;
    }
  `,
};

export interface PostProcessingController {
  composer: EffectComposer;
  bloomPass: UnrealBloomPass;
  tiltH: ShaderPass;
  tiltV: ShaderPass;
  resize: (w: number, h: number) => void;
  setTiltShift: (opts: { enabled?: boolean; focusY?: number; focusBand?: number; blurAmount?: number }) => void;
}

export function createPostProcessing(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera
): PostProcessingController {
  const size = new THREE.Vector2();
  renderer.getSize(size);

  const composer = new EffectComposer(renderer);
  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  const bloomPass = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.34, 0.48, 0.84);
  composer.addPass(bloomPass);

  const tiltH = new ShaderPass(TiltShiftShader);
  tiltH.uniforms.uDir.value.set(1.0, 0.0);
  tiltH.uniforms.uResolution.value.set(size.x, size.y);
  tiltH.uniforms.uVignette.value = 0.0;
  composer.addPass(tiltH);

  const tiltV = new ShaderPass(TiltShiftShader);
  tiltV.uniforms.uDir.value.set(0.0, 1.0);
  tiltV.uniforms.uResolution.value.set(size.x, size.y);
  tiltV.uniforms.uVignette.value = 1.0;
  composer.addPass(tiltV);

  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  const resize = (w: number, h: number) => {
    composer.setSize(w, h);
    bloomPass.resolution.set(w, h);
    tiltH.uniforms.uResolution.value.set(w, h);
    tiltV.uniforms.uResolution.value.set(w, h);
  };

  const setTiltShift = (opts: { enabled?: boolean; focusY?: number; focusBand?: number; blurAmount?: number }) => {
    if (opts.enabled !== undefined) {
      tiltH.uniforms.uEnabled.value = opts.enabled ? 1.0 : 0.0;
      tiltV.uniforms.uEnabled.value = opts.enabled ? 1.0 : 0.0;
    }
    if (opts.focusY !== undefined) {
      tiltH.uniforms.uFocusY.value = opts.focusY;
      tiltV.uniforms.uFocusY.value = opts.focusY;
    }
    if (opts.focusBand !== undefined) {
      tiltH.uniforms.uFocusBand.value = opts.focusBand;
      tiltV.uniforms.uFocusBand.value = opts.focusBand;
    }
    if (opts.blurAmount !== undefined) {
      tiltH.uniforms.uBlurAmount.value = opts.blurAmount;
      tiltV.uniforms.uBlurAmount.value = opts.blurAmount;
    }
  };

  return { composer, bloomPass, tiltH, tiltV, resize, setTiltShift };
}
