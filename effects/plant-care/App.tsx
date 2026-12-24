// House plants in glass, on one shelf. The soil is the calendar: it is dark as far down as it is still wet, so a look
// tells how long a plant can wait. Holding a plant waters it: the dark edge sinks, the leaves rise and the next date
// moves on. Under the soil lie stones. Water that reaches them is too much, and the pour waits there for a moment, so
// that is seen before it happens. Letting go is what counts, and it can be taken back.
//
// The four plants are one WGSL program: leaves are curves with a width, laid over each other from back to front. Two
// native values, `water` and `perk`, move everything in it. The app's code only steps the date, once per day gained.
//
// What to take: `createPlant` is the watering, with its limits and its undo, and knows nothing of the drawing. PLANT
// draws a plant from its two values.
import { announce, cleanup, createAnimatedValue, mount, reduceMotion, Scroll, Shader, signal, Text, View, windowSize } from "nsh";
import { Button } from "nsh/base";

const ui = { wall: "#6e3324", text: "#fff6ee", mid: "#f7e2d7", late: "#ffdb85", wet: "#bfe3f2" };
const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#fff6ee]";

// ---------------------------------------------------------------- the drawing

/** Burnt clay plaster in the light of a window, and a shelf of walnut. */
const WALL = /* wgsl */ `
struct Uniforms { first: f32, each: f32, rows: f32 }
fn hash(p: vec2f) -> f32 { var q = fract(p * vec2f(0.1031, 0.1030)); q += dot(q, q.yx + 33.33); return fract((q.x + q.y) * q.x * 7.13); }
fn noise(p: vec2f) -> f32 {
  let i = floor(p); let f = fract(p); let s = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2f(1.0, 0.0)), s.x), mix(hash(i + vec2f(0.0, 1.0)), hash(i + vec2f(1.0, 1.0)), s.x), s.y);
}
fn cloud(p: vec2f) -> f32 { return noise(p) * 0.5 + noise(p * 2.1 + 5.0) * 0.3 + noise(p * 4.3 + 2.0) * 0.2; }
/** The trowel's strokes. */
fn plaster(p: vec2f) -> f32 {
  let q = p + 30.0 * vec2f(cloud(p * 0.012), cloud(p * 0.012 + 7.0));
  return cloud(q * vec2f(0.020, 0.034)) * 3.2 + cloud(q * vec2f(0.10, 0.05)) * 0.8 + noise(p * 0.9) * 0.16;
}
fn shade(uv: vec2f) -> vec4f {
  let p = uv * nsh.size;
  // Where the point is among the shelves: 'down' from the top of its row, 'y' from the board.
  let row = clamp(floor((p.y - uniforms.first) / uniforms.each), 0.0, uniforms.rows - 1.0);
  let h = uniforms.each; let down = p.y - uniforms.first - row * h; let y = down - (h - 40.0);
  let over = select(1000.0, down + 40.0, row > 0.0);
  let e = 0.8;
  let n = normalize(vec3f(plaster(p - vec2f(e, 0.0)) - plaster(p + vec2f(e, 0.0)), plaster(p - vec2f(0.0, e)) - plaster(p + vec2f(0.0, e)), 1.9 * e));
  let L = normalize(vec3f(-0.62, -0.42, 0.66));
  // Sun through a window with a bar, low on the wall: the words above stand in the shade.
  let q = vec2f(p.x + (down - h * 0.62) * 0.55 - nsh.size.x * 0.47, down - h * 0.70) / h;
  let soft = 0.035 + 0.05 * clamp(0.4 - q.y, 0.0, 1.0);
  var sun = (1.0 - smoothstep(-soft, soft, abs(q.x) - max(0.43, nsh.size.x / h * 0.30))) * (1.0 - smoothstep(-soft, soft, abs(q.y) - 0.30));
  sun *= smoothstep(0.0, 0.03 + soft * 0.5, abs(q.x) - 0.004) * smoothstep(0.0, 0.03 + soft * 0.5, abs(q.y + 0.04) - 0.004);
  let clay = vec3f(0.300, 0.088, 0.047) * (0.90 + 0.24 * cloud(p * 0.018 + 3.0));
  var c = clay * (0.50 + 0.36 * max(dot(n, L), 0.0) + 0.85 * sun * max(dot(n, L), 0.0) * vec3f(1.0, 0.93, 0.80));
  c *= 1.0 - 0.22 * smoothstep(0.25, 0.75, abs(uv.x - 0.46));
  // The board above keeps the light off.
  c *= mix(0.16, 1.0, smoothstep(31.0, 74.0, over));
  if (y > -26.0 && y < 0.0) { c *= 1.0 - 0.35 * smoothstep(-26.0, 0.0, y); }
  // The board: its top, a worn edge, its front, and the dark under it.
  if (y >= 32.0) { c *= mix(0.16, 1.0, smoothstep(31.0, 74.0, y)); }
  if (y > 0.0 && y < 32.0) {
    let g = vec2f(p.x * 0.010, y * 0.16 + 0.35 * noise(vec2f(p.x * 0.012, y * 0.05)));
    let rings = 0.5 + 0.5 * sin((g.y + 1.6 * cloud(g * vec2f(1.0, 0.7))) * 11.0);
    let pore = smoothstep(0.62, 0.80, noise(vec2f(p.x * 0.09, y * 2.6)));
    var wood = mix(vec3f(0.115, 0.050, 0.024), vec3f(0.265, 0.130, 0.062), rings * 0.6 + 0.4 * cloud(vec2f(p.x * 0.02, y * 0.4)));
    wood *= 1.0 - 0.45 * pore;
    let top = smoothstep(15.0, 13.5, y);
    let lip = exp(-pow((y - 14.6) / 1.1, 2.0));
    let light = mix(0.36, 1.00 + 0.55 * sun, top) + 0.75 * lip;
    let under = smoothstep(31.0, 32.0, y);
    c = mix(wood * light, c * 0.2, under);
  }
  c = c * (1.0 + c * 0.1) / (1.0 + c * 0.40);
  return vec4f(pow(max(c * 1.12, vec3f(0.0)), vec3f(1.0 / 2.2)) + (hash(floor(p * nsh.scale)) - 0.5) * 0.010, 1.0);
}`;

