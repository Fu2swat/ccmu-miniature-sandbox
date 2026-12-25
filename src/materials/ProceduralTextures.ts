import * as THREE from 'three';
import type { BuildingArchetype } from '../types/world';

export interface FacadeTextureSet {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
}

export interface TextureBundle {
  facades: Record<BuildingArchetype, FacadeTextureSet>;
  roof: { map: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture };
  roadArterial: THREE.CanvasTexture;
  roadSecondary: THREE.CanvasTexture;
  geology: { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture };
  track: THREE.CanvasTexture;
  basketballCourt: THREE.CanvasTexture;
}

function seededRand(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function toTex(
  canvas: HTMLCanvasElement,
  isSRGB: boolean,
  repeatX = 1,
  repeatY = 1,
  maxAnisotropy = 8
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

interface FacadeStyle {
  seed: number;
  wallColor: string;
  trimColor: string;
  glassDark: string;
  glassLight: string;
  cols: number;
  rows: number;
  padX: number;
  padY: number;
  balcony?: boolean;
  brick?: boolean;
  curtain?: boolean;
  pilaster?: boolean;
  ribbonWindow?: boolean;
  litChance: number;
  warmRatio: number;
}

function buildFacadeSet(style: FacadeStyle, maxAniso: number): FacadeTextureSet {
  const W = 1024;
  const H = 1024;
  const rng = seededRand(style.seed);

  const [cMap, ctx] = makeCanvas(W, H);
  const [cRough, rCtx] = makeCanvas(W, H);
  const [cBump, bCtx] = makeCanvas(W, H);
  const [cEmis, eCtx] = makeCanvas(W, H);

  // Base wall fill
  ctx.fillStyle = style.wallColor;
  ctx.fillRect(0, 0, W, H);
  rCtx.fillStyle = style.curtain ? '#666666' : '#c6c6c6';
  rCtx.fillRect(0, 0, W, H);
  bCtx.fillStyle = '#909090';
  bCtx.fillRect(0, 0, W, H);
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, W, H);

  // Architectural panel/stone micro grain
  for (let i = 0; i < 9000; i++) {
    const x = rng() * W;
    const y = rng() * H;
    const a = rng() * 0.055;
    ctx.fillStyle = rng() > 0.5 ? `rgba(255,255,255,${a})` : `rgba(20,24,30,${a})`;
    ctx.fillRect(x, y, 2 + rng() * 6, 1 + rng() * 3);
  }

  // Subtle horizontal brick courses
  if (style.brick) {
    ctx.strokeStyle = 'rgba(65, 32, 22, 0.25)';
    ctx.lineWidth = 1.5;
    for (let y = 0; y < H; y += 12) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(65, 32, 22, 0.14)';
    for (let y = 0; y < H; y += 12) {
      const off = (Math.floor(y / 12) % 2) * 16;
      for (let x = off; x < W; x += 32) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x, y + 12);
        ctx.stroke();
      }
    }
  }

  const cellW = W / style.cols;
  const cellH = H / style.rows;

  // Vertical stone panel seams & pilasters
  for (let c = 0; c <= style.cols; c++) {
    const sx = c * cellW;
    ctx.fillStyle = 'rgba(30, 34, 40, 0.12)';
    ctx.fillRect(sx - 1, 0, 2, H);
    if (style.pilaster) {
      const px = sx - cellW * 0.06;
      ctx.fillStyle = style.trimColor;
      ctx.fillRect(px, 0, cellW * 0.12, H);
      ctx.fillStyle = 'rgba(20, 24, 28, 0.18)';
      ctx.fillRect(px + cellW * 0.12, 0, 3, H);
      bCtx.fillStyle = '#e0e0e0';
      bCtx.fillRect(px, 0, cellW * 0.12, H);
    }
  }

  // Floor slabs, cornice ledges & subtle downward rainwater weathering
  for (let r = 0; r < style.rows; r++) {
    const y = r * cellH;
    const bandH = Math.max(4, cellH * (style.ribbonWindow ? 0.24 : 0.14));
    ctx.fillStyle = style.trimColor;
    ctx.fillRect(0, y, W, bandH);
    // Crisp under-ledge AO shadow
    const aoG = ctx.createLinearGradient(0, y + bandH, 0, y + bandH + 14);
    aoG.addColorStop(0, 'rgba(18, 22, 28, 0.24)');
    aoG.addColorStop(1, 'rgba(18, 22, 28, 0)');
    ctx.fillStyle = aoG;
    ctx.fillRect(0, y + bandH, W, 14);
    bCtx.fillStyle = '#d8d8d8';
    bCtx.fillRect(0, y, W, bandH);

    if (style.balcony) {
      ctx.fillStyle = 'rgba(54, 48, 42, 0.28)';
      ctx.fillRect(0, y + cellH * 0.68, W, cellH * 0.32);
    }
  }

  // High-detail windows with interior blinds/curtains, mullions & recessed shadow lips
  for (let r = 0; r < style.rows; r++) {
    for (let c = 0; c < style.cols; c++) {
      const wx = c * cellW + cellW * (style.ribbonWindow ? 0.02 : style.padX);
      const wy = r * cellH + cellH * style.padY;
      const ww = cellW * (style.ribbonWindow ? 0.96 : 1 - style.padX * 2);
      const wh = cellH * (1 - style.padY * 1.82);

      // Glass sky gradient reflection
      const grad = ctx.createLinearGradient(wx, wy, wx + ww * 0.4, wy + wh);
      grad.addColorStop(0, style.glassLight);
      grad.addColorStop(0.45, style.glassDark);
      grad.addColorStop(1, '#1a2430');
      ctx.fillStyle = grad;
      ctx.fillRect(wx, wy, ww, wh);

      // Diagonal subtle specular sheen strip on glass
      ctx.fillStyle = 'rgba(220, 238, 255, 0.14)';
      ctx.beginPath();
      ctx.moveTo(wx + ww * 0.12, wy);
      ctx.lineTo(wx + ww * 0.34, wy);
      ctx.lineTo(wx + ww * 0.16, wy + wh);
      ctx.lineTo(wx + ww * 0.02, wy + wh);
      ctx.closePath();
      ctx.fill();

      // Interior Venetian blinds / curtains at varied heights for authentic depth
      const blindH = wh * (0.12 + rng() * 0.42);
      ctx.fillStyle = `rgba(${210 + Math.floor(rng() * 35)}, ${206 + Math.floor(rng() * 32)}, ${196 + Math.floor(rng() * 32)}, ${0.22 + rng() * 0.22})`;
      ctx.fillRect(wx + 2, wy + 2, ww - 4, blindH);

      // Subtle dark recessed outer shadow lip (top & left)
      ctx.fillStyle = 'rgba(10, 14, 18, 0.45)';
      ctx.fillRect(wx, wy, ww, 4);
      ctx.fillRect(wx, wy, 3, wh);

      // Reflective glass roughness
      rCtx.fillStyle = '#1e1e1e';
      rCtx.fillRect(wx, wy, ww, wh);

      // Recessed bump
      bCtx.fillStyle = '#2e2e2e';
      bCtx.fillRect(wx, wy, ww, wh);

      // Double-line aluminum mullions & horizontal transom bar
      ctx.strokeStyle = style.curtain ? '#aeb8c2' : style.trimColor;
      ctx.lineWidth = style.curtain ? 2.6 : 2.0;
      ctx.strokeRect(wx, wy, ww, wh);
      if (ww > 40) {
        ctx.beginPath();
        ctx.moveTo(wx + ww * 0.5, wy);
        ctx.lineTo(wx + ww * 0.5, wy + wh);
        ctx.stroke();
      }
      if (ww > 80) {
        ctx.beginPath();
        ctx.moveTo(wx + ww * 0.25, wy);
        ctx.lineTo(wx + ww * 0.25, wy + wh);
        ctx.moveTo(wx + ww * 0.75, wy);
        ctx.lineTo(wx + ww * 0.75, wy + wh);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(wx, wy + wh * 0.34);
      ctx.lineTo(wx + ww, wy + wh * 0.34);
      ctx.stroke();

      // Dorm balconies rail & shadow
      if (style.balcony) {
        ctx.fillStyle = '#d6cfc4';
        ctx.fillRect(wx - 4, wy + wh * 0.68, ww + 8, wh * 0.32);
        ctx.fillStyle = 'rgba(30, 26, 22, 0.25)';
        ctx.fillRect(wx - 4, wy + wh * 0.68, ww + 8, 4);
        bCtx.fillStyle = '#e5e5e5';
        bCtx.fillRect(wx - 4, wy + wh * 0.68, ww + 8, wh * 0.32);
      }

      // Night interior window illumination with realistic ceiling light band & curtain shade
      if (rng() < style.litChance) {
        const bright = 0.42 + rng() * 0.58;
        const isWarm = rng() < style.warmRatio;
        const col = isWarm
          ? `rgba(${Math.round(255 * bright)}, ${Math.round((200 + rng() * 26) * bright)}, ${Math.round((122 + rng() * 24) * bright)}, 1)`
          : `rgba(${Math.round(192 * bright)}, ${Math.round(222 * bright)}, ${Math.round(255 * bright)}, 1)`;
        eCtx.fillStyle = col;
        eCtx.fillRect(wx + 3, wy + 3, Math.max(4, ww - 6), Math.max(4, wh - 6));
        // Dim interior blind silhouette across lit window
        eCtx.fillStyle = 'rgba(0,0,0,0.32)';
        eCtx.fillRect(wx + 3, wy + 3, Math.max(4, ww - 6), blindH * 0.65);
      }
    }
  }

  return {
    map: toTex(cMap, true, 1, 1, maxAniso),
    roughnessMap: toTex(cRough, false, 1, 1, maxAniso),
    bumpMap: toTex(cBump, false, 1, 1, maxAniso),
    emissiveMap: toTex(cEmis, true, 1, 1, maxAniso),
  };
}

