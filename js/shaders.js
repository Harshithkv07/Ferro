// GLSL for the three forms and the final image.

export const VERTEX = /* glsl */ `#version 300 es
out vec2 vUv;
void main() {
  // One big triangle covers the screen without any vertex data.
  vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vUv = corner;
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

export const SCENE = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;

uniform sampler2D tSpectrum;
uniform sampler2D tPrevious;
uniform vec2 uResolution;
uniform vec2 uPointer;
uniform float uPress, uSplash;
uniform float uFlow, uBass, uMid, uHigh, uKick, uSnare, uHat, uEnergy, uLift;
uniform float uHue, uColorMode;
uniform vec3 uPalette[3];
uniform float uForms[8];

const float PI = 3.14159265;

float spectrumAt(float x) { return texture(tSpectrum, vec2(x, 0.5)).r; }
float slowAt(float x) { return texture(tSpectrum, vec2(x, 0.5)).g; }
float waveAt(float x) { return texture(tSpectrum, vec2(x, 0.5)).b * 2.0 - 1.0; }

// A loop through all hues, so colors always mix instead of sitting in one family.
// Dynamic follows the notes, mixed runs through every hue at once, and a preset
// stays inside its own three colors.
vec3 spectrumColor(float t) {
  if (uColorMode > 1.5) {
    float x = fract(t) * 3.0;
    float i = floor(x);
    float f = smoothstep(0.0, 1.0, x - i);
    if (i < 1.0) return mix(uPalette[0], uPalette[1], f);
    if (i < 2.0) return mix(uPalette[1], uPalette[2], f);
    return mix(uPalette[2], uPalette[0], f);
  }
  float spread = uColorMode > 0.5 ? 2.2 : 1.0;
  return 0.5 + 0.5 * cos(2.0 * PI * (t * spread + vec3(0.0, 0.33, 0.67)));
}

mat2 rotate(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, -s, s, c);
}

float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

// The liquid. Latitude maps to pitch: bass at the bottom, treble at the top,
// so each part of the song raises its own spikes.
vec3 gMagnet;
float liquidMap(vec3 p) {
  vec3 q = p;
  q.xz *= rotate(uFlow * 0.25);
  q.xy *= rotate(sin(uFlow * 0.13) * 0.4);
  vec3 dir = normalize(q);

  float pitch = acos(clamp(-dir.y, -1.0, 1.0)) / PI;
  float level = spectrumAt(pitch * 0.92 + 0.02) * 0.75 + uEnergy * 0.25;

  // Rounded cones that sharpen as they grow, the way ferrofluid does in a field.
  vec3 cells = dir * 6.5 + uFlow * 0.15;
  float gyroid = dot(sin(cells), cos(cells.yzx));
  float spike = pow(clamp(gyroid * 0.33 + 0.5, 0.0, 1.0), 3.0 - level);

  float swell = sin(dir.x * 3.0 + uFlow) * sin(dir.y * 2.5 - uFlow * 0.7) * sin(dir.z * 3.5 + uFlow * 0.4);
  float radius = 0.95 + uKick * 0.2 + uBass * 0.12 + swell * (0.05 + uMid * 0.18);

  vec3 magnetDir = normalize(gMagnet);
  float pull = pow(max(dot(normalize(p), magnetDir), 0.0), 14.0);
  float tall = level * spike * (0.6 + uLift * 0.35) + pull * (0.1 + uPress * 0.9) * (0.5 + spike * 0.5);

  float body = (length(q) - radius - tall) * 0.38;

  // Droplets thrown off by the kick and drawn back to the pointer.
  float d = body;
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    float a = uFlow * (0.7 + fi * 0.21) + fi * 1.7;
    vec3 orbit = vec3(cos(a), sin(a * 1.3), sin(a)) * (1.25 + uKick * 0.55 + uEnergy * 0.3);
    vec3 at = mix(orbit, gMagnet, uPress * 0.55);
    float size = 0.07 + 0.05 * spectrumAt(0.1 + fi * 0.2) + uKick * 0.03;
    d = smin(d, length(p - at) - size, 0.32);
  }
  return d;
}

vec3 liquidNormal(vec3 p) {
  vec2 e = vec2(0.003, -0.003);
  return normalize(
    e.xyy * liquidMap(p + e.xyy) + e.yyx * liquidMap(p + e.yyx) +
    e.yxy * liquidMap(p + e.yxy) + e.xxx * liquidMap(p + e.xxx)
  );
}

// What the chrome reflects: a dark room with soft white panels and colored light
// that only comes up as the song gets loud.
vec3 room(vec3 r) {
  float top = smoothstep(0.15, 0.95, r.y);
  float side = smoothstep(0.35, 0.95, r.x) + smoothstep(0.55, 1.0, -r.x) * 0.6;
  vec3 white = vec3(0.95, 0.97, 1.0) * (top * 1.25 + side * 0.55);
  float amount = 0.1 + uEnergy * 0.7 + uLift * 0.5;
  vec3 tint = spectrumColor(uHue + r.y * 0.28 + r.x * 0.14) * (0.25 + 0.75 * smoothstep(-1.0, 0.6, -r.y));
  return white + tint * amount * 1.15;
}

vec3 liquid(vec2 uv) {
  vec3 ro = vec3(0.0, 0.0, 3.3 - uKick * 0.12 - uLift * 0.3);
  vec3 rd = normalize(vec3(uv, -1.65));
  gMagnet = vec3(uPointer * 1.5, 0.75);

  float t = 1.3, d = 0.0;
  bool hit = false;
  for (int i = 0; i < 90; i++) {
    d = liquidMap(ro + rd * t);
    if (d < 0.0015) { hit = true; break; }
    t += d;
    if (t > 6.5) break;
  }

  float halo = exp(-length(uv) * 1.7);
  vec3 color = spectrumColor(uHue + 0.5) * halo * (0.03 + uEnergy * 0.2 + uKick * 0.1);
  if (!hit) return color;

  vec3 p = ro + rd * t;
  vec3 n = liquidNormal(p);
  vec3 r = reflect(rd, n);
  float fresnel = pow(1.0 - max(dot(n, -rd), 0.0), 3.5);
  vec3 surface = mix(vec3(0.05), room(r), 0.35 + fresnel * 0.65);
  float spec = pow(max(dot(r, normalize(vec3(0.4, 0.8, 0.5))), 0.0), 90.0);
  surface += vec3(1.0) * spec * 1.6;

  // The spike tips run hot with whatever is sounding at that pitch.
  float tip = smoothstep(1.1, 1.7, length(p));
  surface += spectrumColor(uHue + length(p) * 0.35) * tip * (0.5 + uHat * 0.8);
  return surface;
}

float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = fract(sin(dot(i, vec2(127.1, 311.7))) * 43758.5453);
  float b = fract(sin(dot(i + vec2(1, 0), vec2(127.1, 311.7))) * 43758.5453);
  float c = fract(sin(dot(i + vec2(0, 1), vec2(127.1, 311.7))) * 43758.5453);
  float d = fract(sin(dot(i + vec2(1, 1), vec2(127.1, 311.7))) * 43758.5453);
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p) {
  float sum = 0.0, amp = 0.5;
  for (int i = 0; i < 4; i++) {
    sum += noise(p) * amp;
    p = rotate(0.8) * p * 2.03;
    amp *= 0.5;
  }
  return sum;
}

// Ink in water. Bass stirs it, the kick shoves it outward from the pointer,
// and each ring outward from the center is one slice of the spectrum.
vec3 ink(vec2 uv) {
  vec2 toPointer = uv - uPointer;
  float near = exp(-dot(toPointer, toPointer) * 3.0);
  vec2 p = uv * 1.4 - toPointer * near * (uKick * 0.5 + uPress * 0.5);

  float stir = 1.6 + uBass * 3.0 + uLift;
  vec2 w1 = vec2(fbm(p + uFlow * 0.25), fbm(p + vec2(5.2, 1.3) - uFlow * 0.2));
  vec2 w2 = vec2(fbm(p + w1 * stir + 1.7), fbm(p + w1 * stir + 8.3));
  float field = fbm(p + w2 * stir);

  float radial = spectrumAt(clamp(length(uv) * 0.75, 0.0, 1.0));
  vec3 color = spectrumColor(uHue + field * 1.1 + w2.x * 0.5);
  color = mix(color, spectrumColor(uHue + 0.45 + w1.y), smoothstep(0.35, 0.75, w2.y));

  float ribs = pow(1.0 - abs(field * 2.0 - 1.0), 5.0);
  float light = 0.05 + field * field * (0.4 + uEnergy * 0.8) + radial * 0.45;
  vec3 result = color * light;
  result = mix(result, vec3(1.0), ribs * (0.08 + uHat * 0.35 + uSnare * 0.2));
  return result;
}

// Threads of light drawn from the actual waveform, one strand per slice of pitch.
vec3 strings(vec2 uv) {
  vec3 color = vec3(0.0);
  float bend = exp(-dot(uv - uPointer, uv - uPointer) * 5.0) * (0.25 + uPress * 0.6);
  for (int i = 0; i < 14; i++) {
    float fi = float(i) / 13.0;
    float rest = (fi - 0.5) * 1.5;
    float x = uv.x * 0.42 + 0.5;
    float level = slowAt(fi * 0.9 + 0.05);
    float amp = 0.04 + level * 0.32 + uKick * 0.08;
    // Fading to the edges hides where the captured slice of waveform starts and ends.
    float edge = sin(clamp(x, 0.0, 1.0) * PI);
    float y = rest + waveAt(clamp(x * 0.8 + fi * 0.2, 0.0, 1.0)) * amp * edge + sin(uv.x * 2.0 + uFlow + fi * 6.0) * 0.03;
    y += sign(uv.y - rest) * bend * 0.3;
    float d = abs(uv.y - y);
    float glow = max((0.0016 + level * 0.0035 + uKick * 0.0015) / (d + 0.0025) - 0.03, 0.0);
    color += mix(vec3(1.0), spectrumColor(uHue + fi * 0.7), 0.2 + uEnergy * 0.8) * glow;
  }
  return color * 0.8;
}

// Sine hashes show a lattice on integer grids, this one stays random.
float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

float starAt(vec2 uv, float density) {
  vec2 cell = floor(uv * density);
  float lit = step(0.985, hash(cell));
  vec2 spot = fract(uv * density) - 0.5;
  return lit * smoothstep(0.42, 0.0, length(spot)) * hash(cell + 7.0);
}

// A kaleidoscope: slices of the spectrum, folded into twelve mirrored wedges.
vec3 prism(vec2 uv) {
  float r = length(uv);
  float a = atan(uv.y, uv.x) + uFlow * 0.12;
  float wedge = PI / 6.0;
  a = abs(mod(a, wedge * 2.0) - wedge);
  vec2 p = vec2(cos(a), sin(a)) * r * (1.0 - uKick * 0.25);

  vec3 color = vec3(0.0);
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    float level = spectrumAt(fi / 6.0 + 0.06);
    vec2 q = rotate(fi * 0.7 + uFlow * 0.07 * (fi + 1.0)) * p * (1.6 + fi * 0.9);
    float cell = abs(fract(q.x + uFlow * 0.25) - 0.5) + abs(fract(q.y) - 0.5) * 0.6;
    float edge = smoothstep(0.05 + level * 0.1, 0.0, abs(cell - 0.35 - level * 0.15));
    float pane = smoothstep(0.45, 0.1, cell);
    color += spectrumColor(uHue + fi * 0.16 + r * 0.25) * (edge * (0.35 + level * 1.5) + pane * (0.03 + level * 0.28));
  }
  color += spectrumColor(uHue + 0.5) * exp(-r * 3.5) * (0.25 + uKick * 1.1);
  return color;
}

// Northern lights: curtains that lift with their part of the spectrum.
vec3 aurora(vec2 uv) {
  vec3 color = vec3(0.0);
  float stars = starAt(uv, 120.0) * (0.7 + uHat * 2.0);
  color += vec3(stars) * smoothstep(-0.4, 0.3, uv.y);

  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    float x = uv.x * (0.8 + fi * 0.22) + fi * 3.1;
    float level = slowAt(fract(fi * 0.16 + 0.04)) * 0.6 + spectrumAt(fract(abs(x) * 0.09 + fi * 0.13)) * 0.6;
    float fold = sin(x * 1.7 + uFlow * 0.6 + fi) * 0.24 + sin(x * 4.3 - uFlow * 0.5) * 0.09 + fbm(vec2(x * 1.2, uFlow * 0.2)) * 0.3;
    float base = -0.42 + fi * 0.07 + fold;
    float above = uv.y - base;
    float curtain = smoothstep(-0.015, 0.03, above) * exp(-max(above, 0.0) * (3.6 - level * 2.2));
    float rays = 0.55 + 0.45 * sin(x * 42.0 + fbm(vec2(x * 6.0, uFlow)) * 9.0);
    color += spectrumColor(uHue + fi * 0.13 + above * 0.45) * curtain * rays * (0.1 + level * 1.15 + uKick * 0.12);
  }
  return color;
}

// A spiral galaxy seen at an angle: the rings outward from the core are the
// spectrum from bass to treble, and the kick flares the core.
vec3 galaxy(vec2 uv) {
  vec2 p = rotate(0.35) * uv * vec2(1.0, 1.7);
  p = rotate(uFlow * 0.08) * p;
  float r = length(p) + 0.001;
  float a = atan(p.y, p.x);

  float swirl = a * 3.0 - log(r) * (4.5 + uLift * 1.5) + uFlow * 0.55;
  float arms = pow(0.5 + 0.5 * cos(swirl), 3.0);
  float dust = fbm(p * 5.0 + uFlow * 0.1);
  float level = spectrumAt(clamp(r * 0.62, 0.0, 1.0));

  float density = arms * exp(-r * 1.25) * (0.5 + dust);
  vec3 color = spectrumColor(uHue + r * 0.42 + arms * 0.2) * density * (1.1 + level * 3.2);
  color += spectrumColor(uHue + 0.5 + r * 0.3) * (1.0 - arms) * exp(-r * 2.0) * 0.13;

  float star = (starAt(p, 70.0) + starAt(p + 3.7, 130.0)) * (0.7 + arms * 2.5) * exp(-r * 0.5);
  color += vec3(1.0) * star * (1.0 + uHat * 2.5);
  color += mix(vec3(1.0), spectrumColor(uHue), 0.35) * exp(-r * (9.0 - uKick * 4.0)) * (0.9 + uKick * 1.6);
  return color;
}

// Flying down a hexagonal tunnel of light. Each ring is a pitch, and the whole
// thing accelerates with the song.
vec3 warp(vec2 uv) {
  uv += uPointer * 0.18 * length(uv);
  float a = atan(uv.y, uv.x);
  float r = length(uv) * (1.0 + 0.09 * cos(a * 6.0 + uFlow * 0.2));
  float z = 1.1 / (r + 0.03) + uFlow * 1.9;
  float ringId = floor(z);
  float f = fract(z);
  float level = spectrumAt(fract(ringId * 0.071));

  float ring = smoothstep(0.05 + level * 0.09, 0.0, abs(f - 0.5));
  vec3 color = spectrumColor(uHue + ringId * 0.045 + a / (2.0 * PI)) * ring * (0.2 + level * 2.4);

  float around = (a / (2.0 * PI) + 0.5) * 120.0;
  float sector = floor(around);
  float lane = hash(vec2(sector, 3.0));
  float streakZ = fract(z * 0.2 + lane * 7.0);
  float thin = smoothstep(0.5, 0.05, abs(fract(around) - 0.5));
  float streak = step(0.72, lane) * thin * smoothstep(0.6, 1.0, streakZ) * smoothstep(1.5, 0.35, r);
  color += mix(vec3(1.0), spectrumColor(uHue + lane), 0.55) * streak * (0.25 + uHigh * 1.6 + uHat * 0.8);

  color *= smoothstep(0.0, 0.3, r);
  color += spectrumColor(uHue + 0.5) * exp(-r * 7.0) * (0.5 + uKick * 2.0);
  return color;
}

// Height of the landscape: valleys in the middle, and the spectrum raises the
// mountains outward from the road.
float terrainHeight(vec2 p) {
  float side = abs(p.x);
  float rise = smoothstep(0.5, 3.5, side);
  float level = slowAt(clamp(side * 0.09, 0.0, 1.0)) * 0.6 + spectrumAt(clamp(side * 0.09, 0.0, 1.0)) * 0.9;
  return rise * (fbm(p * 0.33) * 1.3 + level * (0.7 + 0.5 * sin(p.y * 0.8)));
}

// Driving through neon mountains at dusk under a banded sun.
vec3 terrain(vec2 uv) {
  float tilt = 0.2 - uPointer.y * 0.06;
  vec3 ro = vec3(uPointer.x * 0.5, 1.15, 0.0);
  vec3 rd = normalize(vec3(uv.x, uv.y - tilt, -1.25));
  float travel = uFlow * 2.2;

  vec3 sky = mix(spectrumColor(uHue + 0.55) * 0.3, spectrumColor(uHue + 0.8) * 0.03, smoothstep(-0.1, 0.8, uv.y));
  vec2 sunAt = uv - vec2(0.0, 0.33);
  float sunRadius = 0.3 + uKick * 0.035 + uBass * 0.03;
  float sun = smoothstep(sunRadius, sunRadius - 0.008, length(sunAt));
  float stripes = smoothstep(-0.22, 0.05, sin((sunAt.y + 0.3) * (34.0 + sunAt.y * 30.0) - uFlow * 0.7) + sunAt.y * 3.2);
  vec3 color = sky + mix(spectrumColor(uHue + 0.1), spectrumColor(uHue + 0.34), smoothstep(-0.3, 0.3, sunAt.y)) * sun * stripes * (0.9 + uEnergy * 0.8);
  color += spectrumColor(uHue + 0.1) * exp(-length(sunAt) * 2.6) * (0.12 + uEnergy * 0.25);
  color += vec3(starAt(uv, 110.0)) * (1.0 - sun) * smoothstep(0.0, 0.3, uv.y);

  float t = 0.4;
  bool hit = false;
  vec3 p = ro;
  for (int i = 0; i < 44; i++) {
    p = ro + rd * t;
    float gap = p.y - terrainHeight(vec2(p.x, p.z - travel));
    if (gap < 0.004 * t) { hit = true; break; }
    t += max(0.03, gap * 0.45);
    if (t > 26.0) break;
  }
  if (!hit) return color;

  vec2 ground = vec2(p.x, p.z - travel);
  vec2 cell = abs(fract(ground * 0.9) - 0.5);
  float width = 0.018 + t * 0.006;
  float grid = smoothstep(width, 0.0, 0.5 - max(cell.x, cell.y));
  float glowLevel = spectrumAt(clamp(abs(ground.x) * 0.09, 0.0, 1.0));
  vec3 land = spectrumColor(uHue + 0.6) * 0.035;
  land += spectrumColor(uHue + abs(ground.x) * 0.05 + p.y * 0.14) * grid * (0.55 + glowLevel * 2.2 + uKick * 0.6);
  return mix(land, color, smoothstep(9.0, 26.0, t));
}

void main() {
  vec2 uv = (vUv * 2.0 - 1.0) * vec2(uResolution.x / uResolution.y, 1.0);

  vec3 color = vec3(0.0);
  if (uForms[0] > 0.002) color += liquid(uv) * uForms[0];
  if (uForms[1] > 0.002) color += ink(uv) * uForms[1];
  if (uForms[2] > 0.002) color += strings(uv) * uForms[2];
  if (uForms[3] > 0.002) color += prism(uv) * uForms[3];
  if (uForms[4] > 0.002) color += aurora(uv) * uForms[4];
  if (uForms[5] > 0.002) color += galaxy(uv) * uForms[5];
  if (uForms[6] > 0.002) color += warp(uv) * uForms[6];
  if (uForms[7] > 0.002) color += terrain(uv) * uForms[7];

  // Yesterday's frame, pushed outward by the kick and bent around the pointer:
  // bright things leave trails, so motion stays visible after the hit.
  vec2 fromCenter = vUv - 0.5;
  vec2 warp = -fromCenter * (0.004 + uKick * 0.022 + uLift * 0.006);
  warp += fromCenter.yx * vec2(-1.0, 1.0) * (0.002 + uMid * 0.006);
  vec2 aspect = vec2(uResolution.x / uResolution.y, 1.0);
  vec2 pointerUv = uPointer / aspect * 0.5 + 0.5;
  vec2 toPointer = vUv - pointerUv;
  warp += toPointer * exp(-dot(toPointer, toPointer) * 22.0) * (uPress * 0.03 + uSplash * 0.08);
  vec3 trail = texture(tPrevious, vUv + warp).rgb;

  float keep = 0.6 + uEnergy * 0.22;
  outColor = vec4(max(color, trail * keep), 1.0);
}`;

