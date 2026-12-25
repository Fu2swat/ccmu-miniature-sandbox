import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const osmPath = path.resolve(rootDir, '../首医微缩地图/过程素材与归档/ccmu_osm_map.json');
const outPath = path.resolve(rootDir, 'src/data/ccmu-world.json');

const HALF = 120;
const POLY_HALF = 119.8;
const CENTER_LAT = 39.8624;
const CENTER_LON = 116.3464;
const LAT_SPAN = 0.0112;
const LON_SPAN = 0.0128;

function project(lat, lon) {
  const x = ((lon - CENTER_LON) / (LON_SPAN / 2)) * HALF;
  const z = -((lat - CENTER_LAT) / (LAT_SPAN / 2)) * HALF;
  return [round(x), round(z)];
}

function round(v) {
  return Math.round(v * 100) / 100;
}

// Deterministic pseudo-random from id
function hashId(id) {
  let h = Number(id) % 2147483647;
  if (h <= 0) h += 2147483646;
  h = (h * 16807) % 2147483647;
  return (h - 1) / 2147483646;
}

// Sutherland-Hodgman polygon clipper to axis-aligned rect [-limit, limit]
function clipPolygonToRect(pts, limit) {
  if (!pts || pts.length < 3) return [];
  const edges = [
    { inside: (p) => p[0] >= -limit, intersect: (a, b) => lerpX(a, b, -limit) },
    { inside: (p) => p[0] <= limit, intersect: (a, b) => lerpX(a, b, limit) },
    { inside: (p) => p[1] >= -limit, intersect: (a, b) => lerpZ(a, b, -limit) },
    { inside: (p) => p[1] <= limit, intersect: (a, b) => lerpZ(a, b, limit) },
  ];
  let output = pts.slice();
  // Remove closing duplicate vertex
  if (output.length > 1) {
    const first = output[0];
    const last = output[output.length - 1];
    if (Math.abs(first[0] - last[0]) < 1e-5 && Math.abs(first[1] - last[1]) < 1e-5) {
      output.pop();
    }
  }
  for (const edge of edges) {
    const input = output;
    output = [];
    if (input.length === 0) break;
    let s = input[input.length - 1];
    for (const e of input) {
      if (edge.inside(e)) {
        if (!edge.inside(s)) output.push(edge.intersect(s, e));
        output.push(e);
      } else if (edge.inside(s)) {
        output.push(edge.intersect(s, e));
      }
      s = e;
    }
  }
  // Deduplicate near-identical consecutive points
  const cleaned = [];
  for (const p of output) {
    const prev = cleaned[cleaned.length - 1];
    if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) > 0.08) {
      cleaned.push([round(clamp(p[0], -limit, limit)), round(clamp(p[1], -limit, limit))]);
    }
  }
  if (cleaned.length > 2) {
    const f = cleaned[0];
    const l = cleaned[cleaned.length - 1];
    if (Math.hypot(f[0] - l[0], f[1] - l[1]) < 0.08) cleaned.pop();
  }
  return cleaned.length >= 3 ? cleaned : [];
}

function lerpX(a, b, x) {
  const dx = b[0] - a[0];
  const t = Math.abs(dx) < 1e-9 ? 0 : (x - a[0]) / dx;
  return [x, a[1] + t * (b[1] - a[1])];
}

function lerpZ(a, b, z) {
  const dz = b[1] - a[1];
  const t = Math.abs(dz) < 1e-9 ? 0 : (z - a[1]) / dz;
  return [a[0] + t * (b[0] - a[0]), z];
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function polygonArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const j = (i + 1) % pts.length;
    a += pts[i][0] * pts[j][1] - pts[j][0] * pts[i][1];
  }
  return Math.abs(a) * 0.5;
}

// Liang-Barsky segment clip to [-limit, limit]
function clipSegment(a, b, limit) {
  const x0 = a[0], z0 = a[1];
  const dx = b[0] - x0, dz = b[1] - z0;
  let t0 = 0, t1 = 1;
  const checks = [
    [-dx, x0 + limit],
    [dx, limit - x0],
    [-dz, z0 + limit],
    [dz, limit - z0],
  ];
  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-12) {
      if (q < 0) return null;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return null;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return null;
        if (r < t1) t1 = r;
      }
    }
  }
  if (t1 < t0) return null;
  const p0 = [round(clamp(x0 + t0 * dx, -limit, limit)), round(clamp(z0 + t0 * dz, -limit, limit))];
  const p1 = [round(clamp(x0 + t1 * dx, -limit, limit)), round(clamp(z0 + t1 * dz, -limit, limit))];
  if (Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) < 0.05) return null;
  return { p0, p1, hitStart: t0 > 0, hitEnd: t1 < 1 };
}

