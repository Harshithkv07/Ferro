// Render loop, gestures and wiring. There are no panels: the screen is the control.
import { AudioEngine } from './audio.js';
import { Visuals, FORM_NAMES, COLOR_PRESETS } from './visuals.js';
import { Spotify } from './spotify.js';
import { findLyrics, searchLyrics, lineIndexAt } from './lyrics.js';

const $ = (id) => document.getElementById(id);
const status = $('status');
const start = $('start');
const hint = $('hint');
const progress = $('progress');
const fileInput = $('file');

const audio = new AudioEngine();
let visuals;
try {
  visuals = new Visuals($('scene'));
} catch (error) {
  status.textContent = error.message;
  status.classList.add('shown');
  throw error;
}

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
visuals.calm = reduceMotion.matches;
reduceMotion.addEventListener('change', () => {
  visuals.calm = reduceMotion.matches;
});

let statusTimer = 0;
function showStatus(message, sticky = false) {
  status.textContent = message;
  status.classList.add('shown');
  clearTimeout(statusTimer);
  if (!sticky) statusTimer = setTimeout(() => status.classList.remove('shown'), 3500);
}

const CONTROLS_HINT = 'Drag sideways to recolor. Scroll to change form. Press and hold to pull the liquid.';

function showStart(visible) {
  start.classList.toggle('gone', !visible);
  document.body.classList.toggle('home', visible);
  if (!visible && hint.textContent !== CONTROLS_HINT) hint.textContent = CONTROLS_HINT;
}

async function begin(label, action) {
  showStatus(`Loading ${label}`, true);
  try {
    await action();
    showStatus(label);
    showStart(false);
    clearLyrics();
    return true;
  } catch (error) {
    showStatus(`Could not start ${label}: ${error.message}`);
    return false;
  } finally {
    progress.hidden = !audio.isFile;
  }
}

const chooseSong = () => fileInput.click();
$('cue-spotify').addEventListener('click', () => chooseSpotify());
$('cue-song').addEventListener('click', chooseSong);

function openFile(file) {
  if (!file) return;
  begin(file.name, () => audio.loadFile(file)).then((started) => {
    if (started) loadFileLyrics(file.name);
  });
}

fileInput.addEventListener('change', () => {
  openFile(fileInput.files[0]);
  fileInput.value = '';
});


const SILENCE_HINT_MS = 6000;
let lastSound = 0;
let silenceShown = false;

// Shared audio can be silent without any error, for example when the audio
// checkbox was left off or the player blocks capture.
function checkForSilence(now) {
  if (!audio.isCapturing) return;
  const f = audio.features;
  if (f.energy > 0.005) {
    if (silenceShown) status.classList.remove('shown');
    silenceShown = false;
    lastSound = now;
  } else if (!silenceShown && now - lastSound > SILENCE_HINT_MS) {
    silenceShown = true;
    showStatus(window.desktopApp
      ? 'Waiting for sound. Play something on this PC.'
      : 'No sound is coming through. Is the music playing, and was audio sharing turned on?', true);
  }
}

const spotify = new Spotify();
const POLL_MS = 3000;
let nowPlaying = null;

const redirected = spotify.handleRedirect().catch((error) => showStatus(error.message));

function trackPosition() {
  if (!nowPlaying) return 0;
  const elapsed = nowPlaying.playing ? (performance.now() - nowPlaying.fetchedAt) / 1000 : 0;
  return nowPlaying.position + elapsed;
}

async function pollSpotify() {
  try {
    if (spotify.isConnected) {
      const track = await spotify.nowPlaying();
      const changed = track?.id !== nowPlaying?.id;
      nowPlaying = track;
      if (changed) showTrack(track);
    }
  } catch (error) {
    showStatus(error.message);
  }
  setTimeout(pollSpotify, POLL_MS);
}

function showTrack(track) {
  $('track').hidden = !track;
  clearLyrics();
  if (!track) return;
  $('track-title').textContent = track.title;
  $('track-artist').textContent = track.artist;
  $('track-art').src = track.art ?? '';
  $('track-art').hidden = !track.art;
  const id = track.id;
  findLyrics({ title: track.title, artist: track.firstArtist, album: track.album, duration: track.duration })
    .then((lines) => {
      if (nowPlaying?.id === id) lyricLines = lines;
    })
    .catch(() => {});
}
pollSpotify();

