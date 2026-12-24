// An open case, seen from above. A tap sends a thing to its own place in it, or back; a drag
// carries it there by hand. The case says how full it is, the forecast says what is missing,
// and closing the case folds the lid over everything.
//
// Every thing is a small relief: a function that gives its height, colour and finish at each point, lit by the same lamp.
// It is drawn once; carrying, dropping and folding only move the finished pictures.
//
// What to take: `createPacking` holds what is packed, `plan` says where all of
// it lies at a window's size, `Thing` moves one thing between the two places it
// can be, `Lid` closes the case.
import {
  type AnimatedValue,
  Canvas,
  computed,
  createAnimatedValue,
  effect,
  type GestureResponderEvent,
  mount,
  reduceMotion,
  safeArea,
  Scroll,
  setColorScheme,
  Shader,
  signal,
  Text,
  type TextStyle,
  View,
  type ViewRef,
  type ViewStyle,
} from "nsh";
import { Button, Toggle } from "nsh/base";

/** Springs there, or is there at once for people who ask for less motion. */
function springTo(value: AnimatedValue, to: number, config: Parameters<AnimatedValue["spring"]>[1]) {
  if (reduceMotion()) value.set(to);
  else value.spring(to, config);
}

// ---------------------------------------------------------------------------------
// Data

interface Item {
  id: string;
  name: string;
  /** What it takes of the case, in percent. */
  room: number;
  /** Its place in the case, in the units of `INSIDE`. */
  place: { x: number; y: number; width: number; height: number };
  /** How high it is and what colour, at every point of its place. */
  look: string;
}
const INSIDE = { width: 312, height: 228 };

const TRIP = { name: "The coast", days: "4 days", forecast: "14 to 19°, rain on Saturday", needs: "coat" };

// ---------------------------------------------------------------------------------
// The things, as a camera above sees them. Each is a height over the ground and a colour at every point; `LIGHTS`
// lights all of them the same way: a large soft lamp at the upper left, the shadow it leaves, and the shade in the
// folds. They are drawn once, at the size of the case; carrying one only moves its picture.

/** Room around a thing's place for its shadow. */
const SPARE = 14;

const LIGHTS = /* wgsl */ `
const LAMP = vec3f(-0.50, -0.58, 0.86);
var<private> color: vec3f;   // of the cloth, as it is seen on a screen
var<private> gloss: f32;     // 0 wool, 1 polished
var<private> metal: f32;
var<private> edge: f32;      // the distance to the outline, less than 0 inside

fn hash(p: vec2f) -> f32 { var q = fract(p * vec2f(0.1031, 0.1030)); q += dot(q, q.yx + 33.33); return fract((q.x + q.y) * q.x * 7.13); }
fn noise(p: vec2f) -> f32 {
  let i = floor(p); let f = fract(p); let s = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(hash(i), hash(i + vec2f(1.0, 0.0)), s.x), mix(hash(i + vec2f(0.0, 1.0)), hash(i + vec2f(1.0, 1.0)), s.x), s.y);
}
fn cloud(p: vec2f) -> f32 { return noise(p) * 0.53 + noise(p * 2.03 + 7.7) * 0.28 + noise(p * 4.1 + 3.1) * 0.19; }
/** Nothing soft lies quite straight. */
fn limp(p: vec2f, by: f32, seed: f32) -> vec2f { return p + by * (vec2f(cloud(p * 0.030 + seed), cloud(p * 0.030 + seed + 13.0)) - 0.5); }
/** Creases: sharp on the ridge, soft beside it. */
fn crease(p: vec2f) -> f32 { let n = 1.0 - abs(2.0 * cloud(p) - 1.0); return n * n; }
fn turned(p: vec2f, a: f32) -> vec2f { return vec2f(p.x * cos(a) + p.y * sin(a), p.y * cos(a) - p.x * sin(a)); }
fn block(p: vec2f, mid: vec2f, half: vec2f, r: f32) -> f32 {
  let q = abs(p - mid) - half + r;
  return min(max(q.x, q.y), 0.0) + length(max(q, vec2f(0.0))) - r;
}
fn oval(p: vec2f, mid: vec2f, r: vec2f) -> f32 { let q = p - mid; let k = length(q / r); return k * (k - 1.0) / max(length(q / (r * r)), 0.0001); }
fn seg(p: vec2f, a: vec2f, b: vec2f) -> vec2f {
  let e = b - a; let t = clamp(dot(p - a, e) / dot(e, e), 0.0, 1.0);
  return vec2f(length(p - a - e * t), t * length(e));
}
fn four(p: vec2f, a: vec2f, b: vec2f, c: vec2f, d: vec2f) -> f32 {
  // A quadrangle with its corners clockwise.
  let ab = b - a; let bc = c - b; let cd = d - c; let da = a - d;
  let far = max(max(dot(p - a, vec2f(ab.y, -ab.x)) / length(ab), dot(p - b, vec2f(bc.y, -bc.x)) / length(bc)),
    max(dot(p - c, vec2f(cd.y, -cd.x)) / length(cd), dot(p - d, vec2f(da.y, -da.x)) / length(da)));
  return far;
}
/** How a soft thing of this height rounds off towards its edge. */
fn swell(d: f32, high: f32, r: f32) -> f32 { let k = 1.0 - clamp(-d / r, 0.0, 1.0); return high * sqrt(max(1.0 - k * k, 0.0)); }
fn on(d: f32) -> f32 { return smoothstep(0.35, -0.35, d); }
/** A row of stitches along a line: how far the thread stands out. */
fn thread(d: f32, along: f32, long: f32) -> f32 {
  let u = (fract(along / long) - 0.5) * long;
  let q = vec2f(max(abs(u) - long * 0.27, 0.0), d);
  return sqrt(max(1.0 - dot(q, q) / 0.30, 0.0));
}
fn lin(c: vec3f) -> vec3f { return pow(c, vec3f(2.2)); }
/** The room a shiny thing sees: a wide lamp, a window's strip, dark below. */
fn room(r: vec3f) -> f32 {
  let lamp = smoothstep(0.52, 0.90, dot(r, normalize(vec3f(-0.60, -0.66, 0.75))));
  let strip = smoothstep(0.12, 0.0, abs(r.x - 0.45)) * smoothstep(-0.2, 0.3, r.z);
  return 0.10 + 0.22 * max(r.z, 0.0) + 1.5 * lamp + 0.35 * strip;
}
`;

const SEEN = /* wgsl */ `
/** The ground around a thing is 0. */
fn high(p: vec2f) -> f32 { let h = thing(p); return select(max(h, 0.0), 0.0, edge > 0.0); }
fn seen(p: vec2f, px: f32) -> vec4f {
  let h = high(p);
  let c = color; let g = gloss; let m = metal; let d = edge;
  let e = max(px * 0.6, 0.16);
  let nx = high(p + vec2f(e, 0.0)) - high(p - vec2f(e, 0.0));
  let ny = high(p + vec2f(0.0, e)) - high(p - vec2f(0.0, e));
  let n = normalize(vec3f(-nx, -ny, 2.0 * e));
  let L = normalize(LAMP);
  // The lamp is large: its shadow is sharp where it starts and soft further off.
  let jag = hash(p * 91.7) ;
  var lit = 1.0;
  for (var i = 0; i < 14; i++) {
    let t = 0.35 + pow((f32(i) + jag) / 14.0, 1.7) * 34.0;
    let over = high(p + L.xy * t) - h - L.z * t;
    lit = min(lit, 0.62 - over / (0.8 + t * 0.95));
  }
  lit = smoothstep(0.0, 1.0, clamp(lit, 0.0, 1.0));
  // How much of the sky the point sees.
  var open = 0.0;
  for (var i = 0; i < 14; i++) {
    let a = (f32(i) + jag) * 2.399963; let r = 0.7 + 13.0 * pow((f32(i) + 0.5) / 14.0, 1.4);
    open += clamp((high(p + vec2f(cos(a), sin(a)) * r) - h) / r, 0.0, 1.6);
  }
  open = exp(-open / 14.0 * 2.1);
  let a = clamp(0.5 - d / px, 0.0, 1.0);
  let dark = 1.0 - (0.30 + 0.70 * lit) * (0.42 + 0.58 * open);
  if (a <= 0.0) { return vec4f(0.0, 0.0, 0.0, clamp(dark * SHADOW, 0.0, 1.0)); }
  let base = lin(c);
  let face = max(dot(n, L), 0.0);
  let sky = 0.5 + 0.5 * n.z;
  var light = base * (1.55 * face * lit * vec3f(1.0, 0.965, 0.91) + 0.46 * open * sky * vec3f(0.90, 0.96, 1.06)) * (1.0 - m);
  // Cloth glows a little where it turns away; the smooth things mirror the room.
  light += base * (1.0 - g) * 0.30 * pow(1.0 - n.z, 2.5) * open;
  let r = reflect(vec3f(0.0, 0.0, -1.0), n);
  let near = 0.04 + 0.96 * pow(1.0 - n.z, 5.0);
  let shine = pow(max(dot(n, normalize(L + vec3f(0.0, 0.0, 1.0))), 0.0), mix(12.0, 240.0, g * g)) * mix(0.03, 2.2, g * g) * lit;
  light += mix(vec3f(near), base, m) * room(r) * mix(g * g, 1.0, m) * (0.35 + 0.65 * open) + mix(vec3f(0.35), base, m) * shine;
  light = light * (1.0 + light * 0.08) / (1.0 + light * 0.42);
  let done = pow(max(light * 1.16, vec3f(0.0)), vec3f(1.0 / 2.2));
  return vec4f(done * a, a + (1.0 - a) * dark * SHADOW);
}
fn shade(uv: vec2f) -> vec4f {
  let unit = nsh.size.x / (SIZE.x + 2.0 * SPARE);
  let px = 1.0 / (unit * nsh.scale);
  let p = uv * nsh.size / unit - SPARE;
  var sum = vec4f(0.0);
  for (var i = 0; i < 4; i++) {
    let o = vec2f(select(-0.25, 0.25, i % 2 == 1), select(-0.25, 0.25, i > 1));
    sum += seen(p + turned(o, 0.46) * px, px);
  }
  sum *= 0.25;
  // The shadow ends inside the picture.
  let q = min(p + SPARE, SIZE + SPARE - p);
  return vec4f(sum.rgb / max(sum.a, 0.0001), sum.a * smoothstep(0.0, 9.0, min(q.x, q.y)));
}`;