const PLANT = /* wgsl */ `
struct Uniforms { kind: f32, water: f32, perk: f32 }
const L = vec3f(-0.60, 0.48, 0.64);
var<private> px: f32;
var<private> out: vec4f;      // linear light, not multiplied by its alpha
var<private> on_wall: bool;   // the first round: only what the plant takes from the wall's light
var<private> taken: f32;
var<private> ground: f32;
var<private> shaded: f32;     // less than 1 where other leaves keep the window's light off

fn hash(p: vec2f) -> f32 { var q = fract(p * vec2f(0.1031, 0.1030)); q += dot(q, q.yx + 33.33); return fract((q.x + q.y) * q.x * 7.13); }
fn noise(p: vec2f) -> f32 {
  let i = floor(p); let f = fract(p); let s = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2f(1.0, 0.0)), s.x), mix(hash(i + vec2f(0.0, 1.0)), hash(i + vec2f(1.0, 1.0)), s.x), s.y);
}
fn cloud(p: vec2f) -> f32 { return noise(p) * 0.55 + noise(p * 2.1 + 5.0) * 0.30 + noise(p * 4.3 + 2.0) * 0.15; }
fn over(c: vec3f, a: f32) { out = vec4f(mix(out.rgb, c, a / max(a + out.a * (1.0 - a), 0.0001)), a + out.a * (1.0 - a)); }
fn fill(d: f32) -> f32 { return clamp(0.5 - d / px, 0.0, 1.0); }

/** The nearest point of the curve a, b, c: its distance, where along the curve it is, and on which side p lies. */
fn curve(p: vec2f, a: vec2f, b: vec2f, c: vec2f) -> vec3f {
  let e = b - a; let f = a - 2.0 * b + c + vec2f(0.001, 0.0); let g = e * 2.0; let d = a - p;
  let kk = 1.0 / dot(f, f);
  let kx = kk * dot(e, f); let ky = kk * (2.0 * dot(e, e) + dot(d, f)) / 3.0; let kz = kk * dot(d, e);
  let m = ky - kx * kx; let n = kx * (2.0 * kx * kx - 3.0 * ky) + kz;
  let h = n * n + 4.0 * m * m * m;
  var t: f32;
  if (h >= 0.0) {
    let s = sqrt(h); let x = (vec2f(s, -s) - n) * 0.5;
    let v = sign(x) * pow(abs(x), vec2f(1.0 / 3.0));
    t = clamp(v.x + v.y - kx, 0.0, 1.0);
  } else {
    let z = sqrt(-m); let v = acos(clamp(n / (m * z * 2.0), -1.0, 1.0)) / 3.0;
    let co = cos(v); let si = sin(v) * 1.732050808;
    let r = clamp(vec2f(co + co, -si - co) * z - kx, vec2f(0.0), vec2f(1.0));
    let q0 = d + (g + f * r.x) * r.x; let q1 = d + (g + f * r.y) * r.y;
    t = select(r.y, r.x, dot(q0, q0) < dot(q1, q1));
  }
  let q = d + (g + f * t) * t;
  let along = e + f * t;
  return vec3f(length(q), t, sign(along.x * q.y - along.y * q.x));
}

/** How yellow the leaves are: after too much water, a little. */
fn tired(c: vec3f) -> vec3f { return mix(c, vec3f(0.42, 0.33, 0.05), 0.42 * smoothstep(1.0, 1.35, uniforms.water)); }

/** The window, as something shiny sees it: two panes, and the room beside them. */
fn room(r: vec3f, blur: f32) -> f32 {
  let q = vec2f(r.x + 0.52, r.y - 0.46);
  let pane = (1.0 - smoothstep(-blur, blur, abs(q.x) - 0.25)) * (1.0 - smoothstep(-blur, blur, abs(q.y) - 0.30));
  return 0.07 + 0.10 * max(r.y, 0.0) + pane * (1.0 - 0.7 * (1.0 - smoothstep(0.0, 0.03 + blur, abs(q.x))));
}

/** Lays a piece of a leaf over what is there: d its outline, n where it faces, thin how much light comes through. */
fn lay(d: f32, n0: vec3f, c: vec3f, gloss: f32, thin: f32, depth: f32) {
  let a = clamp(0.5 - d / (px + 1.1 * (1.0 - depth) * (1.0 - depth)), 0.0, 1.0);
  if (a <= 0.0) { return; }
  let n = normalize(n0); let l = normalize(L);
  let base = tired(c);
  let face = dot(n, l);
  let deep = ground * (0.40 + 0.60 * depth) * shaded;
  var light = base * (2.75 * pow(max(face, 0.0), 1.5) * vec3f(1.0, 0.94, 0.80) + (0.07 + 0.11 * n.y + 0.07 * n.z) * vec3f(0.95, 0.98, 1.05)) * deep;
  // From behind, the light comes through, yellower.
  light += thin * (base * vec3f(1.35, 1.15, 0.35) + base * base) * (0.35 + max(-face, 0.0)) * deep;
  let r = reflect(vec3f(0.0, 0.0, -1.0), n);
  let near = 0.045 + 0.7 * pow(1.0 - clamp(n.z, 0.0, 1.0), 4.0);
  light += near * room(r, mix(0.55, 0.07, gloss)) * mix(0.8, 7.0, gloss) * deep;
  // The cut edge is a little lighter than the leaf.
  light += base * 0.55 * smoothstep(-1.3, -0.3, d) * max(l.y * 0.6 + 0.3, 0.0);
  over(light, a);
}
/** What a leaf takes from the light of those behind it, or in the first round from the wall. */
fn dim(d: f32, depth: f32) {
  if (on_wall) { taken = max(taken, smoothstep(9.0, -9.0, d) * (0.55 + 0.45 * depth)); }
  else { out = vec4f(out.rgb * (1.0 - 0.52 * smoothstep(4.0, -4.0, d)), out.a); }
}
fn beside(p: vec2f) -> vec2f { return p + select(vec2f(-4.0, 5.0), vec2f(-15.0, 11.0), on_wall); }

/** Where a leaf faces: k from curve, w its half width, lean along it, dish across it, fold at its middle rib. */
fn facing(k: vec3f, a: vec2f, b: vec2f, c: vec2f, w: f32, lean: f32, dish: f32, fold: f32) -> vec3f {
  let along = normalize((b - a) * (1.0 - k.y) + (c - b) * k.y + vec2f(0.0001, 0.0));
  let across = vec2f(-along.y, along.x) * k.z;
  let s = clamp(k.x / max(w, 0.1), 0.0, 1.0);
  return vec3f(across * (-dish * s - fold * smoothstep(0.0, 0.12, s)) - along * lean, 1.0);
}

fn stalk(p: vec2f, a: vec2f, b: vec2f, c: vec2f, w: f32, color: vec3f, depth: f32) {
  if (on_wall) { return; }
  let k = curve(p, a, b, c);
  if (k.x > w + 2.0) { return; }
  let along = normalize((b - a) * (1.0 - k.y) + (c - b) * k.y + vec2f(0.0001, 0.0));
  let s = clamp(k.x / w, 0.0, 1.0) * k.z;
  lay(k.x - w, vec3f(vec2f(-along.y, along.x) * s * 1.6, 1.0), color, 0.25, 0.05, depth);
}

fn snakeWidth(t: f32, w: f32) -> f32 { return w * (0.66 + 0.34 * sin(3.14 * min(t * 1.15, 1.0))) * sqrt(max(1.0 - pow(t, 3.4), 0.0)); }
fn snake(p: vec2f, y: f32) {
  let slack = 1.0 - uniforms.perk;
  let blades = array<vec4f, 8>(
    vec4f(-8.0, -34.0, 118.0, 8.5), vec4f(9.0, 38.0, 106.0, 8.5), vec4f(3.0, 10.0, 158.0, 10.0), vec4f(-6.0, -17.0, 142.0, 10.0),
    vec4f(8.0, 24.0, 134.0, 10.0), vec4f(-13.0, -45.0, 78.0, 8.5), vec4f(14.0, 47.0, 66.0, 8.0), vec4f(0.0, -3.0, 98.0, 10.5));
  for (var i = 0; i < 8; i++) {
    let v = blades[i];
    let lean = v.y * (1.0 + 0.55 * slack);
    let depth = f32(i) / 7.0;
    let a = vec2f(v.x, y - 1.5 + 2.0 * (1.0 - depth)); let b = vec2f(v.x + lean * 0.10, y + v.z * 0.55); let c = vec2f(v.x + lean, y + v.z * (1.0 - 0.07 * slack));
    let ks = curve(beside(p), a, b, c); dim(ks.x - snakeWidth(ks.y, v.w), depth);
    if (on_wall) { continue; }
    let k = curve(p, a, b, c); let w = snakeWidth(k.y, v.w); let d = k.x - w;
    if (d > 2.0) { continue; }
    let s = k.x * k.z / max(w, 0.1);
    let f = f32(i);
    // Bands that never quite close, wavering across the blade.
    let q = vec2f(k.y * v.z * 0.24 + f * 9.0 + 0.9 * noise(vec2f(s * 4.5, f * 3.0 + k.y * 4.0)) + 0.35 * noise(vec2f(s * 15.0, f)), s * 0.35 + f);
    let band = smoothstep(0.34, 0.62, noise(q));
    let grain = noise(vec2f(k.y * v.z * 0.10, s * 16.0 + f * 5.0));
    var col = mix(vec3f(0.018, 0.060, 0.034), vec3f(0.115, 0.205, 0.105), band * (0.65 + 0.35 * grain)) * (0.85 + 0.3 * grain);
    col = mix(col, vec3f(0.56, 0.50, 0.16) * (0.80 + 0.3 * grain), smoothstep(-1.9, -1.3, d + 1.1 * (noise(vec2f(k.y * v.z * 0.12, f + 20.0)) - 0.5)));
    // The blade is a trough that turns as it grows.
    var n = facing(k, a, b, c, w, 0.10 - 0.35 * k.y, -0.85, 0.0);
    let turn = sin(k.y * 2.6 + f * 1.9) * 0.85; n.x += turn - 0.25;
    shaded = 0.72 + 0.28 * hash(vec2f(f, 12.0));
    lay(d, n + vec3f(0.0, (grain - 0.5) * 0.10, 0.0), col, 0.52, 0.05, 0.25 + 0.75 * depth);
  }
}

fn pilea(p: vec2f, y: f32) {
  let slack = 1.0 - uniforms.perk;
  let heart = vec2f(0.0, y + 26.0);
  stalk(p, vec2f(0.0, y - 1.0), vec2f(2.0, y + 14.0), heart + vec2f(0.0, 12.0), 2.9, vec3f(0.150, 0.095, 0.050), 0.6);
  let discs = array<vec3f, 13>(
    vec3f(-0.30, 100.0, 14.5), vec3f(0.36, 97.0, 14.5), vec3f(-0.92, 82.0, 15.5), vec3f(0.98, 80.0, 15.5), vec3f(0.03, 84.0, 17.5),
    vec3f(-1.46, 60.0, 14.5), vec3f(1.52, 58.0, 14.5), vec3f(-0.56, 68.0, 18.5), vec3f(0.64, 66.0, 18.5), vec3f(-1.18, 44.0, 16.0),
    vec3f(1.22, 42.0, 15.5), vec3f(0.26, 45.0, 18.0), vec3f(-0.42, 37.0, 16.5));
  let poses = array<vec3f, 13>(
    vec3f(0.80, -0.5, 1.0), vec3f(0.35, 2.4, 0.0), vec3f(0.30, -2.2, 0.0), vec3f(0.93, 0.5, 0.0), vec3f(0.62, 0.1, 1.0),
    vec3f(0.55, -2.6, 0.0), vec3f(0.72, 2.1, 0.0), vec3f(0.42, -2.0, 0.0), vec3f(0.25, 2.8, 0.0), vec3f(0.90, -2.2, 0.0),
    vec3f(0.50, 2.7, 0.0), vec3f(0.70, 2.9, 0.0), vec3f(0.33, -2.7, 0.0));
  for (var i = 0; i < 13; i++) {
    let v = discs[i]; let f = f32(i);
    // How far each disc is tilted, which way, and whether the light comes through it.
    let pose = poses[i];
    let side = select(-1.0, 1.0, v.x > 0.0);
    let a = v.x + side * slack * (0.16 + 0.18 * abs(v.x));
    let depth = f / 12.0;
    let to = heart + vec2f(sin(a), cos(a)) * v.y;
    let bend = heart + vec2f(sin(v.x * 0.72), cos(v.x * 0.72)) * v.y * 0.62;
    // The disc stands on its stalk like a tilted plate.
    let way = pose.y - side * 0.4 * slack; let tip = vec2f(sin(way), cos(way)); let tilt = min(pose.x + 0.12 * slack, 0.95);
    let flat = sqrt(1.0 - tilt * tilt);
    let mid = to + tip * v.z * 0.20 * flat;
    let ps = beside(p) - mid;
    let es = vec2f(dot(ps, tip) / flat, dot(ps, vec2f(-tip.y, tip.x)));
    dim(length(es) - v.z, depth);
    if (on_wall) { continue; }
    stalk(p, heart + vec2f(0.0, 12.0 - f * 1.3), bend, to, 1.05, mix(vec3f(0.16, 0.20, 0.07), vec3f(0.30, 0.34, 0.13), depth), depth);
    let q = p - mid;
    let e = vec2f(dot(q, tip) / flat, dot(q, vec2f(-tip.y, tip.x)));
    let turn = atan2(e.y, e.x);
    let r = v.z * (1.0 + 0.020 * sin(turn * 3.0 + f) + 0.012 * sin(turn * 7.0 + f * 2.0));
    let d = (length(e) - r) * mix(flat, 1.0, 0.5);
    if (d > 2.0) { continue; }
    let u = length(e) / r;
    // Veins run out from where the stalk meets the leaf.
    let c = e + vec2f(v.z * 0.20 / flat, 0.0); let ray = atan2(c.y, c.x); let far = length(c) / v.z;
    let vein = exp(-pow(abs(fract(ray * 1.114 + 0.5) - 0.5) * 6.0 * far, 2.0) * 9.0) * smoothstep(1.15, 0.2, far);
    let spot = smoothstep(0.13, 0.07, far);
    var col = mix(vec3f(0.050, 0.140, 0.040), vec3f(0.105, 0.265, 0.060), clamp(depth * 0.8 + 0.4 * (cloud(e * 0.12 + f * 7.0) - 0.5), 0.0, 1.0));
    col = mix(col, vec3f(0.28, 0.42, 0.16), 0.30 * vein + 0.85 * spot);
    let dome = e / r * (0.42 * u * u + 0.10) + 0.10 * vec2f(sin(ray * 7.0), cos(ray * 7.0)) * vein + 0.16 * (vec2f(cloud(e * 0.13 + f), cloud(e * 0.13 + f + 9.0)) - 0.5);
    let n2 = tip * (tilt + dome.x) + vec2f(-tip.y, tip.x) * dome.y;
    shaded = 0.66 + 0.34 * step(v.x, 0.3);
    if (pose.z > 0.5) {
      // Seen from below, the sun on its other side: it glows, and the veins are dark.
      let through = mix(vec3f(0.075, 0.170, 0.020), vec3f(0.150, 0.265, 0.035), cloud(e * 0.10 + f)) * (1.0 - 0.40 * vein) * (1.0 - 0.35 * spot);
      shaded = 1.0; ground = 1.0;
      lay(d, vec3f(n2 * 0.4, flat), through, 0.20, 0.55, 1.0);
    } else { lay(d, vec3f(n2, flat), col, 0.70, 0.18, 0.2 + 0.8 * depth); }
  }
}

fn rubberWidth(t0: f32, w: f32) -> f32 {
  let t = clamp((t0 - 0.10) / 0.90, 0.0, 1.0);
  return max(1.1 * (1.0 - smoothstep(0.2, 0.9, t0)), w * pow(max(sin(3.14159 * pow(t, 0.86)), 0.0), 0.72));
}
fn rubber(p: vec2f, y: f32) {
  let slack = 1.0 - uniforms.perk;
  stalk(p, vec2f(-2.0, y - 1.0), vec2f(6.0, y + 62.0), vec2f(-1.0, y + 136.0), 2.7, vec3f(0.115, 0.062, 0.038), 0.6);
  let leaves = array<vec4f, 9>(
    vec4f(128.0, 0.30, 44.0, 11.0), vec4f(112.0, -0.62, 62.0, 16.0), vec4f(98.0, 0.86, 66.0, 17.5), vec4f(78.0, -1.02, 68.0, 18.5),
    vec4f(62.0, 1.14, 68.0, 18.5), vec4f(44.0, -1.28, 62.0, 17.0), vec4f(30.0, 1.40, 56.0, 15.5), vec4f(84.0, 0.16, 52.0, 15.0), vec4f(50.0, -0.36, 48.0, 14.0));
  for (var i = 0; i < 9; i++) {
    let v = leaves[i]; let f = f32(i);
    let side = select(-1.0, 1.0, v.y > 0.0);
    let turn = v.y + side * slack * 0.42;
    let depth = f / 8.0;
    let a = vec2f(2.4 * sin(v.x / 136.0 * 3.14) - 1.0, y + v.x);
    let c = a + vec2f(sin(turn), cos(turn)) * v.z;
    let b = a + vec2f(sin(turn - side * 0.30), cos(turn - side * 0.30)) * v.z * 0.55;
    let ks = curve(beside(p), a, b, c); dim(ks.x - rubberWidth(ks.y, v.w), depth);
    if (on_wall) { continue; }
    let k = curve(p, a, b, c); let w = rubberWidth(k.y, v.w); let d = k.x - w + 0.25;
    if (d > 2.0) { continue; }
    let s = k.x * k.z / max(w, 0.1);
    // Fine side veins, nearly straight across.
    let vein = pow(abs(sin((k.y * 13.0 - abs(s) * 1.3 + 0.08 * f) * 3.14159)), 9.0);
    var col = vec3f(0.020, 0.060, 0.034) * (0.80 + 0.5 * cloud(vec2f(k.y * 5.0, s * 2.0 + f * 4.0)));
    col = mix(col, vec3f(0.060, 0.125, 0.060), 0.05 + 0.16 * vein);
    let rib = 0.85 * (1.0 - smoothstep(0.30, 0.30 + max(px, 0.45), k.x)) * smoothstep(0.98, 0.70, k.y);
    col = mix(col, vec3f(0.30, 0.26, 0.10), rib);
    var n = facing(k, a, b, c, w, mix(-0.30, 0.62, k.y) + 0.12 * sin(f * 2.3), 0.52, -0.30);
    shaded = select(1.0, 0.60, v.y > 0.0 && i != 7 && i != 2);
    n += vec3f(0.45 * sin(f * 1.7 + 0.6), 0.10 + 0.02 * vein, 0.0) + vec3f(0.14 * (cloud(p * 0.07 + f * 3.0) - 0.5), 0.14 * (cloud(p * 0.07 + f * 3.0 + 40.0) - 0.5), 0.0);
    lay(d, n, col, 0.86, 0.02, 0.2 + 0.8 * depth);
  }
  if (on_wall) { return; }
  // The next leaf, still rolled up.
  let a = vec2f(-1.0, y + 132.0); let b = vec2f(-2.0, y + 152.0); let c = vec2f(-6.0, y + 172.0);
  let k = curve(p, a, b, c); let w = 2.9 * sqrt(max(1.0 - k.y * k.y, 0.0)) * (0.7 + 0.3 * sin(k.y * 3.0)) + 0.2;
  lay(k.x - w, facing(k, a, b, c, w, 0.0, -1.4, 0.0), vec3f(0.200, 0.040, 0.025) * (0.7 + 0.6 * noise(vec2f(k.y * 4.0, k.x * k.z * 1.5))), 0.55, 0.10, 1.0);
}

fn spiderWidth(t: f32) -> f32 { return 3.9 * (0.55 + 0.45 * sin(3.14 * min(t * 1.2, 1.0))) * sqrt(max(1.0 - pow(t, 2.6), 0.0)) + 0.15; }
fn spider(p: vec2f, y: f32) {
  let slack = 1.0 - uniforms.perk;
  let leaves = array<vec4f, 15>(
    vec4f(-26.0, 126.0, -58.0, 92.0), vec4f(30.0, 122.0, 64.0, 84.0), vec4f(-8.0, 138.0, -22.0, 128.0), vec4f(12.0, 134.0, 32.0, 116.0),
    vec4f(-44.0, 104.0, -84.0, 44.0), vec4f(46.0, 98.0, 86.0, 36.0), vec4f(-54.0, 74.0, -88.0, 0.0), vec4f(56.0, 70.0, 84.0, -8.0),
    vec4f(-24.0, 98.0, -50.0, 70.0), vec4f(26.0, 92.0, 54.0, 58.0), vec4f(-46.0, 54.0, -66.0, -14.0), vec4f(46.0, 50.0, 64.0, -20.0),
    vec4f(4.0, 104.0, 12.0, 92.0), vec4f(-22.0, 66.0, -44.0, 34.0), vec4f(22.0, 62.0, 42.0, 26.0));
  for (var i = 0; i < 15; i++) {
    let v = leaves[i]; let f = f32(i);
    let far = abs(v.z) / 88.0; let depth = f / 14.0;
    let c = vec2f(v.z * (1.0 - 0.10 * slack), y + v.w - slack * (12.0 + 26.0 * far));
    let b = vec2f(v.x * (1.0 + 0.10 * slack), y + v.y * (1.0 - 0.17 * slack));
    let a = vec2f(v.x * 0.10, y - 1.0);
    let ks = curve(beside(p), a, b, c); dim(ks.x - spiderWidth(ks.y), depth * 0.7);
    if (on_wall) { continue; }
    let k = curve(p, a, b, c); let w = spiderWidth(k.y); let d = k.x - w;
    if (d > 2.0) { continue; }
    let s = k.x * k.z / w;
    let line = noise(vec2f(k.y * 3.0, s * 9.0 + f * 5.0));
    var col = mix(vec3f(0.060, 0.150, 0.030), vec3f(0.150, 0.300, 0.060), 0.35 + 0.6 * depth) * (0.75 + 0.5 * line);
    col = mix(col, vec3f(0.50, 0.52, 0.24) * (0.75 + 0.4 * line), 1.0 - smoothstep(w * 0.34 - 0.3, w * 0.34 + 0.4, k.x + 1.1 * (line - 0.5)));
    // It arches over: up it faces the lamp, down it turns away.
    let n = facing(k, a, b, c, w, mix(-0.55, 0.70, k.y), -0.55, 0.10) + vec3f(0.0, 0.25, 0.0);
    shaded = mix(1.0, 0.62, smoothstep(-10.0, 60.0, p.x));
    lay(d, n + vec3f(-0.25, 0.0, 0.0), col, 0.34, 0.34, 0.25 + 0.75 * depth);
  }
}
fn plant(kind: i32, p: vec2f, y: f32) {
  if (kind == 0) { snake(p, y); } else if (kind == 1) { pilea(p, y); } else if (kind == 2) { rubber(p, y); } else { spider(p, y); }
}

/** Earth: crumbs of every size with light on their upper sides. */
fn earth(p: vec2f) -> f32 { return cloud(p * 0.20) * 2.2 + noise(p * 0.62) * 1.5 + noise(p * 1.35) * 0.9 + noise(p * 2.7) * 0.4; }

fn shade(uv: vec2f) -> vec4f {
  let unit = min(nsh.size.x / 190.0, nsh.size.y / 276.0);
  px = 1.0 / (unit * nsh.scale) * 1.2;
  let p = vec2f((uv.x - 0.5) * nsh.size.x, (1.0 - uv.y) * nsh.size.y) / unit;
  let kind = i32(uniforms.kind + 0.5);
  // The glass: its height, how wide it is at the foot and at the rim, and its belly.
  let glasses = array<vec4f, 4>(vec4f(80.0, 35.0, 35.0, 0.0), vec4f(70.0, 30.0, 34.0, 11.0), vec4f(86.0, 29.0, 40.0, 0.0), vec4f(72.0, 36.0, 32.0, 7.0));
  let g = glasses[kind];
  // It is seen from a little above: every level is an ellipse this flat.
  let flat = 0.15;
  let foot = 5.0;
  let up = clamp((p.y - foot) / g.x, 0.0, 1.0);
  let corner = 1.0 - 0.16 * pow(clamp(1.0 - (p.y - foot + 5.0) / 9.0, 0.0, 1.0), 2.0);
  let wide = (mix(g.y, g.z, up) + g.w * sin(3.14159 * up)) * corner;
  let u = p.x / wide; let arc = sqrt(max(1.0 - u * u, 0.0));
  let rim = g.z; let top = foot + g.x;
  let side = abs(p.x) - wide;
  let front = p.y - top + rim * flat * sqrt(max(1.0 - p.x * p.x / (rim * rim), 0.0));
  let below = foot - g.y * corner * flat * arc - p.y;
  let body = max(max(side, front), below);
  let bed = foot + 20.0; let level = foot + g.x - 12.0;

  // The wall loses the light the plant takes, then the shelf what the glass takes.
  out = vec4f(0.0); taken = 0.0; ground = 1.0; shaded = 1.0; on_wall = true;
  plant(kind, p, level);
  let edge = min(min(uv.x, 1.0 - uv.x) * 9.0, min(uv.y * 9.0, 1.0));
  over(vec3f(0.020, 0.008, 0.006), 0.50 * taken * clamp(edge, 0.0, 1.0) * smoothstep(4.0, 24.0, p.y));
  let s = (p - vec2f(12.0, 2.0)) / vec2f(g.y + 22.0, 7.0);
  over(vec3f(0.016, 0.008, 0.005), 0.72 * smoothstep(1.0, 0.15, length(s)));
  // Light gathered by the glass falls beside it.
  let glow = (p - vec2f(g.y + 12.0, 1.8)) / vec2f(17.0, 2.0);
  over(vec3f(0.95, 0.55, 0.28), 0.40 * exp(-dot(glow, glow) * 2.0));
  on_wall = false;

  // Behind the plant: the far side of the glass and the earth's top.
  let rr = vec2f(rim, rim * flat); let rq = vec2f(p.x, p.y - top); let rk = length(rq / rr);
  let ring = rk * (rk - 1.0) / max(length(rq / (rr * rr)), 0.0001);
  let back = max(side, p.y - top - rim * flat * sqrt(max(1.0 - p.x * p.x / (rim * rim), 0.0)));
  over(vec3f(0.115, 0.050, 0.034), 0.26 * fill(max(back, below)));
  // The rim: a flat ring of glass, that catches the window at its left and a little at its right.
  let turn = atan2(p.y - top, p.x * flat);
  let catches = 0.10 + 0.95 * pow(max(cos(turn - 2.75), 0.0), 5.0) + 0.40 * pow(max(cos(turn + 0.55), 0.0), 14.0);
  let face = fill(abs(ring + 1.2) - 1.25);
  if (p.y > top) { over(mix(vec3f(0.16, 0.085, 0.065), vec3f(0.93, 0.92, 0.90), catches), (0.42 + 0.45 * catches) * face); }
  // The wall is thick, and bends the light: what touches it inside seems to reach its outside.
  let inner = wide - 0.9;
  let q = vec2f(p.x / inner, (p.y - level) / (inner * flat));
  let disc = (length(q) - 1.0) * inner * flat + 1.6 * (noise(vec2f(p.x * 0.22, 5.0)) - 0.5) * step(level, p.y);
  let bedded = max(disc, side + 1.0);
  let damp = smoothstep(0.02, 0.10, uniforms.water);
  let dry = vec3f(0.235, 0.135, 0.075); let wet = vec3f(0.030, 0.016, 0.010);
  {
    let e = 0.5; let m = vec2f(p.x, p.y / flat * 0.55);
    let n = normalize(vec3f(earth(m - vec2f(e, 0.0)) - earth(m + vec2f(e, 0.0)), 1.1, 0.9 + earth(m) - earth(m + vec2f(0.0, e))));
    let c = mix(dry, wet, 0.25 + 0.75 * damp * smoothstep(0.30, 0.55, uniforms.water)) * (0.7 + 0.12 * earth(m));
    over(c * (0.25 + 1.5 * max(dot(n, normalize(L)), 0.0)) * (0.55 + 0.45 * smoothstep(-0.9, 0.5, q.x)), fill(bedded));
  }
  ground = mix(0.22, 1.0, smoothstep(level - 4.0, level + 40.0, p.y));
  plant(kind, p, level);

  // In front of the roots, through the glass: earth, dark as far down as it is wet, and the stones under it.
  let v = clamp(p.x / inner, -1.0, 1.0); let bow = sqrt(1.0 - v * v);
  let round = vec2f(asin(v * 0.80) * inner * 0.95, p.y + inner * flat * bow);
  let crest = level + 2.6 * (cloud(vec2f(round.x * 0.11, 2.0 + uniforms.kind * 3.0)) - 0.55);
  let within = max(max(abs(p.x) - inner, foot + 4.6 - round.y), round.y - crest);
  let here = fill(within);
  if (here > 0.0) {
    let e = 0.45;
    let relief = vec2f(earth(round - vec2f(e, 0.0)) - earth(round + vec2f(e, 0.0)), earth(round - vec2f(0.0, e)) - earth(round + vec2f(0.0, e)));
    let n = normalize(vec3f(v * 0.8 + relief.x * 0.62, relief.y * 0.62, bow + 0.15));
    let reach = level + 4.0 - uniforms.water * (level + 4.0 - bed);
    let creep = (cloud(vec2f(round.x * 0.075, uniforms.kind * 7.0)) - 0.5) * 17.0 * smoothstep(0.0, 0.15, uniforms.water) * smoothstep(1.0, 0.85, uniforms.water);
    let drop = round.y - reach + creep + 2.2 * (noise(round * 0.42) - 0.5);
    // Dark where it is wet, and a damp seam below, that is on its way.
    let wetness = 0.72 * smoothstep(-1.2, 1.4, drop) + 0.28 * smoothstep(-7.0, 1.0, drop);
    let grid = floor(round / 6.5); let seat = (grid + 0.25 + 0.5 * vec2f(hash(grid + 3.0), hash(grid + 8.0))) * 6.5;
    let speck = smoothstep(0.3, -0.3, length((round - seat) * vec2f(1.0, 1.25)) - 1.5 * hash(grid + 40.0)) * step(0.62, hash(grid + 61.0));
    var c = mix(dry, wet, max(wetness, 0.35 * smoothstep(3.0, 0.0, crest - round.y))) * (0.55 + 0.16 * earth(round));
    c = mix(c, vec3f(0.62, 0.58, 0.52) * mix(1.0, 0.55, wetness), speck * 0.8);
    var gloss = 0.07 * wetness;
    var m = n;
    // The stones: every one the cell around a point, round and washed.
    let shore = bed + (noise(vec2f(round.x * 0.20, 3.0)) - 0.5) * 3.5;
    if (round.y < shore) {
      // Of every size: the grid they lie on is stretched here and squeezed there.
      let cell = round / vec2f(6.6, 5.0) + 1.5 * vec2f(cloud(round * 0.050), cloud(round * 0.050 + 9.0));
      var near = 9.0; var next = 9.0; var which = vec2f(0.0); var off = vec2f(0.0);
      for (var j = -1; j <= 1; j++) { for (var i = -1; i <= 1; i++) {
        let o = floor(cell) + vec2f(f32(i), f32(j));
        let w = cell - o - 0.5 - (vec2f(hash(o), hash(o + 17.0)) - 0.5) * 0.92; let d = length(w * vec2f(1.0, 0.85 + 0.4 * hash(o + 29.0)));
        if (d < near) { next = near; near = d; which = o; off = w; } else if (d < next) { next = d; }
      } }
      let gap = smoothstep(0.03, 0.26, min((next - near) * 1.1, 0.78 - near));
      let tone = hash(which + 5.0);
      c = mix(mix(vec3f(0.110, 0.108, 0.112), vec3f(0.560, 0.520, 0.460), tone * tone), vec3f(0.330, 0.170, 0.105), step(0.80, hash(which + 77.0)) * 0.8) * (0.75 + 0.45 * cloud(round * 0.5 + which)) * mix(0.10, 1.0, gap);
      m = normalize(vec3f(off * 1.5 + vec2f(v * 0.6, 0.0), 0.62)); gloss = 0.30 * gap;
      // Water that has nowhere to go stands between them.
      let pool = max(uniforms.water - 1.0, 0.0) / 0.35 * (bed - foot + 4.0) + foot + 3.0;
      let sunk = smoothstep(0.5, -0.5, round.y - pool) * smoothstep(1.0, 1.02, uniforms.water);
      c = mix(c, c * vec3f(0.30, 0.55, 0.62) + vec3f(0.004, 0.022, 0.030), sunk);
      c += vec3f(0.35, 0.50, 0.52) * exp(-pow((round.y - pool) / 0.7, 2.0)) * smoothstep(1.0, 1.02, uniforms.water);
    }
    let light = c * (0.24 + 1.75 * max(dot(m, normalize(L)), 0.0) * vec3f(1.0, 0.95, 0.86));
    let shine = pow(max(dot(m, normalize(normalize(L) + vec3f(0.0, 0.0, 1.0))), 0.0), 40.0) * gloss;
    over((light + shine) * mix(0.30, 1.0, smoothstep(0.0, 0.42, bow)) * (1.10 - 0.38 * smoothstep(-0.4, 1.0, v)), here);
  }

  // The glass itself. It has no outline: at the sides its thick wall gathers the room into narrow bands, lit at the left,
  // dark at the right, and at the foot it is a solid lens.
  let glass = fill(body);
  if (glass > 0.0) {
    let h = (p.y - foot) / g.x;
    let waver = 0.02 * (noise(vec2f(h * 5.0, uniforms.kind * 9.0 + sign(u) * 3.0)) - 0.5);
    let s = clamp((abs(u) + waver - 0.86) / 0.14, 0.0, 1.0);
    let air = smoothstep(level - 1.0, level + 5.0, round.y);
    let left = step(u, 0.0);
    // The far wall and the clay behind it, squeezed and turned round.
    over(mix(vec3f(0.050, 0.022, 0.016), vec3f(0.270, 0.095, 0.055), smoothstep(0.75, 0.30, s)), smoothstep(0.0, 0.35, s) * mix(0.42, 0.78, air) * glass);
    let bright = exp(-pow((s - 0.60) / 0.13, 2.0)) * mix(0.16, 0.72, left) + exp(-pow((s - 0.93) / 0.06, 2.0)) * mix(0.30, 0.12, left);
    over(vec3f(0.96, 0.90, 0.84), bright * (0.45 + 0.55 * smoothstep(0.0, 0.5, h) * smoothstep(1.02, 0.80, h)) * glass);
    // The window on its shoulder: it follows the round, strongest at its edge, and fades inwards.
    let x = (u + 0.70) / 0.22 + 0.10 * (h - 0.5);
    let pane = smoothstep(0.0, 0.10, x) * smoothstep(1.0, 0.55, x) * smoothstep(0.24, 0.30, h) * smoothstep(0.90, 0.84, h) * smoothstep(0.004, 0.022, abs(h - 0.60 + 0.03 * x));
    over(vec3f(1.0, 0.97, 0.92), 0.40 * pane * (1.0 - 0.75 * clamp(x, 0.0, 1.0)) * (0.55 + 0.45 * h) * glass);
    let sheen = smoothstep(0.10, 0.0, abs(u - 0.66)) * smoothstep(0.15, 0.45, h) * smoothstep(0.95, 0.70, h);
    over(vec3f(1.0, 0.92, 0.84), 0.07 * sheen * glass);
    // The solid foot: walnut and stones seen through it, upside down, and a thread of light where it stands.
    let low = smoothstep(foot + 5.2, foot + 4.2, round.y);
    let deep = clamp((round.y - foot) / 5.0, 0.0, 1.0);
    let through = mix(vec3f(0.230, 0.120, 0.062), vec3f(0.060, 0.045, 0.042), smoothstep(0.25, 0.75, deep + 0.12 * sin(u * 9.0)));
    over(through * (0.7 + 0.9 * exp(-pow((u - 0.45) / 0.28, 2.0))), 0.88 * low * glass);
    over(vec3f(1.0, 0.86, 0.68), low * glass * (0.65 * exp(-pow((deep - 0.18) / 0.10, 2.0)) * (0.25 + 0.75 * exp(-pow((u - 0.35) / 0.40, 2.0))) + 0.45 * exp(-pow((deep - 0.88) / 0.10, 2.0)) * exp(-pow((u + 0.45) / 0.35, 2.0))));
  }
  if (p.y <= top) { over(mix(vec3f(0.16, 0.085, 0.065), vec3f(0.95, 0.94, 0.92), catches), (0.40 + 0.48 * catches) * face); }
  let c = out.rgb * (1.0 + out.rgb * 0.1) / (1.0 + out.rgb * 0.40);
  return vec4f(pow(max(c * 1.12, vec3f(0.0)), vec3f(1.0 / 2.2)), out.a);
}`;