function buildRoofSet(maxAniso: number) {
  const S = 256;
  const rng = seededRand(9901);
  const [cMap, ctx] = makeCanvas(S, S);
  const [cRough, rCtx] = makeCanvas(S, S);
  const [cBump, bCtx] = makeCanvas(S, S);

  ctx.fillStyle = '#9ea4aa';
  ctx.fillRect(0, 0, S, S);
  rCtx.fillStyle = '#c8c8c8';
  rCtx.fillRect(0, 0, S, S);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, S, S);

  ctx.strokeStyle = 'rgba(60, 64, 70, 0.22)';
  ctx.lineWidth = 2;
  for (let i = 0; i <= S; i += 64) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, S);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(S, i);
    ctx.stroke();
    bCtx.strokeStyle = '#606060';
    bCtx.beginPath();
    bCtx.moveTo(i, 0);
    bCtx.lineTo(i, S);
    bCtx.stroke();
  }

  for (let i = 0; i < 2200; i++) {
    const x = rng() * S;
    const y = rng() * S;
    const a = rng() * 0.08;
    ctx.fillStyle = rng() > 0.5 ? `rgba(255,255,255,${a})` : `rgba(40,42,46,${a})`;
    ctx.fillRect(x, y, 2 + rng() * 5, 2 + rng() * 5);
  }

  return {
    map: toTex(cMap, true, 0.25, 0.25, maxAniso),
    roughnessMap: toTex(cRough, false, 0.25, 0.25, maxAniso),
    bumpMap: toTex(cBump, false, 0.25, 0.25, maxAniso),
  };
}