const shirts = /* wgsl */ `
fn cotton(p: vec2f, a: f32) -> vec3f {
  let q = turned(p, a);
  let stripe = smoothstep(0.28, 0.20, abs(fract(q.x / 3.6) - 0.5));
  let warp = 0.93 + 0.07 * sin(q.x * 6.5) * sin(q.y * 6.5) + 0.05 * (noise(q * vec2f(2.8, 0.35)) - 0.5);
  return mix(vec3f(0.905, 0.920, 0.935), vec3f(0.415, 0.560, 0.735), stripe) * warp;
}
fn thing(p: vec2f) -> f32 {
  gloss = 0.05; metal = 0.0;
  // Two of them; the lower one is plain white.
  let low = block(limp(p, 4.0, 7.0), vec2f(62.5, 57.0), vec2f(58.5, 51.5), 8.0);
  let q = limp(p, 1.8, 1.0);
  let top = block(limp(p, 4.5, 1.0), vec2f(59.0, 51.5), vec2f(57.5, 50.0), 8.0);
  edge = min(low, top);
  color = vec3f(0.88, 0.885, 0.88) * (0.96 + 0.04 * sin(p.x * 6.0) * sin(p.y * 6.0));
  var h = swell(low, 7.0, 5.0) - 1.1 * smoothstep(-1.4, -0.2, abs(low + 1.8) - 1.2);
  if (top > 0.0) { return h; }
  h = 7.0 + swell(top, 8.0, 5.5);
  color = cotton(q, 0.0);
  // It was folded around a board: long soft lines, and small ones where the sleeves lie beneath.
  h += 1.5 * (cloud(q * vec2f(0.045, 0.022) + 3.0) - 0.5) + 0.9 * crease(q * vec2f(0.052, 0.020) + 11.0);
  h += 1.1 * smoothstep(1.6, -1.6, abs(q.x - 59.0) - 38.0 - 3.0 * sin(q.y * 0.022)) ;
  // The placket and its buttons.
  let strip = abs(q.x - 59.0) - 5.2;
  h += 0.75 * smoothstep(0.35, -0.35, strip) + 0.28 * thread(strip + 1.2, q.y, 1.5);
  for (var i = 0; i < 4; i++) {
    let c = q - vec2f(59.0, 36.0 + 19.0 * f32(i)); let r = length(c);
    if (r < 3.4) { h -= 0.28 * smoothstep(3.4, 2.4, r); }
    if (r < 2.35) {
      let holes = length(abs(c) - 0.62) - 0.34;
      h += 0.95 * smoothstep(2.35, 2.0, r) - 0.35 * smoothstep(1.6, 1.3, r) - 0.5 * smoothstep(0.1, -0.1, holes);
      color = mix(vec3f(0.93, 0.92, 0.89), vec3f(0.35, 0.36, 0.40), smoothstep(0.12, -0.1, holes));
      gloss = 0.62;
    }
  }
  // Inside the neck.
  let neck = oval(q, vec2f(59.0, 1.0), vec2f(21.0, 15.0));
  h -= 6.0 * smoothstep(1.5, -5.0, neck);
  if (neck < 0.0) {
    color = cotton(q, 1.5708) * 0.94;
    let tag = block(q, vec2f(59.0, 7.6), vec2f(6.0, 2.6), 0.5);
    if (tag < 0.0) { color = vec3f(0.16, 0.20, 0.28); h += 0.5; }
  }
  // The collar's two wings, turned down.
  for (var i = 0; i < 2; i++) {
    let s = select(-1.0, 1.0, i == 1);
    let w = vec2f((q.x - 59.0) * s, q.y);
    let d = four(w, vec2f(17.0, -1.0), vec2f(29.5, 6.5), vec2f(20.0, 31.0), vec2f(0.8, 15.5));
    let round = d + 0.35;
    if (round < 0.35) {
      h = max(h, 14.6) + 1.9 * sqrt(clamp(-round / 1.6 + 0.2, 0.0, 1.0)) + 1.0 * smoothstep(20.0, 2.0, w.y) + 0.3 * thread(d + 2.0, w.x + w.y, 1.5);
      color = cotton(w, -0.62);
      gloss = 0.05;
    }
  }
  return h;
}`;

const trousers = /* wgsl */ `
fn thing(p: vec2f) -> f32 {
  metal = 0.0; gloss = 0.05;
  let q = limp(p, 5.5, 4.0);
  let d = block(q, vec2f(39.0, 67.5), vec2f(37.5, 66.0), 6.5);
  let under = block(q, vec2f(40.5, 69.0), vec2f(37.0, 65.5), 7.0);
  edge = min(d, under);
  // Twill: threads run up to the right, each of its own blue, with white between them.
  let k = q.x * 0.80 + q.y * 0.60;
  let row = floor(k / 0.92);
  let twill = abs(fract(k / 0.92) - 0.5) * 2.0;
  let slub = noise(vec2f(row * 3.7, (q.y * 0.80 - q.x * 0.60) * 0.42));
  let worn = clamp(0.40 * cloud(q * vec2f(0.045, 0.03) + 4.0) + 0.50 * smoothstep(-7.0, -0.5, d) + 0.25 * crease(q * 0.055 + 2.0), 0.0, 1.0);
  color = mix(vec3f(0.115, 0.175, 0.305), vec3f(0.330, 0.445, 0.620), clamp(worn * 0.95 + (slub - 0.5) * 0.42, 0.0, 1.0));
  color = mix(color, vec3f(0.70, 0.76, 0.83), 0.34 * smoothstep(0.55, 1.0, twill) * (0.35 + worn));
  var h = swell(under, 6.0, 5.0);
  if (d > 0.0) { return h; }
  h = 5.0 + swell(d, 8.5, 6.0) + 0.14 * (1.0 - twill) + 1.6 * (cloud(q * vec2f(0.05, 0.028) + 8.0) - 0.5) + 1.1 * crease(q * vec2f(0.05, 0.035) + 1.0);
  let gold = vec3f(0.83, 0.52, 0.19);
  var sewn = 0.0;
  // The band at the waist, the yoke, the long seam.
  let band = q.y - 14.5;
  h += 1.0 * smoothstep(0.4, -0.4, band);
  sewn = max(sewn, thread(band + 1.3, q.x, 1.9)); sewn = max(sewn, thread(q.y - 3.4, q.x, 1.9));
  let yoke = q.y - 27.0 - (q.x - 39.0) * 0.13;
  h += 0.7 * smoothstep(0.5, -0.5, yoke) + 0.30 * sin(q.x * 1.35) * exp(-yoke * yoke * 0.20);
  if (band > 0.0) { sewn = max(sewn, max(thread(yoke + 1.2, q.x, 1.9), thread(yoke + 2.8, q.x, 1.9))); }
  let seam = q.x - 68.0 - 0.6 * sin(q.y * 0.04);
  if (band > 0.0) {
    h += 1.0 * smoothstep(0.6, -0.6, abs(seam) - 1.4) + 0.42 * sin(q.y * 1.25 + noise(q * 0.2) * 3.0) * exp(-seam * seam * 0.09);
    color = mix(color, color * 1.35 + 0.03, 0.5 * exp(-seam * seam * 0.10) * (0.5 + 0.5 * sin(q.y * 1.25)));
    sewn = max(sewn, thread(seam + 2.4, q.y, 1.9));
  }
  // The pocket.
  let u = turned(q - vec2f(35.0, 57.0), 0.06);
  let pocket = max(max(abs(u.x) - 20.5 + (u.y + 22.0) * 0.045, -u.y - 22.0), dot(vec2f(abs(u.x), u.y), vec2f(0.30, 0.954)) - 23.5);
  h += 1.05 * smoothstep(0.45, -0.45, pocket);
  color *= 1.0 - 0.25 * smoothstep(1.6, 0.2, pocket) * step(0.0, pocket);
  let round = select(u.x, u.y, abs(u.x) > 17.5);
  sewn = max(sewn, max(thread(pocket + 1.3, round, 1.9), thread(pocket + 2.9, round, 1.9)));
  if (pocket < 0.0) { sewn = max(sewn, thread(u.y + 16.5, u.x, 1.9)); }
  h += 0.42 * sewn;
  color = mix(color, gold, smoothstep(0.15, 0.6, sewn));
  // Two loops and the maker's patch of leather.
  for (var i = 0; i < 2; i++) {
    let tunnel = block(q, vec2f(select(14.0, 38.0, i == 1), 8.6), vec2f(2.7, 8.4), 0.8);
    if (tunnel < 0.4) { h += 1.7 * smoothstep(0.4, -0.5, tunnel); color *= 1.0 + 0.10 * sin(q.x * 3.0); let s = thread(tunnel + 1.0, q.y, 1.9); h += 0.4 * s; color = mix(color, gold, smoothstep(0.2, 0.6, s)); }
  }
  let badge = block(q, vec2f(56.0, 9.5), vec2f(11.5, 7.6), 0.8);
  if (badge < 0.0) {
    let s = thread(badge + 1.3, select(q.x, q.y, abs(q.x - 56.0) > 9.4), 1.9);
    let press = max(min(abs(q.y - 7.6), abs(q.y - 11.4)) - 0.4, abs(q.x - 56.0) - 6.5 + 2.0 * step(9.5, q.y));
    h += 1.3 * smoothstep(0.0, -0.6, badge) + 0.35 * s + 0.25 * cloud(q * 0.9) - 0.45 * smoothstep(0.3, -0.2, press);
    color = mix(vec3f(0.60, 0.345, 0.185) * (0.82 + 0.34 * cloud(q * 0.22)), vec3f(0.36, 0.19, 0.10), smoothstep(0.3, -0.2, press));
    color = mix(color, gold, smoothstep(0.2, 0.7, s));
    gloss = 0.34;
  }
  return h;
}`;