let lyricLines = null;
let lyricIndex = -2;
const lineCurrent = $('line-current');

function clearLyrics() {
  lyricLines = null;
  lyricIndex = -2;
  $('line-previous').textContent = '';
  lineCurrent.textContent = '';
  $('line-next').textContent = '';
}

async function loadFileLyrics(fileName) {
  const element = audio.element;
  if (!element.duration) {
    await new Promise((resolve) => element.addEventListener('loadedmetadata', resolve, { once: true }));
  }
  const query = fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
  try {
    const lines = await searchLyrics(query, element.duration);
    if (audio.element === element) lyricLines = lines;
  } catch {
    // Lyrics are a bonus, the visuals carry on without them.
  }
}

function updateLyrics() {
  let time = null;
  if (audio.isFile) time = audio.element.currentTime;
  else if (nowPlaying) time = trackPosition();
  if (!lyricLines || time === null) return;
  const index = lineIndexAt(lyricLines, time);
  if (index !== lyricIndex) {
    lyricIndex = index;
    $('line-previous').textContent = lyricLines[index - 1]?.text ?? '';
    lineCurrent.textContent = lyricLines[index]?.text ?? '';
    $('line-next').textContent = lyricLines[index + 1]?.text ?? '';
    lineCurrent.classList.remove('enter');
    void lineCurrent.offsetWidth;
    lineCurrent.classList.add('enter');
  }
  // The words kick with the song.
  const push = reduceMotion.matches ? 1 : 1 + audio.features.kick * 0.05 + audio.features.bass * 0.03;
  lineCurrent.style.transform = `scale(${push.toFixed(3)})`;
}

// Gestures. Sideways drag recolors, vertical drag or the wheel changes form,
// holding pulls the liquid to the pointer, a double click goes fullscreen.
const canvas = $('scene');
const HUE_PER_SCREEN = 1;
const FORM_PER_SCREEN = 1.5;
const FORM_PER_WHEEL_PIXEL = 0.0012;
let drag = null;
let formTarget = 0;
let pressTarget = 0;
let pointerTarget = [0, 0];
let lastInput = performance.now();

function toScene(event) {
  const aspect = window.innerWidth / window.innerHeight;
  return [
    (event.clientX / window.innerWidth) * 2 * aspect - aspect,
    1 - (event.clientY / window.innerHeight) * 2,
  ];
}

function noteGesture() {
  hint.classList.add('gone');
}

window.addEventListener('pointermove', (event) => {
  lastInput = performance.now();
  document.body.classList.remove('idle');
  pointerTarget = toScene(event);
  if (!drag) return;
  if (!start.classList.contains('gone')) {
    swipeTo((event.clientX - drag.startX) / window.innerWidth);
    return;
  }
  const dx = (event.clientX - drag.x) / window.innerWidth;
  const dy = (event.clientY - drag.y) / window.innerHeight;
  drag.x = event.clientX;
  drag.y = event.clientY;
  visuals.hueOffset += dx * HUE_PER_SCREEN;
  formTarget -= dy * FORM_PER_SCREEN;
  drag.moved += Math.abs(dx) + Math.abs(dy);
  if (drag.moved > 0.02) noteGesture();
});

canvas.addEventListener('pointerdown', (event) => {
  toggleMenu(false);
  toggleColors(false);
  canvas.setPointerCapture(event.pointerId);
  drag = { x: event.clientX, y: event.clientY, startX: event.clientX, moved: 0 };
  pressTarget = 1;
  document.body.classList.add('dragging');
});

// On the welcome screen a drag is a swipe: the wordmark follows it and the
// choice it is heading for lights up.
const SWIPE_THRESHOLD = 0.16;
const swiper = $('wordmark');
const cueSpotify = $('cue-spotify');
const cueSong = $('cue-song');

function swipeTo(fraction) {
  swiper.classList.add('swiping');
  swiper.style.setProperty('--swipe', `${(fraction * window.innerWidth * 0.6).toFixed(1)}px`);
  const toward = Math.min(1, Math.abs(fraction) / SWIPE_THRESHOLD);
  cueSpotify.style.setProperty('--pull', fraction < 0 ? toward : 0);
  cueSong.style.setProperty('--pull', fraction > 0 ? toward : 0);
}

