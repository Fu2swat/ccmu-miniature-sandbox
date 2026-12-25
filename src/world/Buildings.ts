import * as THREE from 'three';
import type { BuildingArchetype, Vec2, WorldData } from '../types/world';
import type { TextureBundle } from '../materials/ProceduralTextures';
import { applyWeatherShader } from '../materials/WeatherMaterialHook';
import { pointInPolygon, polygonArea2D } from './geoUtils';

export interface BuildingsResult {
  group: THREE.Group;
  updateLighting: (hour: number, nightFactor: number, windowWarmth: number) => void;
}

interface BuildingMatEntry {
  mat: THREE.MeshStandardMaterial;
  archetype: BuildingArchetype;
  phase: number;
}

function rescaleBuildingUVs(geo: THREE.BufferGeometry): void {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const norm = geo.attributes.normal as THREE.BufferAttribute;
  const uv = geo.attributes.uv as THREE.BufferAttribute;

  for (let i = 0; i < pos.count; i++) {
    const ny = Math.abs(norm.getY(i));
    if (ny > 0.7) {
      uv.setXY(i, pos.getX(i) * 0.08, pos.getZ(i) * 0.08);
    } else {
      const nx = Math.abs(norm.getX(i));
      const u = nx > 0.5 ? pos.getZ(i) : pos.getX(i);
      const v = pos.getY(i);
      uv.setXY(i, u * 0.095, v * 0.11);
    }
  }
  uv.needsUpdate = true;
}

function signedArea(poly: Vec2[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const j = (i + 1) % poly.length;
    a += poly[i][0] * poly[j][1] - poly[j][0] * poly[i][1];
  }
  return a * 0.5;
}

/**
 * Generates instanced transform matrices tracing EVERY edge of a building polygon
 * (never filling L/H/U inner courtyards!).
 */
function pushPerimeterSegments(
  target: THREE.Matrix4[],
  poly: Vec2[],
  yBottom: number,
  yTop: number,
  thickness: number,
  outwardOffset: number,
  dummy: THREE.Object3D
): void {
  const h = yTop - yBottom;
  const yc = (yBottom + yTop) * 0.5;
  const ccwSign = signedArea(poly) >= 0 ? 1 : -1;

  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < 0.4) continue;

    // Outward normal in XZ plane
    const nx = (dz / len) * ccwSign;
    const nz = (-dx / len) * ccwSign;

    const mx = (a[0] + b[0]) * 0.5 + nx * outwardOffset;
    const mz = (a[1] + b[1]) * 0.5 + nz * outwardOffset;
    const yaw = -Math.atan2(dz, dx);

    dummy.position.set(mx, yc, mz);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.set(len + thickness * 0.6, h, thickness);
    dummy.updateMatrix();
    target.push(dummy.matrix.clone());
  }
}

/** Places vertical architectural ribs / pilasters along every long wall edge */
function pushFacadePilasters(
  target: THREE.Matrix4[],
  poly: Vec2[],
  yBottom: number,
  yTop: number,
  spacing: number,
  dummy: THREE.Object3D
): void {
  const h = yTop - yBottom;
  const yc = (yBottom + yTop) * 0.5;
  const ccwSign = signedArea(poly) >= 0 ? 1 : -1;

  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < 3.6) continue;
    const nx = (dz / len) * ccwSign;
    const nz = (-dx / len) * ccwSign;
    const yaw = -Math.atan2(dz, dx);
    const count = Math.floor(len / spacing);
    for (let k = 1; k < count; k++) {
      const t = k / count;
      const px = a[0] + dx * t + nx * 0.1;
      const pz = a[1] + dz * t + nz * 0.1;
      dummy.position.set(px, yc, pz);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(0.24, h, 0.22);
      dummy.updateMatrix();
      target.push(dummy.matrix.clone());
    }
  }
}

