// WebGL2 renderer: draws the forms into a feedback buffer, then finishes to screen.
import { SPECTRUM_SIZE } from './audio.js';
import { VERTEX, SCENE, FINISH } from './shaders.js';

export const FORM_NAMES = ['Liquid', 'Ink', 'Strings', 'Prism', 'Aurora', 'Galaxy', 'Warp', 'Terrain'];

export const COLOR_PRESETS = {
  sunset: { name: 'Sunset', colors: ['#ff2e63', '#ff9a3c', '#7b2ff7'] },
  ocean: { name: 'Ocean', colors: ['#00e5ff', '#0066ff', '#00ffa3'] },
  neon: { name: 'Neon', colors: ['#ff00d4', '#00f0ff', '#faff00'] },
  forest: { name: 'Forest', colors: ['#32ff6a', '#00b86b', '#d4ff3a'] },
  candy: { name: 'Candy', colors: ['#ff6ec7', '#a97bff', '#6fe3ff'] },
  ember: { name: 'Ember', colors: ['#ff2a00', '#ffb300', '#ff5e00'] },
  ice: { name: 'Ice', colors: ['#dff6ff', '#7fb8ff', '#b9a6ff'] },
  mono: { name: 'Mono', colors: ['#ffffff', '#9aa0a8', '#dfe3e8'] },
};

// Shaders work in linear light, so the sRGB swatches are converted once here.
function toLinear(hex) {
  return [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2);
}

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(shader));
  }
  return shader;
}

function createProgram(gl, fragment) {
  const program = gl.createProgram();
  gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX));
  gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, fragment));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program));
  }
  const uniforms = {};
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < count; i++) {
    const { name } = gl.getActiveUniform(program, i);
    uniforms[name] = gl.getUniformLocation(program, name);
  }
  return { program, uniforms };
}

function createTarget(gl, width, height) {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const framebuffer = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  return { texture, framebuffer, width, height };
}