function endSwipe(fraction) {
  swiper.classList.remove('swiping');
  swiper.style.setProperty('--swipe', '0px');
  cueSpotify.style.setProperty('--pull', 0);
  cueSong.style.setProperty('--pull', 0);
  if (fraction <= -SWIPE_THRESHOLD) chooseSpotify();
  else if (fraction >= SWIPE_THRESHOLD) chooseSong();
}

function endDrag(event) {
  if (!drag) return;
  const onWelcome = !start.classList.contains('gone');
  if (onWelcome) endSwipe((event.clientX - drag.startX) / window.innerWidth);
  drag = null;
  pressTarget = 0;
  visuals.splash = 1;
  document.body.classList.remove('dragging');
  // Settle on the nearest form so nothing is left half dissolved.
  formTarget = Math.round(formTarget);
}
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);

let wheelTimer = 0;
window.addEventListener('wheel', (event) => {
  event.preventDefault();
  noteGesture();
  formTarget += event.deltaY * FORM_PER_WHEEL_PIXEL;
  clearTimeout(wheelTimer);
  wheelTimer = setTimeout(() => {
    formTarget = Math.round(formTarget);
  }, 180);
}, { passive: false });

// The liquid glass menu. Choices are remembered between runs.
const menu = $('menu');
const menuButton = $('menu-button');
const lyricsBox = $('lyrics');
const colors = $('colors');
const colorsButton = $('colors-button');
const formSelect = $('opt-form');

for (const [key, preset] of Object.entries(COLOR_PRESETS)) {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.color = key;
  const swatch = document.createElement('i');
  swatch.style.background = `linear-gradient(90deg, ${preset.colors.join(', ')})`;
  button.append(swatch, preset.name);
  $('presets').append(button);
}
for (const [index, name] of FORM_NAMES.entries()) {
  formSelect.add(new Option(name, index));
}
const SETTINGS_KEY = 'ferro-settings';
const FONTS = {
  clean: 'system-ui, "Segoe UI", sans-serif',
  unbounded: '"Unbounded", "Arial Black", sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
  mono: 'Consolas, Menlo, monospace',
  script: '"Segoe Script", "Brush Script MT", cursive',
};
const STYLES = {
  bold: ['700', 'normal'],
  regular: ['400', 'normal'],
  italic: ['500', 'italic'],
};
const settings = { lyrics: true, details: true, font: 'clean', style: 'bold', size: '1', color: 'dynamic' };

try {
  Object.assign(settings, JSON.parse(localStorage.getItem(SETTINGS_KEY)));
} catch {
  // No saved choices, or storage is blocked: the defaults are fine.
}

function applySettings() {
  document.body.classList.toggle('no-lyrics', !settings.lyrics);
  document.body.classList.toggle('no-details', !settings.details);
  lyricsBox.style.setProperty('--lyric-font', FONTS[settings.font]);
  lyricsBox.style.setProperty('--lyric-weight', STYLES[settings.style][0]);
  lyricsBox.style.setProperty('--lyric-style', STYLES[settings.style][1]);
  lyricsBox.style.setProperty('--lyric-scale', settings.size);
  $('opt-lyrics').checked = settings.lyrics;
  $('opt-details').checked = settings.details;
  $('opt-font').value = settings.font;
  $('opt-style').value = settings.style;
  $('opt-size').value = settings.size;
  visuals.setColor(settings.color);
  for (const button of colors.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.color === settings.color));
  }
}

function saveSetting(name, value) {
  settings[name] = value;
  applySettings();
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // The choice still applies for this run.
  }
}

$('opt-lyrics').addEventListener('change', (event) => saveSetting('lyrics', event.target.checked));
$('opt-details').addEventListener('change', (event) => saveSetting('details', event.target.checked));
$('opt-font').addEventListener('change', (event) => saveSetting('font', event.target.value));
$('opt-style').addEventListener('change', (event) => saveSetting('style', event.target.value));
$('opt-size').addEventListener('change', (event) => saveSetting('size', event.target.value));
colors.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (button) saveSetting('color', button.dataset.color);
});
applySettings();

