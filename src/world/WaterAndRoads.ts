import * as THREE from 'three';
import type { WorldData, RoadData, Vec2 } from '../types/world';
import type { TextureBundle } from '../materials/ProceduralTextures';
import { applyWeatherShader, weatherUniforms } from '../materials/WeatherMaterialHook';
import { riverSignedDist, clamp } from './geoUtils';

export interface WaterAndRoadsResult {
  group: THREE.Group;
  waterUniforms: {
    uTime: { value: number };
    uRainIntensity: { value: number };
    uNightFactor: { value: number };
    uSunDir: { value: THREE.Vector3 };
    uSunColor: { value: THREE.Color };
    uSkyColor: { value: THREE.Color };
  };
  jinyeLedMat: THREE.MeshStandardMaterial;
}

function buildRibbonGeometry(
  pts: Vec2[],
  width: number,
  getY: (x: number, z: number) => number,
  thickness: number
): THREE.BufferGeometry {
  const halfW = width * 0.5;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // Sample smoothed points so long bridge segments follow height curves continuously with zero gaps
  const dense: Vec2[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.ceil(len / 2.0));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      dense.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  dense.push(pts[pts.length - 1]);

  let distAcc = 0;
  for (let i = 0; i < dense.length; i++) {
    const curr = dense[i];
    const prev = dense[Math.max(0, i - 1)];
    const next = dense[Math.min(dense.length - 1, i + 1)];
    if (i > 0) distAcc += Math.hypot(curr[0] - prev[0], curr[1] - prev[1]);

    let tx = next[0] - prev[0];
    let tz = next[1] - prev[1];
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl;
    tz /= tl;
    const nx = -tz;
    const nz = tx;

    const lx = clamp(curr[0] + nx * halfW, -120, 120);
    const lz = clamp(curr[1] + nz * halfW, -120, 120);
    const rx = clamp(curr[0] - nx * halfW, -120, 120);
    const rz = clamp(curr[1] - nz * halfW, -120, 120);
    const y = getY(curr[0], curr[1]);

    // 4 verts per station: topL(0), topR(1), botL(2), botR(3)
    positions.push(
      lx, y, lz,
      rx, y, rz,
      lx, y - thickness, lz,
      rx, y - thickness, rz
    );
    const u = distAcc / 12.0;
    uvs.push(u, 0, u, 1, u, 0, u, 1);
  }

  for (let i = 0; i < dense.length - 1; i++) {
    const a = i * 4;
    const b = a + 4;
    // Top face
    indices.push(a + 0, a + 1, b + 0, a + 1, b + 1, b + 0);
    // Left side
    indices.push(a + 0, b + 0, a + 2, b + 0, b + 2, a + 2);
    // Right side
    indices.push(a + 1, a + 3, b + 1, a + 3, b + 3, b + 1);
    // Underside
    indices.push(a + 2, b + 2, a + 3, b + 2, b + 3, a + 3);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function buildWaterAndRoads(world: WorldData, textures: TextureBundle): WaterAndRoadsResult {
  const group = new THREE.Group();
  const HALF = world.meta.halfSize;
  const SIZE = HALF * 2;
  const WATER_Y = world.meta.waterLevel;

  // --- 1. Animated GLSL Water Surface (rivers only, masked smoothly) ---
  const waterUniforms = {
    uTime: weatherUniforms.uTime,
    uRainIntensity: weatherUniforms.uRainIntensity,
    uNightFactor: weatherUniforms.uNightFactor,
    uSunDir: { value: new THREE.Vector3(0.6, 0.55, 0.4).normalize() },
    uSunColor: { value: new THREE.Color('#ffebc8') },
    uSkyColor: { value: new THREE.Color('#8cb5d8') },
  };

  // Generate water mask texture so plane is crisp and stays strictly inside river channels
  const mSize = 1024;
  const mCanvas = document.createElement('canvas');
  mCanvas.width = mSize;
  mCanvas.height = mSize;
  const mCtx = mCanvas.getContext('2d')!;
  mCtx.fillStyle = '#000';
  mCtx.fillRect(0, 0, mSize, mSize);
  mCtx.strokeStyle = '#fff';
  mCtx.lineCap = 'round';
  mCtx.lineJoin = 'round';
  for (const w of world.waterways) {
    mCtx.lineWidth = ((w.width + 2.2) / SIZE) * mSize;
    mCtx.beginPath();
    w.points.forEach(([x, z], idx) => {
      const px = ((x + HALF) / SIZE) * mSize;
      const py = ((z + HALF) / SIZE) * mSize;
      if (idx === 0) mCtx.moveTo(px, py);
      else mCtx.lineTo(px, py);
    });
    mCtx.stroke();
  }
  const maskTex = new THREE.CanvasTexture(mCanvas);

  const waterGeo = new THREE.PlaneGeometry(SIZE - 0.08, SIZE - 0.08, 1, 1);
  waterGeo.rotateX(-Math.PI / 2);

  const waterMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      ...waterUniforms,
      uMask: { value: maskTex },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vWPos;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uRainIntensity;
      uniform float uNightFactor;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uSkyColor;
      uniform sampler2D uMask;
      varying vec2 vUv;
      varying vec3 vWPos;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float rainRing(vec2 uv, float t, float seed) {
        vec2 cell = floor(uv);
        vec2 f = fract(uv) - 0.5;
        float h = hash21(cell + seed);
        float phase = fract(t * (0.75 + h * 0.45) + h * 6.283);
        float dist = length(f);
        float ring = smoothstep(0.06, 0.0, abs(dist - phase * 0.46)) * (1.0 - phase);
        return ring;
      }

      void main() {
        float mask = texture2D(uMask, vUv).r;
        if (mask < 0.15) discard;

        // Dual directional flowing ripples
        vec2 p = vWPos.xz * 0.38;
        float w1 = sin(p.x * 2.1 + uTime * 1.15 + sin(p.y * 1.4 - uTime * 0.7));
        float w2 = sin(p.y * 2.8 - uTime * 0.95 + cos(p.x * 1.7 + uTime * 0.8));
        float wave = (w1 + w2) * 0.5;

        // Concentric expanding rain ripples
        float rr = 0.0;
        if (uRainIntensity > 0.02) {
          rr += rainRing(vWPos.xz * 0.62, uTime * 1.25, 1.3);
          rr += rainRing(vWPos.xz * 0.95 + vec2(3.7, 8.1), uTime * 1.55, 7.1);
          rr *= uRainIntensity;
        }

        vec3 N = normalize(vec3(
          w1 * 0.04 + rr * 0.28,
          1.0,
          w2 * 0.04 + rr * 0.28
        ));
        vec3 V = normalize(cameraPosition - vWPos);
        float fresnel = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.0);

        // Realistic Beijing moat / Liangshui river emerald-teal base
        vec3 deepCol = mix(vec3(0.07, 0.27, 0.28), vec3(0.02, 0.08, 0.11), uNightFactor);
        vec3 shallowCol = mix(vec3(0.14, 0.44, 0.42), vec3(0.04, 0.14, 0.17), uNightFactor);
        vec3 col = mix(deepCol, shallowCol, 0.42 + wave * 0.18);

        // Sky Fresnel reflection
        col = mix(col, uSkyColor * mix(0.85, 0.45, uNightFactor), fresnel * 0.58 + 0.12);

        // Sun / Moon specular glints
        vec3 H = normalize(uSunDir + V);
        float spec = pow(max(dot(N, H), 0.0), 110.0) * (1.0 - uNightFactor * 0.6);
        col += uSunColor * spec * 1.15;

        // Bright ring edge highlights in rain
        col += vec3(0.75, 0.84, 0.90) * rr * 0.26;

        gl_FragColor = vec4(col, 0.86);
      }
    `,
  });

  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  waterMesh.position.y = WATER_Y;
  waterMesh.name = 'animated_rivers';
  group.add(waterMesh);

  // --- 2. Multi-Level OSM Roads + Elevated Cloverleaf Overpasses ---
  const roadArterialMat = new THREE.MeshStandardMaterial({
    map: textures.roadArterial,
    roughness: 0.78,
    metalness: 0.06,
  });
  const roadSecMat = new THREE.MeshStandardMaterial({
    map: textures.roadSecondary,
    roughness: 0.82,
    metalness: 0.04,
  });
  applyWeatherShader(roadArterialMat, { snowScale: 0.75, wetScale: 1.0, puddleScale: 0.95, key: 'road_art' });
  applyWeatherShader(roadSecMat, { snowScale: 0.82, wetScale: 1.0, puddleScale: 0.85, key: 'road_sec' });

  const barrierMat = new THREE.MeshStandardMaterial({ color: '#b8bdc2', roughness: 0.75 });
  applyWeatherShader(barrierMat, { snowScale: 0.9, wetScale: 0.6, key: 'barrier' });

  const pierPositions: THREE.Vector3[] = [];
  const pierHeights: number[] = [];

  const getRoadElevation = (r: RoadData, x: number, z: number): number => {
    if (r.layer >= 2) return 4.8;
    if (r.layer === 1 || r.bridge) return 2.4;
    // Lift ground road cleanly into a continuous bridge when crossing any river channel
    const sd = riverSignedDist(x, z, world.waterways);
    if (sd < 3.6) {
      const bridgeBlend = 1 - Math.max(0, Math.min(1, (sd + 0.8) / 4.4));
      return 0.09 + bridgeBlend * 0.68;
    }
    return 0.09;
  };

  for (const r of world.roads) {
    if (r.points.length < 2) continue;
    const isArterial = ['motorway', 'trunk', 'trunk_link', 'primary', 'primary_link', 'secondary'].includes(r.highway);
    const isElevated = r.layer >= 1 || r.bridge;
    const thick = isElevated ? 0.52 : 0.14;
    const geo = buildRibbonGeometry(r.points, r.width, (x, z) => getRoadElevation(r, x, z), thick);
    const mesh = new THREE.Mesh(geo, isArterial ? roadArterialMat : roadSecMat);
    mesh.receiveShadow = true;
    mesh.castShadow = isElevated;
    group.add(mesh);

    // Bridge piers for elevated segments
    if (isElevated) {
      for (let i = 0; i < r.points.length - 1; i++) {
        const a = r.points[i];
        const b = r.points[i + 1];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const nPiers = Math.max(1, Math.floor(len / 14));
        for (let k = 1; k <= nPiers; k++) {
          const t = k / (nPiers + 1);
          const px = a[0] + (b[0] - a[0]) * t;
          const pz = a[1] + (b[1] - a[1]) * t;
          if (Math.abs(px) > 118 || Math.abs(pz) > 118) continue;
          if (riverSignedDist(px, pz, world.waterways) < 0.8) continue;
          const py = getRoadElevation(r, px, pz) - thick;
          pierPositions.push(new THREE.Vector3(px, py * 0.5, pz));
          pierHeights.push(py);
        }
      }

      // Slim concrete guardrails along elevated road decks
      const railGeoL = buildRibbonGeometry(
        offsetPolyline(r.points, r.width * 0.48),
        0.26,
        (x, z) => getRoadElevation(r, x, z) + 0.34,
        0.38
      );
      const railGeoR = buildRibbonGeometry(
        offsetPolyline(r.points, -r.width * 0.48),
        0.26,
        (x, z) => getRoadElevation(r, x, z) + 0.34,
        0.38
      );
      const rl = new THREE.Mesh(railGeoL, barrierMat);
      const rr = new THREE.Mesh(railGeoR, barrierMat);
      rl.castShadow = true;
      rr.castShadow = true;
      group.add(rl, rr);
    }
  }

  // Instanced cylindrical bridge piers
  if (pierPositions.length > 0) {
    const pierGeo = new THREE.CylinderGeometry(0.45, 0.52, 1, 10);
    const pierMat = new THREE.MeshStandardMaterial({ color: '#9fa4aa', roughness: 0.82 });
    const piers = new THREE.InstancedMesh(pierGeo, pierMat, pierPositions.length);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < pierPositions.length; i++) {
      dummy.position.copy(pierPositions[i]);
      dummy.scale.set(1, pierHeights[i], 1);
      dummy.updateMatrix();
      piers.setMatrixAt(i, dummy.matrix);
    }
    piers.castShadow = true;
    piers.receiveShadow = true;
    group.add(piers);
  }

  // --- 3. Iconic Jinye Bridge (bright white modern pedestrian bridge + night LED rails) ---
  const jStart = world.bridges.jinye.start;
  const jEnd = world.bridges.jinye.end;
  const jLen = Math.hypot(jEnd[0] - jStart[0], jEnd[1] - jStart[1]) + 2.2;
  const jCx = (jStart[0] + jEnd[0]) * 0.5;
  const jCz = (jStart[1] + jEnd[1]) * 0.5;
  const jAng = Math.atan2(jEnd[0] - jStart[0], jEnd[1] - jStart[1]);

  const jinye = new THREE.Group();
  jinye.position.set(jCx, 0.78, jCz);
  jinye.rotation.y = jAng;

  const whiteBridgeMat = new THREE.MeshStandardMaterial({
    color: '#f2f4f6',
    roughness: 0.42,
    metalness: 0.1,
  });
  applyWeatherShader(whiteBridgeMat, { snowScale: 0.85, wetScale: 0.7, key: 'jinye_white' });

  const jinyeLedMat = new THREE.MeshStandardMaterial({
    color: '#fff6e0',
    emissive: new THREE.Color('#ffda96'),
    emissiveIntensity: 0.0,
    roughness: 0.25,
  });

  const deck = new THREE.Mesh(new THREE.BoxGeometry(world.bridges.jinye.width, 0.36, jLen), whiteBridgeMat);
  deck.castShadow = true;
  deck.receiveShadow = true;
  jinye.add(deck);

  // Subtle realistic bridge approach ramps connecting smoothly to both banks (trimmed clear of basketball courts)
  const rampMat = new THREE.MeshStandardMaterial({ color: '#c4c7cb', roughness: 0.82 });
  for (const dir of [-1, 1]) {
    const rLen = dir === 1 ? 1.8 : 2.6;
    const ramp = new THREE.Mesh(new THREE.BoxGeometry(world.bridges.jinye.width, 0.28, rLen), rampMat);
    ramp.position.set(0, -0.34, dir * (jLen * 0.5 + rLen * 0.4));
    ramp.rotation.x = dir * (dir === 1 ? 0.3 : 0.22);
    ramp.receiveShadow = true;
    jinye.add(ramp);
  }

  // Tempered-glass railing panels + slim steel handrail with subtle night LED lighting
  const railGlassMat = new THREE.MeshPhysicalMaterial({
    color: '#d8e8f2',
    transparent: true,
    opacity: 0.38,
    roughness: 0.1,
    metalness: 0.1,
    side: THREE.DoubleSide,
  });
  for (const side of [-1, 1]) {
    const glassPanel = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.56, jLen - 0.3), railGlassMat);
    glassPanel.position.set(side * (world.bridges.jinye.width * 0.5 - 0.12), 0.44, 0);
    jinye.add(glassPanel);

    const handrail = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.1, jLen), whiteBridgeMat);
    handrail.position.set(side * (world.bridges.jinye.width * 0.5 - 0.12), 0.76, 0);
    handrail.castShadow = true;
    jinye.add(handrail);

    const ledStrip = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.06, jLen - 0.4), jinyeLedMat);
    ledStrip.position.set(side * (world.bridges.jinye.width * 0.5 - 0.12), 0.68, 0);
    jinye.add(ledStrip);

    // Slim steel balusters along deck
    for (let z = -jLen * 0.46; z <= jLen * 0.46; z += 2.2) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.62, 0.1), whiteBridgeMat);
      post.position.set(side * (world.bridges.jinye.width * 0.5 - 0.12), 0.45, z);
      jinye.add(post);
    }
  }
  group.add(jinye);

  // --- 4. Yulin West Rd Cross-River Vehicle Bridge ---
  const yStart = world.bridges.yulinWest.start;
  const yEnd = world.bridges.yulinWest.end;
  const yLen = Math.hypot(yEnd[0] - yStart[0], yEnd[1] - yStart[1]) + 2.6;
  const yCx = (yStart[0] + yEnd[0]) * 0.5;
  const yCz = (yStart[1] + yEnd[1]) * 0.5;
  const yAng = Math.atan2(yEnd[0] - yStart[0], yEnd[1] - yStart[1]);

  const yulinBridge = new THREE.Group();
  yulinBridge.position.set(yCx, 0.72, yCz);
  yulinBridge.rotation.y = yAng;
  const yDeck = new THREE.Mesh(new THREE.BoxGeometry(world.bridges.yulinWest.width + 0.6, 0.5, yLen), roadArterialMat);
  yDeck.receiveShadow = true;
  yDeck.castShadow = true;
  yulinBridge.add(yDeck);
  for (const side of [-1, 1]) {
    const curb = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.48, yLen), barrierMat);
    curb.position.set(side * (world.bridges.yulinWest.width * 0.5 + 0.22), 0.32, 0);
    curb.castShadow = true;
    yulinBridge.add(curb);
  }
  group.add(yulinBridge);

  return { group, waterUniforms, jinyeLedMat };
}

function offsetPolyline(pts: Vec2[], offset: number): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < pts.length; i++) {
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(pts.length - 1, i + 1)];
    let tx = next[0] - prev[0];
    let tz = next[1] - prev[1];
    const l = Math.hypot(tx, tz) || 1;
    tx /= l;
    tz /= l;
    out.push([clamp(pts[i][0] - tz * offset, -120, 120), clamp(pts[i][1] + tx * offset, -120, 120)]);
  }
  return out;
}
