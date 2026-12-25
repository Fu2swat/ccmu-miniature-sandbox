import * as THREE from 'three';
import type { WorldData } from '../types/world';
import type { TextureBundle } from '../materials/ProceduralTextures';
import { applyWeatherShader, weatherUniforms } from '../materials/WeatherMaterialHook';
import { distToPolyline, pointInPolygon, riverSignedDist } from './geoUtils';

export interface CampusDetailsResult {
  group: THREE.Group;
  updateLights: (nightFactor: number, visibilityBoost: number) => void;
}

function seededRand(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export function buildCampusDetails(world: WorldData, textures: TextureBundle): CampusDetailsResult {
  const group = new THREE.Group();

  // --- 1. South Campus N-S Oval Running Track + Soccer Field ---
  const trNW = world.sports.southTrack.nw;
  const trSE = world.sports.southTrack.se;
  const trW = Math.abs(trSE[0] - trNW[0]);
  const trD = Math.abs(trSE[1] - trNW[1]);
  const trCx = (trNW[0] + trSE[0]) * 0.5;
  const trCz = (trNW[1] + trSE[1]) * 0.5;

  const trackMat = new THREE.MeshStandardMaterial({
    map: textures.track,
    roughness: 0.85,
    metalness: 0.04,
  });
  applyWeatherShader(trackMat, { snowScale: 0.92, wetScale: 0.78, puddleScale: 0.55, key: 'track_weather' });

  const trackGeo = new THREE.BoxGeometry(trW, 0.14, trD);
  const trackMesh = new THREE.Mesh(trackGeo, trackMat);
  trackMesh.position.set(trCx, 0.07, trCz);
  trackMesh.receiveShadow = true;
  trackMesh.name = 'south_campus_track';
  group.add(trackMesh);

  // Miniature white soccer goalposts
  const goalMat = new THREE.MeshStandardMaterial({ color: '#f2f4f6', roughness: 0.45 });
  for (const dir of [-1, 1]) {
    const goal = new THREE.Group();
    goal.position.set(trCx, 0.15, trCz + dir * (trD * 0.25));
    const bar = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.08, 0.08), goalMat);
    bar.position.y = 0.65;
    const postL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.68, 0.08), goalMat);
    postL.position.set(-1.02, 0.34, 0);
    const postR = postL.clone();
    postR.position.x = 1.02;
    goal.add(bar, postL, postR);
    group.add(goal);
  }

  // --- 2. South Campus NE: 4 Red-Brown Basketball Courts ---
  const bcNW = world.sports.southBasketball.nw;
  const bcSE = world.sports.southBasketball.se;
  const bcTotalW = Math.abs(bcSE[0] - bcNW[0]);
  const bcD = Math.abs(bcSE[1] - bcNW[1]);
  const courtW = bcTotalW / world.sports.southBasketball.count;

  const courtMat = new THREE.MeshStandardMaterial({
    map: textures.basketballCourt,
    roughness: 0.82,
    metalness: 0.04,
  });
  applyWeatherShader(courtMat, { snowScale: 0.9, wetScale: 0.85, puddleScale: 0.5, key: 'court_weather' });

  for (let i = 0; i < world.sports.southBasketball.count; i++) {
    const cx = bcNW[0] + (i + 0.5) * courtW;
    const cz = (bcNW[1] + bcSE[1]) * 0.5;
    const cm = new THREE.Mesh(new THREE.BoxGeometry(courtW - 0.35, 0.12, bcD), courtMat);
    cm.position.set(cx, 0.06, cz);
    cm.receiveShadow = true;
    group.add(cm);

    // Realistic miniature basketball hoops (north & south ends of each court)
    for (const endDir of [-1, 1]) {
      const hz = cz + endDir * (bcD * 0.41);
      const pole = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.05, 0.08), new THREE.MeshStandardMaterial({ color: '#394048', metalness: 0.7 }));
      pole.position.set(cx, 0.6, hz + endDir * 0.18);
      const board = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.48, 0.06), new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.3 }));
      board.position.set(cx, 1.06, hz);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.025, 6, 12), new THREE.MeshStandardMaterial({ color: '#e65c2e', roughness: 0.4 }));
      rim.rotation.x = Math.PI / 2;
      rim.position.set(cx, 0.9, hz - endDir * 0.14);
      group.add(pole, board, rim);
    }
  }

  // Dark-green perimeter fence frame around South basketball court cluster
  const fenceMat = new THREE.MeshStandardMaterial({ color: '#2f5242', roughness: 0.6, metalness: 0.45 });
  const fMinX = bcNW[0] - 0.2;
  const fMaxX = bcSE[0] + 0.2;
  const fMinZ = bcNW[1] - 0.2;
  const fMaxZ = bcSE[1] + 0.2;
  const fLenX = fMaxX - fMinX;
  const fLenZ = fMaxZ - fMinZ;
  const topRailN = new THREE.Mesh(new THREE.BoxGeometry(fLenX, 0.06, 0.06), fenceMat);
  topRailN.position.set((fMinX + fMaxX) * 0.5, 1.15, fMinZ);
  const topRailS = topRailN.clone();
  topRailS.position.z = fMaxZ;
  const topRailW = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, fLenZ), fenceMat);
  topRailW.position.set(fMinX, 1.15, (fMinZ + fMaxZ) * 0.5);
  const topRailE = topRailW.clone();
  topRailE.position.x = fMaxX;
  group.add(topRailN, topRailS, topRailW, topRailE);
  for (let px = fMinX; px <= fMaxX + 0.1; px += 3.2) {
    for (const pz of [fMinZ, fMaxZ]) {
      const fp = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.18, 0.06), fenceMat);
      fp.position.set(px, 0.59, pz);
      group.add(fp);
    }
  }

  // North Campus basketball courts
  for (const poly of world.sports.northCourts) {
    if (poly.length < 3) continue;
    const sh = new THREE.Shape();
    poly.forEach(([x, z], i) => (i === 0 ? sh.moveTo(x, -z) : sh.lineTo(x, -z)));
    sh.closePath();
    const g = new THREE.ExtrudeGeometry(sh, { depth: 0.11, bevelEnabled: false });
    g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: '#b45640', roughness: 0.86 }));
    m.receiveShadow = true;
    group.add(m);
  }

  // --- 3. Stadium Floodlight Poles (4 corners of South Track) ---
  const poleMat = new THREE.MeshStandardMaterial({ color: '#58606a', roughness: 0.55, metalness: 0.65 });
  const floodLampMat = new THREE.MeshStandardMaterial({
    color: '#fff9ea',
    emissive: new THREE.Color('#ffefc6'),
    emissiveIntensity: 0.0,
    roughness: 0.2,
  });
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const fx = trCx + sx * (trW * 0.56);
      const fz = trCz + sz * (trD * 0.48);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.18, 7.2, 8), poleMat);
      pole.position.set(fx, 3.6, fz);
      pole.castShadow = true;
      const head = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.45, 0.35), floodLampMat);
      head.position.set(fx, 7.2, fz);
      head.lookAt(trCx, 0, trCz);
      group.add(pole, head);
    }
  }

  // --- 3b. South Campus Stadium Grandstand (西侧看台 + 白色悬挑雨棚) ---
  // Strictly sits in x ∈ [5.6, 8.7] between 逸夫楼/创新中心 (maxX=3.38) and track (minX=9.0)
  const standX = Math.max(5.8, trNW[0] - 1.55);
  const standLen = trD * 0.56;
  const concreteMat = new THREE.MeshStandardMaterial({ color: '#c8ccd0', roughness: 0.86, metalness: 0.05 });
  applyWeatherShader(concreteMat, { snowScale: 0.92, wetScale: 0.72, key: 'stand_concrete' });
  const standCanopyMat = new THREE.MeshStandardMaterial({ color: '#f2f4f7', roughness: 0.42, metalness: 0.18 });
  applyWeatherShader(standCanopyMat, { snowScale: 0.95, wetScale: 0.65, key: 'stand_canopy' });

  const standGroup = new THREE.Group();
  standGroup.position.set(standX, 0, trCz);
  // Colored stadium bleacher seating tiers facing east (+X) toward soccer field
  const seatColors = ['#b84c3c', '#3c68a4', '#d8dce0', '#b84c3c'];
  for (let tier = 0; tier < 4; tier++) {
    const h = 0.42 * (tier + 1);
    const tierMat = new THREE.MeshStandardMaterial({ color: seatColors[tier], roughness: 0.72 });
    const step = new THREE.Mesh(new THREE.BoxGeometry(0.55, h, standLen), tierMat);
    step.position.set(-0.27 - tier * 0.52, h * 0.5, 0);
    step.castShadow = true;
    step.receiveShadow = true;
    standGroup.add(step);
  }
  // Back wall
  const backWall = new THREE.Mesh(new THREE.BoxGeometry(0.32, 3.3, standLen), concreteMat);
  backWall.position.set(-2.22, 1.65, 0);
  backWall.castShadow = true;
  standGroup.add(backWall);
  // Slim steel support columns holding cantilevered white roof canopy
  for (const colZ of [-standLen * 0.42, -standLen * 0.14, standLen * 0.14, standLen * 0.42]) {
    const sc = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 3.35, 8), poleMat);
    sc.position.set(-2.05, 1.68, colZ);
    sc.castShadow = true;
    standGroup.add(sc);
  }
  // Sleek cantilevered white roof canopy
  const standRoof = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.22, standLen + 0.8), standCanopyMat);
  standRoof.position.set(-0.85, 3.42, 0);
  standRoof.rotation.z = -0.09;
  standRoof.castShadow = true;
  standGroup.add(standRoof);
  group.add(standGroup);

  // Miniature stadium scoreboard at north end of track
  const sbGroup = new THREE.Group();
  sbGroup.position.set(trCx, 0, trNW[1] - 0.5);
  const sbP1 = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.2, 0.14), poleMat);
  sbP1.position.set(-1.6, 1.1, 0);
  const sbP2 = sbP1.clone();
  sbP2.position.x = 1.6;
  const sbBoard = new THREE.Mesh(new THREE.BoxGeometry(3.8, 1.5, 0.22), new THREE.MeshStandardMaterial({ color: '#1b2028', roughness: 0.4 }));
  sbBoard.position.set(0, 2.25, 0);
  sbGroup.add(sbP1, sbP2, sbBoard);
  group.add(sbGroup);

  // --- 3c. CCMU East Main Gate (首医右安门东门) along Yulin West Rd ---
  const gateGroup = new THREE.Group();
  gateGroup.position.set(32.2, 0, -29.5);
  const gateStone = new THREE.MeshStandardMaterial({ color: '#d0ccc4', roughness: 0.72 });
  const gateBeam = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.55, 8.6), standCanopyMat);
  gateBeam.position.set(0, 3.2, 0);
  gateBeam.castShadow = true;
  gateGroup.add(gateBeam);
  for (const gz of [-3.6, -1.6, 1.6, 3.6]) {
    const gp = new THREE.Mesh(new THREE.BoxGeometry(0.95, 3.1, 0.65), gateStone);
    gp.position.set(0, 1.55, gz);
    gp.castShadow = true;
    gateGroup.add(gp);
  }
  // Security guardhouse booth
  const booth = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.65, 1.6), gateStone);
  booth.position.set(-0.6, 0.82, 2.8);
  booth.castShadow = true;
  gateGroup.add(booth);
  group.add(gateGroup);

  // --- 4. Clean Realistic Liangshui River North Embankment Promenade & Guardrail (NO fake monument!) ---
  const railPostMat = new THREE.MeshStandardMaterial({ color: '#d0d5da', roughness: 0.48, metalness: 0.45 });
  const promenadeMat = new THREE.MeshStandardMaterial({ color: '#bcbab2', roughness: 0.88 });
  applyWeatherShader(promenadeMat, { snowScale: 0.9, wetScale: 0.78, key: 'promenade_mat' });

  // Paved north bank walkway running west of Jinye Bridge along Liangshui River
  const promMesh = new THREE.Mesh(new THREE.BoxGeometry(22.0, 0.14, 2.2), promenadeMat);
  promMesh.position.set(1.0, 0.07, 36.2);
  promMesh.receiveShadow = true;
  group.add(promMesh);

  // Low realistic white-grey metal riverside guardrail
  const railBar = new THREE.Mesh(new THREE.BoxGeometry(21.6, 0.12, 0.12), railPostMat);
  railBar.position.set(1.0, 0.62, 37.25);
  group.add(railBar);
  for (let rx = -9.5; rx <= 11.2; rx += 2.6) {
    const rp = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.65, 0.12), railPostMat);
    rp.position.set(rx, 0.34, 37.25);
    group.add(rp);
  }

  // --- 5. Instanced Realistic Early-Autumn Beijing Trees (~1,150 trees) ---
  const rng = seededRand(2026);
  const isBlocked = (x: number, z: number): boolean => {
    if (Math.abs(x) > 117 || Math.abs(z) > 117) return true;
    if (riverSignedDist(x, z, world.waterways) < 1.35) return true;
    // Sports track, grandstand & basketball courts clearance
    if (x > trNW[0] - 4.8 && x < trSE[0] + 2 && z > trNW[1] - 2 && z < trSE[1] + 2) return true;
    if (x > bcNW[0] - 2 && x < bcSE[0] + 2 && z > bcNW[1] - 2 && z < bcSE[1] + 2) return true;
    // Buildings
    for (const b of world.buildings) {
      if (pointInPolygon(x, z, b.polygon)) return true;
    }
    // Roads
    for (const r of world.roads) {
      if (distToPolyline(x, z, r.points) < r.width * 0.68 + 0.85) return true;
    }
    return false;
  };

  const treeCoords: Array<{ x: number; z: number; s: number; ginkgo: boolean; hueShift: number }> = [];

  // A. Park & campus dense natural groves
  for (const park of world.parks) {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const [x, z] of park.polygon) {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
    }
    const targetCount = park.kind === 'park' ? 280 : 120;
    let tries = 0;
    let placed = 0;
    while (placed < targetCount && tries < targetCount * 8) {
      tries++;
      const x = minX + rng() * (maxX - minX);
      const z = minZ + rng() * (maxZ - minZ);
      if (!pointInPolygon(x, z, park.polygon)) continue;
      if (isBlocked(x, z)) continue;
      treeCoords.push({
        x,
        z,
        s: 0.72 + rng() * 0.68,
        ginkgo: rng() < 0.22,
        hueShift: (rng() - 0.5) * 0.14,
      });
      placed++;
    }
  }

  // B. Riverbank tree-lined promenades along Liangshui River & West Moat
  for (const w of world.waterways) {
    for (let i = 0; i < w.points.length - 1; i++) {
      const a = w.points[i];
      const b = w.points[i + 1];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const steps = Math.max(2, Math.floor(len / 5.5));
      const tx = (b[0] - a[0]) / (len || 1);
      const tz = (b[1] - a[1]) / (len || 1);
      const nx = -tz;
      const nz = tx;
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const bx = a[0] + (b[0] - a[0]) * t;
        const bz = a[1] + (b[1] - a[1]) * t;
        for (const side of [-1, 1]) {
          const off = w.width * 0.5 + 2.3 + rng() * 1.4;
          const x = bx + nx * side * off;
          const z = bz + nz * side * off;
          if (!isBlocked(x, z)) {
            treeCoords.push({
              x,
              z,
              s: 0.8 + rng() * 0.45,
              ginkgo: rng() < 0.28,
              hueShift: (rng() - 0.5) * 0.12,
            });
          }
        }
      }
    }
  }

  // Tree trunks
  const trunkGeo = new THREE.CylinderGeometry(0.11, 0.21, 1.8, 6);
  const trunkMat = new THREE.MeshStandardMaterial({ color: '#5c4b3c', roughness: 0.92 });
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, treeCoords.length);

  // Organic 3-CLUSTER foliage crowns (3 offset soft spheres per tree for realistic botanical silhouettes!)
  const canopyGeo = new THREE.DodecahedronGeometry(1.12, 1);
  const canopyMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    roughness: 0.88,
    metalness: 0.02,
  });
  canopyMat.customProgramCacheKey = () => 'tree_canopy_weather';
  canopyMat.onBeforeCompile = (shader) => {
    shader.uniforms.uWTime = weatherUniforms.uTime;
    shader.uniforms.uSnowAmount = weatherUniforms.uSnowAmount;
    shader.uniforms.uRainIntensity = weatherUniforms.uRainIntensity;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uWTime;
        uniform float uRainIntensity;
        varying vec3 vTreeNorm;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float swayAmp = (0.04 + uRainIntensity * 0.08) * smoothstep(-0.7, 1.2, transformed.y);
        float phase = instanceMatrix[3].x * 0.15 + instanceMatrix[3].z * 0.12;
        transformed.x += sin(uWTime * 1.4 + phase) * swayAmp;
        transformed.z += cos(uWTime * 1.1 + phase * 1.3) * swayAmp * 0.7;
        vTreeNorm = normalize(normal);`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uSnowAmount;
        varying vec3 vTreeNorm;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float topMask = smoothstep(0.15, 0.72, vTreeNorm.y) * smoothstep(0.04, 0.55, uSnowAmount);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.95, 0.99), topMask * 0.88);`
      );
  };

  const canopies = new THREE.InstancedMesh(canopyGeo, canopyMat, treeCoords.length * 3);
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  treeCoords.forEach((tr, i) => {
    dummy.position.set(tr.x, 0.9 * tr.s, tr.z);
    dummy.rotation.set(0, rng() * Math.PI * 2, 0);
    dummy.scale.set(tr.s, tr.s, tr.s);
    dummy.updateMatrix();
    trunks.setMatrixAt(i, dummy.matrix);

    const offsets = [
      { ox: 0, oy: 2.35, oz: 0, sx: 1.05, sy: 0.82, sz: 1.05 },
      { ox: 0.52, oy: 1.98, oz: 0.32, sx: 0.78, sy: 0.68, sz: 0.78 },
      { ox: -0.48, oy: 2.04, oz: -0.36, sx: 0.74, sy: 0.64, sz: 0.74 },
    ];
    offsets.forEach((o, cIdx) => {
      dummy.position.set(tr.x + o.ox * tr.s, o.oy * tr.s, tr.z + o.oz * tr.s);
      dummy.scale.set(tr.s * o.sx, tr.s * o.sy, tr.s * o.sz);
      dummy.updateMatrix();
      canopies.setMatrixAt(i * 3 + cIdx, dummy.matrix);
      if (tr.ginkgo) {
        color.setHex(0xdca83a).offsetHSL(tr.hueShift * 0.25, 0, (rng() - 0.5) * 0.1);
      } else {
        color.setHex(cIdx === 0 ? 0x456b38 : 0x557b42).offsetHSL(tr.hueShift, 0, (rng() - 0.5) * 0.1);
      }
      canopies.setColorAt(i * 3 + cIdx, color);
    });
  });

  if (canopies.instanceColor) canopies.instanceColor.needsUpdate = true;
  trunks.castShadow = true;
  canopies.castShadow = true;
  canopies.receiveShadow = true;
  group.add(trunks, canopies);

  // --- 5b. Manicured Evergreen Hedge Strips ---
  const hedgePositions: Array<{ x: number; z: number; sx: number; sz: number }> = [
    { x: -1.0, z: 35.2, sx: 18.0, sz: 0.72 },
    { x: 10.2, z: -46.8, sx: 9.0, sz: 0.65 },
    { x: 10.2, z: -53.6, sx: 9.0, sz: 0.65 },
    { x: 5.2, z: 68.0, sx: 0.65, sz: 14.0 },
    { x: 5.2, z: 84.0, sx: 0.65, sz: 10.0 },
  ];
  const hedgeMat = new THREE.MeshStandardMaterial({ color: '#3b6134', roughness: 0.9 });
  applyWeatherShader(hedgeMat, { snowScale: 0.92, wetScale: 0.55, key: 'hedge_weather' });
  const hedges = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.62, 1), hedgeMat, hedgePositions.length);
  hedgePositions.forEach((h, i) => {
    dummy.position.set(h.x, 0.31, h.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(h.sx, 1, h.sz);
    dummy.updateMatrix();
    hedges.setMatrixAt(i, dummy.matrix);
  });
  hedges.castShadow = true;
  hedges.receiveShadow = true;
  group.add(hedges);

  // --- 5c. Neatly Parked Miniature Cars (residential courts, You'an Hospital & campus lots) ---
  const parkSpots: Array<{ x: number; z: number; yaw: number; hex: number }> = [];
  const pPalette = [0xf0f2f5, 0xbfc6ce, 0x262c34, 0x3b536b, 0xcabca6, 0x7c858e, 0x8e352e];
  const tryPark = (x: number, z: number, yaw: number) => {
    if (isBlocked(x, z)) return;
    parkSpots.push({ x, z, yaw, hex: pPalette[Math.floor(rng() * pPalette.length)] });
  };
  for (let i = 0; i < 8; i++) tryPark(45 + i * 2.2, -48, 0);
  for (let i = 0; i < 6; i++) tryPark(16 + i * 2.2, -28.5, 0);
  for (let i = 0; i < 12; i++) tryPark(48 + (i % 6) * 2.4, -18 + Math.floor(i / 6) * 5.2, 0);
  for (let i = 0; i < 12; i++) tryPark(52 + (i % 6) * 2.4, 14 + Math.floor(i / 6) * 5.2, 0);
  for (let i = 0; i < 10; i++) tryPark(-48 + (i % 5) * 2.6, 76 + Math.floor(i / 5) * 14, 0);
  for (let i = 0; i < 10; i++) tryPark(44 + (i % 5) * 2.6, 72 + Math.floor(i / 5) * 12, 0);

  if (parkSpots.length > 0) {
    const pBody = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.95, 0.42, 2.0),
      new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.34, metalness: 0.56 }),
      parkSpots.length
    );
    const pCabin = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.84, 0.3, 1.1),
      new THREE.MeshStandardMaterial({ color: '#222b36', roughness: 0.16, metalness: 0.78 }),
      parkSpots.length
    );
    parkSpots.forEach((ps, i) => {
      dummy.position.set(ps.x, 0.25, ps.z);
      dummy.rotation.set(0, ps.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      pBody.setMatrixAt(i, dummy.matrix);
      dummy.position.set(ps.x, 0.56, ps.z - 0.08);
      dummy.updateMatrix();
      pCabin.setMatrixAt(i, dummy.matrix);
      color.setHex(ps.hex);
      pBody.setColorAt(i, color);
    });
    if (pBody.instanceColor) pBody.instanceColor.needsUpdate = true;
    pBody.castShadow = true;
    group.add(pBody, pCabin);
  }

  // --- 6. Instanced Road & Campus Streetlamps ---
  const lampPositions: Array<{ x: number; y: number; z: number }> = [];
  for (const r of world.roads) {
    if (!['trunk', 'primary', 'secondary', 'tertiary'].includes(r.highway) && r.name !== '德智路') continue;
    if (r.points.length < 2) continue;
    const baseY = r.layer >= 2 ? 4.8 : r.layer === 1 || r.bridge ? 2.4 : 0.09;
    for (let i = 0; i < r.points.length - 1; i++) {
      const a = r.points[i];
      const b = r.points[i + 1];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 10) continue;
      const count = Math.floor(len / 18);
      const nx = -(b[1] - a[1]) / len;
      const nz = (b[0] - a[0]) / len;
      for (let k = 1; k <= count; k++) {
        const t = k / (count + 1);
        const side = k % 2 === 0 ? 1 : -1;
        const lx = a[0] + (b[0] - a[0]) * t + nx * side * (r.width * 0.5 + 0.6);
        const lz = a[1] + (b[1] - a[1]) * t + nz * side * (r.width * 0.5 + 0.6);
        if (Math.abs(lx) > 118 || Math.abs(lz) > 118) continue;
        if (riverSignedDist(lx, lz, world.waterways) < 0.2 && baseY < 1.0) continue;
        lampPositions.push({ x: lx, y: baseY, z: lz });
      }
    }
  }

  const lampPostGeo = new THREE.CylinderGeometry(0.06, 0.09, 2.5, 6);
  const lampPostMat = new THREE.MeshStandardMaterial({ color: '#42474e', metalness: 0.6, roughness: 0.45 });
  const lampBulbGeo = new THREE.SphereGeometry(0.24, 8, 6);
  const lampBulbMat = new THREE.MeshStandardMaterial({
    color: '#ffeec6',
    emissive: new THREE.Color('#ffbe62'),
    emissiveIntensity: 0.0,
    roughness: 0.2,
  });

  const posts = new THREE.InstancedMesh(lampPostGeo, lampPostMat, lampPositions.length);
  const bulbs = new THREE.InstancedMesh(lampBulbGeo, lampBulbMat, lampPositions.length);

  lampPositions.forEach((lp, i) => {
    dummy.position.set(lp.x, lp.y + 1.25, lp.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    posts.setMatrixAt(i, dummy.matrix);

    dummy.position.set(lp.x, lp.y + 2.6, lp.z);
    dummy.updateMatrix();
    bulbs.setMatrixAt(i, dummy.matrix);
  });
  group.add(posts, bulbs);

  const updateLights = (nightFactor: number, visibilityBoost: number) => {
    const onAmt = Math.max(nightFactor, visibilityBoost * 0.85);
    lampBulbMat.emissiveIntensity = onAmt * 2.4;
    floodLampMat.emissiveIntensity = nightFactor * 2.6;
  };

  return { group, updateLights };
}
