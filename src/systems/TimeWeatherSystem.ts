import * as THREE from 'three';
import type { WeatherType } from '../types/world';
import { weatherUniforms } from '../materials/WeatherMaterialHook';

interface TimeKeyframe {
  h: number;
  sunCol: string;
  sunInt: number;
  hemiSky: string;
  hemiGround: string;
  hemiInt: number;
  bgCol: string;
  fogCol: string;
  night: number;
}

const KEYFRAMES: TimeKeyframe[] = [
  { h: 0.0, sunCol: '#8fa9dc', sunInt: 0.38, hemiSky: '#243554', hemiGround: '#151822', hemiInt: 0.42, bgCol: '#121826', fogCol: '#161e2e', night: 1.0 },
  { h: 5.0, sunCol: '#99b0de', sunInt: 0.42, hemiSky: '#283959', hemiGround: '#181c26', hemiInt: 0.44, bgCol: '#151d2e', fogCol: '#1a2335', night: 0.96 },
  { h: 6.2, sunCol: '#f7b279', sunInt: 1.25, hemiSky: '#7d8db0', hemiGround: '#4a433d', hemiInt: 0.72, bgCol: '#596b85', fogCol: '#7b879c', night: 0.45 },
  { h: 8.5, sunCol: '#ffeed2', sunInt: 2.35, hemiSky: '#b7d0ec', hemiGround: '#6b675c', hemiInt: 0.95, bgCol: '#b7c7d9', fogCol: '#c6d3e0', night: 0.0 },
  { h: 12.5, sunCol: '#fff8ea', sunInt: 2.75, hemiSky: '#cbe0f5', hemiGround: '#757166', hemiInt: 1.08, bgCol: '#c9d7e4', fogCol: '#d3dee8', night: 0.0 },
  { h: 16.25, sunCol: '#ffd89c', sunInt: 2.55, hemiSky: '#c4c7d6', hemiGround: '#6f6250', hemiInt: 0.92, bgCol: '#cfc6b8', fogCol: '#d7cfc2', night: 0.02 },
  { h: 18.1, sunCol: '#ff9552', sunInt: 1.85, hemiSky: '#8c7d96', hemiGround: '#4f3f38', hemiInt: 0.72, bgCol: '#7b6c7d', fogCol: '#8b7985', night: 0.35 },
  { h: 19.3, sunCol: '#6d83ba', sunInt: 0.65, hemiSky: '#37466e', hemiGround: '#1e2230', hemiInt: 0.54, bgCol: '#1f2940', fogCol: '#243048', night: 0.85 },
  { h: 21.5, sunCol: '#8fa9dc', sunInt: 0.4, hemiSky: '#243554', hemiGround: '#151822', hemiInt: 0.44, bgCol: '#121826', fogCol: '#161e2e', night: 1.0 },
  { h: 24.0, sunCol: '#8fa9dc', sunInt: 0.38, hemiSky: '#243554', hemiGround: '#151822', hemiInt: 0.42, bgCol: '#121826', fogCol: '#161e2e', night: 1.0 },
];

export interface TimeWeatherState {
  hour: number;
  nightFactor: number;
  sunDir: THREE.Vector3;
  sunColor: THREE.Color;
  skyColor: THREE.Color;
  windowWarmth: number;
  visibilityBoost: number;
  lightningFlash: number;
}

export class TimeWeatherSystem {
  public readonly sunLight: THREE.DirectionalLight;
  public readonly fillLight: THREE.DirectionalLight;
  public readonly eastFillLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;
  public readonly fog: THREE.FogExp2;
  public readonly rainGroup = new THREE.Group();

  private scene: THREE.Scene;
  private onThunder?: () => void;

  private hour = 16.25; // Default 16:15 Beijing early-autumn golden afternoon
  private weather: WeatherType = 'clear';
  private playbackSpeed = 0; // 0 = paused, 1 = gentle living, 30, 180