const jumper = /* wgsl */ `
/** One knitted stitch after the other: two strands that lean to each other. */
fn knit(p: vec2f, size: vec2f) -> f32 {
  let u = fract(p.x / size.x) * 2.0 - 1.0; let a = abs(u);
  let v = fract(p.y / size.y + a * 0.75);
  let across = 1.0 - pow(abs(a - 0.5) * 2.0, 2.0);
  let along = 1.0 - pow(abs(v - 0.5) * 2.0, 2.4) * 0.75;
  return sqrt(max(across, 0.0)) * along;
}
fn thing(p: vec2f) -> f32 {
  metal = 0.0; gloss = 0.0;
  let q = limp(p, 4.0, 2.0);
  let d = block(limp(p, 8.0, 2.0), vec2f(61.0, 54.0), vec2f(59.5, 52.5), 14.0);
  edge = d - 0.5 * noise(p * 0.8);
  let st = vec2f(3.3, 2.7);
  var body = swell(d, 14.0, 9.0) + 2.4 * (cloud(q * 0.035 + 2.0) - 0.5);
  var h = 0.0; var stitch = 0.0;
  let hem = q.y - 90.0;
  if (hem > 0.0) {
    // Ribs along the hem.
    let u = fract(q.x / 6.2) * 2.0 - 1.0;
    stitch = knit(vec2f(q.x / 6.2 * 3.1, q.y), vec2f(3.1, 2.5));
    h = body - 1.0 + 2.3 * sqrt(max(1.0 - u * u, 0.0)) + 0.85 * stitch;
  } else {
    // Three plaits, and the plain ground between them.
    let c = (q.x - 61.0) / 26.0; let col = clamp(round(c), -1.0, 1.0); let x = q.x - 61.0 - col * 26.0;
    if (abs(x) < 9.5) {
      let ph = q.y * 0.215 + col * 1.6;
      var best = -9.0;
      for (var i = 0; i < 3; i++) {
        let a = ph + f32(i) * 2.0944;
        let off = x - 5.0 * sin(a);
        let lean = 5.0 * 0.215 * cos(a);
        let w = off / sqrt(1.0 + lean * lean);
        let z = 1.7 * cos(2.0 * a) + 3.6 * sqrt(max(1.0 - w * w / 11.5, 0.0)) - 1.4;
        if (z > best && abs(w) < 3.4) { best = z; stitch = knit(vec2f(w + 3.4, q.y + x * 0.2), vec2f(3.4, 2.6)); }
      }
      h = body + max(best, -2.0) + 0.9 * stitch;
    } else {
      stitch = knit(vec2f(q.x, q.y), st);
      let bar = exp(-pow((abs(x) - 10.4) / 0.8, 2.0));
      h = body + 0.95 * stitch + 0.5 - 1.3 * bar;
    }
  }
  // The neck: a ribbed band, the back's inside behind it.
  let g = (q - vec2f(61.0, -3.0)) / vec2f(1.0, 0.86); let r = length(g); let a = atan2(g.x, g.y);
  if (r < 29.0) {
    if (r > 20.0) {
      let u = fract(a * 7.5) * 2.0 - 1.0; let v = (r - 24.5) / 4.6;
      stitch = knit(vec2f(a * 7.5 * 1.6, r), vec2f(1.6, 2.3));
      h = max(body, 9.0) + 3.4 * sqrt(max(1.0 - v * v, 0.0)) + 1.4 * sqrt(max(1.0 - u * u, 0.0)) * smoothstep(1.05, 0.7, abs(v)) + 0.6 * stitch;
    } else {
      stitch = knit(vec2f(q.x, q.y), vec2f(3.3, 2.7));
      h = 5.0 + 0.9 * stitch + swell(d, 1.0, 4.0);
    }
  }
  // Wool of two shades, and the lint that stands off it.
  let lint = noise(turned(q, 0.6) * vec2f(3.2, 0.8)) * 0.5 + noise(turned(q, -0.9) * vec2f(3.6, 0.9)) * 0.5;
  color = mix(vec3f(0.405, 0.105, 0.075), vec3f(0.735, 0.255, 0.155), clamp(0.32 + 0.40 * stitch + 0.75 * (lint - 0.5), 0.0, 1.0));
  return h + 0.55 * (lint - 0.5);
}`;

const shoes = /* wgsl */ `
fn one(q: vec2f) -> f32 {
  // q: from the middle of the shoe, the toe up.
  let bend = q.x - 2.2 * sin((q.y + 12.0) * 0.045);
  let w = 13.6 + 5.4 * smoothstep(12.0, -26.0, q.y) - 1.2 * smoothstep(20.0, 48.0, q.y);
  let front = clamp((-q.y - 24.0) / 26.0, 0.0, 1.0); let back = clamp((q.y - 30.0) / 20.5, 0.0, 1.0);
  let half = w * sqrt(max(1.0 - front * front * front, 0.0)) * sqrt(max(1.0 - back * back * back, 0.0));
  let d = max(abs(bend) - half, abs(q.y) - 50.0) * 0.86;
  edge = min(edge, d);
  if (d > 0.0) { return 0.0; }
  // The sole's rim, then the upper.
  color = vec3f(0.900, 0.895, 0.875); gloss = 0.22;
  var h = swell(d, 4.6, 1.3) - 0.5 * smoothstep(0.35, 0.0, abs(d + 1.5));
  let up = d + 2.5;
  if (up > 0.0) { return h; }
  let high = mix(10.0, 21.0, smoothstep(-44.0, 4.0, q.y));
  h = 3.6 + swell(up, high, mix(13.5, 9.0, smoothstep(-10.0, 30.0, q.y)));
  color = vec3f(0.930, 0.925, 0.910); gloss = 0.40;
  h += 0.10 * cloud(q * 1.6) + 0.55 * (crease(vec2f(q.x * 0.05, q.y * 0.20) + 3.0) - 0.5) * smoothstep(12.0, 0.0, abs(q.y + 19.0));
  var sewn = 0.0;
  // The toe's cap, the sides that carry the laces, the heel's piece.
  let cap = length(vec2f(bend * 0.92, q.y + 44.0)) - 17.5;
  h += 0.7 * smoothstep(0.4, -0.4, cap - 4.0); sewn = max(sewn, thread(cap - 2.6, atan2(bend, q.y + 44.0) * 20.0, 1.5));
  let side = abs(bend) - 5.4 - 0.05 * (q.y + 6.0);
  let vamp = max(-side, -(q.y + 21.5));
  if (cap > 5.0) { h += 0.95 * smoothstep(0.5, -0.5, vamp); sewn = max(sewn, thread(vamp + 1.4, q.y, 1.5)); }
  // The opening, its padded rim, the sole inside.
  let mouth = oval(vec2f(bend, q.y), vec2f(0.0, 24.0), vec2f(9.4, 19.5));
  h += 1.8 * exp(-pow((mouth - 1.8) / 1.7, 2.0));
  if (mouth < 0.0) {
    h = mix(h, 5.0, smoothstep(0.0, -2.6, mouth));
    color = vec3f(0.235, 0.265, 0.325) * (0.9 + 0.2 * noise(q * 3.0)); gloss = 0.04;
    if (mouth < -2.4) { color = vec3f(0.640, 0.475, 0.315) * (0.92 + 0.12 * noise(q * vec2f(2.0, 0.6))); }
  }
  let heel = max(-(q.y - 38.0), abs(bend) - 7.0);
  if (heel < 0.0 && mouth > 1.0) { color = vec3f(0.120, 0.200, 0.420); h += 0.5; gloss = 0.3; }
  h += 0.30 * sewn;
  color = mix(color, vec3f(0.78, 0.77, 0.74), 0.7 * smoothstep(0.2, 0.7, sewn));
  // The tongue between the sides, and the laces over it.
  let tongue = block(vec2f(bend, q.y), vec2f(0.0, -3.0), vec2f(6.6, 16.0), 4.5);
  if (tongue < 0.0 && (side < 0.0 || q.y > 5.0)) {
    h = max(h, 20.5 + swell(tongue, 2.6, 3.5) - 3.0 * smoothstep(2.0, -18.0, q.y));
    color = vec3f(0.895, 0.890, 0.875); gloss = 0.2;
  }
  for (var i = 0; i < 5; i++) {
    let y = -15.5 + 5.1 * f32(i); let s = select(-1.0, 1.0, i % 2 == 0);
    let c = vec2f(bend, q.y - y - 0.9 * s * bend / 9.0);
    for (var j = 0; j < 2; j++) {
      let hole = length(vec2f(abs(bend) - 8.6, q.y - y)) - 1.25;
      if (hole < 0.0) { h -= 2.0 * smoothstep(0.0, -0.5, hole); color = vec3f(0.25, 0.26, 0.29); }
    }
    if (abs(c.x) < 8.8 && abs(c.y) < 1.65) {
      let v = c.y / 1.65;
      h = max(h, 21.0 - 0.055 * c.x * c.x - 2.8 * smoothstep(4.0, -18.0, q.y) + 1.9 * sqrt(1.0 - v * v) + 0.25 * sin((c.x + c.y * 0.8) * 4.4) + 1.8);
      color = vec3f(0.945, 0.940, 0.925); gloss = 0.04;
    }
  }
  return h;
}
fn thing(p: vec2f) -> f32 {
  metal = 0.0; edge = 1000.0;
  // Heel to toe, as they are packed.
  let a = one(turned(p - vec2f(23.5, 52.5), 0.03));
  if (a > 0.0) { return a; }
  return one(-turned(p - vec2f(73.5, 55.0), 0.02));
}`;

