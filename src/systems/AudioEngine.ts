import type { WeatherType } from '../types/world';

/**
 * Zero-dependency Web Audio procedural ambient weather soundscape.
 * Default muted until the user enables audio.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private rainGain: GainNode | null = null;
  private windGain: GainNode | null = null;
  private cityGain: GainNode | null = null;
  private enabled = false;
  private currentWeather: WeatherType = 'clear';

  private ensureInit(): void {
    if (this.ctx) return;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new AudioCtx();

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = 0.0;
    this.masterGain.connect(this.ctx.destination);

    // Build looping pink-ish noise buffer
    const bufLen = this.ctx.sampleRate * 3;
    const buffer = this.ctx.createBuffer(1, bufLen, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < bufLen; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.04 * white) / 1.04;
      data[i] = last * 2.4;
    }

    // Rain layer (bandpass hiss)
    const rainSrc = this.ctx.createBufferSource();
    rainSrc.buffer = buffer;
    rainSrc.loop = true;
    const rainFilter = this.ctx.createBiquadFilter();
    rainFilter.type = 'bandpass';
    rainFilter.frequency.value = 1600;
    rainFilter.Q.value = 0.5;
    this.rainGain = this.ctx.createGain();
    this.rainGain.gain.value = 0;
    rainSrc.connect(rainFilter).connect(this.rainGain).connect(this.masterGain);
    rainSrc.start();

    // Wind layer (soft low-mid sweep)
    const windSrc = this.ctx.createBufferSource();
    windSrc.buffer = buffer;
    windSrc.loop = true;
    const windFilter = this.ctx.createBiquadFilter();
    windFilter.type = 'lowpass';
    windFilter.frequency.value = 340;
    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0;
    windSrc.connect(windFilter).connect(this.windGain).connect(this.masterGain);
    windSrc.start();

    // Distant Beijing city hum
    const citySrc = this.ctx.createBufferSource();
    citySrc.buffer = buffer;
    citySrc.loop = true;
    const cityFilter = this.ctx.createBiquadFilter();
    cityFilter.type = 'lowpass';
    cityFilter.frequency.value = 180;
    this.cityGain = this.ctx.createGain();
    this.cityGain.gain.value = 0;
    citySrc.connect(cityFilter).connect(this.cityGain).connect(this.masterGain);
    citySrc.start();
  }

  public setEnabled(on: boolean): void {
    this.enabled = on;
    if (on) {
      this.ensureInit();
      this.ctx?.resume();
      this.applyWeather(this.currentWeather);
    }
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(on ? 0.55 : 0.0, this.ctx.currentTime, 0.25);
    }
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public applyWeather(w: WeatherType): void {
    this.currentWeather = w;
    if (!this.ctx || !this.rainGain || !this.windGain || !this.cityGain) return;
    const t = this.ctx.currentTime;
    if (w === 'lightRain') {
      this.rainGain.gain.setTargetAtTime(0.32, t, 0.6);
      this.windGain.gain.setTargetAtTime(0.14, t, 0.6);
      this.cityGain.gain.setTargetAtTime(0.12, t, 0.6);
    } else if (w === 'heavyRain') {
      this.rainGain.gain.setTargetAtTime(0.75, t, 0.6);
      this.windGain.gain.setTargetAtTime(0.34, t, 0.6);
      this.cityGain.gain.setTargetAtTime(0.1, t, 0.6);
    } else if (w === 'snow') {
      this.rainGain.gain.setTargetAtTime(0.0, t, 0.6);
      this.windGain.gain.setTargetAtTime(0.45, t, 0.6);
      this.cityGain.gain.setTargetAtTime(0.08, t, 0.6);
    } else if (w === 'fog') {
      this.rainGain.gain.setTargetAtTime(0.0, t, 0.6);
      this.windGain.gain.setTargetAtTime(0.18, t, 0.6);
      this.cityGain.gain.setTargetAtTime(0.14, t, 0.6);
    } else {
      this.rainGain.gain.setTargetAtTime(0.0, t, 0.6);
      this.windGain.gain.setTargetAtTime(0.08, t, 0.6);
      this.cityGain.gain.setTargetAtTime(0.22, t, 0.6);
    }
  }

  public playThunder(): void {
    if (!this.enabled || !this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(68, t);
    osc.frequency.exponentialRampToValueAtTime(28, t + 1.8);
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 110;
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.35, t + 0.09);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 2.1);
    osc.connect(filter).connect(gain).connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 2.2);
  }
}
