import * as THREE from 'three';
import worldRaw from './data/ccmu-world.json';
import type { WorldData } from './types/world';
import { createTextureBundle } from './materials/ProceduralTextures';
import { buildDioramaBase } from './world/DioramaBase';
import { buildWaterAndRoads } from './world/WaterAndRoads';
import { buildBuildings } from './world/Buildings';
import { buildCampusDetails } from './world/CampusDetails';
import { buildTrafficSystem } from './agents/TrafficSystem';
import { buildPedestrianSystem } from './agents/PedestrianSystem';
import { TimeWeatherSystem } from './systems/TimeWeatherSystem';
import { EnvMapSystem } from './systems/EnvMapSystem';
import { createPostProcessing } from './systems/PostProcessing';
import { CameraRig } from './systems/CameraRig';
import { AudioEngine } from './systems/AudioEngine';
import { HudController, formatHour } from './ui/HudController';
import './ui/style.css';

const world = worldRaw as unknown as WorldData;

function init() {
  const root = document.getElementById('canvas-root')!;
  const loading = document.getElementById('loading-overlay')!;
  const loadingStatus = document.getElementById('loading-status')!;
  const hudRoot = document.getElementById('hud-root')!;
  const landmarksLayer = document.getElementById('landmarks-layer')!;

  const width = window.innerWidth;
  const height = window.innerHeight;

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: true,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(width, height);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  root.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const envMap = new EnvMapSystem(renderer, scene);
  const cameraRig = new CameraRig(renderer.domElement, width, height);
  const audio = new AudioEngine();
  const timeWeather = new TimeWeatherSystem(scene, () => audio.playThunder());

  loadingStatus.textContent = '正在生成 7 套写实建筑 PBR 立面与地质剖面贴图…';
  const textures = createTextureBundle(renderer);

  loadingStatus.textContent = '正在雕刻垂直地质切面、河道玻璃断面与地铁 14 号线…';
  const base = buildDioramaBase(world, textures);
  scene.add(base.group);

  const waterRoads = buildWaterAndRoads(world, textures);
  scene.add(waterRoads.group);

  const buildings = buildBuildings(world, textures);
  scene.add(buildings.group);

  const campus = buildCampusDetails(world, textures);
  scene.add(campus.group);

  loadingStatus.textContent = '正在注入首医立体车流、救护车与师生生态…';
  const traffic = buildTrafficSystem(world);
  scene.add(traffic.group);

  const pedestrians = buildPedestrianSystem(world);
  scene.add(pedestrians.group);

  const post = createPostProcessing(renderer, scene, cameraRig.camera);

  const takeScreenshot = () => {
    post.composer.render();
    const hhmm = formatHour(timeWeather.getHour()).replace(':', '');
    const wName = timeWeather.getWeather();
    const url = renderer.domElement.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `CCMU_Sandbox_${hhmm}_${wName}.png`;
    a.click();
  };

  const hud = new HudController({
    hudRoot,
    landmarksLayer,
    landmarks: world.landmarks,
    cameraRig,
    timeWeather,
    post,
    audio,
    onScreenshot: takeScreenshot,
  });

  // Resize listener
  window.addEventListener('resize', () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    cameraRig.resize(w, h);
    renderer.setSize(w, h);
    post.resize(w, h);
  });

  // Hide loading screen smoothly after first rendered frame
  const clock = new THREE.Clock();
  let elapsed = 0;
  let firstFrameDone = false;

  const animate = () => {
    requestAnimationFrame(animate);
    const dt = Math.min(clock.getDelta(), 0.05);
    elapsed += dt;

    const tw = timeWeather.update(dt, elapsed);
    const weather = timeWeather.getWeather();

    // Update water lighting uniforms & procedural sky IBL environment
    envMap.update(tw.nightFactor, tw.visibilityBoost);
    waterRoads.waterUniforms.uSunDir.value.copy(tw.sunDir);
    waterRoads.waterUniforms.uSunColor.value.copy(tw.sunColor);
    waterRoads.waterUniforms.uSkyColor.value.copy(tw.skyColor);
    waterRoads.jinyeLedMat.emissiveIntensity = Math.max(tw.nightFactor, tw.visibilityBoost * 0.7) * 2.1;

    // Update building night windows, streetlamps & tunnel glow
    buildings.updateLighting(tw.hour, tw.nightFactor, tw.windowWarmth);
    campus.updateLights(tw.nightFactor, tw.visibilityBoost);
    base.tunnelSconces.emissiveIntensity = 1.35 + tw.nightFactor * 0.9;

    // Boost bloom gently at night / fog so lights glow with cinema tilt-shift warmth
    post.bloomPass.strength = 0.24 + tw.nightFactor * 0.32 + tw.visibilityBoost * 0.14;

    // Update living agents
    traffic.update(dt, elapsed, tw.hour, tw.nightFactor, weather);
    pedestrians.update(dt, elapsed, tw.hour, weather);

    cameraRig.update(dt);
    post.composer.render();
    hud.update(cameraRig.camera, window.innerWidth, window.innerHeight);

    if (!firstFrameDone) {
      firstFrameDone = true;
      requestAnimationFrame(() => {
        loading.style.opacity = '0';
        setTimeout(() => loading.remove(), 600);
      });
    }
  };

  animate();
}

init();