export const FINISH = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;

uniform sampler2D tScene;
uniform vec2 uResolution;
uniform float uTime, uKick, uHat, uEnergy, uCalm;

float grain(vec2 p) {
  return fract(sin(dot(p + uTime, vec2(12.9898, 78.233))) * 43758.5453);
}

void main() {
  vec2 fromCenter = vUv - 0.5;
  float dist = length(fromCenter);
  float split = (0.0015 + uKick * 0.012 + uHat * 0.003) * (1.0 - uCalm);
  vec3 color = vec3(
    texture(tScene, vUv - fromCenter * split * (1.0 + dist * 3.0)).r,
    texture(tScene, vUv).g,
    texture(tScene, vUv + fromCenter * split * (1.0 + dist * 3.0)).b
  );

  // Cheap glow from a wide, sparse blur.
  vec3 glow = vec3(0.0);
  vec2 px = 14.0 / uResolution;
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.785;
    glow += texture(tScene, vUv + vec2(cos(a), sin(a)) * px).rgb;
    glow += texture(tScene, vUv + vec2(cos(a), sin(a)) * px * 2.6).rgb * 0.6;
  }
  glow /= 12.8;
  color += max(glow - 0.45, 0.0) * (0.55 + uEnergy * 0.5);

  color *= 1.0 + uKick * 0.12 * (1.0 - uCalm);
  // Filmic curve: loud moments get brighter without clipping to flat white.
  color = (color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14);
  color *= 1.0 - smoothstep(0.5, 1.0, dist) * 0.5;
  color = pow(max(color, 0.0), vec3(0.4545));
  // The curve above washes colors out a little, this puts them back.
  color = mix(vec3(dot(color, vec3(0.299, 0.587, 0.114))), color, 1.3);
  color += (grain(vUv) - 0.5) * 0.018;
  outColor = vec4(color, 1.0);
}`;
