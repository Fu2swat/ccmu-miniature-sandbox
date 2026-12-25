import * as THREE from 'three';

type EnvMode = 'day' | 'overcast' | 'night';

/**
 * Pre-bakes 3 lightweight procedural equirectangular sky-dome environment maps
 * via PMREMGenerator so glass curtain walls, metallic cars, and wet rain puddles
 * reflect authentic Beijing day, overcast storm, and night city-glow lighting.
 */
export class EnvMapSystem {
  private maps: Record<EnvMode, THREE.Texture>;
  private currentMode: EnvMode | null = null;
  private scene: THREE.Scene;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
    this.scene = scene;
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();

    this.maps = {
      day: this.bakeSky(pmrem, 'day'),
      overcast: this.bakeSky(pmrem, 'overcast'),
      night: this.bakeSky(pmrem, 'night'),
    };
    pmrem.dispose();

    this.setMode('day', 0.85);
  }

  private bakeSky(pmrem: THREE.PMREMGenerator, mode: EnvMode): THREE.Texture {
    const W = 512;
    const H = 256;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d')!;

    const grad = ctx.createLinearGradient(0, 0, 0, H);
    if (mode === 'day') {
      grad.addColorStop(0.0, '#4f7eb8');
      grad.addColorStop(0.32, '#8cb4de');
      grad.addColorStop(0.49, '#f2ddc0');
      grad.addColorStop(0.53, '#bfa98d');
      grad.addColorStop(0.72, '#696259');
      grad.addColorStop(1.0, '#3e3b36');
    } else if (mode === 'overcast') {
      grad.addColorStop(0.0, '#7c8b99');
      grad.addColorStop(0.38, '#a4b2bf');
      grad.addColorStop(0.52, '#85919c');
      grad.addColorStop(0.75, '#4b535c');
      grad.addColorStop(1.0, '#2e343b');
    } else {
      grad.addColorStop(0.0, '#0c1428');
      grad.addColorStop(0.38, '#192746');
      grad.addColorStop(0.5, '#5b4432'); // subtle warm Beijing night horizon glow
      grad.addColorStop(0.58, '#282328');
      grad.addColorStop(1.0, '#10131a');
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    if (mode === 'day') {
      // Crisp bright golden afternoon sun disc for specular glints on glass & water
      const sx = W * 0.72;
      const sy = H * 0.28;
      const sunGrad = ctx.createRadialGradient(sx, sy, 2, sx, sy, 52);
      sunGrad.addColorStop(0.0, 'rgba(255, 250, 232, 1.0)');
      sunGrad.addColorStop(0.22, 'rgba(255, 224, 168, 0.78)');
      sunGrad.addColorStop(1.0, 'rgba(255, 224, 168, 0.0)');
      ctx.fillStyle = sunGrad;
      ctx.beginPath();
      ctx.arc(sx, sy, 52, 0, Math.PI * 2);
      ctx.fill();
    } else if (mode === 'overcast') {
      // Soft diffuse zenith highlight for realistic glossy rain puddle reflections
      const g2 = ctx.createRadialGradient(W * 0.5, H * 0.14, 12, W * 0.5, H * 0.14, 180);
      g2.addColorStop(0.0, 'rgba(225, 235, 244, 0.65)');
      g2.addColorStop(1.0, 'rgba(225, 235, 244, 0.0)');
      ctx.fillStyle = g2;
      ctx.fillRect(0, 0, W, H);
    } else {
      // Subtle scattered city reflection spots along horizon
      for (let i = 0; i < 42; i++) {
        const lx = Math.random() * W;
        const ly = H * (0.48 + Math.random() * 0.06);
        const r = 4 + Math.random() * 14;
        const lg = ctx.createRadialGradient(lx, ly, 0, lx, ly, r);
        lg.addColorStop(0, 'rgba(255, 200, 118, 0.45)');
        lg.addColorStop(1, 'rgba(255, 200, 118, 0)');
        ctx.fillStyle = lg;
        ctx.beginPath();
        ctx.arc(lx, ly, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    const eqTex = new THREE.CanvasTexture(canvas);
    eqTex.mapping = THREE.EquirectangularReflectionMapping;
    eqTex.colorSpace = THREE.SRGBColorSpace;
    const rt = pmrem.fromEquirectangular(eqTex);
    eqTex.dispose();
    return rt.texture;
  }

  private setMode(mode: EnvMode, intensity: number): void {
    if (this.currentMode !== mode) {
      this.scene.environment = this.maps[mode];
      this.currentMode = mode;
    }
    this.scene.environmentIntensity = intensity;
  }

  public update(nightFactor: number, overcastFactor: number): void {
    if (nightFactor > 0.55) {
      this.setMode('night', THREE.MathUtils.lerp(0.62, 0.46, nightFactor));
    } else if (overcastFactor > 0.4) {
      this.setMode('overcast', THREE.MathUtils.lerp(0.8, 0.65, overcastFactor));
    } else {
      this.setMode('day', THREE.MathUtils.lerp(0.88, 0.68, nightFactor));
    }
  }
}