const coat = /* wgsl */ `
fn thing(p: vec2f) -> f32 {
  metal = 0.0; gloss = 0.66;
  let bump = 1.5 * (noise(vec2f(p.x * 0.11, step(20.0, p.y) * 9.0)) - 0.5);
  let ends = 1.0 - 0.10 * smoothstep(38.0, 48.0, abs(p.x - 49.0));
  let v = (p.y - 21.5) / (20.0 * ends + bump);
  edge = max(max(abs(v) - 1.0, 0.0) * 20.0 - max(1.0 - abs(v), 0.0) * 20.0, block(p, vec2f(49.0, 21.5), vec2f(47.5, 21.0), 7.0));
  if (edge > 0.0) { return 0.0; }
  let round = asin(clamp(v, -1.0, 1.0));
  var h = 21.0 * sqrt(max(1.0 - v * v, 0.0)) * (1.0 - 0.5 * pow(smoothstep(40.0, 48.5, abs(p.x - 49.0)), 2.0));
  color = vec3f(0.945, 0.690, 0.070);
  // Rubbered cloth folds sharply; the straps draw it in.
  let hug = exp(-pow((p.x - 25.0) / 6.0, 2.0)) + exp(-pow((p.x - 74.0) / 6.0, 2.0));
  h -= 2.6 * hug;
  h += (2.1 + 1.3 * hug) * crease(vec2f(p.x * 0.085 + 0.5 * cloud(vec2f(round, p.x * 0.05)), round * 0.75 + 4.0)) + 1.2 * crease(vec2f(p.x * 0.19 + round * 0.5, round * 0.6 + 1.0));
  // The last turn of the roll ends in a sewn hem.
  let hem = round - 0.42 - 0.05 * sin(p.x * 0.10);
  h += 1.1 * smoothstep(0.03, -0.03, hem) + 0.3 * thread((hem + 0.12) * 20.0, p.x, 1.7);
  for (var i = 0; i < 2; i++) {
    let x = p.x - select(25.0, 74.0, i == 1);
    let strap = abs(x) - 3.7;
    if (strap < 0.3) {
      h = 19.5 * sqrt(max(1.0 - v * v, 0.0)) + 1.6 * smoothstep(0.3, -0.4, strap) + 0.22 * sin(x * 4.0) * sin(round * 60.0);
      color = vec3f(0.105, 0.115, 0.135) * (0.9 + 0.35 * noise(vec2f(x * 2.5, round * 26.0))); gloss = 0.12;
      let ring = block(vec2f(x, p.y), vec2f(0.0, 13.5), vec2f(5.6, 4.2), 1.4);
      let bar = max(abs(p.y - 13.5) - 0.7, abs(x) - 4.6);
      let steel = min(abs(ring + 1.0) - 1.0, bar);
      if (steel < 0.0) { h += 2.2 * sqrt(clamp(-steel, 0.0, 1.0)) + 0.6; metal = 1.0; color = vec3f(0.80, 0.80, 0.79); gloss = 0.8; }
    }
  }
  return h;
}`;

const socks = /* wgsl */ `
fn thing(p: vec2f) -> f32 {
  metal = 0.0; gloss = 0.0;
  let q = limp(p, 7.0, 5.0);
  let low = block(q, vec2f(23.0, 33.5), vec2f(20.0, 29.0), 11.0);
  let d = block(q, vec2f(21.0, 31.5), vec2f(19.5, 29.5), 11.0);
  edge = min(low, d) - 0.4 * noise(p * 1.1);
  var h = swell(low, 8.0, 7.0);
  let lint = noise(turned(q, 0.5) * vec2f(3.6, 0.9)) * 0.5 + noise(turned(q, -1.0) * vec2f(3.8, 1.0)) * 0.5;
  let u = fract(q.x / 2.9) * 2.0 - 1.0; let rib = sqrt(max(1.0 - u * u, 0.0)); let row = 0.5 + 0.5 * sin(q.y * 3.4 + abs(u) * 2.2);
  color = mix(vec3f(0.300, 0.325, 0.365), vec3f(0.600, 0.625, 0.655), clamp(0.18 + 0.36 * rib + 0.18 * row + 1.1 * (lint - 0.5), 0.0, 1.0));
  if (d > 0.0) { return h + 0.5 * rib; }
  h = 6.0 + swell(d, 9.0, 7.5) + 1.6 * (cloud(q * 0.07) - 0.5) + 0.9 * rib + 0.35 * row + 0.5 * (lint - 0.5);
  // One cuff is turned over the pair.
  let cuff = q.y - 23.0 - 3.0 * sin(q.x * 0.075 + 0.4);
  if (cuff < 0.0) {
    h += 2.8 * smoothstep(0.0, -1.3, cuff);
    let band = min(abs(cuff + 6.0) - 1.6, abs(cuff + 11.0) - 1.0);
    color = mix(color, mix(vec3f(0.86, 0.56, 0.08), vec3f(0.98, 0.76, 0.24), clamp(rib * 0.6 + lint - 0.3, 0.0, 1.0)), smoothstep(0.3, -0.3, band));
  }
  return h;
}`;

