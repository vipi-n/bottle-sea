import { clamp, lerp, smoothstep } from '../utils/noise';
import { FILM_DURATION, FrameState } from './CameraDirector';

/**
 * 100% Procedural Web Audio Soundscape for Bottle Sea.
 *
 * Works BOTH:
 *  - Live in the browser (reacting in real time to drone velocity, wave height, reveal glass barrier, free-fly)
 *  - Offline via OfflineAudioContext (renders exact synced 48kHz stereo WAV for the recorded 50s MP4 film!)
 *
 * Layers:
 *  1. Drone air rush / wind (stereo modulated bandpass pink noise)
 *  2. Ocean swell & breaking cliff surf (rhythmic low-passed ocean surge + foam wash)
 *  3. Natural coastal seabird gull cries (FM harmonic nasal formant calls!)
 *  4. Acoustic Glass-Wall Barrier Muffle (smooth low-pass drop as camera exits bottle at t=39.5..43.2s)
 *  5. Quiet morning room tone + gentle mechanical mantel clock tick-tock (1 Hz alternating wood escapement!)
 */
export class AudioSystem {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private seaBus: GainNode | null = null;
  private seaMuffleFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private surfGain: GainNode | null = null;
  private foamGain: GainNode | null = null;
  private roomGain: GainNode | null = null;

  private isMuted = false;
  private isStarted = false;
  private lastClockSecond = -1;
  private lastGullTime = -10;