function buildRoadTexture(arterial: boolean, maxAniso: number): THREE.CanvasTexture {
  const W = 512;
  const H = 512;
  const rng = seededRand(arterial ? 421 : 422);
  const [c, ctx] = makeCanvas(W, H);

  ctx.fillStyle = arterial ? '#3c4047' : '#4a4e54';
  ctx.fillRect(0, 0, W, H);

  // Subtle darker tire-wear tracks along each lane
  ctx.fillStyle = 'rgba(20, 22, 26, 0.22)';
  if (arterial) {
    ctx.fillRect(0, H * 0.14, W, H * 0.09);
    ctx.fillRect(0, H * 0.34, W, H * 0.09);
    ctx.fillRect(0, H * 0.58, W, H * 0.09);
    ctx.fillRect(0, H * 0.78, W, H * 0.09);
  } else {
    ctx.fillRect(0, H * 0.22, W, H * 0.12);
    ctx.fillRect(0, H * 0.66, W, H * 0.12);
  }

  for (let i = 0; i < 12000; i++) {
    const x = rng() * W;
    const y = rng() * H;
    const lum = 46 + Math.floor(rng() * 48);
    ctx.fillStyle = `rgb(${lum},${lum + 2},${lum + 5})`;
    ctx.fillRect(x, y, 2.2, 2.2);
  }

  // Side curbstone edges & subtle joints
  ctx.fillStyle = 'rgba(222, 218, 210, 0.6)';
  ctx.fillRect(0, 14, W, 10);
  ctx.fillRect(0, H - 24, W, 10);
  ctx.fillStyle = 'rgba(85, 82, 78, 0.45)';
  for (let x = 0; x < W; x += 48) {
    ctx.fillRect(x, 14, 2, 10);
    ctx.fillRect(x, H - 24, 2, 10);
  }

  if (arterial) {
    ctx.fillStyle = '#e5b84b';
    ctx.fillRect(0, H * 0.5 - 10, W, 6);
    ctx.fillRect(0, H * 0.5 + 4, W, 6);
    ctx.fillStyle = 'rgba(240, 243, 246, 0.88)';
    for (let x = 18; x < W; x += 128) {
      ctx.fillRect(x, H * 0.27, 64, 6);
      ctx.fillRect(x, H * 0.73, 64, 6);
    }
  } else {
    ctx.fillStyle = 'rgba(236, 238, 242, 0.74)';
    for (let x = 24; x < W; x += 144) {
      ctx.fillRect(x, H * 0.5 - 3, 64, 6);
    }
  }

  return toTex(c, true, 1, 1, maxAniso);
}

