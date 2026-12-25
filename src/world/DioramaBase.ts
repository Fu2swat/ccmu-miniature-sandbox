import * as THREE from 'three';
import type { WorldData } from '../types/world';
import type { TextureBundle } from '../materials/ProceduralTextures';
import { applyWeatherShader } from '../materials/WeatherMaterialHook';
import { riverSignedDist, smoothstep } from './geoUtils';

export interface DioramaBaseResult {
  group: THREE.Group;
  terrainHeight: (x: number, z: number) => number;
  tunnelSconces: THREE.MeshStandardMaterial;
}

export function buildDioramaBase(world: WorldData, textures: TextureBundle): DioramaBaseResult {
  const group = new THREE.Group();
  const HALF = world.meta.halfSize; // 120
  const SIZE = HALF * 2; // 240
  const DEPTH = world.meta.depth; // 28
  const BED_Y = world.meta.riverbedLevel; // -2.6
  const WATER_Y = world.meta.waterLevel; // -0.85
  const SUBWAY_Y = world.meta.subwayLevel; // -15.5

  const terrainHeight = (x: number, z: number): number => {
    const sd = riverSignedDist(x, z, world.waterways);
    // Smooth sloped concrete embankment from sd = +1.3 (Y=0) down to sd = -0.6 (Y=BED_Y)
    if (sd >= 1.35) return 0;
    const t = smoothstep(-0.65, 1.35, sd);
    return BED_Y + (0 - BED_Y) * t;
  };

  // --- 1. High-resolution painted ground surface canvas (zero Z-fighting) ---
  const texSize = 2048;
  const gCanvas = document.createElement('canvas');
  gCanvas.width = texSize;
  gCanvas.height = texSize;
  const ctx = gCanvas.getContext('2d')!;

  const toPx = (x: number, z: number): [number, number] => [
    ((x + HALF) / SIZE) * texSize,
    ((z + HALF) / SIZE) * texSize,
  ];

  // Base realistic Beijing urban concrete/pavement ground
  ctx.fillStyle = '#c8c3b8';
  ctx.fillRect(0, 0, texSize, texSize);

  // Subtle urban paving grid & aggregate grain
  ctx.strokeStyle = 'rgba(130, 126, 118, 0.14)';
  ctx.lineWidth = 2;
  for (let i = 0; i < texSize; i += 64) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, texSize);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(texSize, i);
    ctx.stroke();
  }
  for (let i = 0; i < 6000; i++) {
    const lum = 165 + Math.floor(Math.random() * 48);
    ctx.fillStyle = `rgba(${lum}, ${lum - 3}, ${lum - 9}, 0.22)`;
    ctx.fillRect(Math.random() * texSize, Math.random() * texSize, 3, 3);
  }

  // Parks & Campus lawns
  for (const park of world.parks) {
    if (park.polygon.length < 3) continue;
    ctx.beginPath();
    park.polygon.forEach(([x, z], idx) => {
      const [px, py] = toPx(x, z);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.closePath();
    if (park.kind === 'campus') {
      ctx.fillStyle = '#7f9960';
    } else {
      ctx.fillStyle = '#6c8d52';
    }
    ctx.fill();
    ctx.strokeStyle = 'rgba(85, 108, 66, 0.45)';
    ctx.lineWidth = 5;
    ctx.stroke();
  }

  // West Campus park winding walkways
  ctx.strokeStyle = '#d4cbb8';
  ctx.lineWidth = 10;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  const parkPath: [number, number][] = [
    [-44, -56],
    [-34, -36],
    [-46, -12],
    [-31, 10],
    [-43, 28],
    [-28, 38],
  ];
  parkPath.forEach(([x, z], idx) => {
    const [px, py] = toPx(x, z);
    if (idx === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.stroke();

  // Soft grass speckle over lawns
  for (let i = 0; i < 4000; i++) {
    const x = (Math.random() - 0.5) * SIZE;
    const z = (Math.random() - 0.5) * SIZE;
    if (x > -58 && x < 42 && z > -78 && z < 106) {
      const [px, py] = toPx(x, z);
      ctx.fillStyle = Math.random() > 0.5 ? 'rgba(130, 165, 86, 0.14)' : 'rgba(65, 92, 48, 0.12)';
      ctx.fillRect(px, py, 4, 4);
    }
  }

  // Concrete riverbanks & cobble riverbed
  for (const w of world.waterways) {
    const pxWidth = (w.width / SIZE) * texSize;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Outer embankment walkway / curb
    ctx.strokeStyle = '#b4b2aa';
    ctx.lineWidth = pxWidth + 32;
    ctx.beginPath();
    w.points.forEach(([x, z], i) => {
      const [px, py] = toPx(x, z);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();

    // Inner sloping concrete bank
    ctx.strokeStyle = '#73797a';
    ctx.lineWidth = pxWidth + 10;
    ctx.beginPath();
    w.points.forEach(([x, z], i) => {
      const [px, py] = toPx(x, z);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();

    // Riverbed dark emerald silt & pebbles
    ctx.strokeStyle = '#254a4a';
    ctx.lineWidth = Math.max(10, pxWidth - 10);
    ctx.beginPath();
    w.points.forEach(([x, z], i) => {
      const [px, py] = toPx(x, z);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();
  }

  // Campus interlocking brick plazas (Jieping forecourt, central teaching axis, Library, South research)
  const drawPlaza = (x1: number, z1: number, x2: number, z2: number, color = '#cfc8bc') => {
    const [ax, ay] = toPx(x1, z1);
    const [bx, by] = toPx(x2, z2);
    ctx.fillStyle = color;
    ctx.fillRect(ax, ay, bx - ax, by - ay);
    ctx.strokeStyle = 'rgba(110, 104, 96, 0.25)';
    ctx.lineWidth = 2;
    ctx.strokeRect(ax, ay, bx - ax, by - ay);
  };
  drawPlaza(-8, -66, 26, -59, '#d1cabd'); // Jieping south forecourt
  drawPlaza(-4, -52, 29, -25, '#ccc6ba'); // Central teaching plaza
  drawPlaza(11, -55, 31, -46, '#c8c3b8'); // Library entry plaza
  drawPlaza(-16, 52, 7, 94, '#cdc7bc');   // South research forecourt

  // Central circular green flowerbed on North Campus axis
  const [fbx, fby] = toPx(10.2, -50.2);
  ctx.fillStyle = '#c4beb2';
  ctx.beginPath();
  ctx.arc(fbx, fby, 24, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#5f8649';
  ctx.beginPath();
  ctx.arc(fbx, fby, 18, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#d49a4a';
  ctx.beginPath();
  ctx.arc(fbx, fby, 7, 0, Math.PI * 2);
  ctx.fill();

  // Crisp zebra crosswalks along Yulin West Rd & campus gate crossings
  const drawCrosswalk = (cx: number, cz: number, horizontal: boolean) => {
    const [px, py] = toPx(cx, cz);
    ctx.fillStyle = 'rgba(244, 244, 240, 0.85)';
    for (let i = -3; i <= 3; i++) {
      if (horizontal) ctx.fillRect(px - 10, py + i * 6, 20, 3.2);
      else ctx.fillRect(px + i * 6, py - 10, 3.2, 20);
    }
  };
  drawCrosswalk(34.1, -29.5, true);
  drawCrosswalk(34.1, 24.5, true);
  drawCrosswalk(12.2, 31.8, false);
  drawCrosswalk(12.2, 51.2, false);

  // Subtle painted parking bays near You'an Hospital & residential courts
  ctx.strokeStyle = 'rgba(238, 238, 232, 0.52)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 8; i++) {
    const [px, py] = toPx(45 + i * 2.2, -48);
    ctx.strokeRect(px, py, 14, 26);
  }
  for (let i = 0; i < 6; i++) {
    const [px, py] = toPx(16 + i * 2.2, -28.5);
    ctx.strokeRect(px, py, 14, 22);
  }

  // Bake soft Ground Contact Ambient Occlusion (AO) directly beneath every building polygon!
  ctx.save();
  ctx.shadowColor = 'rgba(18, 20, 26, 0.44)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
  ctx.fillStyle = 'rgba(42, 44, 48, 0.52)';
  for (const b of world.buildings) {
    if (b.polygon.length < 3) continue;
    ctx.beginPath();
    b.polygon.forEach(([x, z], idx) => {
      const [px, py] = toPx(x, z);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  const groundTex = new THREE.CanvasTexture(gCanvas);
  groundTex.colorSpace = THREE.SRGBColorSpace;
  groundTex.anisotropy = 8;

  // --- 2. Top terrain heightfield mesh ---
  const segs = 192;
  const terrainGeo = new THREE.PlaneGeometry(SIZE, SIZE, segs, segs);
  terrainGeo.rotateX(-Math.PI / 2);
  const posAttr = terrainGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    posAttr.setY(i, terrainHeight(x, z));
  }
  terrainGeo.computeVertexNormals();

  const terrainMat = new THREE.MeshStandardMaterial({
    map: groundTex,
    roughness: 0.9,
    metalness: 0.04,
  });
  applyWeatherShader(terrainMat, { snowScale: 1.0, wetScale: 0.9, puddleScale: 0.85, key: 'terrain_weather' });
  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  terrainMesh.receiveShadow = true;
  group.add(terrainMesh);

  // --- 3. Four strict vertical geological cutaway walls ---
  const wallMat = new THREE.MeshStandardMaterial({
    map: textures.geology.map,
    bumpMap: textures.geology.bumpMap,
    bumpScale: 0.45,
    roughness: 0.92,
    metalness: 0.05,
    side: THREE.DoubleSide,
  });

  const waterCutMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#227b79'),
    transparent: true,
    opacity: 0.74,
    roughness: 0.08,
    metalness: 0.05,
    transmission: 0.35,
    ior: 1.33,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const buildVerticalWall = (
    name: string,
    getEdgeCoord: (t: number) => [number, number],
    outwardOffset: [number, number],
    flipWinding: boolean
  ) => {
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    const wPositions: number[] = [];
    const wIndices: number[] = [];
    let wVertIdx = 0;

    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const [x, z] = getEdgeCoord(u);
      const topY = terrainHeight(x, z);
      positions.push(x, topY, z);
      positions.push(x, -DEPTH, z);
      // U along wall, V from top (0) to bottom (1)
      const vTop = (0 - topY) / DEPTH;
      uvs.push(u, 1 - vTop);
      uvs.push(u, 0);
    }

    for (let i = 0; i < segs; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      if (flipWinding) {
        indices.push(a, c, b, b, c, d);
      } else {
        indices.push(a, b, c, b, d, c);
      }

      // Transparent flush glass river cross-section where carved below WATER_Y
      const [x0, z0] = getEdgeCoord(i / segs);
      const [x1, z1] = getEdgeCoord((i + 1) / segs);
      const y0 = terrainHeight(x0, z0);
      const y1 = terrainHeight(x1, z1);
      if (y0 < WATER_Y - 0.05 || y1 < WATER_Y - 0.05) {
        const ox = outwardOffset[0];
        const oz = outwardOffset[1];
        const bot0 = Math.min(y0, WATER_Y);
        const bot1 = Math.min(y1, WATER_Y);
        wPositions.push(
          x0 + ox, WATER_Y, z0 + oz,
          x0 + ox, bot0, z0 + oz,
          x1 + ox, WATER_Y, z1 + oz,
          x1 + ox, bot1, z1 + oz
        );
        if (flipWinding) {
          wIndices.push(wVertIdx, wVertIdx + 2, wVertIdx + 1, wVertIdx + 1, wVertIdx + 2, wVertIdx + 3);
        } else {
          wIndices.push(wVertIdx, wVertIdx + 1, wVertIdx + 2, wVertIdx + 1, wVertIdx + 3, wVertIdx + 2);
        }
        wVertIdx += 4;
      }
    }

    const wallGeo = new THREE.BufferGeometry();
    wallGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    wallGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    wallGeo.setIndex(indices);
    wallGeo.computeVertexNormals();
    const wallMesh = new THREE.Mesh(wallGeo, wallMat);
    wallMesh.name = name;
    wallMesh.receiveShadow = true;
    group.add(wallMesh);

    if (wIndices.length > 0) {
      const wg = new THREE.BufferGeometry();
      wg.setAttribute('position', new THREE.Float32BufferAttribute(wPositions, 3));
      wg.setIndex(wIndices);
      wg.computeVertexNormals();
      const wm = new THREE.Mesh(wg, waterCutMat);
      wm.name = `${name}_water_section`;
      group.add(wm);
    }
  };

  buildVerticalWall('wall_north', (t) => [-HALF + t * SIZE, -HALF], [0, -0.04], true);
  buildVerticalWall('wall_south', (t) => [-HALF + t * SIZE, HALF], [0, 0.04], false);
  buildVerticalWall('wall_west', (t) => [-HALF, -HALF + t * SIZE], [-0.04, 0], false);
  buildVerticalWall('wall_east', (t) => [HALF, -HALF + t * SIZE], [0.04, 0], true);

  // --- 4. Bottom underside cap & sleek architectural plinth trim ---
  const botGeo = new THREE.PlaneGeometry(SIZE, SIZE);
  botGeo.rotateX(Math.PI / 2);
  const botMat = new THREE.MeshStandardMaterial({ color: '#1b1d20', roughness: 0.9 });
  const botMesh = new THREE.Mesh(botGeo, botMat);
  botMesh.position.y = -DEPTH;
  group.add(botMesh);

  const plinthGeo = new THREE.BoxGeometry(SIZE + 0.8, 1.4, SIZE + 0.8);
  const plinthMat = new THREE.MeshStandardMaterial({
    color: '#202429',
    roughness: 0.65,
    metalness: 0.25,
  });
  const plinth = new THREE.Mesh(plinthGeo, plinthMat);
  plinth.position.y = -DEPTH - 0.65;
  plinth.receiveShadow = true;
  group.add(plinth);

  // --- 5. Underground Beijing Metro Line 14 Cutaway Portals & Viewing Windows ---
  const tunnelRingMat = new THREE.MeshStandardMaterial({
    color: '#6b7076',
    roughness: 0.78,
    metalness: 0.12,
  });
  const tunnelDarkMat = new THREE.MeshBasicMaterial({ color: '#14181e' });
  const tunnelSconces = new THREE.MeshStandardMaterial({
    color: '#ffbe6b',
    emissive: new THREE.Color('#ff9d3b'),
    emissiveIntensity: 1.6,
    roughness: 0.3,
  });
  const railMat = new THREE.MeshStandardMaterial({ color: '#9aa2ab', metalness: 0.8, roughness: 0.35 });
  const glassWinMat = new THREE.MeshPhysicalMaterial({
    color: '#d8e8f8',
    transparent: true,
    opacity: 0.16,
    roughness: 0.08,
    metalness: 0.1,
    side: THREE.DoubleSide,
  });

  // Make Metro 14 badge canvas texture
  const badgeCanvas = document.createElement('canvas');
  badgeCanvas.width = 256;
  badgeCanvas.height = 64;
  const bCtx = badgeCanvas.getContext('2d')!;
  bCtx.fillStyle = '#d3a6a1'; // Metro Line 14 signature muted pink-terracotta
  bCtx.fillRect(0, 0, 256, 64);
  bCtx.fillStyle = '#1d1e22';
  bCtx.font = '700 32px "Microsoft YaHei", "PingFang SC", sans-serif';
  bCtx.textAlign = 'center';
  bCtx.textBaseline = 'middle';
  bCtx.fillText('地铁 14 号线', 128, 33);
  const badgeTex = new THREE.CanvasTexture(badgeCanvas);
  badgeTex.colorSpace = THREE.SRGBColorSpace;
  const badgeMat = new THREE.MeshBasicMaterial({ map: badgeTex });

  for (const sub of world.subways) {
    // Tunnel tube interior shell slightly inside earth along polyline
    const curvePts = sub.points.map(([x, z]) => new THREE.Vector3(x, SUBWAY_Y, z));
    if (curvePts.length >= 2) {
      const curve = new THREE.CatmullRomCurve3(curvePts);
      const tubeGeo = new THREE.TubeGeometry(curve, 64, 1.85, 16, false);
      const tubeMesh = new THREE.Mesh(tubeGeo, new THREE.MeshStandardMaterial({
        color: '#2d3238',
        roughness: 0.85,
        side: THREE.BackSide,
      }));
      group.add(tubeMesh);
    }

    // Portals on West & East cutaway walls
    for (const hit of sub.boundaryHits) {
      const [hx, hz] = hit.point;
      const isEast = hit.edge === 'east';
      const dir = isEast ? 1 : -1;

      const portal = new THREE.Group();
      portal.position.set(hx + dir * 0.08, SUBWAY_Y, hz);
      portal.rotation.y = isEast ? Math.PI / 2 : -Math.PI / 2;

      // Thick concrete shield ring
      const ring = new THREE.Mesh(new THREE.RingGeometry(1.75, 2.55, 28), tunnelRingMat);
      portal.add(ring);

      // Dark recess disc
      const dark = new THREE.Mesh(new THREE.CircleGeometry(1.78, 28), tunnelDarkMat);
      dark.position.z = -0.02;
      portal.add(dark);

      // Dual rail stubs visible inside portal
      const r1 = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.14, 0.55), railMat);
      r1.position.set(-0.52, -1.15, 0.08);
      const r2 = r1.clone();
      r2.position.x = 0.52;
      portal.add(r1, r2);

      // Warm tunnel ceiling light sconces
      const s1 = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.16, 0.16), tunnelSconces);
      s1.position.set(0, 1.38, 0.06);
      portal.add(s1);

      // Flush glass viewing cover
      const cover = new THREE.Mesh(new THREE.CircleGeometry(1.76, 28), glassWinMat);
      cover.position.z = 0.12;
      portal.add(cover);

      group.add(portal);
    }
  }

  // Add subtle signage beside East & West twin portals
  const addMetroBadge = (x: number, z: number, rotY: number) => {
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(7.2, 1.8), badgeMat);
    sign.position.set(x, SUBWAY_Y + 4.3, z);
    sign.rotation.y = rotY;
    group.add(sign);
  };
  addMetroBadge(HALF + 0.12, 44.8, Math.PI / 2);
  addMetroBadge(-HALF - 0.12, -72.7, -Math.PI / 2);

  // Add a sleek cutaway recessed viewing window along the South-East wall corner area
  // showing the glowing Metro 14 tracks running diagonally beneath the East cutaway
  const eastViewingZ = 44.8;
  const frameGeo = new THREE.BoxGeometry(0.35, 5.2, 10.6);
  const frameMat = new THREE.MeshStandardMaterial({ color: '#2b3038', roughness: 0.45, metalness: 0.55 });
  const eastFrame = new THREE.Mesh(frameGeo, frameMat);
  eastFrame.position.set(HALF + 0.02, SUBWAY_Y, eastViewingZ);
  // Subtle rim lights around East portal viewing alcove
  const rimTop = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.18, 10.8), tunnelSconces);
  rimTop.position.set(HALF + 0.14, SUBWAY_Y + 2.75, eastViewingZ);
  group.add(rimTop);

  const westFrame = eastFrame.clone();
  westFrame.position.set(-HALF - 0.02, SUBWAY_Y, -72.7);
  const westRimTop = rimTop.clone();
  westRimTop.position.set(-HALF - 0.14, SUBWAY_Y + 2.75, -72.7);
  group.add(westRimTop);

  return { group, terrainHeight, tunnelSconces };
}