// ---------------------------------------------------------------- the plants

type Kind = { id: string; name: string; days: number; left: number };

/** `days`: how long a full watering lasts. `left`: the days until the next one, negative when it is late. */
const PLANTS: Kind[] = [
  { id: "snake", name: "Snake plant", days: 21, left: 13 },
  { id: "pilea", name: "Pilea", days: 7, left: 0 },
  { id: "rubber", name: "Rubber plant", days: 10, left: 4 },
  { id: "spider", name: "Spider plant", days: 6, left: -2 },
];

/** From dry to the stones, the wait there, and from there to as much as the glass takes. */
const POUR = 1700;
const WAIT = 800;
const SPILL = 1100;
const MOST = 1.35;

const DAY = 86_400_000;
const date = (left: number) => new Date(Date.now() + left * DAY).toDateString().slice(0, 10).replace(/^(\w+) /, "$1, ").replace(" 0", " ");
const soon = (left: number) => (left === 1 ? "Tomorrow" : `In ${left} days`);

/** How upright the leaves are at a level of water. */
const upright = (water: number, left: number) => (left < 0 ? 0 : water > 1 ? 1 - (water - 1) * 1.6 : Math.min(1, 0.3 + water * 1.2));

type Stage = "rest" | "pouring" | "enough" | "over";