function toggleMenu(open) {
  menu.classList.toggle('open', open);
  menuButton.setAttribute('aria-expanded', String(open));
  if (open) toggleColors(false);
}

function toggleColors(open) {
  colors.classList.toggle('open', open);
  colorsButton.setAttribute('aria-expanded', String(open));
  if (open) toggleMenu(false);
}
menuButton.addEventListener('click', () => toggleMenu(!menu.classList.contains('open')));
colorsButton.addEventListener('click', () => toggleColors(!colors.classList.contains('open')));

// Jumps to a style the short way around the loop.
formSelect.addEventListener('change', () => {
  const count = FORM_NAMES.length;
  const current = Math.round(formTarget);
  const wrapped = ((current % count) + count) % count;
  let step = Number(formSelect.value) - wrapped;
  if (step > count / 2) step -= count;
  if (step < -count / 2) step += count;
  formTarget = current + step;
});

let shownForm = 0;
function updateFormName() {
  const count = FORM_NAMES.length;
  const index = ((Math.round(formTarget) % count) + count) % count;
  if (index === shownForm) return;
  shownForm = index;
  formSelect.value = index;
  if (start.classList.contains('gone')) showStatus(FORM_NAMES[index]);
}

// Home stops all sound and listening, and returns to the welcome screen.
function goHome() {
  audio.stopSource();
  clearLyrics();
  progress.hidden = true;
  status.classList.remove('shown');
  toggleMenu(false);
  toggleColors(false);
  if (document.fullscreenElement) document.exitFullscreen();
  showStart(true);
}
$('home').addEventListener('click', goHome);
$('fullscreen').addEventListener('click', toggleFullscreen);
document.addEventListener('fullscreenchange', () => {
  $('fullscreen').textContent = document.fullscreenElement ? 'Exit fullscreen' : 'Fullscreen';
});

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen();
}
canvas.addEventListener('dblclick', toggleFullscreen);

// Keys cover the same gestures for anyone not using a pointer.
window.addEventListener('keydown', (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  lastInput = performance.now();
  document.body.classList.remove('idle');
  const onControl = ['BUTTON', 'INPUT', 'SELECT'].includes(event.target.tagName);
  if (event.key === 'Escape' && (menu.classList.contains('open') || colors.classList.contains('open'))) {
    toggleMenu(false);
    toggleColors(false);
    return;
  }
  if (onControl && event.key.startsWith('Arrow')) return;
  if (!start.classList.contains('gone') && event.key === 'ArrowLeft') chooseSpotify();
  else if (!start.classList.contains('gone') && event.key === 'ArrowRight') chooseSong();
  else if (event.key === 'ArrowUp') formTarget = Math.round(formTarget) + 1;
  else if (event.key === 'ArrowDown') formTarget = Math.round(formTarget) - 1;
  else if (event.key === 'ArrowLeft' && !onControl) visuals.hueOffset -= 0.05;
  else if (event.key === 'ArrowRight' && !onControl) visuals.hueOffset += 0.05;
  else if (event.key === 'f') toggleFullscreen();
  else if (event.key === 'Escape') showStart(start.classList.contains('gone'));
  else if (event.key === '+' || event.key === '=') changeSensitivity(0.1);
  else if (event.key === '-') changeSensitivity(-0.1);
  else if (event.key === ' ' && !onControl && audio.isFile) {
    event.preventDefault();
    audio.togglePlay();
  }
});

function changeSensitivity(step) {
  audio.sensitivity = Math.max(0.3, Math.min(2.5, audio.sensitivity + step));
  showStatus(`Sensitivity ${audio.sensitivity.toFixed(1)}`);
}

// Dropping a file works at any time, as does bringing the choices back.
window.addEventListener('dragover', (event) => event.preventDefault());
window.addEventListener('drop', (event) => {
  event.preventDefault();
  openFile(event.dataTransfer.files[0]);
});

progress.addEventListener('input', () => audio.seek(Number(progress.value)));
progress.addEventListener('change', () => progress.blur());