function clipPolylineToRect(pts, limit) {
  const chains = [];
  const boundaryHits = [];
  let current = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const res = clipSegment(pts[i], pts[i + 1], limit);
    if (!res) {
      if (current.length >= 2) chains.push(current);
      current = [];
      continue;
    }
    if (res.hitStart) boundaryHits.push({ point: res.p0, edge: edgeOf(res.p0, limit) });
    if (res.hitEnd) boundaryHits.push({ point: res.p1, edge: edgeOf(res.p1, limit) });
    if (current.length === 0) {
      current.push(res.p0, res.p1);
    } else {
      const last = current[current.length - 1];
      if (Math.hypot(last[0] - res.p0[0], last[1] - res.p0[1]) < 0.15) {
        current.push(res.p1);
      } else {
        if (current.length >= 2) chains.push(current);
        current = [res.p0, res.p1];
      }
    }
    if (res.hitEnd) {
      if (current.length >= 2) chains.push(current);
      current = [];
    }
  }
  if (current.length >= 2) chains.push(current);
  return { chains, boundaryHits };
}

function edgeOf(p, limit) {
  const eps = 0.25;
  if (Math.abs(p[0] + limit) < eps) return 'west';
  if (Math.abs(p[0] - limit) < eps) return 'east';
  if (Math.abs(p[1] + limit) < eps) return 'north';
  if (Math.abs(p[1] - limit) < eps) return 'south';
  return 'interior';
}

function rectToPoly(lat1, lon1, lat2, lon2) {
  return [
    project(lat1, lon1),
    project(lat1, lon2),
    project(lat2, lon2),
    project(lat2, lon1),
  ];
}

function centroid(pts) {
  let x = 0, z = 0;
  for (const p of pts) {
    x += p[0];
    z += p[1];
  }
  return [round(x / pts.length), round(z / pts.length)];
}

// --- Load OSM JSON (strip UTF-8 BOM!) ---
const rawText = fs.readFileSync(osmPath, 'utf8').replace(/^\uFEFF/, '');
const osm = JSON.parse(rawText);

const nodes = new Map();
for (const e of osm.elements) {
  if (e.type === 'node') nodes.set(e.id, [e.lat, e.lon]);
}
const ways = osm.elements.filter((e) => e.type === 'way');

function getWayCoordsLatLon(w) {
  const out = [];
  for (const nid of w.nodes) {
    const ll = nodes.get(nid);
    if (ll) out.push(ll);
  }
  return out;
}

// 1. Waterways
const waterwaySpecs = [
  { id: 26289104, name: '凉水河', width: 8.6 },
  { id: 26289201, name: '莲花河/西护城河', width: 7.4 },
  { id: 652409512, name: '南护城河', width: 8.8 },
];
const waterways = [];
for (const spec of waterwaySpecs) {
  const w = ways.find((x) => x.id === spec.id);
  if (!w) continue;
  const pts = getWayCoordsLatLon(w).map(([la, lo]) => project(la, lo));
  const { chains, boundaryHits } = clipPolylineToRect(pts, HALF);
  for (const chain of chains) {
    waterways.push({
      id: spec.id,
      name: spec.name,
      width: spec.width,
      points: chain,
      boundaryHits: boundaryHits.filter((h) => h.edge !== 'interior'),
    });
  }
}

// 2. Metro Line 14 Subways
const subwayIds = [529423266, 529423270];
const subways = [];
for (const id of subwayIds) {
  const w = ways.find((x) => x.id === id);
  if (!w) continue;
  const pts = getWayCoordsLatLon(w).map(([la, lo]) => project(la, lo));
  const { chains, boundaryHits } = clipPolylineToRect(pts, HALF);
  for (const chain of chains) {
    subways.push({
      id,
      name: '北京地铁14号线',
      points: chain,
      boundaryHits: boundaryHits.filter((h) => h.edge !== 'interior'),
    });
  }
}