const wash = /* wgsl */ `
fn thing(p: vec2f) -> f32 {
  metal = 0.0; gloss = 0.42;
  let d = block(p, vec2f(24.0, 32.0), vec2f(22.5, 30.5), 8.0);
  edge = d;
  if (d > 0.0) { return 0.0; }
  // Grain: small cells pressed into the hide.
  let c = p * 0.80 + 0.6 * vec2f(noise(p * 0.7), noise(p * 0.7 + 5.0)); let i = floor(c); var near = 9.0; var next = 9.0;
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let g = i + vec2f(f32(x), f32(y)); let k = length(c - g - vec2f(hash(g), hash(g + 31.0)));
    if (k < near) { next = near; near = k; } else if (k < next) { next = k; }
  } }
  let grain = smoothstep(0.0, 0.42, next - near);
  var h = swell(d + 1.6, 15.0, 12.0) + 1.8 * (cloud(p * 0.055 + 2.0) - 0.5) + 0.9 * crease(p * vec2f(0.07, 0.05) + 6.0) + 0.42 * grain;
  color = vec3f(0.560, 0.285, 0.130) * (0.72 + 0.42 * cloud(p * 0.10 + 7.0) + 0.14 * grain);
  // The welt around it.
  if (d > -2.2) { let v = (d + 1.1) / 1.1; h = 6.0 + 2.6 * sqrt(max(1.0 - v * v, 0.0)); color = vec3f(0.300, 0.140, 0.065); }
  let sewn = thread(d + 3.7, select(p.x, p.y, abs(p.x - 24.0) > 17.5), 2.0);
  // The zip: its tape, its teeth, the slider and a pull of leather.
  let z = p.y - 17.0;
  if (abs(z) < 4.0 && d < -2.2) {
    h -= 1.8 * smoothstep(4.0, 3.2, abs(z));
    color = vec3f(0.115, 0.095, 0.085) * (0.8 + 0.4 * noise(p * vec2f(1.5, 4.0))); gloss = 0.08;
    let side = select(0.0, 0.5, z > 0.0);
    let t = abs(fract(p.x / 1.7 + side) - 0.5) * 1.7;
    if (max(t - 0.50, abs(abs(z) - 0.65) - 0.95) < 0.0) { h += 1.7; metal = 1.0; color = vec3f(0.86, 0.72, 0.44); gloss = 0.75; }
  } else if (abs(z) < 6.4) { let s = thread(abs(z) - 5.0, p.x, 2.0); h += 0.5 * s; color = mix(color, vec3f(0.80, 0.62, 0.40), smoothstep(0.2, 0.7, s)); }
  h += 0.45 * sewn; color = mix(color, vec3f(0.80, 0.62, 0.40), smoothstep(0.2, 0.7, sewn));
  let slider = block(p, vec2f(36.0, 17.0), vec2f(2.9, 3.0), 1.1);
  if (slider < 0.0) { h = 18.0 + swell(slider, 2.4, 1.5); metal = 1.0; color = vec3f(0.88, 0.74, 0.46); gloss = 0.85; }
  let pull = turned(p - vec2f(35.6, 27.5), -0.12);
  let tab = block(pull, vec2f(0.0), vec2f(2.7, 8.0), 1.2);
  if (tab < 0.0) {
    h = 17.0 + swell(tab, 2.0, 0.9) + 0.3 * grain; metal = 0.0; gloss = 0.35; color = vec3f(0.385, 0.180, 0.080);
    let s = thread(tab + 0.9, pull.y, 1.7); h += 0.4 * s; color = mix(color, vec3f(0.80, 0.62, 0.40), smoothstep(0.2, 0.7, s));
  }
  return h;
}`;

const book = /* wgsl */ `
fn thing(p: vec2f) -> f32 {
  metal = 0.0; gloss = 0.03;
  let q = turned(p - vec2f(39.0, 42.0), -0.025) + vec2f(39.0, 42.0);
  let d = block(q, vec2f(38.0, 41.5), vec2f(31.5, 40.0), 0.9);
  // A ribbon hangs out at the foot.
  let mark = abs(q.x - 52.0 - 1.2 * sin(q.y * 0.25)) - 1.5; let tail = max(max(mark, 60.0 - q.y), q.y - 87.5 + abs(q.x - 52.0) * 0.8);
  edge = min(d, tail);
  if (d > 0.0) { color = vec3f(0.800, 0.140, 0.110); gloss = 0.35; return select(0.0, 1.2 + 0.3 * sin(q.y), tail < 0.0); }
  // Book cloth: threads over and under.
  let t = vec2f(sin(q.x * 5.2), sin(q.y * 5.2)); let slub = noise(q * vec2f(0.5, 3.4)) * 0.5 + noise(q * vec2f(3.4, 0.5)) * 0.5;
  var h = 11.0 + swell(d, 1.6, 1.2) + 0.13 * t.x * t.y + 0.35 * (slub - 0.5);
  color = vec3f(0.085, 0.265, 0.345) * (0.74 + 0.52 * slub) + 0.016 * t.x * t.y;
  color = mix(color, color * 1.5 + 0.04, 0.55 * smoothstep(-1.4, -0.2, d));
  h -= 1.7 * exp(-pow((q.x - 14.8) / 1.25, 2.0)) - 0.9 * smoothstep(13.0, 9.0, q.x);
  // Stamped in foil: a sun over water.
  let c = q - vec2f(41.5, 33.0); let r = length(c);
  var foil = r - 7.0;
  for (var i = 0; i < 4; i++) { let y = c.y - 13.0 - 3.6 * f32(i); foil = min(foil, max(abs(y - 0.9 * sin(c.x * 0.55 + f32(i))) - 0.5, abs(c.x) - 15.0 + 1.6 * f32(i))); }
  foil = min(foil, abs(block(q, vec2f(41.5, 41.5), vec2f(22.0, 34.5), 1.0)) - 0.32);
  let k = smoothstep(0.18, -0.18, foil);
  h -= 0.40 * k;
  if (k > 0.5) { color = vec3f(0.90, 0.70, 0.40); metal = 0.92; gloss = 0.55; }
  return h;
}`;

const ITEMS: Item[] = [
  { id: "shirts", name: "Shirts", room: 18, place: { x: 84, y: 0, width: 124, height: 111 }, look: shirts },
  { id: "trousers", name: "Jeans", room: 14, place: { x: 0, y: 0, width: 78, height: 136 }, look: trousers },
  { id: "jumper", name: "Jumper", room: 22, place: { x: 84, y: 117, width: 124, height: 111 }, look: jumper },
  { id: "shoes", name: "Shoes", room: 18, place: { x: 214, y: 0, width: 98, height: 108 }, look: shoes },
  { id: "coat", name: "Rain coat", room: 8, place: { x: 214, y: 114, width: 98, height: 44 }, look: coat },
  { id: "socks", name: "Socks", room: 5, place: { x: 214, y: 164, width: 44, height: 64 }, look: socks },
  { id: "wash", name: "Wash bag", room: 9, place: { x: 264, y: 164, width: 48, height: 64 }, look: wash },
  { id: "book", name: "Book", room: 6, place: { x: 0, y: 142, width: 78, height: 86 }, look: book },
];

/** The whole picture of something `width` by `height`, with room around it for its shadow. */
const picture = (look: string, width: number, height: number, shadow = 0.8) =>
  `const SHADOW = ${shadow.toFixed(2)};\n${LIGHTS}\nconst SIZE = vec2f(${width}.0, ${height}.0);\nconst SPARE = ${SPARE}.0;\n${look}\n${SEEN}`;

/** The case's half from inside: a rim of aluminium, a lining of dark cloth, in the lid a pocket of net. */
const lining = (pocket: boolean) => /* wgsl */ `
fn thing(p: vec2f) -> f32 {
  let half = SIZE * 0.5;
  let d = block(p, half, half, 30.0);
  edge = d; metal = 1.0; gloss = 0.5;
  // The rim: two rails with a groove between them.
  color = vec3f(0.800, 0.810, 0.825) * (0.93 + 0.10 * noise(vec2f(p.x * 0.10, p.y * 6.0)) );
  if (d > -8.2) {
    let v = abs(d + 4.1) - 2.2;
    return 26.0 + 2.2 * sqrt(max(1.0 - pow(v / 1.9, 2.0), 0.0));
  }
  metal = 0.0; gloss = 0.03;
  let fall = smoothstep(-8.2, -15.0, d);
  let q = p + 1.5 * vec2f(cloud(p * 0.03) - 0.5, cloud(p * 0.03 + 8.0) - 0.5);
  let twill = sin((q.x + q.y) * 3.1) * 0.5 + 0.5;
  color = vec3f(0.225, 0.245, 0.285) * (0.88 + 0.12 * twill + 0.16 * (noise(q * vec2f(0.6, 3.0)) - 0.5));
  var h = mix(25.0, 4.0, fall) + 0.10 * twill + 2.0 * (cloud(q * 0.022) - 0.5) + 1.2 * crease(q * vec2f(0.016, 0.020) + 5.0);
  ${pocket ? `
  // It is seen at a slant, so what is drawn here is taller than it looks.
  let bag = block(p, half + vec2f(0.0, 12.0), half - vec2f(32.0, 52.0), 16.0);
  if (bag < 0.0) {
    // Net: threads that cross, and the lining behind them.
    let g = abs(fract(vec2f(p.x + p.y * 0.34, p.x - p.y * 0.34) / 5.0) - 0.5) * 5.0;
    let net = smoothstep(0.85, 0.25, min(g.x, g.y));
    h += 3.0 * smoothstep(0.0, -10.0, bag) + 0.7 * net;
    color = mix(color * 0.80, vec3f(0.440, 0.460, 0.500), net);
    let hem = smoothstep(-9.0, -7.6, bag);
    color = mix(color, vec3f(0.125, 0.135, 0.160), hem); h += 1.4 * hem;
    if (p.y < 92.0 && p.y > 72.0) {
      // The zip along its top.
      let z = (p.y - 82.0) * 0.34;
      color = vec3f(0.100, 0.108, 0.128); h += 1.0;
      if (max(abs(fract(p.x / 2.4 + select(0.0, 0.5, z > 0.0)) - 0.5) - 0.30, abs(abs(z) - 0.8) - 1.0) < 0.0) { metal = 1.0; color = vec3f(0.80); gloss = 0.7; h += 1.0; }
      let slider = block(vec2f(p.x, z), vec2f(half.x + 78.0, 0.0), vec2f(4.0, 2.6), 1.0);
      if (slider < 0.0) { metal = 1.0; color = vec3f(0.90); gloss = 0.8; h += 2.0 + swell(slider, 1.5, 1.2); }
    }
  }` : ""}
  return h;
}`;

