import * as THREE from 'three';
import type { Vec2, WeatherType, WorldData } from '../types/world';
import { isClearOfBuildings, isOnBridge, riverSignedDist } from '../world/geoUtils';

export interface PedestrianSystemResult {
  group: THREE.Group;
  update: (dt: number, elapsed: number, hour: number, weather: WeatherType) => void;
}

interface WalkerAgent {
  role: 'coat' | 'student' | 'jogger' | 'basketball';
  curve?: THREE.CatmullRomCurve3;
  t: number;
  speed: number;
  dir: 1 | -1;
  phase: number;
  umbrellaSeed: number;
  lateralOffset: number;
  // Basketball home court
  homeX: number;
  homeZ: number;
  courtW: number;
  courtD: number;
  // Oval jogger lane radius offset
  laneScale: number;
  shirtHex: number;
}

function seededRand(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

/** Smoothly elevates walkers onto Jinye Bridge deck when crossing Liangshui River */
function getWalkElevation(x: number, z: number, world: WorldData): number {
  const j = world.bridges.jinye;
  const jMinZ = Math.min(j.start[1], j.end[1]);
  const jMaxZ = Math.max(j.start[1], j.end[1]);
  if (Math.abs(x - j.start[0]) <= j.width * 0.55) {
    if (z >= jMinZ && z <= jMaxZ) return 0.98;
    if (z >= jMinZ - 3.0 && z < jMinZ) return 0.14 + ((z - (jMinZ - 3.0)) / 3.0) * 0.84;
    if (z > jMaxZ && z <= jMaxZ + 3.0) return 0.14 + ((jMaxZ + 3.0 - z) / 3.0) * 0.84;
  }
  const y = world.bridges.yulinWest;
  const yMinZ = Math.min(y.start[1], y.end[1]);
  const yMaxZ = Math.max(y.start[1], y.end[1]);
  if (Math.abs(x - y.start[0]) <= y.width * 0.55 && z >= yMinZ - 2.0 && z <= yMaxZ + 2.0) {
    return 0.98;
  }
  return 0.14;
}

/**
 * Samples every candidate walkway every 1.2 world units and splits it into
 * strictly collision-free sub-paths outside every building polygon and river channel
 * (unless explicitly on Jinye Bridge or Yulin West Bridge).
 */
function filterSafeSubpaths(
  candidates: Vec2[][],
  world: WorldData,
  margin = 1.45
): THREE.CatmullRomCurve3[] {
  const safeCurves: THREE.CatmullRomCurve3[] = [];
  const step = 1.2;

  for (const poly of candidates) {
    if (poly.length < 2) continue;
    let current: THREE.Vector3[] = [];

    const flush = () => {
      if (current.length >= 2) {
        const curve = new THREE.CatmullRomCurve3(current);
        if (curve.getLength() >= 10) {
          safeCurves.push(curve);
        }
      }
      current = [];
    };

    for (let i = 0; i < poly.length - 1; i++) {
      const a = poly[i];
      const b = poly[i + 1];
      const segLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const n = Math.max(1, Math.ceil(segLen / step));
      for (let k = 0; k <= n; k++) {
        if (i > 0 && k === 0) continue;
        const t = k / n;
        const x = a[0] + (b[0] - a[0]) * t;
        const z = a[1] + (b[1] - a[1]) * t;

        const inBounds = Math.abs(x) <= 116 && Math.abs(z) <= 116;
        const clearBldg = isClearOfBuildings(x, z, world.buildings, margin);
        const onBr = isOnBridge(x, z, world.bridges);
        const dryLand = riverSignedDist(x, z, world.waterways) >= 1.35;

        if (inBounds && clearBldg && (onBr || dryLand)) {
          current.push(new THREE.Vector3(x, getWalkElevation(x, z, world), z));
        } else {
          flush();
        }
      }
    }
    flush();
  }

  return safeCurves;
}

export function buildPedestrianSystem(world: WorldData): PedestrianSystemResult {
  const group = new THREE.Group();
  const rng = seededRand(7741);

  // Build candidate walkways from real Jinye Bridge axis, campus open avenues, river promenade & OSM footways
  const jX = world.bridges.jinye.start[0];
  const candidates: Vec2[][] = [
    // 1. Jinye Bridge N-S axis connecting North & South Campus
    [
      [jX, 29.0],
      [jX, 36.0],
      [jX, 42.0],
      [jX, 48.0],
      [jX, 51.0],
    ],
    // 2. North Campus Liangshui River north promenade (west of Jinye Bridge)
    [
      [-9.0, 36.2],
      [-2.0, 36.2],
      [5.0, 36.2],
      [11.8, 36.2],
    ],
    // 3. North Campus open N-S spine (Dezhi Rd west side between dorms & teaching halls)
    [
      [10.2, -62.0],
      [10.2, -48.0],
      [10.2, -32.0],
      [10.2, -16.0],
      [10.2, -4.0],
      [10.2, 12.0],
      [10.2, 22.0],
    ],
    // 4. North Campus open courtyard between Jieping Hall & Teaching/Library
    [
      [-10.0, -63.0],
      [0.0, -63.0],
      [10.0, -63.0],
      [20.0, -64.5],
      [30.0, -64.5],
    ],
    // 5. North Campus E-W open axis north of First/Second Teaching Buildings
    [
      [-8.0, -48.8],
      [4.0, -48.8],
      [16.0, -48.8],
      [28.0, -48.8],
    ],
    // 6. South Campus open N-S walkway between research buildings & stadium grandstand
    [
      [5.0, 52.0],
      [5.0, 62.0],
      [5.0, 74.0],
      [5.0, 86.0],
      [5.0, 96.0],
    ],
    // 7. West Campus green park trails (strictly west of West Moat & north of Intl School)
    [
      [-45.0, -50.0],
      [-36.0, -34.0],
      [-45.0, -14.0],
      [-34.0, 4.0],
      [-42.0, 18.0],
    ],
    // 8. Yulin West Rd east sidewalk (outside campus, You'an Hospital front)
    [
      [39.5, -75.0],
      [39.5, -45.0],
      [39.5, -10.0],
      [39.5, 25.0],
    ],
  ];

  // Add real clipped OSM footways
  for (const fw of world.footways) {
    if (fw.points.length >= 2) candidates.push(fw.points);
  }

  let walkPaths = filterSafeSubpaths(candidates, world, 1.45);
  if (walkPaths.length < 4) {
    walkPaths = filterSafeSubpaths(candidates, world, 0.95);
  }
  if (walkPaths.length === 0) {
    // Emergency guaranteed clear fallback on Jinye Bridge
    walkPaths = [
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(jX, 0.98, 35.0),
        new THREE.Vector3(jX, 0.98, 49.0),
      ]),
    ];
  }
  console.log(`[PedestrianSystem] Validated ${walkPaths.length} collision-free walkways (strict building + river clearance).`);

  // Track geometry bounds
  const trNW = world.sports.southTrack.nw;
  const trSE = world.sports.southTrack.se;
  const trCx = (trNW[0] + trSE[0]) * 0.5;
  const trCz = (trNW[1] + trSE[1]) * 0.5;
  const trHalfW = Math.abs(trSE[0] - trNW[0]) * 0.4;
  const trHalfD = Math.abs(trSE[1] - trNW[1]) * 0.41;

  const bcNW = world.sports.southBasketball.nw;
  const bcSE = world.sports.southBasketball.se;
  const bcCount = world.sports.southBasketball.count;
  const courtW = Math.abs(bcSE[0] - bcNW[0]) / bcCount;
  const courtD = Math.abs(bcSE[1] - bcNW[1]);

  const studentPalette = [0x3b6ea5, 0xc8553d, 0x455a64, 0xdca54c, 0x6b4e71, 0x3b7a57, 0x26292e];
  const umbrellaPalette = [0x264653, 0x9b2226, 0xe9ecef, 0xe9c46a, 0x2a6f97, 0x3a5a40];

  const agents: WalkerAgent[] = [];
  const totalCount = 196;

  for (let i = 0; i < totalCount; i++) {
    let role: WalkerAgent['role'] = 'student';
    let shirtHex = studentPalette[Math.floor(rng() * studentPalette.length)];
    let curve: THREE.CatmullRomCurve3 | undefined;
    let speed = 1.7 + rng() * 0.9;
    let homeX = 0, homeZ = 0;

    if (i < 68) {
      role = 'coat';
      shirtHex = 0xf4f6f9;
      curve = walkPaths[i % Math.min(walkPaths.length, 6)];
      speed = 1.85 + rng() * 0.8;
    } else if (i < 150) {
      role = 'student';
      curve = walkPaths[Math.floor(rng() * walkPaths.length)];
      speed = 1.55 + rng() * 0.95;
    } else if (i < 176) {
      role = 'jogger';
      speed = 0.08 + rng() * 0.04;
      shirtHex = rng() > 0.4 ? studentPalette[Math.floor(rng() * studentPalette.length)] : 0xf4f6f9;
    } else {
      role = 'basketball';
      const cIdx = (i - 176) % bcCount;
      homeX = bcNW[0] + (cIdx + 0.5) * courtW;
      homeZ = (bcNW[1] + bcSE[1]) * 0.5;
      shirtHex = i % 2 === 0 ? 0xd9483b : 0x2b6cb0;
    }

    agents.push({
      role,
      curve,
      t: rng(),
      speed,
      dir: rng() > 0.5 ? 1 : -1,
      phase: rng() * Math.PI * 2,
      umbrellaSeed: rng(),
      lateralOffset: (rng() - 0.5) * 0.52, // tiny safe offset inside clear walkway corridor
      homeX,
      homeZ,
      courtW: courtW * 0.28,
      courtD: courtD * 0.28,
      laneScale: 0.8 + rng() * 0.14,
      shirtHex,
    });
  }

  // Sculpted miniature figurines: dark trousers lower half, coat/shirt torso, skin head, dark hair cap & student backpacks
  const legGeo = new THREE.BoxGeometry(0.24, 0.38, 0.16);
  const legMat = new THREE.MeshStandardMaterial({ color: '#242932', roughness: 0.88 });
  const legs = new THREE.InstancedMesh(legGeo, legMat, totalCount);

  const bodyGeo = new THREE.BoxGeometry(0.32, 0.44, 0.19);
  const bodyMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.78 });
  const bodies = new THREE.InstancedMesh(bodyGeo, bodyMat, totalCount);
  bodies.castShadow = true;

  const headGeo = new THREE.SphereGeometry(0.135, 8, 7);
  const headMat = new THREE.MeshStandardMaterial({ color: '#e4c2a4', roughness: 0.74 });
  const heads = new THREE.InstancedMesh(headGeo, headMat, totalCount);

  const hairGeo = new THREE.SphereGeometry(0.142, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.58);
  const hairMat = new THREE.MeshStandardMaterial({ color: '#1b1817', roughness: 0.86 });
  const hairs = new THREE.InstancedMesh(hairGeo, hairMat, totalCount);

  const packGeo = new THREE.BoxGeometry(0.22, 0.28, 0.12);
  const packMat = new THREE.MeshStandardMaterial({ color: '#2f3d4c', roughness: 0.82 });
  const packs = new THREE.InstancedMesh(packGeo, packMat, totalCount);

  const umbGeo = new THREE.ConeGeometry(0.54, 0.24, 10);
  const umbMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.4, metalness: 0.12 });
  const umbrellas = new THREE.InstancedMesh(umbGeo, umbMat, totalCount);
  umbrellas.castShadow = true;

  const col = new THREE.Color();
  agents.forEach((a, i) => {
    col.setHex(a.shirtHex);
    bodies.setColorAt(i, col);
    col.setHex(umbrellaPalette[Math.floor(a.umbrellaSeed * umbrellaPalette.length)]);
    umbrellas.setColorAt(i, col);
  });
  if (bodies.instanceColor) bodies.instanceColor.needsUpdate = true;
  if (umbrellas.instanceColor) umbrellas.instanceColor.needsUpdate = true;

  group.add(legs, bodies, heads, hairs, packs, umbrellas);

  const dummy = new THREE.Object3D();
  const pos = new THREE.Vector3();
  const tan = new THREE.Vector3();

  const getActivityRatio = (hour: number): number => {
    if (hour >= 0.5 && hour < 5.5) return 0.12;
    if (hour >= 7 && hour <= 9) return 0.92;
    if (hour >= 11.5 && hour <= 13.8) return 0.88;
    if (hour >= 16 && hour <= 19.5) return 1.0;
    if (hour >= 21 && hour <= 23.5) return 0.42;
    return 0.75;
  };

  const update = (dt: number, elapsed: number, hour: number, weather: WeatherType) => {
    const isRain = weather === 'lightRain' || weather === 'heavyRain';
    const isHeavy = weather === 'heavyRain';
    const isSnow = weather === 'snow';
    const weatherPop = isHeavy ? 0.45 : weather === 'lightRain' ? 0.78 : isSnow ? 0.65 : 1.0;
    const activeRatio = getActivityRatio(hour) * weatherPop;
    const umbrellaFrac = isHeavy ? 0.95 : weather === 'lightRain' ? 0.52 : 0.0;
    const courtOpen = !isRain && !isSnow && hour >= 6.5 && hour <= 22.0;

    for (let i = 0; i < totalCount; i++) {
      const a = agents[i];

      let visible = (i % 100) / 100 < activeRatio;
      if (a.role === 'basketball' && !courtOpen) visible = false;
      if (a.role === 'jogger' && isHeavy) visible = false;

      if (!visible) {
        dummy.scale.set(0, 0, 0);
        dummy.updateMatrix();
        legs.setMatrixAt(i, dummy.matrix);
        bodies.setMatrixAt(i, dummy.matrix);
        heads.setMatrixAt(i, dummy.matrix);
        hairs.setMatrixAt(i, dummy.matrix);
        packs.setMatrixAt(i, dummy.matrix);
        umbrellas.setMatrixAt(i, dummy.matrix);
        continue;
      }

      let x = 0, y = 0.14, z = 0, bob = 0, yaw = 0;

      if (a.role === 'jogger') {
        a.t = (a.t + a.speed * dt) % 1;
        const ang = a.t * Math.PI * 2;
        x = trCx + Math.cos(ang) * trHalfW * a.laneScale;
        z = trCz + Math.sin(ang) * trHalfD * a.laneScale;
        yaw = Math.atan2(-Math.sin(ang) * trHalfW, Math.cos(ang) * trHalfD);
        y = 0.16;
        bob = Math.abs(Math.sin(elapsed * 9.5 + a.phase)) * 0.12;
      } else if (a.role === 'basketball') {
        const w1 = Math.sin(elapsed * 1.9 + a.phase);
        const w2 = Math.cos(elapsed * 1.4 + a.phase * 1.3);
        x = a.homeX + w1 * a.courtW;
        z = a.homeZ + w2 * a.courtD;
        yaw = Math.atan2(Math.cos(elapsed * 1.9 + a.phase), -Math.sin(elapsed * 1.4 + a.phase * 1.3));
        y = 0.14;
        bob = Math.max(0, Math.sin(elapsed * 4.5 + a.phase)) * 0.22;
      } else if (a.curve) {
        const len = a.curve.getLength();
        a.t += (a.dir * a.speed * dt) / Math.max(1, len);
        if (a.t > 1) {
          a.t = 1;
          a.dir = -1;
        } else if (a.t < 0) {
          a.t = 0;
          a.dir = 1;
        }
        a.curve.getPointAt(a.t, pos);
        a.curve.getTangentAt(a.t, tan);
        const nx = -tan.z / (Math.hypot(tan.x, tan.z) || 1);
        const nz = tan.x / (Math.hypot(tan.x, tan.z) || 1);
        x = pos.x + nx * a.lateralOffset;
        z = pos.z + nz * a.lateralOffset;
        yaw = Math.atan2(tan.x * a.dir, tan.z * a.dir);
        y = pos.y;
        bob = Math.abs(Math.sin(elapsed * 6.5 + a.phase)) * 0.07;
      }

      const tilt = Math.sin(elapsed * (a.role === 'jogger' ? 9.5 : 6.5) + a.phase) * 0.06;

      // Dark trousers lower half
      dummy.position.set(x, y + 0.19 + bob * 0.4, z);
      dummy.rotation.set(0, yaw, tilt * 0.5);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      legs.setMatrixAt(i, dummy.matrix);

      // Torso / white lab coat
      dummy.position.set(x, y + 0.56 + bob, z);
      dummy.rotation.set(a.role === 'jogger' ? 0.12 : 0.03, yaw, tilt);
      dummy.scale.set(1, a.role === 'coat' ? 1.18 : 1.0, 1);
      dummy.updateMatrix();
      bodies.setMatrixAt(i, dummy.matrix);

      // Head & hair cap
      dummy.position.set(x, y + 0.92 + bob, z);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      heads.setMatrixAt(i, dummy.matrix);

      dummy.position.set(x, y + 0.95 + bob, z);
      dummy.updateMatrix();
      hairs.setMatrixAt(i, dummy.matrix);

      // Backpack on students
      if (a.role === 'student') {
        const bx = -Math.sin(yaw) * 0.14;
        const bz = -Math.cos(yaw) * 0.14;
        dummy.position.set(x + bx, y + 0.58 + bob, z + bz);
        dummy.rotation.set(0, yaw, tilt);
        dummy.scale.set(1, 1, 1);
      } else {
        dummy.scale.set(0, 0, 0);
      }
      dummy.updateMatrix();
      packs.setMatrixAt(i, dummy.matrix);

      const hasUmbrella =
        isRain && a.role !== 'basketball' && a.role !== 'jogger' && a.umbrellaSeed < umbrellaFrac;
      if (hasUmbrella) {
        dummy.position.set(x, y + 1.3 + bob, z);
        dummy.rotation.set(0.08, a.phase, 0.04);
        dummy.scale.set(1, 1, 1);
      } else {
        dummy.scale.set(0, 0, 0);
      }
      dummy.updateMatrix();
      umbrellas.setMatrixAt(i, dummy.matrix);
    }

    legs.instanceMatrix.needsUpdate = true;
    bodies.instanceMatrix.needsUpdate = true;
    heads.instanceMatrix.needsUpdate = true;
    hairs.instanceMatrix.needsUpdate = true;
    packs.instanceMatrix.needsUpdate = true;
    umbrellas.instanceMatrix.needsUpdate = true;
  };

  return { group, update };
}