// 3. Roads
const drivableWidths = {
  motorway: 5.2,
  trunk: 4.8,
  trunk_link: 2.9,
  primary: 4.2,
  primary_link: 2.6,
  secondary: 3.6,
  tertiary: 3.1,
  tertiary_link: 2.3,
  unclassified: 2.3,
  residential: 2.0,
  service: 1.65,
};
const roads = [];
for (const w of ways) {
  const hw = w.tags?.highway;
  if (!hw || !(hw in drivableWidths)) continue;
  const pts = getWayCoordsLatLon(w).map(([la, lo]) => project(la, lo));
  const { chains } = clipPolylineToRect(pts, HALF);
  const layerRaw = parseInt(w.tags?.layer ?? '0', 10);
  const layer = Number.isNaN(layerRaw) ? 0 : Math.max(0, Math.min(2, layerRaw));
  const isBridge = w.tags?.bridge === 'yes';
  const oneway = w.tags?.oneway === 'yes';
  for (const chain of chains) {
    roads.push({
      id: w.id,
      highway: hw,
      name: w.tags?.name || '',
      width: drivableWidths[hw],
      layer,
      bridge: isBridge,
      oneway,
      points: chain,
    });
  }
}

// Campus internal spine (Dezhi Rd + E-W connector)
roads.push(
  {
    id: 900001,
    highway: 'service',
    name: '德智路',
    width: 2.3,
    layer: 0,
    bridge: false,
    oneway: false,
    points: [project(39.8658, 116.34695), project(39.86075, 116.34695)],
  },
  {
    id: 900002,
    highway: 'service',
    name: '校内横路',
    width: 1.9,
    layer: 0,
    bridge: false,
    oneway: false,
    points: [project(39.8639, 116.34545), project(39.8639, 116.34815)],
  }
);

// 3b. Real OSM footways / paths (for collision-free pedestrian navigation)
const footways = [];
for (const w of ways) {
  const hw = w.tags?.highway;
  if (!hw || !['footway', 'pedestrian', 'path'].includes(hw)) continue;
  const pts = getWayCoordsLatLon(w).map(([la, lo]) => project(la, lo));
  const { chains } = clipPolylineToRect(pts, HALF);
  const isBridge = w.tags?.bridge === 'yes';
  for (const chain of chains) {
    if (chain.length >= 2) {
      footways.push({ id: w.id, bridge: isBridge, points: chain });
    }
  }
}

// 4. Parks & Campus Ground Zones
const parks = [];
// Verified campus ground footprints
const manualParks = [
  { name: '北区校园', kind: 'campus', poly: rectToPoly(39.8663, 116.34535, 39.86065, 116.34822) },
  {
    name: '西区绿带公园',
    kind: 'park',
    poly: [
      project(39.8654, 116.3435),
      project(39.8654, 116.34505),
      project(39.86065, 116.34505),
      project(39.86065, 116.3433),
    ],
  },
  { name: '南区校园', kind: 'campus', poly: rectToPoly(39.86015, 116.34525, 39.85765, 116.34815) },
  { name: '大观园绿带', kind: 'park', poly: rectToPoly(39.8682, 116.3448, 39.86715, 116.3485) },
];
for (const mp of manualParks) {
  const clipped = clipPolygonToRect(mp.poly, POLY_HALF);
  if (clipped.length >= 3) parks.push({ name: mp.name, kind: mp.kind, polygon: clipped });
}
for (const w of ways) {
  if (w.tags?.leisure !== 'park') continue;
  const pts = getWayCoordsLatLon(w).map(([la, lo]) => project(la, lo));
  const clipped = clipPolygonToRect(pts, POLY_HALF);
  if (clipped.length >= 3 && polygonArea(clipped) > 4) {
    parks.push({ name: w.tags?.name || '公园绿地', kind: 'park', polygon: clipped });
  }
}

// 5. Buildings (deduplicate overlapping OSM footprints + accurate archetypes)
const SKIP_OSM_BUILDING_IDS = new Set([
  543839620, // overlapped manual 图书馆 (950001)
  638714815, // overlapped manual 首都医学科学创新中心 (950003)
  638714816, // overlapped manual 逸夫楼 / 基础科研楼 (950002)
  543838496, // overlapped 博谨楼组团 (638714726)
]);

const SW_RESIDENTIAL_IDS = new Set([
  638714827, 638714828, 638714835, 638714838, 638714839, 638714840,
]);