/** The lid from outside: aluminium with broad grooves. */
const LID = /* wgsl */ `
fn thing(p: vec2f) -> f32 {
  let half = SIZE * 0.5;
  let d = block(p, half, half, 30.0);
  edge = d; metal = 1.0; gloss = 0.42;
  // Bead-blasted, not brushed; the lamp lights it from the left.
  color = vec3f(0.850, 0.850, 0.845) * (1.02 - 0.16 * p.x / SIZE.x + 0.16 * exp(-pow((p.x + p.y * 0.55 - SIZE.x * 0.52) / 62.0, 2.0))) * (0.985 + 0.03 * noise(p * 2.2));
  var h = 14.0 + swell(d, 13.0, 16.0);
  // Eight broad ribs with a round groove between them, closed at both ends.
  let u = (p.y - half.y) / 25.0; let k = (fract(u) - 0.5) * 25.0;
  if (abs(u) < 4.3) {
    let run = max(abs(p.x - half.x) - half.x + 24.0, 0.0);
    let groove = length(vec2f(run, 12.5 - abs(k)));
    h -= 3.4 * smoothstep(5.2, 0.4, groove);
  }
  return h;
}`;

/** The grip under the case: leather, sewn, between two mounts of steel. */
const GRIP = { width: 108, height: 26 };
const HANDLE = /* wgsl */ `
fn thing(p: vec2f) -> f32 {
  let x = abs(p.x - 54.0);
  edge = 1000.0; metal = 0.0; gloss = 0.36;
  var h = 0.0;
  // The bow: down from both mounts, then along.
  let bow = block(vec2f(x, p.y), vec2f(0.0, 2.0), vec2f(43.0, 19.0), 10.0);
  let grip = abs(bow + 3.6) - 3.6;
  if (grip < 0.0 && p.y > 1.0) {
    edge = grip;
    let v = (bow + 3.6) / 3.6;
    h = 5.0 + 6.0 * sqrt(max(1.0 - v * v, 0.0)) + 0.35 * cloud(p * 0.9);
    color = vec3f(0.330, 0.165, 0.085) * (0.80 + 0.40 * cloud(p * 0.20));
    let s = thread(abs(v) * 3.6 - 2.3, select(p.y, p.x, x < 34.0), 2.0);
    h += 0.45 * s; color = mix(color, vec3f(0.80, 0.62, 0.40), smoothstep(0.2, 0.7, s));
  }
  let mount = block(vec2f(x, p.y), vec2f(39.4, 5.0), vec2f(7.6, 5.2), 2.0);
  if (mount < 0.0) {
    edge = mount; metal = 1.0; gloss = 0.6; color = vec3f(0.840, 0.840, 0.835);
    let pin = length(vec2f(x - 39.4, p.y - 5.0));
    h = 13.0 + swell(mount, 2.4, 1.8) + 1.2 * smoothstep(2.6, 2.0, pin) - 1.0 * smoothstep(0.4, 0.1, max(abs(p.y - 5.0) - 0.1, pin - 1.8));
  }
  return h;
}`;

/** The tag on the lid: thick leather, a card behind its window, a strap that goes to the grip. */
const TAG = { width: 176, height: 96, card: { x: 66, y: 17, width: 96, height: 40 } };
const LABEL_TAG = /* wgsl */ `
fn hide(p: vec2f) -> vec3f { return vec3f(0.590, 0.310, 0.145) * (0.74 + 0.44 * cloud(p * 0.09 + 3.0)); }
fn thing(p: vec2f) -> f32 {
  metal = 0.0; gloss = 0.34; edge = 1000.0;
  var h = 0.0;
  let grain = 0.40 * cloud(p * 0.95) + 0.5 * cloud(p * 0.10);
  let d = block(p, vec2f(110.0, 37.0), vec2f(64.0, 32.0), 9.0);
  // The strap: through the slit, round and down.
  var strap = 1000.0; var last = vec2f(56.0, 37.0); var along = 0.0; var far = 0.0;
  for (var i = 1; i < 13; i++) {
    let t = f32(i) / 12.0; let to = mix(mix(vec2f(56.0, 37.0), vec2f(6.0, 38.0), t), mix(vec2f(6.0, 38.0), vec2f(49.0, 108.0), t), t);
    let s = seg(p, last, to); if (s.x < strap) { strap = s.x; along = far + s.y; } far += length(to - last); last = to;
  }
  if (d < 0.0) {
    edge = d; h = swell(d, 5.0, 1.6) + grain; color = hide(p);
    color *= 1.0 - 0.45 * smoothstep(-1.4, -0.2, d);
    let hole = block(p, vec2f(110.0 + 4.0, 37.0), vec2f(49.0, 21.0), 3.0);
    let round = select(p.x, p.y, abs(p.x - 110.0) > 55.0);
    var s = thread(d + 3.4, round, 2.3);
    s = max(s, thread(hole - 2.6, select(p.x, p.y, abs(p.x - 114.0) > 49.0), 2.3));
    h += 0.5 * s; color = mix(color, vec3f(0.900, 0.760, 0.560), smoothstep(0.2, 0.7, s));
    if (hole < 0.0) { h = 2.2 + 0.10 * cloud(p * 1.4); gloss = 0.06; color = vec3f(0.930, 0.925, 0.905) * (0.985 + 0.02 * noise(p * 1.7)); }
    let slit = block(p, vec2f(54.0, 37.0), vec2f(1.6, 7.0), 1.5);
    if (slit < 0.0) { h = 0.5; color = vec3f(0.10, 0.05, 0.03); }
  }
  if (strap < 4.4 && p.y < 96.0 && (d > 0.0 || p.x < 54.0)) {
    let v = strap / 4.4;
    if (d > 0.0) { edge = max(strap - 4.4, p.y - 96.0); }
    h = max(h, 0.0) + 2.0 + 1.6 * sqrt(max(1.0 - v * v * v * v, 0.0)) + grain; gloss = 0.34; color = hide(p + 60.0) * 0.92;
    let s = thread(strap - 3.0, along, 2.3); h += 0.4 * s; color = mix(color, vec3f(0.900, 0.760, 0.560), smoothstep(0.2, 0.7, s));
  }
  return h;
}`;

/** The floor of a studio: smooth grey, lighter where the lamp is. */
const FLOOR = /* wgsl */ `
fn hash(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(12.9898, 78.233))) * 43758.5453); }
fn noise(p: vec2f) -> f32 {
  let i = floor(p); let f = fract(p); let s = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2f(1.0, 0.0)), s.x), mix(hash(i + vec2f(0.0, 1.0)), hash(i + vec2f(1.0, 1.0)), s.x), s.y);
}
fn shade(uv: vec2f) -> vec4f {
  let p = uv * nsh.size;
  let q = uv - vec2f(0.25, 0.18);
  let c = mix(vec3f(0.868, 0.857, 0.845), vec3f(0.718, 0.704, 0.690), smoothstep(0.0, 1.15, length(q)));
  let worn = noise(p * 0.013) * 0.5 + noise(p * 0.031 + 4.0) * 0.3 + noise(p * 0.09) * 0.2;
  return vec4f(c * (0.985 + 0.030 * worn) + (hash(floor(p * nsh.scale)) - 0.5) * 0.006, 1.0);
}`;

// ---------------------------------------------------------------------------------
// State

function createPacking(items: Item[], start: string[]) {
  const packed = signal(start);
  const closed = signal(false);
  const has = (id: string) => packed().includes(id);
  return {
    items,
    packed,
    closed,
    has,
    put: (id: string, inside: boolean) => has(id) !== inside && packed.set(inside ? [...packed(), id] : packed().filter((p) => p !== id)),
    full: computed(() => items.reduce((sum, item) => sum + (has(item.id) ? item.room : 0), 0)),
  };
}
type Packing = ReturnType<typeof createPacking>;

// ---------------------------------------------------------------------------------
// Look and plan

const INK = "#1d232b";
const GRAY = "#444240";
const PAGE = "#cfccc8";
const SAND = "#f3f1ee";
const SHELL = "#1d232b";
const RUST = "#9c2f16";

/** The case's wall, the lid's depth on the page while it stands open, and what lies around them. */
const WALL = 15;
const LEAN = 0.3;
const HEAD = 116;
const GAUGE = 62;
const FOOT = 84;
/** From this width on the things lie beside the case. */
const WIDE = 900;
const SPRING = { stiffness: 260, damping: 30, mass: 1 };
const SAMPLES = Array.from({ length: 21 }, (_, i) => i / 20);

const FOCUS: ViewStyle = { outlineWidth: 2, outlineColor: SHELL, outlineOffset: 2 };
const QUICK: ViewStyle = {
  transitionProperty: "colors, opacity, transform",
  transitionDuration: 180,
  transitionTimingFunction: "ease-out",
};
const LABEL: TextStyle = {
  fontSize: 16,
  lineHeight: 22,
  fontWeight: "600",
  letterSpacing: -0.2,
  fontVariant: ["tabular-nums"],
  numberOfLines: 1,
};

