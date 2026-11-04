// Audio input and real-time analysis: a log-scaled spectrum, onsets for kick,
// snare and hats, the dominant pitch, and how intense this moment of the song is.

export const SPECTRUM_SIZE = 256;

const FFT_SIZE = 4096;
const MIN_HZ = 30;
const MAX_HZ = 16000;

const ONSETS = {
  kick: { low: 30, high: 140, cooldown: 0.11, decay: 7 },
  snare: { low: 1500, high: 5000, cooldown: 0.12, decay: 9 },
  hat: { low: 7000, high: 14000, cooldown: 0.06, decay: 16 },
};

// Follows x toward target at a rate that doesn't depend on the frame rate.
const follow = (x, target, rate, dt) => x + (target - x) * (1 - Math.exp(-rate * dt));

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.analyser = null;
    this.source = null;
    this.element = null;
    this.liveStream = null;
    this.isCapturing = false;
    this.sensitivity = 1;
    this.spectrum = new Float32Array(SPECTRUM_SIZE);
    this.slowSpectrum = new Float32Array(SPECTRUM_SIZE);
    this.waveform = new Float32Array(SPECTRUM_SIZE);
    this.previousMagnitudes = null;
    this.peak = 0.2;
    this.energyShort = 0;
    this.energyLong = 0;
    this.pitchX = 1;
    this.pitchY = 0;
    this.onsets = {};
    for (const name of Object.keys(ONSETS)) {
      this.onsets[name] = { average: 0, since: 1 };
    }
    this.features = {
      bass: 0,
      mid: 0,
      high: 0,
      kick: 0,
      snare: 0,
      hat: 0,
      energy: 0,
      lift: 0,
      hue: 0,
      flow: 0,
      kicks: 0,
    };
  }

  // Browsers only allow an AudioContext to run after a user action.
  async ensureContext() {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = FFT_SIZE;
      // Smoothing happens per band below, the raw frames keep transients sharp.
      this.analyser.smoothingTimeConstant = 0;
      this.analyser.minDecibels = -90;
      this.analyser.maxDecibels = -15;
      this.frequency = new Uint8Array(this.analyser.frequencyBinCount);
      this.time = new Float32Array(FFT_SIZE);
      this.previousMagnitudes = new Float32Array(this.analyser.frequencyBinCount);
      this.buildBins();
    }
    if (this.ctx.state === 'suspended') await this.ctx.resume();
  }

  buildBins() {
    const binHz = this.ctx.sampleRate / FFT_SIZE;
    this.binHz = binHz;
    this.bandEdges = [];
    for (let i = 0; i <= SPECTRUM_SIZE; i++) {
      const hz = MIN_HZ * (MAX_HZ / MIN_HZ) ** (i / SPECTRUM_SIZE);
      this.bandEdges.push(Math.round(hz / binHz));
    }
  }

  stopSource() {
    this.source?.disconnect();
    this.source = null;
    this.analyser?.disconnect();
    if (this.element) {
      this.element.pause();
      URL.revokeObjectURL(this.element.src);
      this.element = null;
    }
    if (this.liveStream) {
      this.liveStream.getTracks().forEach((track) => track.stop());
      this.liveStream = null;
    }
    this.isCapturing = false;
    this.peak = 0.2;
  }

  async loadFile(file) {
    await this.ensureContext();
    this.stopSource();
    const element = new Audio(URL.createObjectURL(file));
    this.element = element;
    this.source = this.ctx.createMediaElementSource(element);
    this.source.connect(this.analyser);
    this.analyser.connect(this.ctx.destination);
    await element.play();
  }

  // Captures a shared tab or the system's audio. Spotify exposes no audio
  // stream to web pages, so this is how its playback reaches the analyser.
  async useCapture(onEnded) {
    await this.ensureContext();
    const stream = await navigator.mediaDevices.getDisplayMedia({
      // Only the audio is used, so the video can be as cheap as possible.
      video: { frameRate: 1 },
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      systemAudio: 'include',
    });
    const [track] = stream.getAudioTracks();
    if (!track) {
      stream.getTracks().forEach((item) => item.stop());
      throw new Error('no audio was shared. Turn on audio sharing in the browser prompt and try again');
    }
    this.stopSource();
    this.liveStream = stream;
    this.isCapturing = true;
    this.source = this.ctx.createMediaStreamSource(stream);
    // Not connected to the speakers, the music is already playing through them.
    this.source.connect(this.analyser);
    // The browser's own "stop sharing" button ends the track.
    track.addEventListener('ended', () => {
      if (this.liveStream !== stream) return;
      this.stopSource();
      onEnded();
    });
  }

  get isFile() {
    return this.element !== null;
  }

  get isPlaying() {
    return this.element !== null && !this.element.paused;
  }

  async togglePlay() {
    if (!this.element) return;
    if (this.element.paused) await this.element.play();
    else this.element.pause();
  }

  seek(fraction) {
    if (this.element && Number.isFinite(this.element.duration)) {
      this.element.currentTime = fraction * this.element.duration;
    }
  }

  update(dt) {
    const f = this.features;
    if (!this.source) {
      for (const key of ['bass', 'mid', 'high', 'kick', 'snare', 'hat', 'energy', 'lift']) {
        f[key] = follow(f[key], 0, 4, dt);
      }
      this.spectrum.forEach((value, i) => {
        this.spectrum[i] = follow(value, 0, 4, dt);
        this.slowSpectrum[i] = follow(this.slowSpectrum[i], 0, 2, dt);
        this.waveform[i] = 0;
      });
      f.flow += dt * 0.12;
      return f;
    }

    this.analyser.getByteFrequencyData(this.frequency);
    this.analyser.getFloatTimeDomainData(this.time);
    this.updateSpectrum(dt);
    this.updateOnsets(dt);
    this.updateEnergy(dt);
    this.updatePitch(dt);
    return f;
  }

  updateSpectrum(dt) {
    // Automatic gain: quiet masters and loud masters should move the same amount.
    let frameMax = 0;
    for (let i = 0; i < SPECTRUM_SIZE; i++) {
      const first = this.bandEdges[i];
      const last = Math.max(first + 1, this.bandEdges[i + 1]);
      let band = 0;
      for (let bin = first; bin < last; bin++) band = Math.max(band, this.frequency[bin]);
      band /= 255;
      frameMax = Math.max(frameMax, band);
      this.waveform[i] = 0;
      this.frameBands ??= new Float32Array(SPECTRUM_SIZE);
      this.frameBands[i] = band;
    }
    this.peak = Math.max(frameMax, follow(this.peak, 0.2, 0.15, dt));

    for (let i = 0; i < SPECTRUM_SIZE; i++) {
      // A floor and a curve so that only what stands out from the mix moves.
      const normalized = this.frameBands[i] / this.peak;
      const shaped = Math.max(0, normalized - 0.35) / 0.65;
      const target = Math.min(1, shaped ** 1.6 * this.sensitivity);
      const rate = target > this.spectrum[i] ? 45 : 11;
      this.spectrum[i] = follow(this.spectrum[i], target, rate, dt);
      this.slowSpectrum[i] = follow(this.slowSpectrum[i], target, 2.5, dt);
    }

    // One cycle-ish of the waveform, the strings draw this directly.
    const step = 3;
    for (let i = 0; i < SPECTRUM_SIZE; i++) {
      this.waveform[i] = Math.max(-1, Math.min(1, this.time[i * step] * 2.2 * this.sensitivity));
    }

    const f = this.features;
    const range = (low, high) => {
      let sum = 0;
      for (let i = low; i < high; i++) sum += this.spectrum[i];
      return sum / (high - low);
    };
    // Bands are in log-spectrum slots: about 30-200 Hz, 200-2000 Hz and 2 kHz up.
    f.bass = range(0, 78);
    f.mid = range(78, 171);
    f.high = range(171, SPECTRUM_SIZE);
  }

  updateOnsets(dt) {
    const f = this.features;
    const current = this.frequency;
    const previous = this.previousMagnitudes;
    for (const [name, band] of Object.entries(ONSETS)) {
      const state = this.onsets[name];
      const first = Math.max(1, Math.round(band.low / this.binHz));
      const last = Math.min(current.length - 1, Math.round(band.high / this.binHz));
      // Spectral flux: how much this band just got louder.
      let flux = 0;
      for (let bin = first; bin <= last; bin++) {
        flux += Math.max(0, current[bin] / 255 - previous[bin]);
      }
      flux /= last - first + 1;

      state.since += dt;
      const threshold = state.average * (1 + 0.9 / this.sensitivity) + 0.012;
      const hit = flux > threshold && state.since > band.cooldown;
      state.average = follow(state.average, flux, 2.5, dt);
      if (hit) {
        state.since = 0;
        f[name] = 1;
        if (name === 'kick') f.kicks++;
      } else {
        f[name] = follow(f[name], 0, band.decay, dt);
      }
    }
    for (let bin = 0; bin < current.length; bin++) previous[bin] = current[bin] / 255;
  }

  updateEnergy(dt) {
    let sum = 0;
    for (let i = 0; i < FFT_SIZE; i++) sum += this.time[i] * this.time[i];
    const rms = Math.sqrt(sum / FFT_SIZE);
    this.energyShort = follow(this.energyShort, rms, 5, dt);
    this.energyLong = follow(this.energyLong, rms, 0.12, dt);
    const f = this.features;
    f.energy = Math.min(1, this.energyShort * 3.2 * this.sensitivity);
    // Above 0 the song is louder than its recent past: a chorus or a drop.
    f.lift = follow(f.lift, Math.max(0, Math.min(1, this.energyShort / (this.energyLong + 0.01) - 1)), 3, dt);
    // The whole world moves faster when the song is loud.
    f.flow += dt * (0.15 + f.energy * 1.1 + f.kick * 0.6);
  }

  // Maps the strongest pitch class onto the circle of fifths, so that related
  // chords get related colors and a key change visibly moves the palette.
  updatePitch(dt) {
    const chroma = new Float32Array(12);
    const first = Math.round(110 / this.binHz);
    const last = Math.round(1760 / this.binHz);
    for (let bin = first; bin <= last; bin++) {
      const value = this.frequency[bin] / 255;
      const pitch = 12 * Math.log2((bin * this.binHz) / 440);
      chroma[((Math.round(pitch) % 12) + 12) % 12] += value * value;
    }
    let best = 0;
    for (let i = 1; i < 12; i++) if (chroma[i] > chroma[best]) best = i;
    const angle = ((best * 7) % 12) / 12 * Math.PI * 2;
    this.pitchX = follow(this.pitchX, Math.cos(angle), 2.2, dt);
    this.pitchY = follow(this.pitchY, Math.sin(angle), 2.2, dt);
    this.features.hue = Math.atan2(this.pitchY, this.pitchX) / (Math.PI * 2);
  }
}