  // Smoothly interpolated weather targets
  private rainBlend = 0;
  private heavyBlend = 0;
  private fogBlend = 0;
  private snowBlend = 0;
  private wetness = 0;
  private snowAmount = 0;

  // Lightning timer
  private nextLightning = 8.5;
  private lightningVal = 0;

  // Rain streaks (LineSegments)
  private rainLines: THREE.LineSegments;
  private rainPositions: Float32Array;
  private readonly maxRainDrops = 7200;

  // Snow particles (Points)
  private snowPoints: THREE.Points;
  private snowPositions: Float32Array;
  private snowPhases: Float32Array;
  private readonly maxSnowFlakes = 4800;

  private tmpColA = new THREE.Color();
  private tmpColB = new THREE.Color();
  private tmpSunCol = new THREE.Color();
  private tmpHemiSky = new THREE.Color();
  private tmpHemiGnd = new THREE.Color();
  private tmpBg = new THREE.Color();
  private tmpFog = new THREE.Color();
  private tmpSunDir = new THREE.Vector3();

  constructor(scene: THREE.Scene, onThunder?: () => void) {
    this.scene = scene;
    this.onThunder = onThunder;

    // Main directional Sun/Moon light with crisp soft PCF shadows
    this.sunLight = new THREE.DirectionalLight('#ffd89c', 2.5);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 20;
    this.sunLight.shadow.camera.far = 520;
    const sc = 165;
    this.sunLight.shadow.camera.left = -sc;
    this.sunLight.shadow.camera.right = sc;
    this.sunLight.shadow.camera.top = sc;
    this.sunLight.shadow.camera.bottom = -sc;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.04;
    scene.add(this.sunLight);

    // Subtle cool rim/fill light for cutaway geological walls (South-West & South-East)
    this.fillLight = new THREE.DirectionalLight('#b9cde8', 0.65);
    this.fillLight.position.set(-140, 58, 175);
    scene.add(this.fillLight);

    this.eastFillLight = new THREE.DirectionalLight('#c4d6ee', 0.58);
    this.eastFillLight.position.set(190, 42, 120);
    scene.add(this.eastFillLight);

    this.hemiLight = new THREE.HemisphereLight('#c4c7d6', '#6f6250', 0.92);
    scene.add(this.hemiLight);

    this.fog = new THREE.FogExp2('#d7cfc2', 0.0006);
    scene.fog = this.fog;

    // --- Rain Streak Particles ---
    this.rainPositions = new Float32Array(this.maxRainDrops * 6);
    for (let i = 0; i < this.maxRainDrops; i++) {
      const x = (Math.random() - 0.5) * 260;
      const y = Math.random() * 110;
      const z = (Math.random() - 0.5) * 260;
      this.rainPositions[i * 6 + 0] = x;
      this.rainPositions[i * 6 + 1] = y;
      this.rainPositions[i * 6 + 2] = z;
      this.rainPositions[i * 6 + 3] = x - 0.45;
      this.rainPositions[i * 6 + 4] = y - 3.6;
      this.rainPositions[i * 6 + 5] = z + 0.15;
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(this.rainPositions, 3));
    const rainMat = new THREE.LineBasicMaterial({
      color: '#cfdce8',
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
    });
    this.rainLines = new THREE.LineSegments(rainGeo, rainMat);
    this.rainLines.frustumCulled = false;
    this.rainGroup.add(this.rainLines);

    // --- Soft Snow Particles ---
    const snowCanvas = document.createElement('canvas');
    snowCanvas.width = 64;
    snowCanvas.height = 64;
    const sCtx = snowCanvas.getContext('2d')!;
    const grad = sCtx.createRadialGradient(32, 32, 2, 32, 32, 30);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.55, 'rgba(240,246,255,0.75)');
    grad.addColorStop(1, 'rgba(240,246,255,0)');
    sCtx.fillStyle = grad;
    sCtx.fillRect(0, 0, 64, 64);
    const snowTex = new THREE.CanvasTexture(snowCanvas);