/** Where everything lies: the case above the things on a phone, beside them on a wide window. */
function plan(width: number, height: number) {
  const inset = safeArea();
  const wide = width >= WIDE;
  const outside = { width: INSIDE.width + WALL * 2, height: INSIDE.height + WALL * 2 };
  const top = inset.top + 18;
  const cell = { width: wide ? 112 : Math.min(104, (width - 24) / 4), height: wide ? 124 : 92 };
  const room = wide ? height - 120 : height - top - inset.bottom - HEAD - GAUGE - cell.height * 2 - FOOT;
  const size = Math.max(
    0.45,
    Math.min(wide ? 1.55 : 1.08, room / (outside.height * (1 + LEAN)), (wide ? 540 : width - 32) / outside.width),
  );
  const body = { width: outside.width * size, height: outside.height * size };
  const lid = body.height * LEAN;
  const right = width / 2 + 60;
  const block = HEAD + GAUGE + cell.height * 2 + FOOT;
  const start = wide ? (height - block) / 2 : top;
  const side = wide ? cell.width * 4 : Math.min(width - 32, Math.max(body.width, cell.width * 4 - 8));
  const body0 = wide
    ? { x: width / 2 - body.width - 10, y: (height - body.height - lid) / 2 + lid - 8 }
    : { x: (width - body.width) / 2, y: top + HEAD + lid };
  const gauge = wide ? start + HEAD : body0.y + body.height;
  const left = wide ? right : (width - side) / 2;
  const tray = { x: wide ? right : (width - cell.width * 4) / 2, y: gauge + GAUGE };
  return {
    size,
    body,
    base: body0,
    head: { x: left, y: start, width: side },
    gauge: { x: left, y: gauge, width: side },
    cell,
    tray,
    foot: tray.y + cell.height * 2 + 14,
  };
}
type Plan = ReturnType<typeof plan>;

/** The middle and the size of a thing, packed or waiting. */
function spot(p: Plan, item: Item, index: number, inside: boolean) {
  const { x, y, width, height } = item.place;
  if (inside) return { x: p.base.x + (WALL + x + width / 2) * p.size, y: p.base.y + (WALL + y + height / 2) * p.size, size: p.size };
  const space = { width: p.cell.width - 26, height: p.cell.height - 34 };
  return {
    x: p.tray.x + ((index % 4) + 0.5) * p.cell.width,
    y: p.tray.y + Math.floor(index / 4) * p.cell.height + 6 + space.height / 2,
    size: Math.min(space.width / width, space.height / height, 0.9),
  };
}

// ---------------------------------------------------------------------------------
// One thing

function Thing(props: {
  packing: Packing;
  item: Item;
  index: number;
  plan: Plan;
  onTop: boolean;
  onTouch: () => void;
  onHold: (id: string | undefined) => void;
}) {
  const { packing, item, index } = props;
  const { width, height } = item.place;
  /** Its middle, and its size next to the one it has in the case. */
  const here = () => {
    const to = spot(props.plan, item, index, packing.has(item.id));
    return { ...to, size: to.size / props.plan.size };
  };
  const at = here();
  const x = createAnimatedValue(at.x);
  const y = createAnimatedValue(at.y);
  const size = createAnimatedValue(at.size);
  const held = signal(false);
  /** The hand's speed, in points per second. */
  let speed = { x: 0, y: 0 };
  let shown = props.plan;

  effect(() => {
    const to = here();
    if (held()) return;
    if (shown !== props.plan) {
      // The window changed: everything lies elsewhere, nothing travels.
      shown = props.plan;
      x.set(to.x);
      y.set(to.y);
      size.set(to.size);
      return;
    }
    x.stop();
    y.stop();
    size.stop();
    springTo(x, to.x, { ...SPRING, velocity: speed.x });
    springTo(y, to.y, { ...SPRING, velocity: speed.y });
    springTo(size, to.size, SPRING);
    speed = { x: 0, y: 0 };
  });

  let from = { x: 0, y: 0, pageX: 0, pageY: 0 };
  let last = { x: 0, y: 0, t: 0 };
  let moved = false;
  const grab = async (e: GestureResponderEvent) => {
    const { pageX, pageY } = e.nativeEvent;
    moved = false;
    last = { x: pageX, y: pageY, t: Date.now() };
    props.onTouch();
    held.set(true);
    from = { x: here().x, y: here().y, pageX, pageY };
    // Both now: a stop sent after a quick release would hold back the way into the case.
    const [nowX, nowY] = await Promise.all([x.stop(), y.stop()]);
    from = { ...from, x: nowX.value, y: nowY.value };
  };
  const drag = (e: GestureResponderEvent) => {
    const { pageX, pageY } = e.nativeEvent;
    const now = Date.now();
    if (now > last.t) {
      const keep = (old: number, d: number) => old * 0.4 + (d / (now - last.t)) * 1000 * 0.6;
      speed = { x: keep(speed.x, pageX - last.x), y: keep(speed.y, pageY - last.y) };
      last = { x: pageX, y: pageY, t: now };
    }
    if (!moved && Math.hypot(pageX - from.pageX, pageY - from.pageY) > 5) {
      moved = true;
      props.onHold(item.id);
      // In the hand it is as large as it will lie in the case.
      size.stop();
      springTo(size, 1, SPRING);
    }
    x.set(from.x + pageX - from.pageX);
    y.set(from.y + pageY - from.pageY);
  };
  const release = (cancelled: boolean) => {
    if (Date.now() - last.t > 80) speed = { x: 0, y: 0 };
    const { base, body } = props.plan;
    const over = last.x > base.x && last.x < base.x + body.width && last.y > base.y - 20 && last.y < base.y + body.height + 10;
    if (!cancelled) packing.put(item.id, moved ? over : !packing.has(item.id));
    props.onHold(undefined);
    held.set(false);
  };
  return (
    <View
      accessibilityElementsHidden
      onStartShouldSetResponder={() => !packing.closed()}
      onResponderGrant={(e) => (grab(e), true)}
      onResponderMove={drag}
      onResponderRelease={() => release(false)}
      onResponderTerminate={() => release(true)}
      style={{
        position: "absolute",
        left: (-width / 2) * props.plan.size,
        top: (-height / 2) * props.plan.size,
        width: width * props.plan.size,
        height: height * props.plan.size,
        zIndex: props.onTop ? 3 : 2,
        cursor: packing.closed() ? "default" : "grab",
        opacity: packing.closed() && !packing.has(item.id) ? 0.5 : 1,
        transitionProperty: "opacity",
        transitionDuration: 200,
        transform: [{ translateX: x }, { translateY: y }, { scale: size }],
      }}
    >
      <Relief look={item.look} of={item.place} size={props.plan.size} />    </View>
  );
}

// ---------------------------------------------------------------------------------
// The case

const SHELL_SIZE = { width: INSIDE.width + WALL * 2, height: INSIDE.height + WALL * 2 };
/** A thing's picture, with the shadow it throws around it. It fills its parent, which has the size `of`. */
function Relief(props: { look: string; of: { width: number; height: number }; size: number; shadow?: number }) {
  const out = () => -SPARE * props.size;
  return (
    <Shader
      source={picture(props.look, props.of.width, props.of.height, props.shadow)}
      paused
      style={{ position: "absolute", left: out(), top: out(), right: out(), bottom: out(), pointerEvents: "none" }}
    />
  );
}