function createPlant(kind: Kind, onWatered: (plant: Plant, before: number) => void) {
  const level = (left: number) => Math.max(0, left / kind.days);
  const left = signal(kind.left);
  /** The days as they were last let go of: what the rest of the app goes by. */
  const kept = signal(kind.left);
  const stage = signal<Stage>("rest");
  const hint = signal(false);
  const water = createAnimatedValue(level(kind.left));
  const perk = createAnimatedValue(upright(level(kind.left), kind.left));
  let before = kind.left;
  let from = 0;
  let since = 0;
  let next: ReturnType<typeof setTimeout> | undefined;
  let forget: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => (clearTimeout(next), clearTimeout(forget)));

  /** What the pour has come to, from the clock it runs by. */
  const poured = () => {
    const t = Date.now() - since;
    const full = Math.max(0, 1 - from) * POUR;
    if (from > 1) return Math.min(MOST, from + (Math.max(0, t - WAIT) / SPILL) * (MOST - 1));
    return t < full ? from + t / POUR : 1 + (Math.min(SPILL, Math.max(0, t - full - WAIT)) / SPILL) * (MOST - 1);
  };
  const settle = (to: number) => {
    left.set(to);
    kept.set(to);
    stage.set("rest");
    water.spring(level(to), { stiffness: 120, damping: 22 });
    const target = upright(level(to), to);
    if (reduceMotion()) perk.set(target);
    else perk.spring(target, { stiffness: 38, damping: 9 });
  };
  /** Steps the date, once for each day the water has gained, and starts what comes after the stones are reached. */
  const step = () => {
    const now = poured();
    const days = Math.floor(now * kind.days + 0.02);
    if (days > left()) left.set(days);
    const t = Date.now() - since;
    const full = Math.max(0, 1 - from) * POUR;
    if (t < full) stage.set("pouring");
    else if (t < full + WAIT) {
      if (stage() !== "enough") announce("Enough. Let go.");
      stage.set("enough");
      next = setTimeout(step, full + WAIT - t + 4);
      return;
    } else if (stage() !== "over") {
      stage.set("over");
      water.timing(MOST, { duration: SPILL * ((MOST - Math.max(1, from)) / (MOST - 1)), easing: "linear" });
      perk.timing(upright(MOST, 1), { duration: SPILL, easing: "easeOut" });
    }
    if (now < MOST) next = setTimeout(step, Math.max(16, t < full ? Math.min(((days + 1) / kind.days - now) * POUR, full - t) : 60));
  };

  const plant = {
    ...kind, left, kept, stage, hint, water, perk,
    wet: () => stage() === "over" || left() > kind.days,
    press() {
      clearTimeout(next);
      clearTimeout(forget);
      hint.set(false);
      before = left();
      from = level(before);
      since = Date.now();
      if (from < 1) {
        water.timing(1, { duration: (1 - from) * POUR, easing: "linear" });
        perk.timing(1, { duration: (1 - from) * POUR + 300, easing: "easeOut" });
      }
      step();
    },
    /** Ends the pour; false when it was too short to count. */
    release(): boolean {
      clearTimeout(next);
      if (stage() === "rest") return false;
      const days = Math.round(poured() * kind.days);
      // A tap is not a watering: it takes nothing and says what does.
      if (Date.now() - since < 220 || days <= before) {
        settle(before);
        hint.set(true);
        forget = setTimeout(() => hint.set(false), 2400);
        return false;
      }
      settle(days);
      onWatered(plant, before);
      return true;
    },
    /** For keys and screen readers, which need not hold: just enough. */
    fillUp() {
      clearTimeout(next);
      if (left() >= kind.days) {
        announce(`${kind.name} has enough`);
        return;
      }
      clearTimeout(forget);
      hint.set(false);
      before = left();
      settle(kind.days);
      onWatered(plant, before);
    },
    restore: (days: number) => settle(days),
  };
  return plant;
}
type Plant = ReturnType<typeof createPlant>;