const buildings = [];
for (const w of ways) {
  if (!w.tags?.building) continue;
  if (SKIP_OSM_BUILDING_IDS.has(w.id)) continue;
  const rawLatLon = getWayCoordsLatLon(w);
  if (rawLatLon.length < 3) continue;
  let sumLat = 0, sumLon = 0;
  for (const [la, lo] of rawLatLon) {
    sumLat += la;
    sumLon += lo;
  }
  const cLat = sumLat / rawLatLon.length;
  const cLon = sumLon / rawLatLon.length;

  const pts = rawLatLon.map(([la, lo]) => project(la, lo));
  const clipped = clipPolygonToRect(pts, POLY_HALF);
  if (clipped.length < 3 || polygonArea(clipped) < 1.2) continue;

  const isSwResidential = SW_RESIDENTIAL_IDS.has(w.id);
  const inCampus =
    !isSwResidential &&
    cLon >= 116.3435 && cLon <= 116.3483 && cLat >= 39.8576 && cLat <= 39.8664;
  const lv = parseInt(w.tags?.['building:levels'] ?? '0', 10) || 0;

  let archetype = 'context';
  let name = w.tags?.name || '';
  let height = lv > 0 ? clamp(lv * 1.15, 4.0, 14.0) : 4.2 + hashId(w.id) * 6.8;

  if (isSwResidential) {
    archetype = 'context';
    height = 7.5 + hashId(w.id) * 3.0;
  } else if (inCampus) {
    if (w.id === 543835696) {
      archetype = 'jieping';
      name = '阶平楼';
      height = 11.2;
    } else if (w.id === 543838494) {
      archetype = 'teaching';
      name = '第一教学楼';
      height = 18.2;
    } else if (w.id === 1498792129) {
      archetype = 'teaching2';
      name = '第二教学楼';
      height = 13.0;
    } else if (w.id === 543839622) {
      archetype = 'morphology';
      name = '形态楼';
      height = 8.8;
    } else if (w.id === 543839623) {
      archetype = 'intl';
      name = '西区国际学院';
      height = 9.2;
    } else if (w.id === 543838495) {
      archetype = 'canteen';
      name = '首都医科大学食堂';
      height = 6.2;
    } else if (w.id === 638714726) {
      archetype = 'dorm';
      name = '博谨楼组团';
      height = 9.6;
    } else if (w.id === 638714725) {
      archetype = 'dorm';
      name = '博雅楼组团';
      height = 9.2;
    } else {
      archetype = 'dorm';
      height = lv > 0 ? clamp(lv * 1.35, 5.8, 9.6) : 5.8 + hashId(w.id) * 3.4;
    }
  }

  buildings.push({
    id: w.id,
    name,
    archetype,
    height: round(height),
    levels: lv || Math.round(height / 1.45),
    inCampus,
    polygon: clipped,
  });
}

// Verified manual buildings from render_blueprint.ps1
const manualBuildings = [
  {
    id: 950001,
    name: '图书馆',
    archetype: 'library',
    height: 10.5,
    levels: 5,
    inCampus: true,
    polygon: clipPolygonToRect(rectToPoly(39.86538, 116.34712, 39.86475, 116.34795), POLY_HALF),
  },
  {
    id: 950002,
    name: '逸夫楼 / 基础科研楼',
    archetype: 'research',
    height: 13.5,
    levels: 7,
    inCampus: true,
    polygon: clipPolygonToRect(rectToPoly(39.85985, 116.34542, 39.85925, 116.34658), POLY_HALF),
  },
  {
    id: 950003,
    name: '首都医学科学创新中心',
    archetype: 'research',
    height: 12.0,
    levels: 6,
    inCampus: true,
    polygon: clipPolygonToRect(rectToPoly(39.8588, 116.34542, 39.85812, 116.34658), POLY_HALF),
  },
  {
    id: 950004,
    name: '北京佑安医院',
    archetype: 'youan',
    height: 7.8,
    levels: 5,
    inCampus: false,
    polygon: clipPolygonToRect(
      [
        project(39.8656, 116.3488),
        project(39.8656, 116.3496),
        project(39.865, 116.3496),
        project(39.865, 116.34936),
        project(39.8654, 116.34936),
        project(39.8654, 116.34904),
        project(39.865, 116.34904),
        project(39.865, 116.3488),
      ],
      POLY_HALF
    ),
  },
];
for (const mb of manualBuildings) {
  if (mb.polygon.length >= 3) buildings.push(mb);
}

// 6. Sports, Bridges, Monument
const northCourts = [];
for (const cid of [543838497, 543838499]) {
  const w = ways.find((x) => x.id === cid);
  if (!w) continue;
  const poly = clipPolygonToRect(getWayCoordsLatLon(w).map(([la, lo]) => project(la, lo)), POLY_HALF);
  if (poly.length >= 3) northCourts.push(poly);
}

