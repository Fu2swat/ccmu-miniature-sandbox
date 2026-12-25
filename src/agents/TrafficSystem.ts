import * as THREE from 'three';
import type { WeatherType, WorldData } from '../types/world';
import { isClearOfBuildings, riverSignedDist } from '../world/geoUtils';

export interface TrafficSystemResult {
  group: THREE.Group;
  update: (dt: number, elapsed: number, hour: number, nightFactor: number, weather: WeatherType) => void;
}

interface VehicleAgent {
  curve: THREE.CatmullRomCurve3;
  t: number;
  speed: number;
  laneOffset: number;
  length: number;
  width: number;
  height: number;
  kind: 'sedan' | 'taxi' | 'bus' | 'shuttle' | 'ambulance';
  colorHex: number;
  dir: 1 | -1;
}

interface SubwayTrain {
  curve: THREE.CatmullRomCurve3;
  t: number;
  speed: number;
  dir: 1 | -1;
  cars: THREE.Group[];
}

function seededRand(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export function buildTrafficSystem(world: WorldData): TrafficSystemResult {
  const group = new THREE.Group();
  const rng = seededRand(5512);
  const SUBWAY_Y = world.meta.subwayLevel;

  // --- 1. Build drivable splines from OSM roads (strict building clearance on ground level) ---
  const curves: Array<{ curve: THREE.CatmullRomCurve3; hw: string; width: number; length: number }> = [];

  for (const r of world.roads) {
    if (r.points.length < 2) continue;
    if (!['motorway', 'trunk', 'trunk_link', 'primary', 'primary_link', 'secondary', 'tertiary'].includes(r.highway) && r.name !== '德智路') {
      continue;
    }
    const isElevated = r.layer >= 1 || r.bridge;
    const pts3: THREE.Vector3[] = [];
    for (const [x, z] of r.points) {
      if (!isElevated && !isClearOfBuildings(x, z, world.buildings, 0.45)) continue;
      let y = 0.09;
      if (r.layer >= 2) y = 4.8;
      else if (r.layer === 1 || r.bridge) y = 2.4;
      else {
        const sd = riverSignedDist(x, z, world.waterways);
        if (sd < 1.6) {
          const blend = 1 - Math.max(0, Math.min(1, (sd + 0.5) / 2.1));
          y = 0.09 + blend * 0.62;
        }
      }
      pts3.push(new THREE.Vector3(x, y, z));
    }
    if (pts3.length < 2) continue;
    const curve = new THREE.CatmullRomCurve3(pts3);
    const len = curve.getLength();
    if (len >= 18) {
      curves.push({ curve, hw: r.highway, width: r.width, length: len });
    }
  }

  // Fallback safeguard
  if (curves.length === 0) {
    const c = new THREE.CatmullRomCurve3([new THREE.Vector3(-100, 0.1, -60), new THREE.Vector3(100, 0.1, -60)]);
    curves.push({ curve: c, hw: 'trunk', width: 4.8, length: 200 });
  }

  // --- 2. Spawn 115 diverse realistic miniature vehicles ---
  const carPalette = [0xf2f4f7, 0xbfc6ce, 0x262b32, 0x3a526a, 0xcbbca4, 0x7c858e, 0x8d322c, 0x3a4f41];
  const agents: VehicleAgent[] = [];
  const totalVehicles = 115;

  for (let i = 0; i < totalVehicles; i++) {
    const pick = curves[Math.floor(rng() * curves.length)];
    const isArterial = ['motorway', 'trunk', 'trunk_link', 'primary', 'secondary'].includes(pick.hw);
    const dir: 1 | -1 = rng() > 0.5 ? 1 : -1;

    let kind: VehicleAgent['kind'] = 'sedan';
    let length = 2.1;
    let width = 1.0;
    let height = 0.68;
    let colorHex = carPalette[Math.floor(rng() * carPalette.length)];
    let baseSpeed = isArterial ? 11.5 + rng() * 6.5 : 6.2 + rng() * 3.5;

    if (i < 4) {
      kind = 'ambulance';
      length = 2.8;
      width = 1.18;
      height = 1.15;
      colorHex = 0xfafbfc;
      baseSpeed = 10.5 + rng() * 3.5;
    } else if (i < 7) {
      kind = 'shuttle';
      length = 3.2;
      width = 1.15;
      height = 1.1;
      colorHex = 0xf4f6f8;
      baseSpeed = 6.0;
    } else if (i < 16 && isArterial) {
      kind = 'bus';
      length = 4.4;
      width = 1.26;
      height = 1.32;
      colorHex = rng() > 0.5 ? 0x2d68a8 : 0xd64a38;
      baseSpeed = 7.8 + rng() * 2.2;
    } else if (rng() < 0.16) {
      kind = 'taxi';
      colorHex = 0xe8b532; // Beijing taxi gold-blue vibe
    }

    agents.push({
      curve: pick.curve,
      t: rng(),
      speed: baseSpeed,
      laneOffset: Math.min(pick.width * 0.24, isArterial ? 0.78 : 0.34) * dir,
      length,
      width,
      height,
      kind,
      colorHex,
      dir,
    });
  }

  // Instanced sculpted vehicle parts: tapered car chassis, dark glass cabin, 4 wheels, headlights, taillights
  const sedanProfile = new THREE.Shape();
  sedanProfile.moveTo(-0.5, -0.22);
  sedanProfile.lineTo(0.5, -0.22);
  sedanProfile.lineTo(0.5, 0.08);
  sedanProfile.lineTo(0.32, 0.16);
  sedanProfile.lineTo(0.18, 0.36);
  sedanProfile.lineTo(-0.2, 0.36);
  sedanProfile.lineTo(-0.34, 0.16);
  sedanProfile.lineTo(-0.5, 0.12);
  sedanProfile.closePath();
  const bodyGeo = new THREE.ExtrudeGeometry(sedanProfile, { depth: 1.0, bevelEnabled: false });
  bodyGeo.translate(0, 0, -0.5);
  bodyGeo.rotateY(Math.PI / 2); // Align nose with +Z forward
  bodyGeo.computeVertexNormals();
  const bodyMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.28, metalness: 0.62 });
  const bodyMesh = new THREE.InstancedMesh(bodyGeo, bodyMat, totalVehicles);
  bodyMesh.castShadow = true;

  const cabinGeo = new THREE.BoxGeometry(1, 1, 1);
  const cabinMat = new THREE.MeshStandardMaterial({ color: '#1b2430', roughness: 0.1, metalness: 0.85 });
  const cabinMesh = new THREE.InstancedMesh(cabinGeo, cabinMat, totalVehicles);

  const wheelGeo = new THREE.CylinderGeometry(0.18, 0.18, 0.12, 8);
  wheelGeo.rotateZ(Math.PI / 2);
  const wheelMat = new THREE.MeshStandardMaterial({ color: '#181a1d', roughness: 0.88 });
  const wheelsMesh = new THREE.InstancedMesh(wheelGeo, wheelMat, totalVehicles * 4);

  const headGeo = new THREE.BoxGeometry(0.18, 0.14, 0.08);
  const headMat = new THREE.MeshStandardMaterial({
    color: '#fffce8',
    emissive: new THREE.Color('#fff0b5'),
    emissiveIntensity: 0.0,
    roughness: 0.2,
  });
  const headMesh = new THREE.InstancedMesh(headGeo, headMat, totalVehicles * 2);

  const tailGeo = new THREE.BoxGeometry(0.22, 0.12, 0.08);
  const tailMat = new THREE.MeshStandardMaterial({
    color: '#ff4d42',
    emissive: new THREE.Color('#ff2218'),
    emissiveIntensity: 0.0,
    roughness: 0.2,
  });
  const tailMesh = new THREE.InstancedMesh(tailGeo, tailMat, totalVehicles * 2);

  // Ambulance flashing red/blue roof beacons + red stripe
  const ambCount = agents.filter((a) => a.kind === 'ambulance').length;
  const beaconGeo = new THREE.BoxGeometry(0.28, 0.2, 0.28);
  const redBeaconMat = new THREE.MeshStandardMaterial({
    color: '#ff3030',
    emissive: new THREE.Color('#ff1818'),
    emissiveIntensity: 2.8,
  });
  const blueBeaconMat = new THREE.MeshStandardMaterial({
    color: '#2e8cff',
    emissive: new THREE.Color('#1d7eff'),
    emissiveIntensity: 2.8,
  });
  const redBeacons = new THREE.InstancedMesh(beaconGeo, redBeaconMat, ambCount);
  const blueBeacons = new THREE.InstancedMesh(beaconGeo, blueBeaconMat, ambCount);

  const stripeGeo = new THREE.BoxGeometry(1.04, 0.22, 0.85);
  const stripeMat = new THREE.MeshStandardMaterial({ color: '#d62828', roughness: 0.4 });
  const stripes = new THREE.InstancedMesh(stripeGeo, stripeMat, ambCount);

  const col = new THREE.Color();
  agents.forEach((a, i) => {
    col.setHex(a.colorHex);
    bodyMesh.setColorAt(i, col);
  });
  if (bodyMesh.instanceColor) bodyMesh.instanceColor.needsUpdate = true;

  group.add(bodyMesh, cabinMesh, wheelsMesh, headMesh, tailMesh, redBeacons, blueBeacons, stripes);

  // --- 3. Underground Beijing Metro Line 14 Twin Trains ---
  const subwayTrains: SubwayTrain[] = [];
  const trainShellMat = new THREE.MeshStandardMaterial({ color: '#dde1e6', roughness: 0.35, metalness: 0.65 });
  const trainStripeMat = new THREE.MeshStandardMaterial({ color: '#c98e89', roughness: 0.4 }); // Line 14 signature color
  const trainWinMat = new THREE.MeshStandardMaterial({
    color: '#fff1cc',
    emissive: new THREE.Color('#ffd37a'),
    emissiveIntensity: 1.9,
    roughness: 0.2,
  });

  world.subways.forEach((sub, idx) => {
    if (sub.points.length < 2) return;
    const pts3 = sub.points.map(([x, z]) => new THREE.Vector3(x, SUBWAY_Y - 0.3, z));
    const curve = new THREE.CatmullRomCurve3(pts3);
    const cars: THREE.Group[] = [];
    for (let c = 0; c < 6; c++) {
      const car = new THREE.Group();
      const shell = new THREE.Mesh(new THREE.BoxGeometry(1.9, 1.55, 5.2), trainShellMat);
      const band = new THREE.Mesh(new THREE.BoxGeometry(1.96, 0.22, 5.22), trainStripeMat);
      band.position.y = -0.35;
      const win = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.48, 4.4), trainWinMat);
      win.position.y = 0.16;
      car.add(shell, band, win);
      group.add(car);
      cars.push(car);
    }
    subwayTrains.push({
      curve,
      t: idx === 0 ? 0.15 : 0.78,
      speed: 0.085,
      dir: idx === 0 ? 1 : -1,
      cars,
    });
  });

  const dummy = new THREE.Object3D();
  const pos = new THREE.Vector3();
  const tan = new THREE.Vector3();
  const right = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);

  const getTrafficDensity = (hour: number): number => {
    if (hour >= 1 && hour < 5) return 0.28;
    if ((hour >= 7.2 && hour <= 9.6) || (hour >= 17.2 && hour <= 19.6)) return 1.0;
    if (hour >= 6 && hour < 22.5) return 0.78;
    return 0.48;
  };

  const update = (dt: number, elapsed: number, hour: number, nightFactor: number, weather: WeatherType) => {
    const density = getTrafficDensity(hour);
    const speedFactor = weather === 'heavyRain' || weather === 'snow' ? 0.68 : weather === 'lightRain' || weather === 'fog' ? 0.85 : 1.0;
    const lightsOn = Math.max(nightFactor, weather === 'heavyRain' ? 0.95 : weather === 'fog' ? 0.78 : weather === 'lightRain' ? 0.4 : 0);

    headMat.emissiveIntensity = lightsOn * 2.8;
    tailMat.emissiveIntensity = lightsOn * 2.4;

    // Flash ambulance beacons rhythmically
    const flashA = Math.sin(elapsed * 14.0) > 0 ? 3.5 : 0.15;
    const flashB = Math.sin(elapsed * 14.0) <= 0 ? 3.5 : 0.15;
    redBeaconMat.emissiveIntensity = flashA;
    blueBeaconMat.emissiveIntensity = flashB;

    const visibleCount = Math.max(12, Math.floor(totalVehicles * density));
    let ambIdx = 0;

    for (let i = 0; i < totalVehicles; i++) {
      const a = agents[i];
      const len = a.curve.getLength();
      a.t += (a.dir * a.speed * speedFactor * dt) / Math.max(1, len);
      if (a.t > 1) a.t -= 1;
      if (a.t < 0) a.t += 1;

      const isVisible = i < visibleCount || a.kind === 'ambulance' || a.kind === 'shuttle';
      if (!isVisible) {
        dummy.scale.set(0, 0, 0);
        dummy.updateMatrix();
        bodyMesh.setMatrixAt(i, dummy.matrix);
        cabinMesh.setMatrixAt(i, dummy.matrix);
        for (let wi = 0; wi < 4; wi++) wheelsMesh.setMatrixAt(i * 4 + wi, dummy.matrix);
        headMesh.setMatrixAt(i * 2, dummy.matrix);
        headMesh.setMatrixAt(i * 2 + 1, dummy.matrix);
        tailMesh.setMatrixAt(i * 2, dummy.matrix);
        tailMesh.setMatrixAt(i * 2 + 1, dummy.matrix);
        continue;
      }

      a.curve.getPointAt(a.t, pos);
      a.curve.getTangentAt(a.t, tan);
      right.crossVectors(tan, up).normalize();
      pos.addScaledVector(right, a.laneOffset);

      // Keep strictly inside sandbox vertical walls
      pos.x = Math.max(-118.5, Math.min(118.5, pos.x));
      pos.z = Math.max(-118.5, Math.min(118.5, pos.z));

      const yaw = Math.atan2(tan.x * a.dir, tan.z * a.dir);

      // Sculpted body chassis
      dummy.position.set(pos.x, pos.y + a.height * 0.54, pos.z);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(a.width, a.height * 1.15, a.length);
      dummy.updateMatrix();
      bodyMesh.setMatrixAt(i, dummy.matrix);

      // Flush dark windshield/cabin glass strip
      dummy.position.set(pos.x, pos.y + a.height * 0.82, pos.z);
      dummy.scale.set(a.width * 0.9, a.height * 0.28, a.length * (a.kind === 'bus' || a.kind === 'shuttle' ? 0.92 : 0.46));
      dummy.updateMatrix();
      cabinMesh.setMatrixAt(i, dummy.matrix);

      // Front headlights & rear taillights + 4 dark wheels
      const fwdX = Math.sin(yaw);
      const fwdZ = Math.cos(yaw);
      const rtX = Math.cos(yaw);
      const rtZ = -Math.sin(yaw);

      const wheelPairs = [
        [1, 0.31],
        [-1, 0.31],
        [1, -0.31],
        [-1, -0.31],
      ];
      wheelPairs.forEach(([sx, fz], wi) => {
        dummy.position.set(
          pos.x + fwdX * (a.length * fz) + rtX * sx * (a.width * 0.48),
          pos.y + 0.18,
          pos.z + fwdZ * (a.length * fz) + rtZ * sx * (a.width * 0.48)
        );
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        wheelsMesh.setMatrixAt(i * 4 + wi, dummy.matrix);
      });

      for (const side of [-1, 1]) {
        const hIdx = i * 2 + (side === -1 ? 0 : 1);
        dummy.position.set(
          pos.x + fwdX * (a.length * 0.5 + 0.02) + rtX * side * (a.width * 0.34),
          pos.y + a.height * 0.42,
          pos.z + fwdZ * (a.length * 0.5 + 0.02) + rtZ * side * (a.width * 0.34)
        );
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        headMesh.setMatrixAt(hIdx, dummy.matrix);

        dummy.position.set(
          pos.x - fwdX * (a.length * 0.5 + 0.02) + rtX * side * (a.width * 0.34),
          pos.y + a.height * 0.46,
          pos.z - fwdZ * (a.length * 0.5 + 0.02) + rtZ * side * (a.width * 0.34)
        );
        dummy.updateMatrix();
        tailMesh.setMatrixAt(hIdx, dummy.matrix);
      }

      if (a.kind === 'ambulance') {
        dummy.position.set(pos.x, pos.y + a.height * 0.5, pos.z);
        dummy.scale.set(a.width, 1, a.length);
        dummy.updateMatrix();
        stripes.setMatrixAt(ambIdx, dummy.matrix);

        dummy.position.set(pos.x + rtX * 0.24, pos.y + a.height + 0.16, pos.z + rtZ * 0.24);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        redBeacons.setMatrixAt(ambIdx, dummy.matrix);

        dummy.position.set(pos.x - rtX * 0.24, pos.y + a.height + 0.16, pos.z - rtZ * 0.24);
        dummy.updateMatrix();
        blueBeacons.setMatrixAt(ambIdx, dummy.matrix);
        ambIdx++;
      }
    }

    bodyMesh.instanceMatrix.needsUpdate = true;
    cabinMesh.instanceMatrix.needsUpdate = true;
    wheelsMesh.instanceMatrix.needsUpdate = true;
    headMesh.instanceMatrix.needsUpdate = true;
    tailMesh.instanceMatrix.needsUpdate = true;
    stripes.instanceMatrix.needsUpdate = true;
    redBeacons.instanceMatrix.needsUpdate = true;
    blueBeacons.instanceMatrix.needsUpdate = true;

    // Update Metro Line 14 underground trains
    for (const tr of subwayTrains) {
      tr.t += tr.dir * tr.speed * dt;
      if (tr.t > 1.18) tr.t = -0.18;
      if (tr.t < -0.18) tr.t = 1.18;

      const carSpacing = 0.022;
      for (let c = 0; c < tr.cars.length; c++) {
        const ct = tr.t - tr.dir * c * carSpacing;
        if (ct < 0.002 || ct > 0.998) {
          tr.cars[c].visible = false;
          continue;
        }
        tr.cars[c].visible = true;
        tr.curve.getPointAt(ct, pos);
        tr.curve.getTangentAt(ct, tan);
        tr.cars[c].position.copy(pos);
        tr.cars[c].lookAt(pos.clone().add(tan));
      }
    }
  };

  return { group, update };
}