function Label(props: { plant: Plant }) {
  const p = props.plant;
  const top = () =>
    p.stage() === "enough"
      ? "Enough, let go"
      : p.stage() === "over"
        ? "Too much"
        : p.left() < 0
          ? `${-p.left()} days late`
          : p.left() === 0
            ? "Water today"
            : date(p.left());
  const under = () => {
    if (p.hint()) return p.left() >= p.days ? "It has enough" : "Hold to water";
    if (p.stage() === "enough") return "The stones stay dry";
    if (p.wet()) return "Let it dry out first";
    return p.left() > 0 ? soon(p.left()) : `Lasts ${p.days} days`;
  };
  const color = () => (p.wet() || (p.left() < 0 && p.stage() === "rest") ? ui.late : p.stage() === "enough" ? ui.wet : ui.text);
  return (
    <View style={{ alignItems: "center", height: 76 }}>
      <Text style={{ fontSize: 14, lineHeight: 20, color: ui.mid }}>{p.name}</Text>
      <Text style={{ fontSize: 21, lineHeight: 28, fontWeight: "600", color: color() }}>{top()}</Text>
      <Text style={{ fontSize: 14, lineHeight: 20, color: ui.mid }}>{under()}</Text>
    </View>
  );
}

function Potted(props: { plant: Plant; index: number; width: number; height: number }) {
  const p = props.plant;
  // A finger or a mouse touches before it presses. A press without a touch is a key or a screen reader: when it is
  // short it asks for just enough, and Space can also be held like a finger.
  let touched = false;
  let pointed = false;
  let watered = false;
  return (
    <View onTouchStart={() => (touched = true)}>
      <Button
        accessibilityLabel={`${p.name}, ${p.left() < 0 ? `${-p.left()} days late` : p.left() === 0 ? "water today" : `next water ${date(p.left())}`}`}
        accessibilityHint="Hold Space to water. Return gives just enough."
        onPressDown={() => {
          pointed = touched;
          touched = false;
          watered = false;
          p.press();
        }}
        onPressUp={() => (watered = p.release())}
        onPress={() => {
          if (!watered && !pointed) p.fillUp();
        }}
        class={`rounded-2xl ${FOCUS}`}
        style={{ width: props.width, paddingTop: 12, userSelect: "none" }}
      >
        <Label plant={p} />
        <Shader
          source={PLANT}
          paused
          uniforms={{ kind: props.index, water: p.water, perk: p.perk }}
          style={{ width: props.width, height: props.height }}
        />
      </Button>
    </View>
  );
}