function buildGeologyTextures(maxAniso: number) {
  const W = 1024;
  const H = 256;
  const rng = seededRand(881);
  const [cMap, ctx] = makeCanvas(W, H);
  const [cBump, bCtx] = makeCanvas(W, H);

  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0.0, '#6e6a60');
  grad.addColorStop(0.06, '#5c4b3a');
  grad.addColorStop(0.16, '#8b6d4a');
  grad.addColorStop(0.32, '#a38156');
  grad.addColorStop(0.48, '#7c654b');
  grad.addColorStop(0.68, '#5f5952');
  grad.addColorStop(0.84, '#474542');
  grad.addColorStop(1.0, '#303133');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, W, H);

  for (let i = 0; i < 24; i++) {
    const baseY = 14 + (i / 24) * (H - 22);
    const amp = 2 + rng() * 5;
    const freq = 0.008 + rng() * 0.015;
    const phase = rng() * Math.PI * 2;
    ctx.strokeStyle =
      i < 8
        ? `rgba(190, 152, 102, ${0.14 + rng() * 0.16})`
        : i < 16
        ? `rgba(88, 72, 58, ${0.18 + rng() * 0.2})`
        : `rgba(38, 40, 44, ${0.24 + rng() * 0.22})`;
    ctx.lineWidth = 2 + rng() * 5;
    ctx.beginPath();
    for (let x = 0; x <= W; x += 12) {
      const y = baseY + Math.sin(x * freq + phase) * amp;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    bCtx.strokeStyle = rng() > 0.5 ? '#a8a8a8' : '#585858';
    bCtx.lineWidth = 2 + rng() * 3;
    bCtx.beginPath();
    for (let x = 0; x <= W; x += 12) {
      const y = baseY + Math.sin(x * freq + phase) * amp;
      if (x === 0) bCtx.moveTo(x, y);
      else bCtx.lineTo(x, y);
    }
    bCtx.stroke();
  }

  for (let i = 0; i < 1400; i++) {
    const x = rng() * W;
    const y = 38 + rng() * (H - 42);
    const r = 1 + rng() * (y > 140 ? 4.2 : 2.3);
    const shade = 52 + Math.floor(rng() * 88);
    ctx.fillStyle = `rgba(${shade}, ${shade - 4}, ${shade - 8}, 0.55)`;
    ctx.beginPath();
    ctx.ellipse(x, y, r * 1.4, r, rng() * 0.6, 0, Math.PI * 2);
    ctx.fill();

    bCtx.fillStyle = `rgba(215, 215, 215, 0.5)`;
    bCtx.beginPath();
    bCtx.ellipse(x, y, r * 1.3, r * 0.9, rng() * 0.6, 0, Math.PI * 2);
    bCtx.fill();
  }

  return {
    map: toTex(cMap, true, 1, 1, maxAniso),
    bumpMap: toTex(cBump, false, 1, 1, maxAniso),
  };
}