const sports = {
  southTrack: {
    nw: project(39.85962, 116.34688),
    se: project(39.85792, 116.34788),
  },
  southBasketball: {
    nw: project(39.86008, 116.34685),
    se: project(39.85972, 116.34788),
    count: 4,
  },
  northCourts,
};

const bridges = {
  jinye: {
    name: '进业桥',
    start: project(39.8608, 116.34705),
    end: project(39.86008, 116.34705),
    width: 3.1,
  },
  yulinWest: {
    name: '玉林西路跨河桥',
    start: project(39.86088, 116.34822),
    end: project(39.86012, 116.34822),
    width: 4.8,
  },
};

const monument = {
  nw: project(39.86082, 116.34585),
  se: project(39.86062, 116.34678),
  height: 7.2,
};

// 7. Landmarks (12 clickable CCMU POIs)
const buildingByName = (nm) => buildings.find((b) => b.name === nm);
const centerOfB = (nm, fallback) => {
  const b = buildingByName(nm);
  return b ? centroid(b.polygon) : fallback;
};
const topY = (nm, fallback) => {
  const b = buildingByName(nm);
  return b ? round(b.height + 2.2) : fallback;
};

const landmarks = [
  {
    id: 'jieping',
    name: '阶平楼',
    en: 'Jieping Hall',
    desc: '首医北区北端标志性 H 形教学与科研综合楼，以著名医学教育家吴阶平院士命名。',
    pos: [...centerOfB('阶平楼', [6, -66]), topY('阶平楼', 14)],
    camTarget: [...centerOfB('阶平楼', [6, -66]), 4],
    zoom: 2.3,
  },
  {
    id: 'library',
    name: '图书馆',
    en: 'CCMU Library',
    desc: '位于北区东北角的现代灰蓝幕墙图书馆，深夜常亮学习灯光，是首医人备考圣地。',
    pos: [...centerOfB('图书馆', [23, -57]), topY('图书馆', 13)],
    camTarget: [...centerOfB('图书馆', [23, -57]), 4],
    zoom: 2.4,
  },
  {
    id: 'teaching1',
    name: '第一教学楼',
    en: 'No.1 Teaching Building',
    desc: '12 层浅灰白 L 形高层地标，串联北区教学核心轴线，是校园最高的建筑体量。',
    pos: [...centerOfB('第一教学楼', [18, -32]), topY('第一教学楼', 20)],
    camTarget: [...centerOfB('第一教学楼', [18, -32]), 6],
    zoom: 2.1,
  },
  {
    id: 'teaching2',
    name: '第二教学楼',
    en: 'No.2 Teaching Building',
    desc: '与一教遥相呼应的现代化教学与学术报告综合体，承担大型学术会议与核心课程。',
    pos: [...centerOfB('第二教学楼', [0, -32]), topY('第二教学楼', 16)],
    camTarget: [...centerOfB('第二教学楼', [0, -32]), 5],
    zoom: 2.2,
  },
  {
    id: 'jinye',
    name: '进业桥',
    en: 'Jinye Bridge',
    desc: '横跨凉水河的标志性白色人行景观桥，连接首医北区与南区，白大褂师生每日穿行。',
    pos: [round((bridges.jinye.start[0] + bridges.jinye.end[0]) / 2), round((bridges.jinye.start[1] + bridges.jinye.end[1]) / 2), 4.0],
    camTarget: [round((bridges.jinye.start[0] + bridges.jinye.end[0]) / 2), round((bridges.jinye.start[1] + bridges.jinye.end[1]) / 2), 0.5],
    zoom: 3.1,
  },
  {
    id: 'yifu',
    name: '逸夫楼 / 基础科研楼',
    en: 'Yifu Research Building',
    desc: '位于南区西半部北侧的现代科研教学楼，聚集多项国家级重点医学实验室。',
    pos: [...centerOfB('逸夫楼 / 基础科研楼', [-6, 60]), topY('逸夫楼 / 基础科研楼', 15)],
    camTarget: [...centerOfB('逸夫楼 / 基础科研楼', [-6, 60]), 5],
    zoom: 2.3,
  },
  {
    id: 'innovation',
    name: '首都医学科学创新中心',
    en: 'CIMR Beijing',
    desc: '南区西半部南侧的前沿医学研究高地，现代灰白遮阳幕墙设计，夜景灯火通明。',
    pos: [...centerOfB('首都医学科学创新中心', [-6, 84]), topY('首都医学科学创新中心', 14)],
    camTarget: [...centerOfB('首都医学科学创新中心', [-6, 84]), 4],
    zoom: 2.3,
  },
  {
    id: 'track',
    name: '南操场',
    en: 'South Campus Stadium',
    desc: '严格南北纵向铺设的标准红胶跑道与绿茵足球场，北端紧贴凉水河排布 4 片篮球场。',
    pos: [
      round((sports.southTrack.nw[0] + sports.southTrack.se[0]) / 2),
      round((sports.southTrack.nw[1] + sports.southTrack.se[1]) / 2),
      3.5,
    ],
    camTarget: [
      round((sports.southTrack.nw[0] + sports.southTrack.se[0]) / 2),
      round((sports.southTrack.nw[1] + sports.southTrack.se[1]) / 2),
      0.5,
    ],
    zoom: 2.35,
  },
  {
    id: 'intl',
    name: '西区国际学院',
    en: 'International School',
    desc: '坐落于西护城河以西滨河绿带公园内的静谧院落，承担国际医学教育与交流。',
    pos: [...centerOfB('西区国际学院', [-36, 22]), topY('西区国际学院', 12)],
    camTarget: [...centerOfB('西区国际学院', [-36, 22]), 4],
    zoom: 2.4,
  },
  {
    id: 'youan',
    name: '北京佑安医院',
    en: 'You’an Hospital',
    desc: '位于玉林西路东侧的标志性红褐色 U 形院落楼，与首医深度开展临床与科研协作。',
    pos: [...centerOfB('北京佑安医院', [52, -62]), topY('北京佑安医院', 10)],
    camTarget: [...centerOfB('北京佑安医院', [52, -62]), 3],
    zoom: 2.4,
  },
  {
    id: 'caihuying',
    name: '菜户营四叶草立交',
    en: 'Caihuying Cloverleaf',
    desc: '北京南二环与菜户营南路交汇的标志性多层立体枢纽，车流昼夜不息。',
    pos: [-66, -74, 9.5],
    camTarget: [-66, -74, 3.0],
    zoom: 1.95,
  },
];