// The wordmark is liquid too: each letter rises with its part of the spectrum,
// leans toward the pointer, and drips when the kick lands.
const letters = [...document.querySelectorAll('#wordmark .letter')];
const drops = [...document.querySelectorAll('#wordmark .drop')].map((element) => ({ element, y: 0, speed: 0, active: false }));
let nextDrip = 0;
let lastKicks = 0;

function fitGoo() {
  const size = parseFloat(getComputedStyle(swiper).fontSize);
  document.querySelector('#goo feGaussianBlur').setAttribute('stdDeviation', (size * 0.024).toFixed(2));
}
fitGoo();
window.addEventListener('resize', fitGoo);

function releaseDrop(now) {
  const drop = drops.find((item) => !item.active);
  if (!drop) return;
  drop.active = true;
  drop.y = 0;
  drop.speed = 40;
  drop.element.style.left = `${8 + Math.random() * 84}%`;
  drop.element.style.opacity = 1;
  nextDrip = now + 900 + Math.random() * 1600;
}

function animateWordmark(now, dt) {
  if (reduceMotion.matches) return;
  const f = audio.features;
  const time = now / 1000;
  letters.forEach((letter, i) => {
    const slot = Math.floor(((i + 0.5) / letters.length) * 200) + 8;
    const rise = audio.spectrum[slot] * 0.42 + f.kick * 0.08;
    const breathe = Math.sin(time * 1.1 + i * 0.9) * 0.025;
    const lean = pointerTarget[0] * 3.5;
    letter.style.transform = `skewX(${lean.toFixed(2)}deg) scaleY(${(1 + rise + breathe).toFixed(3)})`;
  });
  if (f.kicks !== lastKicks || now > nextDrip) releaseDrop(now);
  lastKicks = f.kicks;
  for (const drop of drops) {
    if (!drop.active) continue;
    drop.speed += 620 * dt;
    drop.y += drop.speed * dt;
    drop.element.style.transform = `translateY(${drop.y.toFixed(1)}px) scale(${Math.max(0.3, 1 - drop.y / 500).toFixed(2)})`;
    if (drop.y > 340) {
      drop.active = false;
      drop.element.style.opacity = 0;
    }
  }
}

const IDLE_MS = 2500;
const follow = (x, target, rate, dt) => x + (target - x) * (1 - Math.exp(-rate * dt));

let previous = performance.now();
function frame(now) {
  const dt = Math.min((now - previous) / 1000, 0.1);
  previous = now;

  visuals.form = follow(visuals.form, formTarget, 5, dt);
  visuals.press = follow(visuals.press, pressTarget, 7, dt);
  visuals.pointer[0] = follow(visuals.pointer[0], pointerTarget[0], 9, dt);
  visuals.pointer[1] = follow(visuals.pointer[1], pointerTarget[1], 9, dt);

  audio.update(dt);
  visuals.update(audio, dt);
  updateFormName();
  if (!start.classList.contains('gone')) animateWordmark(now, dt);

  if (audio.isFile && audio.element.duration && document.activeElement !== progress) {
    progress.value = audio.element.currentTime / audio.element.duration;
  }
  if (now - lastInput > IDLE_MS && start.classList.contains('gone') && !menu.classList.contains('open') && !colors.classList.contains('open')) {
    document.body.classList.add('idle');
  }
  checkForSilence(now);
  updateLyrics();
  requestAnimationFrame(frame);
}

showStart(true);
requestAnimationFrame(frame);

// The app hears the whole PC straight away, without a prompt.
async function listenToPc() {
  lastSound = performance.now();
  silenceShown = false;
  try {
    await audio.useCapture(() => {
      showStatus('Listening stopped');
      showStart(true);
    });
    progress.hidden = true;
  } catch (error) {
    showStatus(`Could not listen to this PC: ${error.message}`);
  }
}

async function chooseSpotify() {
  if (!spotify.isConnected) {
    showStatus('Connecting to Spotify', true);
    spotify.login();
    return;
  }
  if (!audio.isCapturing) await listenToPc();
  showStart(false);
}

// Coming back from the Spotify login goes straight into the visuals.
redirected.then(async (connected) => {
  if (!window.desktopApp) return;
  await listenToPc();
  if (connected) showStart(false);
});

// Handy for checking levels and beat counts from the console.
window.visualizer = { audio, visuals };