// ---------------------------------------------------------------- the screen

function App() {
  const last = signal<{ plant: Plant; before: number } | null>(null);
  const plants = PLANTS.map((kind) =>
    createPlant(kind, (plant, before) => {
      last.set({ plant, before });
      announce(`${plant.name} watered. Next: ${date(plant.left())}`);
    }),
  );
  const wide = () => windowSize().width >= 760;
  const width = () => Math.min(windowSize().width - 24, wide() ? 1120 : 480);
  const rows = () => (wide() ? [plants] : [plants.slice(0, 2), plants.slice(2)]);
  const across = () => (wide() ? 4 : 2);
  const tall = () => (wide() ? Math.min(400, (width() / 4) * 1.46) : (width() / 2) * 1.42);
  /** Where the first shelf's row begins on the wall. */
  const first = signal(72);
  const thirsty = () => plants.filter((p) => p.kept() <= 0).length;
  const title = () =>
    thirsty() ? `${thirsty()} to water today` : `Nothing to water until ${date(Math.min(...plants.map((p) => p.kept())))}`;
  return (
    <Scroll
      style={{ flex: 1, backgroundColor: ui.wall }}
      contentStyle={{ flexGrow: 1, alignItems: "center", justifyContent: "center", paddingVertical: 20 }}
    >
      <Shader
        source={WALL}
        paused
        uniforms={{ first: first(), each: tall() + 120, rows: rows().length }}
        style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0 }}
      />
      <View style={{ width: width() }} onLayout={(e) => first.set(e.bounds.origin.y + 52)}>
        <View
          style={{
            height: 44,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingHorizontal: 12,
            marginBottom: 8,
          }}
        >
          <Text role="header" style={{ fontSize: 20, lineHeight: 28, fontWeight: "600", color: ui.text }}>
            {title()}
          </Text>
          <If when={last()}>
            <Button
              accessibilityLabel={`Undo watering ${last()?.plant.name}`}
              onPress={() => {
                const was = last();
                last.set(null);
                was?.plant.restore(was.before);
              }}
              class={`h-11 justify-center rounded-full bg-[#fff6ee]/14 px-5 transition duration-150 hover:bg-[#fff6ee]/20 active:scale-[0.97] ${FOCUS}`}
            >
              <Text style={{ fontSize: 15, fontWeight: "600", color: ui.text }}>Undo</Text>
            </Button>
          </If>
        </View>
        <Each of={rows()} key={(_, i) => i}>
          {(row, r) => (
            <View style={{ width: width() }}>
              <View style={{ flexDirection: "row", paddingBottom: 32 }}>
                <Each of={row()} key={(p) => p.id}>
                  {(p, i) => <Potted plant={p()} index={r() * across() + i()} width={width() / across()} height={tall()} />}
                </Each>
              </View>
            </View>
          )}
        </Each>
      </View>
    </Scroll>
  );
}

mount(App);