    this.snowPositions = new Float32Array(this.maxSnowFlakes * 3);
    this.snowPhases = new Float32Array(this.maxSnowFlakes);
    for (let i = 0; i < this.maxSnowFlakes; i++) {
      this.snowPositions[i * 3 + 0] = (Math.random() - 0.5) * 260;
      this.snowPositions[i * 3 + 1] = Math.random() * 105;
      this.snowPositions[i * 3 + 2] = (Math.random() - 0.5) * 260;
      this.snowPhases[i] = Math.random() * Math.PI * 2;
    }
    const snowGeo = new THREE.BufferGeometry();
    snowGeo.setAttribute('position', new THREE.BufferAttribute(this.snowPositions, 3));
    const snowMat = new THREE.PointsMaterial({
      map: snowTex,
      size: 2.1,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      color: '#ffffff',
    });
    this.snowPoints = new THREE.Points(snowGeo, snowMat);
    this.snowPoints.frustumCulled = false;
    this.rainGroup.add(this.snowPoints);

    scene.add(this.rainGroup);
  }

  public setHour(h: number): void {
    this.hour = ((h % 24) + 24) % 24;
  }

  public getHour(): number {
    return this.hour;
  }

  public setWeather(w: WeatherType): void {
    this.weather = w;
  }

  public getWeather(): WeatherType {
    return this.weather;
  }

  public setPlaybackSpeed(speed: number): void {
    this.playbackSpeed = speed;
  }

  public getPlaybackSpeed(): number {
    return this.playbackSpeed;
  }

  public syncBeijingTime(): number {
    const now = new Date();
    const utcHours = now.getUTCHours() + now.getUTCMinutes() / 60 + now.getUTCSeconds() / 3600;
    this.hour = (utcHours + 8) % 24;
    return this.hour;
  }

  public update(dt: number, elapsed: number): TimeWeatherState {
    if (this.playbackSpeed > 0) {
      // 1x advances ~1 minute per 4s (calm living feel); 30x/180x timelapse
      this.hour = (this.hour + (dt * this.playbackSpeed) / 240) % 24;
    }

    // Smoothly lerp weather targets over ~2.2s
    const rate = Math.min(1, dt * 1.45);
    const tRain = this.weather === 'lightRain' ? 0.45 : this.weather === 'heavyRain' ? 1.0 : 0.0;
    const tHeavy = this.weather === 'heavyRain' ? 1.0 : 0.0;
    const tFog = this.weather === 'fog' ? 1.0 : 0.0;
    const tSnow = this.weather === 'snow' ? 1.0 : 0.0;

    this.rainBlend += (tRain - this.rainBlend) * rate;
    this.heavyBlend += (tHeavy - this.heavyBlend) * rate;
    this.fogBlend += (tFog - this.fogBlend) * rate;
    // Faster snow particle fade-out when switching away from snow
    this.snowBlend += (tSnow - this.snowBlend) * (tSnow < this.snowBlend ? Math.min(1, dt * 3.4) : rate);

    // Wetness & snow accumulation respond slightly more organically
    const targetWet = Math.max(tRain, tSnow * 0.25);
    this.wetness += (targetWet - this.wetness) * Math.min(1, dt * (targetWet > this.wetness ? 1.1 : 0.7));
    this.snowAmount += (tSnow * 0.94 - this.snowAmount) * Math.min(1, dt * (tSnow > 0 ? 1.15 : 1.1));

    // Lightning flashes during heavy rain
    if (this.weather === 'heavyRain') {
      this.nextLightning -= dt;
      if (this.nextLightning <= 0) {
        this.lightningVal = 1.0;
        this.nextLightning = 6.5 + Math.random() * 8.5;
        this.onThunder?.();
      }
    }
    this.lightningVal = Math.max(0, this.lightningVal - dt * 3.8);

    // Interpolate 24h lighting keyframes
    let k0 = KEYFRAMES[0];
    let k1 = KEYFRAMES[1];
    for (let i = 0; i < KEYFRAMES.length - 1; i++) {
      if (this.hour >= KEYFRAMES[i].h && this.hour <= KEYFRAMES[i + 1].h) {
        k0 = KEYFRAMES[i];
        k1 = KEYFRAMES[i + 1];
        break;
      }
    }
    const f = k1.h === k0.h ? 0 : (this.hour - k0.h) / (k1.h - k0.h);

    this.tmpSunCol.lerpColors(this.tmpColA.set(k0.sunCol), this.tmpColB.set(k1.sunCol), f);
    this.tmpHemiSky.lerpColors(this.tmpColA.set(k0.hemiSky), this.tmpColB.set(k1.hemiSky), f);
    this.tmpHemiGnd.lerpColors(this.tmpColA.set(k0.hemiGround), this.tmpColB.set(k1.hemiGround), f);
    this.tmpBg.lerpColors(this.tmpColA.set(k0.bgCol), this.tmpColB.set(k1.bgCol), f);
    this.tmpFog.lerpColors(this.tmpColA.set(k0.fogCol), this.tmpColB.set(k1.fogCol), f);

    let sunInt = THREE.MathUtils.lerp(k0.sunInt, k1.sunInt, f);
    let hemiInt = THREE.MathUtils.lerp(k0.hemiInt, k1.hemiInt, f);
    const nightFactor = THREE.MathUtils.lerp(k0.night, k1.night, f);

    // Weather atmospheric tinting
    const overcast = Math.max(this.rainBlend * 0.72, this.heavyBlend * 0.92, this.fogBlend * 0.55);
    const stormColor = new THREE.Color(nightFactor > 0.5 ? '#161c28' : '#5f6c7b');
    const fogTint = new THREE.Color(nightFactor > 0.5 ? '#263040' : '#bcc5ce');
    const snowTint = new THREE.Color(nightFactor > 0.5 ? '#1b263a' : '#cfdbe8');

    this.tmpBg.lerp(stormColor, overcast * 0.65);
    this.tmpBg.lerp(fogTint, this.fogBlend * 0.7);
    this.tmpBg.lerp(snowTint, this.snowBlend * 0.6);

    this.tmpFog.copy(this.tmpBg);
    sunInt *= 1.0 - overcast * 0.68 - this.snowBlend * 0.28;
    sunInt += this.lightningVal * 4.5;
    hemiInt *= 1.0 - this.heavyBlend * 0.22;
    hemiInt += this.lightningVal * 1.1;

    // Sun position arc across Beijing sky
    const sunAngle = ((this.hour - 6.0) / 12.0) * Math.PI;
    const isDay = this.hour >= 5.6 && this.hour <= 18.6;
    if (isDay) {
      const sx = -Math.cos(sunAngle) * 210;
      const sy = Math.max(32, Math.sin(sunAngle) * 220);
      const sz = Math.sin(sunAngle * 0.7 + 0.4) * 145;
      this.sunLight.position.set(sx, sy, sz);
    } else {
      this.sunLight.position.set(-140, 170, 120);
    }

    this.sunLight.color.copy(this.tmpSunCol);
    if (this.lightningVal > 0.05) {
      this.sunLight.color.lerp(new THREE.Color('#dbe8ff'), this.lightningVal);
    }
    this.sunLight.intensity = sunInt;
    this.hemiLight.color.copy(this.tmpHemiSky);
    this.hemiLight.groundColor.copy(this.tmpHemiGnd);
    this.hemiLight.intensity = hemiInt;
    this.fillLight.intensity = 0.56 + this.snowBlend * 0.22 + nightFactor * 0.24;
    this.eastFillLight.intensity = 0.48 + this.snowBlend * 0.18 + nightFactor * 0.34;

    this.scene.background = this.tmpBg;
    this.fog.color.copy(this.tmpFog);
    this.fog.density = 0.00055 + this.fogBlend * 0.0038 + this.heavyBlend * 0.0014 + this.rainBlend * 0.0006 + this.snowBlend * 0.0011;

    // Update global shader uniforms
    weatherUniforms.uTime.value = elapsed;
    weatherUniforms.uWetness.value = this.wetness;
    weatherUniforms.uSnowAmount.value = this.snowAmount;
    weatherUniforms.uRainIntensity.value = this.rainBlend;
    weatherUniforms.uNightFactor.value = nightFactor;
    const windowWarmth = 1.0 + this.snowBlend * 0.4 + this.heavyBlend * 0.2;
    weatherUniforms.uWindowWarmth.value = windowWarmth;

    // Update rain streaks
    const rainMat = this.rainLines.material as THREE.LineBasicMaterial;
    rainMat.opacity = Math.min(0.76, this.rainBlend * 0.78);
    this.rainLines.visible = this.rainBlend > 0.015;
    if (this.rainLines.visible) {
      const activeDrops = Math.floor(THREE.MathUtils.lerp(3400, this.maxRainDrops, this.heavyBlend));
      const dropSpeed = THREE.MathUtils.lerp(68, 118, this.heavyBlend);
      const streakLen = THREE.MathUtils.lerp(3.6, 6.2, this.heavyBlend);
      const slantX = THREE.MathUtils.lerp(-0.45, -1.6, this.heavyBlend);
      const posAttr = this.rainLines.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < this.maxRainDrops; i++) {
        if (i >= activeDrops) {
          this.rainPositions[i * 6 + 1] = -999;
          this.rainPositions[i * 6 + 4] = -999;
          continue;
        }
        let x = this.rainPositions[i * 6 + 0];
        let y = this.rainPositions[i * 6 + 1];
        let z = this.rainPositions[i * 6 + 2];
        y -= dropSpeed * dt;
        x += slantX * 14 * dt;
        if (y < -2) {
          y = 95 + Math.random() * 25;
          x = (Math.random() - 0.5) * 260;
          z = (Math.random() - 0.5) * 260;
        }
        this.rainPositions[i * 6 + 0] = x;
        this.rainPositions[i * 6 + 1] = y;
        this.rainPositions[i * 6 + 2] = z;
        this.rainPositions[i * 6 + 3] = x + slantX;
        this.rainPositions[i * 6 + 4] = y - streakLen;
        this.rainPositions[i * 6 + 5] = z + 0.2;
      }
      posAttr.needsUpdate = true;
    }

    // Update drifting snow flakes
    const snowMat = this.snowPoints.material as THREE.PointsMaterial;
    snowMat.opacity = this.snowBlend * 0.92;
    this.snowPoints.visible = this.snowBlend > 0.015;
    if (this.snowPoints.visible) {
      const sAttr = this.snowPoints.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < this.maxSnowFlakes; i++) {
        let x = this.snowPositions[i * 3 + 0];
        let y = this.snowPositions[i * 3 + 1];
        let z = this.snowPositions[i * 3 + 2];
        const ph = this.snowPhases[i];
        y -= (8.5 + (ph % 4.5)) * dt;
        x += Math.sin(elapsed * 0.9 + ph) * 3.8 * dt;
        z += Math.cos(elapsed * 0.7 + ph * 1.2) * 2.8 * dt;
        if (y < -2) {
          y = 95 + Math.random() * 20;
          x = (Math.random() - 0.5) * 260;
          z = (Math.random() - 0.5) * 260;
        }
        this.snowPositions[i * 3 + 0] = x;
        this.snowPositions[i * 3 + 1] = y;
        this.snowPositions[i * 3 + 2] = z;
      }
      sAttr.needsUpdate = true;
    }

    this.tmpSunDir.copy(this.sunLight.position).normalize();
    return {
      hour: this.hour,
      nightFactor,
      sunDir: this.tmpSunDir,
      sunColor: this.tmpSunCol,
      skyColor: this.tmpHemiSky,
      windowWarmth,
      visibilityBoost: Math.max(this.fogBlend, this.heavyBlend * 0.9),
      lightningFlash: this.lightningVal,
    };
  }
}