export function buildBuildings(world: WorldData, textures: TextureBundle): BuildingsResult {
  const group = new THREE.Group();
  const matEntries: BuildingMatEntry[] = [];

  const roofMat = new THREE.MeshStandardMaterial({
    map: textures.roof.map,
    roughnessMap: textures.roof.roughnessMap,
    bumpMap: textures.roof.bumpMap,
    bumpScale: 0.2,
    roughness: 0.88,
    metalness: 0.06,
  });
  applyWeatherShader(roofMat, { snowScale: 1.0, wetScale: 0.85, puddleScale: 0.7, key: 'roof_weather' });

  const makeTrimMat = (hex: string, key: string, rough = 0.76, metal = 0.12): THREE.MeshStandardMaterial => {
    const m = new THREE.MeshStandardMaterial({ color: hex, roughness: rough, metalness: metal });
    applyWeatherShader(m, { snowScale: 0.94, wetScale: 0.65, key });
    return m;
  };

  const graniteDarkMat = makeTrimMat('#43484f', 'granite_dark', 0.58, 0.2);
  const stoneLightMat = makeTrimMat('#d6d4ce', 'stone_light', 0.76, 0.08);
  const whiteMetalMat = makeTrimMat('#eaedf0', 'white_metal', 0.42, 0.28);
  const silverFinMat = makeTrimMat('#b4bec8', 'silver_fin', 0.34, 0.62);
  const slateRoofMat = makeTrimMat('#3d4550', 'slate_roof', 0.7, 0.2);
  const creamTrimMat = makeTrimMat('#dfd2c2', 'cream_trim', 0.78, 0.06);
  const parapetMat = makeTrimMat('#b8bcc0', 'parapet_coping', 0.82, 0.08);

  const atriumGlassMat = new THREE.MeshPhysicalMaterial({
    color: '#5f8fae',
    emissive: new THREE.Color('#ffdca3'),
    emissiveIntensity: 0.0,
    roughness: 0.08,
    metalness: 0.32,
    transparent: true,
    opacity: 0.84,
  });

  const makeFacadeMat = (archetype: BuildingArchetype, isLandmark: boolean): THREE.MeshStandardMaterial => {
    const set = textures.facades[archetype];
    const isCurtain = archetype === 'library' || archetype === 'research';
    const mat = new THREE.MeshStandardMaterial({
      map: set.map,
      roughnessMap: set.roughnessMap,
      bumpMap: set.bumpMap,
      bumpScale: 0.22,
      emissive: new THREE.Color('#ffdca3'),
      emissiveMap: set.emissiveMap,
      emissiveIntensity: 0.0,
      roughness: isCurtain ? 0.42 : 0.76,
      metalness: isCurtain ? 0.38 : 0.08,
    });
    applyWeatherShader(mat, {
      snowScale: 0.88,
      wetScale: 0.62,
      puddleScale: 0.0,
      key: `facade_${archetype}_${isLandmark ? 'lm' : 'std'}`,
    });
    return mat;
  };

  const sharedContextMat = makeFacadeMat('context', false);
  const sharedDormMat = makeFacadeMat('dorm', false);
  matEntries.push(
    { mat: sharedContextMat, archetype: 'context', phase: 0.2 },
    { mat: sharedDormMat, archetype: 'dorm', phase: 0.6 }
  );

  // Instanced true-polygon architectural trim & rooftop clutter arrays
  const parapetMats: THREE.Matrix4[] = [];
  const podiumMats: THREE.Matrix4[] = [];
  const finMats: THREE.Matrix4[] = [];
  const pilasterMats: THREE.Matrix4[] = [];
  const stoneTrimMats: THREE.Matrix4[] = [];
  const hvacMats: THREE.Matrix4[] = [];
  const penthouseMats: THREE.Matrix4[] = [];
  const exhaustMats: THREE.Matrix4[] = [];
  const solarPanelMats: THREE.Matrix4[] = [];
  const solarTankMats: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();

  for (const b of world.buildings) {
    if (b.polygon.length < 3 || polygonArea2D(b.polygon) < 1.0) continue;

    // 1. Extrude exact OSM footprint (true L / H / U / complex shape)
    const shape = new THREE.Shape();
    b.polygon.forEach(([x, z], idx) => {
      if (idx === 0) shape.moveTo(x, -z);
      else shape.lineTo(x, -z);
    });
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: b.height,
      bevelEnabled: false,
      curveSegments: 1,
    });
    geo.rotateX(-Math.PI / 2);
    geo.computeVertexNormals();
    rescaleBuildingUVs(geo);

    let facadeMat: THREE.MeshStandardMaterial;
    if (b.archetype === 'context') facadeMat = sharedContextMat;
    else if (b.archetype === 'dorm') facadeMat = sharedDormMat;
    else {
      facadeMat = makeFacadeMat(b.archetype, true);
      matEntries.push({
        mat: facadeMat,
        archetype: b.archetype,
        phase: ((b.id * 37) % 100) / 100,
      });
    }

    const mesh = new THREE.Mesh(geo, [roofMat, facadeMat]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = b.name || `building_${b.id}`;
    group.add(mesh);

    // 2. TRUE polygon-following hollow rooftop parapet coping walls (every building >= 4.8 tall)
    if (b.height >= 4.8) {
      pushPerimeterSegments(parapetMats, b.polygon, b.height, b.height + 0.42, 0.3, 0.02, dummy);
    }

    // Bounding box for locating interior rooftop details safely
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const [x, z] of b.polygon) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    const cx = (minX + maxX) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const bw = maxX - minX;
    const bd = maxZ - minZ;

    // Helper: only place rooftop clutter when strictly inside actual L/H/U polygon!
    const isInside = (x: number, z: number) => pointInPolygon(x, z, b.polygon);

    // 3. Hero CCMU Polygon-Following Architectural Assemblies
    if (b.id === 543835696) {
      // 阶平楼 (H-shaped): exact-contour dark granite base + top cornice + stone pilasters + south colonnade portico
      pushPerimeterSegments(podiumMats, b.polygon, 0, 1.5, 0.22, 0.1, dummy);
      pushPerimeterSegments(stoneTrimMats, b.polygon, b.height - 0.32, b.height + 0.14, 0.38, 0.18, dummy);
      pushFacadePilasters(pilasterMats, b.polygon, 1.5, b.height - 0.32, 3.1, dummy);

      // Stepped central mechanical crown positioned inside central H-bar
      if (isInside(cx, cz)) {
        const crown = new THREE.Mesh(new THREE.BoxGeometry(bw * 0.36, 1.7, bd * 0.28), stoneLightMat);
        crown.position.set(cx, b.height + 0.85, cz - bd * 0.04);
        crown.castShadow = true;
        group.add(crown);
      }

      // South courtyard 4-column stone portico
      const porticoZ = maxZ - bd * 0.22;
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(bw * 0.26, 0.42, 2.5), stoneLightMat);
      canopy.position.set(cx, 3.0, porticoZ + 1.0);
      canopy.castShadow = true;
      group.add(canopy);
      for (const pIdx of [-1.5, -0.5, 0.5, 1.5]) {
        const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.23, 3.0, 10), stoneLightMat);
        pillar.position.set(cx + pIdx * 1.8, 1.5, porticoZ + 1.85);
        pillar.castShadow = true;
        group.add(pillar);
      }
      const steps = new THREE.Mesh(new THREE.BoxGeometry(bw * 0.28, 0.42, 3.0), graniteDarkMat);
      steps.position.set(cx, 0.21, porticoZ + 1.25);
      steps.receiveShadow = true;
      group.add(steps);
    } else if (b.id === 543838494) {
      // 第一教学楼 (12F L-shaped): exact-contour dark podium + horizontal sunshade ribbons + vertical ribs + glass stairwell
      pushPerimeterSegments(podiumMats, b.polygon, 0, 2.4, 0.24, 0.12, dummy);
      for (let fy = 4.6; fy < b.height - 0.6; fy += 2.65) {
        pushPerimeterSegments(finMats, b.polygon, fy, fy + 0.16, 0.28, 0.15, dummy);
      }
      pushPerimeterSegments(stoneTrimMats, b.polygon, b.height, b.height + 0.5, 0.36, 0.12, dummy);
      pushFacadePilasters(pilasterMats, b.polygon, 2.4, b.height, 3.2, dummy);

      // Vertical blue glass stairwell shaft on west side
      const atrium = new THREE.Mesh(new THREE.BoxGeometry(1.1, b.height + 0.55, bd * 0.3), atriumGlassMat);
      atrium.position.set(minX + 0.2, b.height * 0.5 + 0.28, cz);
      group.add(atrium);
      // West cantilevered entrance canopy
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.24, 4.6), whiteMetalMat);
      canopy.position.set(minX - 1.0, 2.65, cz);
      canopy.castShadow = true;
      group.add(canopy);
      // Slim rooftop architectural telecom mast
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.12, 4.8, 6), silverFinMat);
      mast.position.set(maxX - 2.6, b.height + 2.4, minZ + 2.6);
      group.add(mast);
    } else if (b.id === 1498792129) {
      // 第二教学楼 & 学术报告厅: exact-contour podium, horizontal fins & east glazed auditorium pavilion
      pushPerimeterSegments(podiumMats, b.polygon, 0, 2.0, 0.22, 0.1, dummy);
      for (let fy = 4.2; fy < b.height - 0.6; fy += 2.6) {
        pushPerimeterSegments(finMats, b.polygon, fy, fy + 0.15, 0.24, 0.12, dummy);
      }
      pushPerimeterSegments(stoneTrimMats, b.polygon, b.height, b.height + 0.42, 0.34, 0.1, dummy);

      const lobby = new THREE.Mesh(new THREE.BoxGeometry(2.6, 3.8, 5.4), atriumGlassMat);
      lobby.position.set(maxX + 0.35, 1.9, cz + bd * 0.16);
      group.add(lobby);
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.28, 6.2), whiteMetalMat);
      canopy.position.set(maxX + 0.7, 3.85, cz + bd * 0.16);
      canopy.castShadow = true;
      group.add(canopy);
    } else if (b.id === 950001) {
      // 图书馆: exact-contour podium, crisp cornice, pilasters, white entrance canopy & glowing skylight lantern
      pushPerimeterSegments(podiumMats, b.polygon, 0, 1.4, 0.22, 0.1, dummy);
      pushPerimeterSegments(stoneTrimMats, b.polygon, b.height, b.height + 0.46, 0.4, 0.16, dummy);
      pushFacadePilasters(pilasterMats, b.polygon, 1.4, b.height, 2.8, dummy);

      const canopy = new THREE.Mesh(new THREE.BoxGeometry(bw * 0.66, 0.38, 2.9), whiteMetalMat);
      canopy.position.set(cx - bw * 0.06, 3.1, maxZ + 1.15);
      canopy.castShadow = true;
      group.add(canopy);
      const steps = new THREE.Mesh(new THREE.BoxGeometry(bw * 0.7, 0.38, 3.2), graniteDarkMat);
      steps.position.set(cx - bw * 0.06, 0.19, maxZ + 1.25);
      steps.receiveShadow = true;
      group.add(steps);

      // Central skylight atrium lantern
      const skyBase = new THREE.Mesh(new THREE.BoxGeometry(bw * 0.46, 0.72, bd * 0.44), whiteMetalMat);
      skyBase.position.set(cx, b.height + 0.36, cz);
      group.add(skyBase);
      const skyGlass = new THREE.Mesh(new THREE.BoxGeometry(bw * 0.42, 1.28, bd * 0.4), atriumGlassMat);
      skyGlass.position.set(cx, b.height + 1.08, cz);
      group.add(skyGlass);
    } else if (b.id === 543839622) {
      // 形态楼: exact-contour cornice + lab exhaust stacks
      pushPerimeterSegments(stoneTrimMats, b.polygon, b.height, b.height + 0.38, 0.3, 0.1, dummy);
      for (let i = -1; i <= 1; i++) {
        const ex = cx + i * 2.4;
        if (!isInside(ex, cz)) continue;
        dummy.position.set(ex, b.height + 1.0, cz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(0.52, 2.0, 0.52);
        dummy.updateMatrix();
        exhaustMats.push(dummy.matrix.clone());
      }
    } else if (b.id === 543839623) {
      // 西区国际学院: TRUE L-shaped stepped dark-slate mansard roof extruded from its exact OSM polygon!
      const slateCapGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.7, bevelEnabled: true, bevelThickness: 0.35, bevelSize: 0.25, bevelSegments: 1 });
      slateCapGeo.rotateX(-Math.PI / 2);
      const slateCap = new THREE.Mesh(slateCapGeo, slateRoofMat);
      slateCap.position.y = b.height;
      slateCap.castShadow = true;
      group.add(slateCap);
    } else if (b.id === 950002 || b.id === 950003) {
      // 逸夫楼 / 基础科研楼 & 首都医学科学创新中心: exact-contour dark podium + horizontal sunshade louver bands + lab stacks
      pushPerimeterSegments(podiumMats, b.polygon, 0, 2.2, 0.24, 0.12, dummy);
      for (let fy = 4.2; fy < b.height - 0.6; fy += 2.35) {
        pushPerimeterSegments(finMats, b.polygon, fy, fy + 0.16, 0.32, 0.18, dummy);
      }
      pushFacadePilasters(pilasterMats, b.polygon, 2.2, b.height, 3.0, dummy);

      const mech = new THREE.Mesh(new THREE.BoxGeometry(bw * 0.62, 1.5, bd * 0.44), silverFinMat);
      mech.position.set(cx - bw * 0.08, b.height + 0.75, cz);
      mech.castShadow = true;
      group.add(mech);
      for (let i = -1; i <= 1; i++) {
        dummy.position.set(cx + bw * 0.24, b.height + 1.4, cz + i * 2.1);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(0.45, 2.8, 0.45);
        dummy.updateMatrix();
        exhaustMats.push(dummy.matrix.clone());
      }
    } else if (b.id === 950004) {
      // 北京佑安医院 (U-shaped): exact-contour cream cornice + restrained red hospital cross
      pushPerimeterSegments(podiumMats, b.polygon, 0, 1.2, 0.2, 0.08, dummy);
      const uCorniceMat = creamTrimMat;
      const uTrimGeo = new THREE.BoxGeometry(1, 1, 1);
      const uMats: THREE.Matrix4[] = [];
      pushPerimeterSegments(uMats, b.polygon, b.height - 0.28, b.height + 0.18, 0.34, 0.16, dummy);
      const uMesh = new THREE.InstancedMesh(uTrimGeo, uCorniceMat, uMats.length);
      uMats.forEach((m, idx) => uMesh.setMatrixAt(idx, m));
      group.add(uMesh);

      const crossMat = new THREE.MeshStandardMaterial({
        color: '#e53935',
        emissive: new THREE.Color('#ff2e2a'),
        emissiveIntensity: 0.45,
        roughness: 0.3,
      });
      const crossGroup = new THREE.Group();
      crossGroup.position.set(cx, b.height + 1.1, minZ + 0.55);
      crossGroup.add(
        new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.48, 0.24), crossMat),
        new THREE.Mesh(new THREE.BoxGeometry(0.48, 1.75, 0.24), crossMat)
      );
      group.add(crossGroup);
    }

    // 4. Rooftop Micro-Clutter (verified strictly inside polygon!)
    if (bw > 5.0 && bd > 4.2 && isInside(cx, cz) && b.id !== 543835696 && b.id !== 543838494 && b.id !== 950001 && b.id !== 543839623) {
      // Elevator penthouse
      dummy.position.set(cx + bw * 0.12, b.height + 0.55, cz - bd * 0.06);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(Math.min(2.8, bw * 0.24), 1.1, Math.min(2.4, bd * 0.24));
      if (isInside(dummy.position.x, dummy.position.z)) {
        dummy.updateMatrix();
        penthouseMats.push(dummy.matrix.clone());
      }

      // HVAC units on campus & larger buildings
      const units = b.inCampus ? 3 : 1;
      for (let u = 0; u < units; u++) {
        const hx = cx - bw * 0.15 + (u - (units - 1) * 0.5) * 1.4;
        const hz = cz + bd * 0.14;
        if (!isInside(hx, hz)) continue;
        dummy.position.set(hx, b.height + 0.26, hz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(0.82, 0.52, 0.6);
        dummy.updateMatrix();
        hvacMats.push(dummy.matrix.clone());
      }
    }

    // Iconic Beijing rooftop solar water heaters on dorms & residential context roofs
    if ((b.archetype === 'dorm' || b.archetype === 'context') && bw > 5.5 && bd > 3.2 && b.height >= 5.2 && (b.id % 2 === 0 || b.inCampus)) {
      const nSolar = bw > 12 ? 3 : 2;
      for (let s = 0; s < nSolar; s++) {
        const sx = cx + (s - (nSolar - 1) * 0.5) * 2.8;
        const sz = cz - bd * 0.12;
        if (!isInside(sx, sz)) continue;
        // Angled dark-blue solar collector panel facing south (+Z)
        dummy.position.set(sx, b.height + 0.42, sz);
        dummy.rotation.set(-0.55, 0, 0);
        dummy.scale.set(1.15, 0.08, 0.95);
        dummy.updateMatrix();
        solarPanelMats.push(dummy.matrix.clone());
        // Silver insulated water cylinder tank
        dummy.position.set(sx, b.height + 0.72, sz - 0.35);
        dummy.rotation.set(0, 0, Math.PI / 2);
        dummy.scale.set(0.22, 1.15, 0.22);
        dummy.updateMatrix();
        solarTankMats.push(dummy.matrix.clone());
      }
    }
  }

  // Batch-render all instanced 3D architectural micro-details
  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  const addBatch = (mats: THREE.Matrix4[], mat: THREE.Material, geo: THREE.BufferGeometry = boxGeo, cast = true) => {
    if (mats.length === 0) return;
    const im = new THREE.InstancedMesh(geo, mat, mats.length);
    mats.forEach((m, i) => im.setMatrixAt(i, m));
    im.castShadow = cast;
    im.receiveShadow = true;
    group.add(im);
  };

  addBatch(parapetMats, parapetMat, boxGeo, false);
  addBatch(podiumMats, graniteDarkMat);
  addBatch(finMats, silverFinMat, boxGeo, false);
  addBatch(pilasterMats, stoneLightMat, boxGeo, false);
  addBatch(stoneTrimMats, stoneLightMat, boxGeo, false);
  addBatch(penthouseMats, stoneLightMat);
  addBatch(hvacMats, new THREE.MeshStandardMaterial({ color: '#78808a', roughness: 0.56, metalness: 0.4 }));
  addBatch(exhaustMats, silverFinMat, new THREE.CylinderGeometry(0.42, 0.52, 1, 8));
  addBatch(
    solarPanelMats,
    new THREE.MeshStandardMaterial({ color: '#1b3658', roughness: 0.14, metalness: 0.82 }),
    boxGeo,
    false
  );
  addBatch(
    solarTankMats,
    new THREE.MeshStandardMaterial({ color: '#d8dee4', roughness: 0.28, metalness: 0.72 }),
    new THREE.CylinderGeometry(1, 1, 1, 8),
    false
  );

  const updateLighting = (hour: number, nightFactor: number, windowWarmth: number) => {
    atriumGlassMat.emissiveIntensity = nightFactor * windowWarmth * 0.88;
    for (const entry of matEntries) {
      let schedule = 1.0;
      if (hour >= 1 && hour < 5.5) {
        if (entry.archetype === 'youan' || entry.archetype === 'research') schedule = 0.92;
        else if (entry.archetype === 'library') schedule = 0.72;
        else if (entry.archetype === 'dorm') schedule = 0.28;
        else schedule = 0.22;
      } else if (hour >= 22.5 || hour < 1) {
        schedule = entry.archetype === 'dorm' ? 0.85 : 0.95;
      }
      const mult = entry.archetype === 'library' ? 1.55 : entry.archetype === 'canteen' ? 1.4 : 1.25;
      entry.mat.emissiveIntensity = nightFactor * schedule * windowWarmth * mult;
    }
  };

  return { group, updateLighting };
}