function Lid(props: { packing: Packing; plan: Plan }) {
  const shut = createAnimatedValue(0);
  effect(() => {
    const to = props.packing.closed() ? 1 : 0;
    shut.stop();
    springTo(shut, to, { stiffness: 90, damping: 19, mass: 1 });
  });
  // Seen from above, a lid that turns on its hinge is as deep as the cosine of its angle.
  const open = Math.acos(LEAN);
  const depth = (t: number) => Math.cos(open + t * (Math.PI - open));
  const by = (of: (t: number) => number) => shut.interpolate({ inputRange: SAMPLES, outputRange: SAMPLES.map(of), extrapolate: "clamp" });
  const inner = by((t) => Math.max(0, depth(t)));
  const outer = by((t) => Math.max(0, -depth(t)));
  // It comes nearer to the eye as it passes upright.
  const near = by((t) => 1 + 0.06 * Math.sin(open + t * (Math.PI - open)) - 0.06 * Math.sin(open) * (1 - t));
  const size = () => props.plan.size;
  const body = () => props.plan.body;
  const place = (): ViewStyle => ({
    position: "absolute",
    left: props.plan.base.x,
    width: body().width,
    height: body().height,
    pointerEvents: "none",
  });
  return (
    <>
      <View
        style={{
          ...place(),
          top: props.plan.base.y - body().height + 5 * size(),
          zIndex: 0,
          transformOrigin: "50% 100%",
          transform: [{ scaleX: near }, { scaleY: inner }],
        }}
      >
        <Relief look={lining(true)} of={SHELL_SIZE} size={size()} shadow={0.25} />
      </View>
      <View
        style={{
          ...place(),
          top: props.plan.base.y,
          zIndex: 5,
          transformOrigin: "50% 0%",
          transform: [{ scaleX: near }, { scaleY: outer }],
        }}
      >
        <Relief look={LID} of={SHELL_SIZE} size={size()} shadow={0.18} />
        <View
          style={{
            position: "absolute",
            left: (body().width - TAG.width * size()) / 2,
            bottom: 0,
            width: TAG.width * size(),
            height: TAG.height * size(),
          }}
        >
          <Relief look={LABEL_TAG} of={TAG} size={size()} shadow={0.6} />
          <View
            accessibilityElementsHidden
            style={{
              position: "absolute",
              left: TAG.card.x * size(),
              top: TAG.card.y * size(),
              width: TAG.card.width * size(),
              height: TAG.card.height * size(),
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text style={{ fontSize: 18.5 * size(), lineHeight: 22 * size(), fontWeight: "700", letterSpacing: -0.4 * size(), color: INK }}>{TRIP.name}</Text>
            <Text style={{ fontSize: 11.5 * size(), lineHeight: 15 * size(), color: GRAY }}>{TRIP.days}</Text>
          </View>
        </View>
      </View>
    </>
  );
}

function Case(props: { packing: Packing; plan: Plan; held: string | undefined }) {
  const size = () => props.plan.size;
  const body = () => props.plan.body;
  const base = () => props.plan.base;
  const item = () => props.packing.items.find((i) => i.id === props.held);
  return (
    <>
      <View
        style={{
          position: "absolute",
          left: base().x + (body().width - GRIP.width * size()) / 2,
          top: base().y + body().height - 4 * size(),
          width: GRIP.width * size(),
          height: GRIP.height * size(),
          zIndex: 0,
        }}
      >
        <Relief look={HANDLE} of={GRIP} size={size()} shadow={0.5} />
      </View>
      <View
        style={{
          position: "absolute",
          left: base().x,
          top: base().y,
          width: body().width,
          height: body().height,
          borderRadius: 30 * size(),
          zIndex: 1,
          pointerEvents: "none",
          boxShadow: "0 14px 26px rgba(24, 30, 42, 0.34)",
        }}
      >
        <Relief look={lining(false)} of={SHELL_SIZE} size={size()} shadow={0.25} />
        <Each of={props.packing.items} key={(i: Item) => i.id}>
          {(i) => (
            <View
              style={{
                position: "absolute",
                left: (WALL + i().place.x) * size(),
                top: (WALL + i().place.y) * size(),
                width: i().place.width * size(),
                height: i().place.height * size(),
                borderRadius: 12 * size(),
                backgroundColor: "#5d677a",
                opacity: item()?.id === i().id ? 1 : 0,
                ...QUICK,
              }}
            />
          )}
        </Each>
      </View>
      <Lid packing={props.packing} plan={props.plan} />
    </>
  );
}

// ---------------------------------------------------------------------------------
// The page

function Tick() {
  return (
    <Canvas
      style={{ width: 24, height: 24 }}
      draw={(cx) => {
        cx.strokeStyle = GRAY;
        cx.lineWidth = 2.4;
        cx.lineCap = "round";
        cx.lineJoin = "round";
        cx.beginPath();
        cx.moveTo(5.5, 12.5);
        cx.lineTo(10, 17);
        cx.lineTo(18.5, 7.5);
        cx.stroke();
      }}
    />
  );
}

function Pack(props: { items: Item[]; start: string[] }) {
  const packing = createPacking(props.items, props.start);
  const window = signal({ width: 390, height: 844 });
  const p = computed(() => plan(window().width, window().height));
  const top = signal("");
  const held = signal<string | undefined>(undefined);
  const needed = props.items.find((i) => i.id === TRIP.needs)!;
  const toggles = new Map<string, ViewRef>();
  const send = (id: string, inside: boolean) => {
    top.set(id);
    packing.put(id, inside);
  };
  const box = (r: { x: number; y: number; width: number }): ViewStyle => ({ position: "absolute", left: r.x, top: r.y, width: r.width });
  return (
    <Scroll style={{ flex: 1, backgroundColor: PAGE }} contentStyle={{ flexGrow: 1 }}>
      <View
        onLayout={(e) => window.set(e.bounds.size)}
        style={{ flexGrow: 1, minHeight: window().width >= WIDE ? 560 : 640, backgroundColor: PAGE, overflow: "hidden" }}
      >
        <Shader source={FLOOR} paused style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0, pointerEvents: "none" }} />
        <View style={box(p().head)}>
          <Text role="header" style={{ fontSize: 30, lineHeight: 36, fontWeight: "700", letterSpacing: -0.8, color: INK }}>
            {TRIP.name}, {TRIP.days}
          </Text>
          <Text style={{ marginTop: 2, fontSize: 15.5, lineHeight: 21, color: GRAY }}>{TRIP.forecast}</Text>
          <View style={{ marginTop: 8, height: 36, flexDirection: "row", alignItems: "center" }}>
            <If when={!packing.has(needed.id) && !packing.closed()}>
              <Button
                onPress={() => {
                  send(needed.id, true);
                  // The hint goes: the keyboard's focus moves on to the thing itself.
                  setTimeout(() => toggles.get(needed.id)?.focus(), 0);
                }}
                hitSlop={4}
                style={{
                  height: 36,
                  paddingHorizontal: 15,
                  borderRadius: 18,
                  justifyContent: "center",
                  backgroundColor: "#f6bf26",
                  ...QUICK,
                }}
                activeStyle={{ scale: 0.97 }}
                focusVisibleStyle={FOCUS}
              >
                <Text style={{ ...LABEL, fontSize: 15, color: "#2b2108" }}>It will rain: pack the {needed.name.toLowerCase()}</Text>
              </Button>
            </If>
            <If when={packing.has(needed.id) || packing.closed()}>
              <Text accessibilityLiveRegion="polite" style={{ ...LABEL, fontSize: 15, color: packing.has(needed.id) ? SHELL : RUST }}>
                {packing.has(needed.id) ? `The ${needed.name.toLowerCase()} is in` : `No ${needed.name.toLowerCase()}, and it will rain`}
              </Text>
            </If>
          </View>
        </View>

        <Case packing={packing} plan={p()} held={held()} />

        <View style={{ ...box(p().gauge), height: GAUGE, justifyContent: "flex-end", paddingBottom: 12, zIndex: 1, pointerEvents: "none" }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
            <Text style={{ ...LABEL, color: INK }}>
              {packing.packed().length} of {props.items.length} packed
            </Text>
            <Text style={{ ...LABEL, fontWeight: "500", color: GRAY }}>
              {packing.full() === 0 ? "Empty" : packing.full() === 100 ? "Full" : `${packing.full()}% full`}
            </Text>
          </View>
        </View>

        <View
          style={{
            position: "absolute",
            left: p().tray.x,
            top: p().tray.y,
            width: p().cell.width * 4,
            flexDirection: "row",
            flexWrap: "wrap",
            zIndex: 1,
          }}
        >
          <Each of={props.items} key={(i: Item) => i.id}>
            {(item) => (
              <Toggle
                ref={(view: ViewRef) => toggles.set(item().id, view)}
                pressed={packing.has(item().id)}
                disabled={packing.closed()}
                onChange={() => send(item().id, !packing.has(item().id))}
                accessibilityLabel={`${item().name}, ${packing.has(item().id) ? "packed" : "not packed"}`}
                style={{
                  width: p().cell.width,
                  height: p().cell.height,
                  borderRadius: 16,
                  justifyContent: "flex-end",
                  alignItems: "center",
                  paddingBottom: 6,
                }}
                focusVisibleStyle={{ ...FOCUS, outlineOffset: -3 }}
              >
                <View
                  style={{
                    flex: 1,
                    justifyContent: "center",
                    opacity: packing.has(item().id) ? 1 : 0,
                    ...QUICK,
                    transitionDelay: packing.has(item().id) ? 120 : 0,
                  }}
                >
                  <Tick />
                </View>
                <Text
                  style={{
                    fontSize: 13.5,
                    lineHeight: 18,
                    fontWeight: "500",
                    color: packing.has(item().id) ? GRAY : INK,
                    numberOfLines: 1,
                    ...QUICK,
                  }}
                >
                  {item().name}
                </Text>
              </Toggle>
            )}
          </Each>
        </View>

        <Each of={props.items} key={(i: Item) => i.id}>
          {(item, index) => (
            <Thing
              packing={packing}
              item={item()}
              index={index()}
              plan={p()}
              onTop={top() === item().id}
              onTouch={() => top.set(item().id)}
              onHold={(id) => held.set(id)}
            />
          )}
        </Each>

        <View style={{ ...box({ ...p().head, y: p().foot }), zIndex: 1 }}>
          <Button
            disabled={packing.packed().length === 0}
            onPress={() => packing.closed.set(!packing.closed())}
            style={{
              height: 54,
              borderRadius: 27,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: packing.closed() ? SAND : SHELL,
              ...QUICK,
            }}
            activeStyle={{ scale: 0.98 }}
            disabledStyle={{ opacity: 0.4 }}
            focusVisibleStyle={FOCUS}
          >
            <Text style={{ ...LABEL, fontSize: 17, color: packing.closed() ? INK : "#ffffff" }}>
              {packing.closed() ? "Open it again" : "Close the case"}
            </Text>
          </Button>
        </View>
      </View>
    </Scroll>
  );
}

setColorScheme("light");
mount(() => <Pack items={ITEMS} start={["shirts", "trousers"]} />);