  private static createNoiseBuffer(ctx: BaseAudioContext, seconds: number, pink: boolean): AudioBuffer {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      let seed = ch === 0 ? 1234567 : 8912345;
      const rand = () => {
        seed = (seed * 16807) % 2147483647;
        return (seed / 2147483647) * 2 - 1;
      };
      for (let i = 0; i < len; i++) {
        const white = rand();
        if (!pink) {
          data[i] = white * 0.5;
        } else {
          b0 = 0.99886 * b0 + white * 0.0555179;
          b1 = 0.99332 * b1 + white * 0.0750759;
          b2 = 0.96900 * b2 + white * 0.1538520;
          b3 = 0.86650 * b3 + white * 0.3104856;
          b4 = 0.55000 * b4 + white * 0.5329522;
          b5 = -0.7616 * b5 - white * 0.0168980;
          data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.048;
          b6 = white * 0.115926;
        }
      }
    }
    return buf;
  }

  private static triggerGullCry(ctx: BaseAudioContext, dest: AudioNode, startTime: number, pitchScale = 1.0, volume = 0.09): void {
    const osc = ctx.createOscillator();
    const mod = ctx.createOscillator();
    const modGain = ctx.createGain();
    const formant = ctx.createBiquadFilter();
    const env = ctx.createGain();

    osc.type = 'sawtooth';
    mod.type = 'sine';
    formant.type = 'bandpass';
    formant.Q.value = 5.5;

    const baseF = 1120 * pitchScale;
    osc.frequency.setValueAtTime(baseF * 0.86, startTime);
    osc.frequency.exponentialRampToValueAtTime(baseF * 1.24, startTime + 0.14);
    osc.frequency.exponentialRampToValueAtTime(baseF * 0.78, startTime + 0.56);

    mod.frequency.setValueAtTime(28, startTime);
    modGain.gain.setValueAtTime(42 * pitchScale, startTime);
    formant.frequency.setValueAtTime(1750 * pitchScale, startTime);

    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(volume, startTime + 0.06);
    env.gain.exponentialRampToValueAtTime(volume * 0.6, startTime + 0.28);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.62);

    mod.connect(modGain);
    modGain.connect(osc.frequency);
    osc.connect(formant);
    formant.connect(env);
    env.connect(dest);

    osc.start(startTime);
    mod.start(startTime);
    osc.stop(startTime + 0.66);
    mod.stop(startTime + 0.66);
  }

  private static triggerClockTick(ctx: BaseAudioContext, dest: AudioNode, startTime: number, isTock: boolean, volume = 0.14): void {
    // Crisp wooden mantel-clock mechanical escapement click (short filtered click + resonant wood body!)
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    const bp = ctx.createBiquadFilter();

    osc.type = 'triangle';
    const f = isTock ? 1480 : 1860;
    osc.frequency.setValueAtTime(f, startTime);
    osc.frequency.exponentialRampToValueAtTime(f * 0.35, startTime + 0.022);

    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(isTock ? 1650 : 2150, startTime);
    bp.Q.value = 3.2;

    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(volume, startTime + 0.002);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.036);

    osc.connect(bp);
    bp.connect(env);
    env.connect(dest);

    osc.start(startTime);
    osc.stop(startTime + 0.042);
  }

  public start(): void {
    if (this.isStarted) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.isStarted = true;

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.isMuted ? 0 : 0.82;
    this.masterGain.connect(this.ctx.destination);

    // Sea + Drone bus passing through Glass-Wall Muffle low-pass filter!
    this.seaMuffleFilter = this.ctx.createBiquadFilter();
    this.seaMuffleFilter.type = 'lowpass';
    this.seaMuffleFilter.frequency.value = 16000;
    this.seaMuffleFilter.Q.value = 0.7;

    this.seaBus = this.ctx.createGain();
    this.seaBus.gain.value = 1.0;
    this.seaBus.connect(this.seaMuffleFilter);
    this.seaMuffleFilter.connect(this.masterGain);

    const pinkBuf = AudioSystem.createNoiseBuffer(this.ctx, 8, true);
    const whiteBuf = AudioSystem.createNoiseBuffer(this.ctx, 6, false);

    // 1. Drone wind rush layer
    const windSrc = this.ctx.createBufferSource();
    windSrc.buffer = pinkBuf;
    windSrc.loop = true;
    this.windFilter = this.ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 340;
    this.windFilter.Q.value = 1.1;
    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0.16;
    windSrc.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.seaBus);
    windSrc.start();

    // 2. Deep ocean swell & cliff surf surge layer
    const surfSrc = this.ctx.createBufferSource();
    surfSrc.buffer = pinkBuf;
    surfSrc.loop = true;
    const surfFilter = this.ctx.createBiquadFilter();
    surfFilter.type = 'lowpass';
    surfFilter.frequency.value = 260;
    this.surfGain = this.ctx.createGain();
    this.surfGain.gain.value = 0.34;
    surfSrc.connect(surfFilter);
    surfFilter.connect(this.surfGain);
    this.surfGain.connect(this.seaBus);
    surfSrc.start();

    // 3. Crisp foamy shoreline wash & spray sizzle
    const foamSrc = this.ctx.createBufferSource();
    foamSrc.buffer = whiteBuf;
    foamSrc.loop = true;
    const foamFilter = this.ctx.createBiquadFilter();
    foamFilter.type = 'bandpass';
    foamFilter.frequency.value = 2100;
    foamFilter.Q.value = 0.65;
    this.foamGain = this.ctx.createGain();
    this.foamGain.gain.value = 0.05;
    foamSrc.connect(foamFilter);
    foamFilter.connect(this.foamGain);
    this.foamGain.connect(this.seaBus);
    foamSrc.start();

    // 4. Quiet warm morning room ambiance (audible cleanly after reveal!)
    const roomSrc = this.ctx.createBufferSource();
    roomSrc.buffer = pinkBuf;
    roomSrc.loop = true;
    const roomFilter = this.ctx.createBiquadFilter();
    roomFilter.type = 'lowpass';
    roomFilter.frequency.value = 210;
    this.roomGain = this.ctx.createGain();
    this.roomGain.gain.value = 0.0;
    roomSrc.connect(roomFilter);
    roomFilter.connect(this.roomGain);
    this.roomGain.connect(this.masterGain);
    roomSrc.start();
  }

  public setMuted(muted: boolean): void {
    this.isMuted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.82, this.ctx.currentTime, 0.08);
    }
  }

  public getMuted(): boolean {
    return this.isMuted;
  }

  public update(state: FrameState, liveTime: number): void {
    if (!this.ctx || !this.isStarted || !this.seaBus || !this.seaMuffleFilter || !this.windGain || !this.windFilter || !this.surfGain || !this.foamGain || !this.roomGain) {
      return;
    }

    const now = this.ctx.currentTime;
    const rev = state.reveal;
    const wavePulse = 0.5 + 0.5 * Math.sin(liveTime * 0.82) * Math.cos(liveTime * 0.34);

    // Acoustic Glass Seal Muffle: roaring coastal air turns into quiet distant sea-in-a-bottle hush!
    const cutoff = lerp(16500, 320, smoothstep(0.06, 0.68, rev));
    const seaVol = lerp(1.0, 0.045, smoothstep(0.08, 0.72, rev));
    this.seaMuffleFilter.frequency.setTargetAtTime(cutoff, now, 0.08);
    this.seaBus.gain.setTargetAtTime(seaVol, now, 0.08);

    // Wind reacts directly to drone flight velocity
    const speedNorm = clamp(state.droneSpeed / 32, 0, 1);
    this.windGain.gain.setTargetAtTime(0.08 + speedNorm * 0.24, now, 0.08);
    this.windFilter.frequency.setTargetAtTime(240 + speedNorm * 480, now, 0.08);

    // Surf & spray swell up dramatically when skimming low over waves & cliffs!
    const lowAltBoost = smoothstep(14.0, 2.0, state.altitude);
    this.surfGain.gain.setTargetAtTime(0.24 + wavePulse * 0.16 + lowAltBoost * 0.20, now, 0.1);
    this.foamGain.gain.setTargetAtTime(0.025 + wavePulse * 0.04 + lowAltBoost * 0.065, now, 0.1);

    // Room air tone gently enters as we pull out to the quiet morning windowsill
    this.roomGain.gain.setTargetAtTime(smoothstep(0.35, 0.9, rev) * 0.06, now, 0.12);

    // Periodic coastal gull cries when inside the sea world
    if (rev < 0.25 && liveTime - this.lastGullTime > 5.8) {
      this.lastGullTime = liveTime;
      const pitch = 0.92 + ((Math.floor(liveTime) * 37) % 100) / 420;
      AudioSystem.triggerGullCry(this.ctx, this.seaBus, now + 0.04, pitch, 0.085);
      if (Math.floor(liveTime) % 2 === 0) {
        AudioSystem.triggerGullCry(this.ctx, this.seaBus, now + 0.42, pitch * 0.93, 0.06);
      }
    }

    // Soft mechanical mantel clock tick-tock every second in the quiet sunlit room!
    if (rev > 0.45 && this.masterGain) {
      const sec = Math.floor(liveTime);
      if (sec !== this.lastClockSecond) {
        this.lastClockSecond = sec;
        const clockVol = smoothstep(0.45, 0.88, rev) * 0.16;
        AudioSystem.triggerClockTick(this.ctx, this.masterGain, now + 0.01, sec % 2 === 1, clockVol);
      }
    }
  }

  /**
   * Renders the full 50-second Bottle Sea soundtrack offline at 48kHz stereo WAV (returned as Base64)
   * so `scripts/record-film.mjs` muxes the page's exact procedural audio directly into `media/bottle-sea-film.mp4`!
   */
  public static async renderOfflineFilmWavBase64(durationSec = FILM_DURATION): Promise<string> {
    const sampleRate = 48000;
    const totalFrames = Math.ceil(sampleRate * durationSec);
    const oc = new OfflineAudioContext(2, totalFrames, sampleRate);

    const master = oc.createGain();
    master.gain.setValueAtTime(0.001, 0);
    master.gain.linearRampToValueAtTime(0.86, 0.8);
    master.gain.setValueAtTime(0.86, durationSec - 1.2);
    master.gain.linearRampToValueAtTime(0.001, durationSec);
    master.connect(oc.destination);

    // Sea + drone bus with glass-barrier lowpass automation
    const seaMuffle = oc.createBiquadFilter();
    seaMuffle.type = 'lowpass';
    seaMuffle.Q.value = 0.7;
    seaMuffle.frequency.setValueAtTime(16500, 0);
    seaMuffle.frequency.setValueAtTime(16500, 39.2);
    seaMuffle.frequency.exponentialRampToValueAtTime(310, 43.2);

    const seaBus = oc.createGain();
    seaBus.gain.setValueAtTime(1.0, 0);
    seaBus.gain.setValueAtTime(1.0, 39.4);
    seaBus.gain.exponentialRampToValueAtTime(0.04, 43.4);
    seaBus.connect(seaMuffle);
    seaMuffle.connect(master);

    const pinkBuf = AudioSystem.createNoiseBuffer(oc, 8, true);
    const whiteBuf = AudioSystem.createNoiseBuffer(oc, 6, false);

    // 1. Drone wind rush
    const windSrc = oc.createBufferSource();
    windSrc.buffer = pinkBuf;
    windSrc.loop = true;
    const windFilter = oc.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.Q.value = 1.1;
    const windGain = oc.createGain();
    // Curve wind energy across acts (fast opening -> gentler village -> intense low wave skim!)
    windFilter.frequency.setValueAtTime(520, 0);
    windFilter.frequency.linearRampToValueAtTime(380, 15);
    windFilter.frequency.linearRampToValueAtTime(320, 23);
    windFilter.frequency.linearRampToValueAtTime(640, 33);
    windFilter.frequency.linearRampToValueAtTime(340, 40);

    windGain.gain.setValueAtTime(0.24, 0);
    windGain.gain.linearRampToValueAtTime(0.16, 16);
    windGain.gain.linearRampToValueAtTime(0.13, 23);
    windGain.gain.linearRampToValueAtTime(0.29, 33);
    windGain.gain.linearRampToValueAtTime(0.15, 40);
    windSrc.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(seaBus);
    windSrc.start(0);

    // 2. Ocean swells & rhythmic cliff surf
    const surfSrc = oc.createBufferSource();
    surfSrc.buffer = pinkBuf;
    surfSrc.loop = true;
    const surfFilter = oc.createBiquadFilter();
    surfFilter.type = 'lowpass';
    surfFilter.frequency.value = 270;
    const surfGain = oc.createGain();
    for (let t = 0; t <= 42; t += 0.5) {
      const pulse = 0.5 + 0.5 * Math.sin(t * 0.85) * Math.cos(t * 0.35);
      const lowBoost = t > 26 && t < 38 ? 0.22 : t < 11 ? 0.14 : 0.04;
      surfGain.gain.linearRampToValueAtTime(0.24 + pulse * 0.16 + lowBoost, t);
    }
    surfSrc.connect(surfFilter);
    surfFilter.connect(surfGain);
    surfGain.connect(seaBus);
    surfSrc.start(0);

    // 3. Foamy wave spray wash (boosted during opening cliff surf & 30-36s wave crest skim!)
    const foamSrc = oc.createBufferSource();
    foamSrc.buffer = whiteBuf;
    foamSrc.loop = true;
    const foamFilter = oc.createBiquadFilter();
    foamFilter.type = 'bandpass';
    foamFilter.frequency.value = 2150;
    foamFilter.Q.value = 0.65;
    const foamGain = oc.createGain();
    for (let t = 0; t <= 42; t += 0.5) {
      const pulse = 0.5 + 0.5 * Math.sin(t * 0.9 + 0.7);
      const crestBoost = t > 28 && t < 37 ? 0.075 : t < 12 ? 0.05 : 0.015;
      foamGain.gain.linearRampToValueAtTime(0.025 + pulse * 0.035 + crestBoost, t);
    }
    foamSrc.connect(foamFilter);
    foamFilter.connect(foamGain);
    foamGain.connect(seaBus);
    foamSrc.start(0);

    // 4. Choreographed Seabird Gull Calls over Cliffs, Headland & Harbour!
    const gullCues: Array<[number, number, number]> = [
      [2.6, 1.04, 0.09],
      [3.1, 0.95, 0.065],
      [7.4, 1.08, 0.085],
      [13.8, 0.96, 0.095],
      [14.3, 1.02, 0.07],
      [19.2, 1.06, 0.08],
      [23.5, 0.93, 0.075],
      [29.8, 1.01, 0.055]
    ];
    for (const [gt, pitch, vol] of gullCues) {
      AudioSystem.triggerGullCry(oc, seaBus, gt, pitch, vol);
    }

    // 5. Quiet Morning Room Air + Gentle Mechanical Clock Tick-Tock at Windowsill Reveal!
    const roomSrc = oc.createBufferSource();
    roomSrc.buffer = pinkBuf;
    roomSrc.loop = true;
    const roomFilter = oc.createBiquadFilter();
    roomFilter.type = 'lowpass';
    roomFilter.frequency.value = 200;
    const roomGain = oc.createGain();
    roomGain.gain.setValueAtTime(0.0001, 0);
    roomGain.gain.setValueAtTime(0.0001, 40.2);
    roomGain.gain.linearRampToValueAtTime(0.065, 44.0);
    roomSrc.connect(roomFilter);
    roomFilter.connect(roomGain);
    roomGain.connect(master);
    roomSrc.start(0);

    for (let sec = 42; sec < Math.floor(durationSec); sec++) {
      const vol = smoothstep(41.5, 44.5, sec) * 0.17;
      AudioSystem.triggerClockTick(oc, master, sec + 0.15, sec % 2 === 1, vol);
    }

    const rendered = await oc.startRendering();
    const n = rendered.length;
    const chL = rendered.getChannelData(0);
    const chR = rendered.getChannelData(1);

    const wavBuf = new ArrayBuffer(44 + n * 4);
    const dv = new DataView(wavBuf);
    const writeStr = (off: number, s: string) => {
      for (let i = 0; i < s.length; i++) dv.setUint8(off + i, s.charCodeAt(i));
    };
    writeStr(0, 'RIFF');
    dv.setUint32(4, 36 + n * 4, true);
    writeStr(8, 'WAVEfmt ');
    dv.setUint32(16, 16, true);
    dv.setUint16(20, 1, true);
    dv.setUint16(22, 2, true);
    dv.setUint32(24, sampleRate, true);
    dv.setUint32(28, sampleRate * 4, true);
    dv.setUint16(32, 4, true);
    dv.setUint16(34, 16, true);
    writeStr(36, 'data');
    dv.setUint32(40, n * 4, true);

    for (let i = 0; i < n; i++) {
      dv.setInt16(44 + i * 4, Math.round(clamp(chL[i], -1, 1) * 32767), true);
      dv.setInt16(46 + i * 4, Math.round(clamp(chR[i], -1, 1) * 32767), true);
    }

    const bytes = new Uint8Array(wavBuf);
    let bin = '';
    const chunk = 32768;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode(...bytes.subarray(i, Math.min(i + chunk, bytes.length)));
    }
    return btoa(bin);
  }
}