export class Visuals {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false });
    if (!gl || !gl.getExtension('EXT_color_buffer_float')) {
      throw new Error('This browser does not support the graphics this needs (WebGL2)');
    }
    this.gl = gl;
    this.scene = createProgram(gl, SCENE);
    this.finish = createProgram(gl, FINISH);
    this.vao = gl.createVertexArray();

    this.spectrumData = new Uint8Array(SPECTRUM_SIZE * 4);
    this.spectrumTexture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.spectrumTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, SPECTRUM_SIZE, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.spectrumData);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    // Raymarching is costly, so the scene renders below screen size and adapts.
    this.scale = Math.min(window.devicePixelRatio, 1.5) * 0.7;
    this.frameTimes = [];
    this.time = 0;
    this.calm = false;
    this.colorMode = 0;
    this.palette = new Float32Array(9);
    // Continuous position through the forms, which wraps around at the end.
    this.form = 0;
    this.pointer = [0, 0];
    this.press = 0;
    this.splash = 0;
    this.hueOffset = 0;

    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    const { gl } = this;
    const width = Math.max(2, Math.round(window.innerWidth * this.scale));
    const height = Math.max(2, Math.round(window.innerHeight * this.scale));
    this.canvas.width = width;
    this.canvas.height = height;
    for (const target of this.targets ?? []) {
      gl.deleteTexture(target.texture);
      gl.deleteFramebuffer(target.framebuffer);
    }
    this.targets = [createTarget(gl, width, height), createTarget(gl, width, height)];
  }

  adaptQuality(dt) {
    this.frameTimes.push(dt);
    if (this.frameTimes.length < 45) return;
    const average = this.frameTimes.reduce((sum, time) => sum + time, 0) / this.frameTimes.length;
    this.frameTimes = [];
    // Timers throttle background tabs, a huge gap says nothing about the GPU.
    if (document.hidden || average > 0.09) return;
    if (average > 1 / 45 && this.scale > 0.45) {
      this.scale = Math.max(0.45, this.scale * 0.85);
      this.resize();
    }
  }

  uploadSpectrum(audio) {
    const data = this.spectrumData;
    for (let i = 0; i < SPECTRUM_SIZE; i++) {
      data[i * 4] = audio.spectrum[i] * 255;
      data[i * 4 + 1] = audio.slowSpectrum[i] * 255;
      data[i * 4 + 2] = (audio.waveform[i] * 0.5 + 0.5) * 255;
    }
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.spectrumTexture);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, SPECTRUM_SIZE, 1, gl.RGBA, gl.UNSIGNED_BYTE, data);
  }

  // 'dynamic', 'mixed', or the name of a preset.
  setColor(choice) {
    this.colorMode = choice === 'dynamic' ? 0 : choice === 'mixed' ? 1 : 2;
    const preset = COLOR_PRESETS[choice];
    if (preset) this.palette.set(preset.colors.flatMap(toLinear));
  }

  hue(f) {
    if (this.colorMode === 0) return f.hue + this.hueOffset;
    if (this.colorMode === 1) return f.flow * 0.035 + this.hueOffset;
    return f.flow * 0.012 + this.hueOffset;
  }

  forms() {
    // Triangular weights, so neighboring forms dissolve into each other.
    const count = FORM_NAMES.length;
    const position = ((this.form % count) + count) % count;
    return FORM_NAMES.map((name, center) => {
      const distance = Math.abs(position - center);
      return Math.max(0, 1 - Math.min(distance, count - distance));
    });
  }

  update(audio, dt) {
    const { gl } = this;
    const f = audio.features;
    this.time += dt;
    this.adaptQuality(dt);
    this.uploadSpectrum(audio);
    this.splash *= Math.exp(-dt * 3);

    const [previous, next] = this.targets;
    const calm = this.calm ? 0.35 : 1;
    gl.bindVertexArray(this.vao);
    gl.disable(gl.BLEND);

    const scene = this.scene;
    gl.useProgram(scene.program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, next.framebuffer);
    gl.viewport(0, 0, next.width, next.height);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.spectrumTexture);
    gl.uniform1i(scene.uniforms.tSpectrum, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, previous.texture);
    gl.uniform1i(scene.uniforms.tPrevious, 1);
    gl.uniform2f(scene.uniforms.uResolution, next.width, next.height);
    gl.uniform2f(scene.uniforms.uPointer, this.pointer[0], this.pointer[1]);
    gl.uniform1f(scene.uniforms.uPress, this.press);
    gl.uniform1f(scene.uniforms.uSplash, this.splash);
    gl.uniform1f(scene.uniforms.uFlow, f.flow);
    gl.uniform1f(scene.uniforms.uBass, f.bass);
    gl.uniform1f(scene.uniforms.uMid, f.mid);
    gl.uniform1f(scene.uniforms.uHigh, f.high);
    gl.uniform1f(scene.uniforms.uKick, f.kick * calm);
    gl.uniform1f(scene.uniforms.uSnare, f.snare * calm);
    gl.uniform1f(scene.uniforms.uHat, f.hat * calm);
    gl.uniform1f(scene.uniforms.uEnergy, f.energy);
    gl.uniform1f(scene.uniforms.uLift, f.lift);
    gl.uniform1f(scene.uniforms.uHue, this.hue(f));
    gl.uniform1f(scene.uniforms.uColorMode, this.colorMode);
    gl.uniform3fv(scene.uniforms['uPalette[0]'], this.palette);
    gl.uniform1fv(scene.uniforms['uForms[0]'], this.forms());
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    const finish = this.finish;
    gl.useProgram(finish.program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, next.texture);
    gl.uniform1i(finish.uniforms.tScene, 0);
    gl.uniform2f(finish.uniforms.uResolution, next.width, next.height);
    gl.uniform1f(finish.uniforms.uTime, this.time % 10);
    gl.uniform1f(finish.uniforms.uKick, f.kick * calm);
    gl.uniform1f(finish.uniforms.uHat, f.hat * calm);
    gl.uniform1f(finish.uniforms.uEnergy, f.energy);
    gl.uniform1f(finish.uniforms.uCalm, this.calm ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    this.targets = [next, previous];
  }
}