function buildTrackTexture(maxAniso: number): THREE.CanvasTexture {
  const W = 512;
  const H = 1024;
  const [c, ctx] = makeCanvas(W, H);

  ctx.fillStyle = '#538a49';
  ctx.fillRect(0, 0, W, H);

  const rx = 220;
  const cx = W / 2;
  const straightTop = 260;
  const straightBot = H - 260;

  const drawOval = (pad: number) => {
    const r = Math.max(10, rx - pad);
    ctx.beginPath();
    ctx.arc(cx, straightTop, r, Math.PI, 0, false);
    ctx.lineTo(cx + r, straightBot);
    ctx.arc(cx, straightBot, r, 0, Math.PI, false);
    ctx.closePath();
  };

  drawOval(0);
  ctx.fillStyle = '#b44835';
  ctx.fill();

  ctx.strokeStyle = 'rgba(246, 244, 238, 0.85)';
  ctx.lineWidth = 2.6;
  for (let i = 0; i <= 6; i++) {
    drawOval(i * 12);
    ctx.stroke();
  }

  const fL = cx - 122;
  const fR = cx + 122;
  const fT = straightTop - 42;
  const fB = straightBot + 42;
  ctx.fillStyle = '#4c8e45';
  ctx.fillRect(fL, fT, fR - fL, fB - fT);

  const stripeCount = 12;
  const sh = (fB - fT) / stripeCount;
  for (let i = 0; i < stripeCount; i += 2) {
    ctx.fillStyle = 'rgba(116, 178, 86, 0.34)';
    ctx.fillRect(fL, fT + i * sh, fR - fL, sh);
  }

  ctx.strokeStyle = 'rgba(250, 250, 245, 0.92)';
  ctx.lineWidth = 4;
  ctx.strokeRect(fL + 10, fT + 12, fR - fL - 20, fB - fT - 24);
  ctx.beginPath();
  ctx.moveTo(fL + 10, H / 2);
  ctx.lineTo(fR - 10, H / 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, H / 2, 42, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeRect(cx - 64, fT + 12, 128, 66);
  ctx.strokeRect(cx - 64, fB - 78, 128, 66);
  ctx.strokeRect(cx - 32, fT + 12, 64, 24);
  ctx.strokeRect(cx - 32, fB - 36, 64, 24);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

function buildBasketballCourtTexture(maxAniso: number): THREE.CanvasTexture {
  const W = 256;
  const H = 384;
  const [c, ctx] = makeCanvas(W, H);

  ctx.fillStyle = '#3f6e5c';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#ae5642';
  ctx.fillRect(16, 18, W - 32, H - 36);

  ctx.strokeStyle = 'rgba(248, 246, 240, 0.92)';
  ctx.lineWidth = 4;
  ctx.strokeRect(18, 20, W - 36, H - 40);
  ctx.beginPath();
  ctx.moveTo(18, H / 2);
  ctx.lineTo(W - 18, H / 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(W / 2, H / 2, 34, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeRect(W / 2 - 36, 20, 72, 82);
  ctx.strokeRect(W / 2 - 36, H - 102, 72, 82);
  ctx.beginPath();
  ctx.arc(W / 2, 38, 88, 0.14 * Math.PI, 0.86 * Math.PI);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(W / 2, H - 38, 88, 1.14 * Math.PI, 1.86 * Math.PI);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

export function createTextureBundle(renderer: THREE.WebGLRenderer): TextureBundle {
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return {
    facades: {
      // 阶平楼: solemn dignified limestone-grey stone with vertical pilasters
      jieping: buildFacadeSet(
        {
          seed: 101,
          wallColor: '#c0beb8',
          trimColor: '#9a9891',
          glassDark: '#2f3d4d',
          glassLight: '#586e82',
          cols: 8,
          rows: 6,
          padX: 0.14,
          padY: 0.22,
          pilaster: true,
          litChance: 0.42,
          warmRatio: 0.68,
        },
        maxAniso
      ),
      // 图书馆: cool light steel-blue & silver-grey panel curtain wall
      library: buildFacadeSet(
        {
          seed: 202,
          wallColor: '#8ba3b8',
          trimColor: '#cad4de',
          glassDark: '#28455d',
          glassLight: '#6088a8',
          cols: 9,
          rows: 5,
          padX: 0.05,
          padY: 0.15,
          curtain: true,
          litChance: 0.7,
          warmRatio: 0.48,
        },
        maxAniso
      ),
      // 第一教学楼 (12F): clean modern warm-white precast panels + ribbon windows
      teaching: buildFacadeSet(
        {
          seed: 303,
          wallColor: '#e1e3e6',
          trimColor: '#cbd0d6',
          glassDark: '#2f455a',
          glassLight: '#65819b',
          cols: 8,
          rows: 8,
          padX: 0.04,
          padY: 0.24,
          ribbonWindow: true,
          litChance: 0.54,
          warmRatio: 0.56,
        },
        maxAniso
      ),
      // 第二教学楼 & 学术报告厅: coordinated modern off-white / light cool-grey
      teaching2: buildFacadeSet(
        {
          seed: 353,
          wallColor: '#d2d6dc',
          trimColor: '#b8bec6',
          glassDark: '#33485c',
          glassLight: '#68839c',
          cols: 8,
          rows: 7,
          padX: 0.08,
          padY: 0.22,
          ribbonWindow: true,
          litChance: 0.5,
          warmRatio: 0.6,
        },
        maxAniso
      ),
      // 形态楼: classic medical lab beige-grey stone/tile
      morphology: buildFacadeSet(
        {
          seed: 388,
          wallColor: '#b6b0a4',
          trimColor: '#989185',
          glassDark: '#303b46',
          glassLight: '#5c6b7a',
          cols: 7,
          rows: 5,
          padX: 0.14,
          padY: 0.22,
          pilaster: true,
          litChance: 0.44,
          warmRatio: 0.62,
        },
        maxAniso
      ),
      // 食堂: warm cream stone with wide dining windows
      canteen: buildFacadeSet(
        {
          seed: 399,
          wallColor: '#d8ceb9',
          trimColor: '#bdb29d',
          glassDark: '#363b42',
          glassLight: '#6f7882',
          cols: 6,
          rows: 3,
          padX: 0.08,
          padY: 0.18,
          litChance: 0.72,
          warmRatio: 0.88,
        },
        maxAniso
      ),
      // 西区国际学院: warm brick-cream academic facade
      intl: buildFacadeSet(
        {
          seed: 412,
          wallColor: '#c8b59e',
          trimColor: '#a89680',
          glassDark: '#2f3842',
          glassLight: '#5a6672',
          cols: 7,
          rows: 5,
          padX: 0.15,
          padY: 0.22,
          brick: true,
          litChance: 0.46,
          warmRatio: 0.72,
        },
        maxAniso
      ),
      // 博字宿舍群: Beijing university warm tan/terracotta brick with student balconies
      dorm: buildFacadeSet(
        {
          seed: 404,
          wallColor: '#b4967e',
          trimColor: '#d2c2b2',
          glassDark: '#333a42',
          glassLight: '#5b6570',
          cols: 7,
          rows: 6,
          padX: 0.13,
          padY: 0.22,
          balcony: true,
          brick: true,
          litChance: 0.5,
          warmRatio: 0.85,
        },
        maxAniso
      ),
      // 逸夫楼 / 首都医学科学创新中心: contemporary silver-white & deep-blue glass curtain wall
      research: buildFacadeSet(
        {
          seed: 505,
          wallColor: '#cbd3da',
          trimColor: '#98a5b2',
          glassDark: '#253f55',
          glassLight: '#567c9b',
          cols: 10,
          rows: 7,
          padX: 0.05,
          padY: 0.16,
          curtain: true,
          litChance: 0.64,
          warmRatio: 0.42,
        },
        maxAniso
      ),
      // 北京佑安医院: authentic terracotta-red brick with cream trim bands
      youan: buildFacadeSet(
        {
          seed: 606,
          wallColor: '#a85c48',
          trimColor: '#d6c1b2',
          glassDark: '#2c343d',
          glassLight: '#55616d',
          cols: 8,
          rows: 5,
          padX: 0.14,
          padY: 0.22,
          brick: true,
          litChance: 0.66,
          warmRatio: 0.55,
        },
        maxAniso
      ),
      // 周边社区 / 亚林溪苑: muted realistic Beijing residential apartments
      context: buildFacadeSet(
        {
          seed: 707,
          wallColor: '#c3bdb0',
          trimColor: '#a59e92',
          glassDark: '#394048',
          glassLight: '#5d6770',
          cols: 6,
          rows: 6,
          padX: 0.16,
          padY: 0.22,
          balcony: true,
          litChance: 0.34,
          warmRatio: 0.8,
        },
        maxAniso
      ),
    },
    roof: buildRoofSet(maxAniso),
    roadArterial: buildRoadTexture(true, maxAniso),
    roadSecondary: buildRoadTexture(false, maxAniso),
    geology: buildGeologyTextures(maxAniso),
    track: buildTrackTexture(maxAniso),
    basketballCourt: buildBasketballCourtTexture(maxAniso),
  };
}