// Convert landmark pos [x, z, y] -> [x, y, z] for Three.js convenience
const landmarksOut = landmarks.map((lm) => ({
  id: lm.id,
  name: lm.name,
  en: lm.en,
  desc: lm.desc,
  pos: [lm.pos[0], lm.pos[2], lm.pos[1]],
  camTarget: [lm.camTarget[0], lm.camTarget[2], lm.camTarget[1]],
  zoom: lm.zoom,
}));

const out = {
  meta: {
    halfSize: HALF,
    depth: 28,
    centerLat: CENTER_LAT,
    centerLon: CENTER_LON,
    waterLevel: -0.85,
    riverbedLevel: -2.6,
    subwayLevel: -15.5,
  },
  waterways,
  subways,
  roads,
  footways,
  parks,
  buildings,
  sports,
  bridges,
  landmarks: landmarksOut,
};

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(out), 'utf8');

// Bounds verification
let maxAbs = 0;
const checkPt = (p) => {
  maxAbs = Math.max(maxAbs, Math.abs(p[0]), Math.abs(p[1]));
};
waterways.forEach((w) => w.points.forEach(checkPt));
subways.forEach((s) => s.points.forEach(checkPt));
roads.forEach((r) => r.points.forEach(checkPt));
buildings.forEach((b) => b.polygon.forEach(checkPt));
parks.forEach((p) => p.polygon.forEach(checkPt));

console.log('=== CCMU World Extraction Complete ===');
console.log(`Buildings: ${buildings.length} (in-campus: ${buildings.filter((b) => b.inCampus).length})`);
console.log(`Roads: ${roads.length} (elevated layer>=1: ${roads.filter((r) => r.layer >= 1 || r.bridge).length})`);
console.log(`Waterways: ${waterways.length}`);
waterways.forEach((w) => console.log(`  - ${w.name}: ${w.points.length} pts, hits: ${JSON.stringify(w.boundaryHits)}`));
console.log(`Subways: ${subways.length}`);
subways.forEach((s) => console.log(`  - ${s.id}: ${s.points.length} pts, hits: ${JSON.stringify(s.boundaryHits)}`));
console.log(`Parks: ${parks.length}, Footways: ${footways.length}, Landmarks: ${landmarksOut.length}`);
console.log(`Max abs world coord: ${maxAbs} (limit: ${HALF})`);
console.log(`Output size: ${(fs.statSync(outPath).size / 1024).toFixed(1)} KB -> ${outPath}`);
