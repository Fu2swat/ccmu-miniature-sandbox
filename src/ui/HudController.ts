import * as THREE from 'three';
import type { LandmarkData, WeatherType } from '../types/world';
import { CAMERA_BOOKMARKS, type CameraRig } from '../systems/CameraRig';
import type { TimeWeatherSystem } from '../systems/TimeWeatherSystem';
import type { PostProcessingController } from '../systems/PostProcessing';
import type { AudioEngine } from '../systems/AudioEngine';

const WEATHER_OPTIONS: Array<{ id: WeatherType; icon: string; label: string }> = [
  { id: 'clear', icon: '☀️', label: '晴天' },
  { id: 'fog', icon: '🌫️', label: '雾天' },
  { id: 'lightRain', icon: '🌦️', label: '小雨' },
  { id: 'heavyRain', icon: '⛈️', label: '大雨' },
  { id: 'snow', icon: '❄️', label: '下雪' },
];

const SPEEDS = [0, 1, 30, 180];
const SPEED_LABELS = ['暂停', '1×', '30×', '180×'];

export function formatHour(hour: number): string {
  const h = Math.floor(((hour % 24) + 24) % 24);
  const m = Math.floor((((hour % 1) + 1) % 1) * 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export class HudController {
  private hudRoot: HTMLElement;
  private landmarksLayer: HTMLElement;
  private unhideBtn: HTMLButtonElement;
  private clockEl!: HTMLElement;
  private metaWeatherEl!: HTMLElement;
  private timeSlider!: HTMLInputElement;
  private speedBtn!: HTMLButtonElement;
  private weatherBtns: Map<WeatherType, HTMLButtonElement> = new Map();
  private bookmarkBtns: Map<string, HTMLButtonElement> = new Map();
  private pinEls: Array<{ data: LandmarkData; el: HTMLElement }> = [];
  private cardEl: HTMLElement | null = null;
  private uiHidden = false;
  private landmarksVisible = false;
  private speedIdx = 0;

  private cameraRig: CameraRig;
  private timeWeather: TimeWeatherSystem;
  private post: PostProcessingController;
  private audio: AudioEngine;
  private onScreenshot: () => void;
  private tmpVec = new THREE.Vector3();

  constructor(opts: {
    hudRoot: HTMLElement;
    landmarksLayer: HTMLElement;
    landmarks: LandmarkData[];
    cameraRig: CameraRig;
    timeWeather: TimeWeatherSystem;
    post: PostProcessingController;
    audio: AudioEngine;
    onScreenshot: () => void;
  }) {
    this.hudRoot = opts.hudRoot;
    this.landmarksLayer = opts.landmarksLayer;
    this.cameraRig = opts.cameraRig;
    this.timeWeather = opts.timeWeather;
    this.post = opts.post;
    this.audio = opts.audio;
    this.onScreenshot = opts.onScreenshot;

    this.unhideBtn = document.createElement('button');
    this.unhideBtn.id = 'unhide-pill';
    this.unhideBtn.className = 'glass-panel';
    this.unhideBtn.textContent = '显示界面 (H)';
    this.unhideBtn.addEventListener('click', () => this.toggleHidden());
    document.body.appendChild(this.unhideBtn);

    this.buildUI();
    this.buildLandmarkPins(opts.landmarks);

    window.addEventListener('keydown', (e) => {
      if (e.key === 'h' || e.key === 'H') {
        this.toggleHidden();
      }
    });
  }

  private buildUI(): void {
    // --- Top-Left Title Badge ---
    const title = document.createElement('div');
    title.className = 'hud-title glass-panel';
    title.innerHTML = `
      <div class="hud-title-row">
        <h1>首都医科大学 · 右安门微缩沙盒</h1>
        <span class="hud-badge">3D 移轴</span>
      </div>
      <div class="hud-meta">
        <span>实时等距视角</span>
        <span>·</span>
        <span id="meta-weather">☀️ 晴天</span>
      </div>
    `;
    this.hudRoot.appendChild(title);
    this.metaWeatherEl = title.querySelector('#meta-weather')!;

    // --- Top-Right Toolbar ---
    const topRight = document.createElement('div');
    topRight.className = 'hud-top-right';

    const row = document.createElement('div');
    row.className = 'toolbar-row glass-panel';

    CAMERA_BOOKMARKS.forEach((bm, idx) => {
      const btn = document.createElement('button');
      btn.className = 'hud-btn' + (idx === 0 ? ' active' : '');
      btn.textContent = bm.label;
      btn.dataset.bookmark = bm.id;
      btn.addEventListener('click', () => {
        this.bookmarkBtns.forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.cameraRig.goToBookmark(bm.id);
      });
      this.bookmarkBtns.set(bm.id, btn);
      row.appendChild(btn);
    });

    const div1 = document.createElement('div');
    div1.className = 'divider';
    row.appendChild(div1);

    // Tilt-Shift Popover Toggle
    const tiltBtn = document.createElement('button');
    tiltBtn.className = 'hud-btn';
    tiltBtn.textContent = '移轴';
    const popover = document.createElement('div');
    popover.className = 'popover glass-panel';
    popover.style.display = 'none';
    popover.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <span style="font-size:12px;font-weight:600;">移轴散景参数</span>
        <button id="ts-toggle" class="hud-btn active" style="padding:3px 8px;font-size:11px;">已开启</button>
      </div>
      <div class="popover-row">
        <div class="popover-label"><span>虚化强度</span><span id="ts-blur-val">1.0</span></div>
        <input id="ts-blur" type="range" min="0" max="2.2" step="0.05" value="1.0" />
      </div>
      <div class="popover-row">
        <div class="popover-label"><span>焦点位置</span><span id="ts-focus-val">50%</span></div>
        <input id="ts-focus" type="range" min="0.15" max="0.85" step="0.01" value="0.5" />
      </div>
      <div class="popover-row">
        <div class="popover-label"><span>清晰带宽</span><span id="ts-band-val">24%</span></div>
        <input id="ts-band" type="range" min="0.08" max="0.55" step="0.01" value="0.24" />
      </div>
    `;
    tiltBtn.addEventListener('click', () => {
      const open = popover.style.display === 'none';
      popover.style.display = open ? 'flex' : 'none';
      tiltBtn.classList.toggle('active', open);
    });
    row.appendChild(tiltBtn);

    // Landmarks Toggle (default OFF)
    const lmBtn = document.createElement('button');
    lmBtn.className = 'hud-btn';
    lmBtn.id = 'btn-landmarks';
    lmBtn.textContent = '地标';
    lmBtn.addEventListener('click', () => {
      this.landmarksVisible = !this.landmarksVisible;
      lmBtn.classList.toggle('active', this.landmarksVisible);
      this.landmarksLayer.classList.toggle('hidden', !this.landmarksVisible || this.uiHidden);
      if (!this.landmarksVisible) this.closeCard();
    });
    row.appendChild(lmBtn);

    // Audio Toggle (default MUTED)
    const audioBtn = document.createElement('button');
    audioBtn.className = 'hud-btn';
    audioBtn.textContent = '🔇 音效';
    audioBtn.addEventListener('click', () => {
      const next = !this.audio.isEnabled();
      this.audio.setEnabled(next);
      audioBtn.classList.toggle('active', next);
      audioBtn.textContent = next ? '🔊 音效' : '🔇 音效';
    });
    row.appendChild(audioBtn);

    // 1-Click HD Screenshot
    const shotBtn = document.createElement('button');
    shotBtn.className = 'hud-btn';
    shotBtn.textContent = '📷 截图';
    shotBtn.addEventListener('click', () => this.onScreenshot());
    row.appendChild(shotBtn);

    // Hide UI
    const hideBtn = document.createElement('button');
    hideBtn.className = 'hud-btn';
    hideBtn.textContent = '隐藏';
    hideBtn.title = '快捷键 H';
    hideBtn.addEventListener('click', () => this.toggleHidden());
    row.appendChild(hideBtn);

    topRight.appendChild(row);
    topRight.appendChild(popover);
    this.hudRoot.appendChild(topRight);

    // Wire tilt-shift controls
    const tsToggle = popover.querySelector('#ts-toggle') as HTMLButtonElement;
    let tsOn = true;
    tsToggle.addEventListener('click', () => {
      tsOn = !tsOn;
      tsToggle.classList.toggle('active', tsOn);
      tsToggle.textContent = tsOn ? '已开启' : '已关闭';
      this.post.setTiltShift({ enabled: tsOn });
    });
    const tsBlur = popover.querySelector('#ts-blur') as HTMLInputElement;
    const tsBlurVal = popover.querySelector('#ts-blur-val')!;
    tsBlur.addEventListener('input', () => {
      const v = parseFloat(tsBlur.value);
      tsBlurVal.textContent = v.toFixed(1);
      this.post.setTiltShift({ blurAmount: v });
    });
    const tsFocus = popover.querySelector('#ts-focus') as HTMLInputElement;
    const tsFocusVal = popover.querySelector('#ts-focus-val')!;
    tsFocus.addEventListener('input', () => {
      const v = parseFloat(tsFocus.value);
      tsFocusVal.textContent = `${Math.round(v * 100)}%`;
      this.post.setTiltShift({ focusY: v });
    });
    const tsBand = popover.querySelector('#ts-band') as HTMLInputElement;
    const tsBandVal = popover.querySelector('#ts-band-val')!;
    tsBand.addEventListener('input', () => {
      const v = parseFloat(tsBand.value);
      tsBandVal.textContent = `${Math.round(v * 100)}%`;
      this.post.setTiltShift({ focusBand: v });
    });

    // --- Bottom Floating Control Dock ---
    const bottom = document.createElement('div');
    bottom.className = 'hud-bottom glass-panel';

    const timeCtrl = document.createElement('div');
    timeCtrl.className = 'time-controls';

    this.clockEl = document.createElement('div');
    this.clockEl.className = 'clock-display';
    this.clockEl.textContent = formatHour(this.timeWeather.getHour());
    timeCtrl.appendChild(this.clockEl);

    const sliderWrap = document.createElement('div');
    sliderWrap.className = 'time-slider-wrap';
    this.timeSlider = document.createElement('input');
    this.timeSlider.type = 'range';
    this.timeSlider.min = '0';
    this.timeSlider.max = '23.98';
    this.timeSlider.step = '0.02';
    this.timeSlider.value = String(this.timeWeather.getHour());
    this.timeSlider.id = 'time-slider';
    this.timeSlider.addEventListener('input', () => {
      this.timeWeather.setHour(parseFloat(this.timeSlider.value));
      this.clockEl.textContent = formatHour(this.timeWeather.getHour());
    });
    const ticks = document.createElement('div');
    ticks.className = 'time-ticks';
    ticks.innerHTML = '<span>00</span><span>06</span><span>12</span><span>18</span><span>24</span>';
    sliderWrap.appendChild(this.timeSlider);
    sliderWrap.appendChild(ticks);
    timeCtrl.appendChild(sliderWrap);

    this.speedBtn = document.createElement('button');
    this.speedBtn.className = 'hud-btn';
    this.speedBtn.textContent = SPEED_LABELS[this.speedIdx];
    this.speedBtn.addEventListener('click', () => {
      this.speedIdx = (this.speedIdx + 1) % SPEEDS.length;
      const spd = SPEEDS[this.speedIdx];
      this.timeWeather.setPlaybackSpeed(spd);
      this.speedBtn.textContent = SPEED_LABELS[this.speedIdx];
      this.speedBtn.classList.toggle('active', spd > 0);
    });
    timeCtrl.appendChild(this.speedBtn);

    const bjBtn = document.createElement('button');
    bjBtn.className = 'hud-btn';
    bjBtn.textContent = '北京时间';
    bjBtn.addEventListener('click', () => {
      const h = this.timeWeather.syncBeijingTime();
      this.timeSlider.value = String(h);
      this.clockEl.textContent = formatHour(h);
    });
    timeCtrl.appendChild(bjBtn);

    bottom.appendChild(timeCtrl);

    const div2 = document.createElement('div');
    div2.className = 'divider';
    bottom.appendChild(div2);

    const wPills = document.createElement('div');
    wPills.className = 'weather-pills';
    WEATHER_OPTIONS.forEach((opt) => {
      const btn = document.createElement('button');
      btn.className = 'hud-btn' + (opt.id === this.timeWeather.getWeather() ? ' active' : '');
      btn.dataset.weather = opt.id;
      btn.textContent = `${opt.icon} ${opt.label}`;
      btn.addEventListener('click', () => this.selectWeather(opt.id));
      this.weatherBtns.set(opt.id, btn);
      wPills.appendChild(btn);
    });
    bottom.appendChild(wPills);

    this.hudRoot.appendChild(bottom);

    // Subtle control hint
    const hint = document.createElement('div');
    hint.className = 'hud-hint';
    hint.textContent = '左键旋转 · 右键平移 · 滚轮缩放 · H 隐藏界面';
    this.hudRoot.appendChild(hint);
  }

  public selectWeather(w: WeatherType): void {
    this.timeWeather.setWeather(w);
    this.audio.applyWeather(w);
    this.weatherBtns.forEach((btn, id) => btn.classList.toggle('active', id === w));
    const opt = WEATHER_OPTIONS.find((o) => o.id === w)!;
    this.metaWeatherEl.textContent = `${opt.icon} ${opt.label}`;
  }

  private buildLandmarkPins(landmarks: LandmarkData[]): void {
    landmarks.forEach((lm) => {
      const el = document.createElement('div');
      el.className = 'landmark-pin';
      const shortName = lm.id === 'yifu' ? '逸夫楼' : lm.id === 'innovation' ? '医学创新中心' : lm.id === 'monument' ? '校名石碑' : lm.name;
      el.innerHTML = `<div class="landmark-tag">${shortName}</div><div class="landmark-dot"></div>`;
      el.addEventListener('click', () => {
        this.cameraRig.focusLandmark(lm.camTarget, lm.zoom);
        this.showLandmarkCard(lm);
      });
      this.landmarksLayer.appendChild(el);
      this.pinEls.push({ data: lm, el });
    });
  }

  private showLandmarkCard(lm: LandmarkData): void {
    this.closeCard();
    const card = document.createElement('div');
    card.className = 'landmark-card glass-panel';
    card.innerHTML = `
      <div class="landmark-card-header">
        <div>
          <h3>${lm.name}</h3>
          <div class="en">${lm.en}</div>
        </div>
        <button class="close-btn" title="关闭">×</button>
      </div>
      <p>${lm.desc}</p>
    `;
    card.querySelector('.close-btn')!.addEventListener('click', () => this.closeCard());
    this.hudRoot.appendChild(card);
    this.cardEl = card;
  }

  private closeCard(): void {
    if (this.cardEl) {
      this.cardEl.remove();
      this.cardEl = null;
    }
  }

  public toggleHidden(): void {
    this.uiHidden = !this.uiHidden;
    this.hudRoot.classList.toggle('hidden', this.uiHidden);
    this.landmarksLayer.classList.toggle('hidden', this.uiHidden || !this.landmarksVisible);
    this.unhideBtn.style.display = this.uiHidden ? 'block' : 'none';
  }

  public update(camera: THREE.Camera, width: number, height: number): void {
    const h = this.timeWeather.getHour();
    this.clockEl.textContent = formatHour(h);
    if (this.timeWeather.getPlaybackSpeed() > 0) {
      this.timeSlider.value = String(h);
    }

    if (!this.landmarksVisible || this.uiHidden) return;
    const placed: Array<{ x: number; y: number; w: number; h: number }> = [];
    for (const { data, el } of this.pinEls) {
      this.tmpVec.set(data.pos[0], data.pos[1], data.pos[2]);
      this.tmpVec.project(camera);
      const inView =
        this.tmpVec.z >= -1 &&
        this.tmpVec.z <= 1 &&
        this.tmpVec.x >= -1.05 &&
        this.tmpVec.x <= 1.05 &&
        this.tmpVec.y >= -1.05 &&
        this.tmpVec.y <= 1.05;
      if (!inView) {
        el.style.display = 'none';
      } else {
        el.style.display = 'flex';
        let sx = (this.tmpVec.x * 0.5 + 0.5) * width;
        let sy = (-this.tmpVec.y * 0.5 + 0.5) * height;
        const origX = sx;
        const origY = sy;
        const w = el.offsetWidth || 72;
        const h = el.offsetHeight || 28;
        // Gentle local collision stagger (±22px) so pins stay tightly anchored to their own building
        for (let iter = 0; iter < 3; iter++) {
          let hit = false;
          for (const p of placed) {
            if (Math.abs(sx - p.x) < (w + p.w) * 0.5 && Math.abs(sy - p.y) < (h + p.h) * 0.55) {
              sy = Math.max(origY - 22, sy - (h + 2));
              sx = origX + (iter % 2 === 0 ? 14 : -14);
              hit = true;
            }
          }
          if (!hit) break;
        }
        placed.push({ x: sx, y: sy, w, h });
        el.style.left = `${sx}px`;
        el.style.top = `${sy}px`;
      }
    }
  }
}
