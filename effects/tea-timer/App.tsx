// A pot of tea that is its own timer. The leaves go in, the water takes their color, and when it looks right a press
// lifts them out. The cup that is left keeps that color. Next time the cup chosen marks the place on the scale, and the
// pot says when it is there. Taken out too early, the leaves go back in and the tea steeps on from where it was.
//
// The picture is one WGSL program that follows the light through the pot: through its wall, the water and the steel
// sieve to the oak table and the wall of the room. `brew` is the time the leaves have been in, a native value that
// runs by itself, and `basket` is how far they are down. The program's clock runs only while tea is drawn out, for the
// slow threads under the leaves; a finished pot is a still picture.
//
// What to take: `createPot` is the timer with its cups. POT draws the tea from `brew` and `basket`; `colorAt` gives the
// same color to the views.
import { announce, cleanup, createAnimatedValue, mount, reduceMotion, Scroll, Shader, signal, Text, View, windowSize } from "nsh";
import { Button, Tab, Tabs } from "nsh/base";

const ui = { page: "#d2b893", text: "#221c17", mid: "#4b3f34", ring: "#dccbb0" };
const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#221c17]";

// ---------------------------------------------------------------- the tea

/** `colors`: the water at the start, and after a third, two thirds and all of `longest`, in seconds. */
const TEAS = [
  { id: "sencha", name: "Sencha", longest: 180, bitter: 120, leaf: "#4d5a2c", colors: ["#eef0e6", "#e3e3a6", "#cfc766", "#aa9a3a"], cups: [75] },
  { id: "assam", name: "Assam", longest: 360, bitter: 300, leaf: "#3a241a", colors: ["#eef0ea", "#e0a052", "#b25a22", "#6d2712"], cups: [210, 165] },
  { id: "rooibos", name: "Rooibos", longest: 480, bitter: 9999, leaf: "#7a3018", colors: ["#f0eeea", "#e59a5c", "#c65228", "#8a2615"], cups: [] as number[] },
] as const;
type Tea = (typeof TEAS)[number];

/** A real pot takes minutes. Here one passes in three seconds; an app sets this to 1. */
const FASTER = 20;

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
/** The tea's color after `seconds`, as the pot draws it. */
function colorAt(tea: Tea, seconds: number) {
  const k = Math.min(2.9999, Math.max(0, (seconds / tea.longest) * 3));
  const [a, b] = [channels(tea.colors[Math.floor(k)]!), channels(tea.colors[Math.floor(k) + 1]!)];
  return `rgb(${a.map((v, i) => Math.round(v + (b[i]! - v) * (k % 1))).join(", ")})`;
}
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const strength = (tea: Tea, s: number) => {
  const k = s / tea.longest;
  return s >= tea.bitter ? "Strong, soon bitter" : k < 0.12 ? "Hardly tea yet" : k < 0.36 ? "Light" : k < 0.62 ? "Medium" : "Strong";
};

// ---------------------------------------------------------------- the drawing

const POT = /* wgsl */ `
// spot is the middle of the pot's picture in the view, unit the points a centimetre takes there.
struct Uniforms { colors: array<vec4f, 4>, leaf: vec3f, brew: f32, basket: f32, spot: vec2f, unit: f32 }
var<private> dot_size: f32;
const LEVEL = 7.6;
const WALL = 0.24;
const SUN = vec3f(-0.42, 0.80, -0.43);
fn hash(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453); }
fn noise(p: vec2f) -> f32 {
  let i = floor(p); let f = fract(p); let s = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2f(1.0, 0.0)), s.x), mix(hash(i + vec2f(0.0, 1.0)), hash(i + vec2f(1.0, 1.0)), s.x), s.y);
}
fn linear(c: vec3f) -> vec3f { return pow(c, vec3f(2.2)); }
fn ramp(t: f32) -> vec3f {
  let k = clamp(t, 0.0, 0.99999) * 3.0; let i = i32(floor(k));
  return mix(uniforms.colors[i].rgb, uniforms.colors[i + 1].rgb, fract(k));
}
/** What a centimetre of tea takes from the light. */
fn takes(t: f32) -> vec3f { return -log(max(linear(ramp(t)), vec3f(0.004))) / 10.0; }

fn box2(p: vec2f, r: vec2f, c: f32) -> f32 { let q = abs(p) - r + c; return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - c; }
fn smin(a: f32, b: f32, k: f32) -> f32 { let h = max(k - abs(a - b), 0.0) / k; return min(a, b) - h * h * k * 0.25; }
fn tube(p: vec3f, a: vec3f, b: vec3f, ra: f32, rb: f32) -> f32 {
  let e = b - a; let h = clamp(dot(p - a, e) / dot(e, e), 0.0, 1.0);
  return length(p - a - e * h) - mix(ra, rb, h);
}
/** The distance to a bent line from a to c, and how far along it that is. */
fn curve(p: vec2f, a: vec2f, b: vec2f, c: vec2f) -> vec2f {
  let e = b - a; let f = a - 2.0 * b + c; let g = a - p;
  let k = 1.0 / dot(f, f); let kx = k * dot(e, f);
  let ky = k * (2.0 * dot(e, e) + dot(g, f)) / 3.0; let kz = k * dot(g, e);
  let u = ky - kx * kx; let v = kx * (2.0 * kx * kx - 3.0 * ky) + kz;
  let h = v * v + 4.0 * u * u * u;
  if (h >= 0.0) {
    let z = sqrt(h); let x = (vec2f(z, -z) - v) * 0.5;
    let w = sign(x) * pow(abs(x), vec2f(1.0 / 3.0));
    let t = clamp(w.x + w.y - kx, 0.0, 1.0);
    return vec2f(length(g + (2.0 * e + f * t) * t), t);
  }
  let z = sqrt(-u); let w = acos(clamp(v / (u * z * 2.0), -1.0, 1.0)) / 3.0;
  let t = clamp(vec2f(2.0 * cos(w), -sin(w) * 1.7320508 - cos(w)) * z - kx, vec2f(0.0), vec2f(1.0));
  let m = length(g + (2.0 * e + f * t.x) * t.x); let n = length(g + (2.0 * e + f * t.y) * t.y);
  return select(vec2f(n, t.y), vec2f(m, t.x), m < n);
}
/** Belly, neck and spout, without an end at the top. */
fn shell(p: vec3f) -> f32 {
  let r = length(p.xz);
  let q = vec2f(r / 6.5, (p.y - 4.95) / 5.5);
  let belly = (pow(pow(abs(q.x), 2.4) + pow(abs(q.y), 2.4), 1.0 / 2.4) - 1.0) * 5.5;
  let neck = max(r - 3.45, 8.0 - p.y);
  var d = smin(belly, neck, 1.6);
  if (p.x > 3.0) {
    let near = curve(p.xy, vec2f(4.6, 4.2), vec2f(8.9, 4.9), vec2f(10.4, 11.9));
    let s = length(vec2f(near.x, p.z)) - mix(1.45, 0.58, sqrt(near.y));
    d = smin(d, s, 1.1);
  }
  return d;
}
fn inner(p: vec3f, s: f32) -> f32 { return max(s + WALL, 0.75 - p.y); }
fn glass(p: vec3f) -> f32 {
  let s = shell(p);
  let cut = select(p.y - 11.9, dot(p - vec3f(9.75, 10.5, 0.0), vec3f(0.28, 0.96, 0.0)), p.x > 6.0);
  let loop2 = abs(box2(p.xy - vec2f(-7.1, 6.3), vec2f(3.0, 3.3), 2.6));
  let grip = length(vec2f(loop2, p.z)) - 0.46;
  let outer = max(smin(max(s, cut), grip, 0.8), 0.0 - p.y);
  return max(outer, -inner(p, s)) * 0.86;
}
/** The lid, and the rod that carries the basket through it. */
fn steel(p: vec3f) -> f32 {
  let r = length(p.xz); let up = (1.0 - uniforms.basket) * 4.9;
  let lid = min(box2(vec2f(r, p.y - 12.12), vec2f(3.75, 0.24), 0.2), box2(vec2f(r, p.y - 11.5), vec2f(3.05, 0.5), 0.1));
  let rod = max(r - 0.17, abs(p.y - 8.5 - up) - 5.3);
  let knob = (length(vec2f(r / 1.0, (p.y - 13.75 - up) / 0.8)) - 1.0) * 0.8;
  let cage = box2(vec2f(r, p.y - 3.9 - up), vec2f(2.65, 1.45), 0.35);
  return min(min(lid, rod), min(knob, cage));
}
fn glassNormal(p: vec3f) -> vec3f {
  let e = vec2f(1.0, -1.0) * 0.006;
  return normalize(e.xyy * glass(p + e.xyy) + e.yyx * glass(p + e.yyx) + e.yxy * glass(p + e.yxy) + e.xxx * glass(p + e.xxx));
}
fn steelNormal(p: vec3f) -> vec3f {
  let e = vec2f(1.0, -1.0) * 0.006;
  return normalize(e.xyy * steel(p + e.xyy) + e.yyx * steel(p + e.yyx) + e.yxy * steel(p + e.yxy) + e.xxx * steel(p + e.xxx));
}
/** The room: a tall window to the left behind the camera, a dim one to the right, dark elsewhere. */
fn pane(d: vec3f, at: vec3f, half: vec2f, soft: f32) -> f32 {
  let f = normalize(at); let k = dot(d, f);
  if (k <= 0.05) { return 0.0; }
  let x = normalize(cross(vec3f(0.0, 1.0, 0.0), f)); let y = cross(f, x);
  let q = abs(vec2f(dot(d, x), dot(d, y)) / k);
  return smoothstep(half.x + soft, half.x - soft, q.x) * smoothstep(half.y + soft, half.y - soft, q.y)
    * (1.0 - 0.85 * smoothstep(0.035, 0.015, min(q.x, abs(q.y - 0.12))));
}
fn room(d: vec3f, soft: f32) -> vec3f {
  let base = mix(vec3f(0.10, 0.104, 0.112), vec3f(0.66, 0.645, 0.62), smoothstep(-0.25, 0.9, d.y - 0.45 * d.x));
  return base + vec3f(1.0, 0.95, 0.86) * (mix(7.0, 1.3, soft) * pane(d, vec3f(-0.75, 0.55, 0.62), vec2f(0.32, 0.46), 0.03 + 0.45 * soft)
    + mix(1.5, 0.8, soft) * pane(d, vec3f(1.0, 0.25, 0.25), vec2f(0.16, 0.7), 0.08 + 0.25 * soft));
}
/** Boards of pale oak. Their grain is sharp around the pot and soft toward the eye. */
fn oak(p0: vec2f) -> vec3f {
  let sharp = smoothstep(26.0, 7.0, abs(p0.y + 1.0));
  let board = floor((p0.y + 6.5) / 15.0); let in_board = fract((p0.y + 6.5) / 15.0) * 15.0;
  let p = p0 + vec2f(board * 37.0, board * 11.0);
  // Year rings cut lengthwise: long flames, then fibers and pores along them.
  let bend = noise(p * vec2f(0.035, 0.16)) * 5.0 + 0.5 * noise(p * vec2f(0.12, 0.7));
  let ring = fract(p.y * 0.55 + bend * 1.3);
  let flame = smoothstep(0.0, 0.75, ring) * smoothstep(1.0, 0.86, ring);
  let fine = clamp(0.10 / dot_size, 0.0, 1.0);
  let fiber = noise(p * vec2f(0.55, 9.0)) * 0.6 + noise(p * vec2f(1.1, 19.0)) * 0.4;
  let pore = smoothstep(0.74, 0.92, noise(p * vec2f(1.3, 15.0) + 7.0)) * flame;
  var k = 1.0 - 0.07 * flame * mix(0.5, 1.0, sharp) + sharp * fine * (0.13 * (fiber - 0.5) - 0.13 * pore);
  k *= 0.96 + 0.07 * hash(vec2f(board, 3.0));
  k *= 1.0 - 0.42 * sharp * smoothstep(0.10, 0.02, min(in_board, 15.0 - in_board));
  return mix(vec3f(0.640, 0.485, 0.325), vec3f(0.600, 0.420, 0.255), 0.45 * flame) * k;
}
fn table(p: vec3f, own: bool) -> vec3f {
  var c = oak(p.xz);
  let r = length(p.xz);
  if (r > 26.0) { return c; }
  // The light through the pot: its tea colors the middle, its edge is shadow.
  let o = vec3f(0.0, 5.5, 0.0) - p; let sun = normalize(SUN);
  let t = dot(o, sun); let b = length(o - sun * t) / 6.3;
  if (b < 1.1) {
    let filled = exp(-takes(uniforms.brew) * 6.5 * sqrt(max(1.0 - b * b, 0.0)));
    let ripple = 0.10 * (noise(p.xz * 0.9) - 0.5);
    let focus = 0.30 + 2.6 * exp(-pow((b + ripple) / 0.24, 2.0)) + 0.5 * exp(-pow(b / 0.6, 2.0)) + 0.5 * exp(-pow((b + ripple - 0.66) / 0.05, 2.0));
    c *= mix(vec3f(1.0), filled * focus, 0.84 * (1.0 - smoothstep(0.82, 1.10, b)));
  }
  if (own) {
    var k = 1.0; var s = 0.3;
    for (var i = 0; i < 14; i++) {
      let q = p + sun * s;
      let loop2 = abs(box2(q.xy - vec2f(-7.1, 6.3), vec2f(3.0, 3.3), 2.6));
      let d = min(min(length(vec2f(loop2, q.z)) - 0.46, steel(q)), tube(q, vec3f(7.7, 6.0, 0.0), vec3f(10.0, 11.0, 0.0), 0.9, 0.6));
      k = min(k, 0.5 + 0.5 * d / (0.10 * s + 0.05)); s += clamp(d, 0.35, 3.0);
      if (k < 0.0 || q.y > 20.0) { break; }
    }
    c *= mix(0.62, 1.0, smoothstep(0.0, 1.0, k));
  }
  return c * (1.0 - 0.80 * exp(-max(r - 4.7, 0.0) * 1.7));
}
/** The wall behind, out of focus, with the light of the window on it. */
fn wall(o: vec3f, d: vec3f) -> vec3f {
  let p = (o + d * ((-70.0 - o.z) / min(d.z, -0.05))).xy;
  let q = vec2f(p.x + 0.35 * p.y, p.y);
  let glow = smoothstep(-44.0, -26.0, q.x) * smoothstep(20.0, 2.0, q.x) * smoothstep(-34.0, -14.0, q.y);
  let bar = 1.0 - 0.55 * smoothstep(4.0, 0.5, abs(q.x + 13.0));
  return mix(vec3f(0.600, 0.575, 0.545), vec3f(0.860, 0.760, 0.610), 0.75 * glow * bar);
}
fn beyond(o: vec3f, d: vec3f, own: bool) -> vec3f {
  let far = -24.0;
  var c: vec3f;
  let t = -o.y / min(d.y, -0.0005); let z = o.z + d.z * t;
  // The far edge of the table, a little out of focus.
  let on = select(0.0, smoothstep(far - 1.6, far + 1.6, z), d.y < 0.0);
  if (on < 1.0) { c = wall(o, d); c *= 1.0 - 0.22 * smoothstep(far - 9.0, far, z) * step(d.y, 0.0); }
  if (on > 0.0) { c = mix(c, table(o + d * t, own), on); }
  if (own) { return c; }
  // Light that glass and tea bent aside comes from the darker parts of the room, or from its window.
  let away = length(d - vec3f(0.0, -0.13, -0.99));
  c *= mix(1.12, 0.26 + 0.30 * noise(d.xy * 3.0 + 5.0), smoothstep(0.45, 1.25, away));
  return c + vec3f(1.0, 0.93, 0.80) * 1.5 * pane(d, vec3f(-0.55, 0.10, -0.80), vec2f(0.20, 0.42), 0.07);
}
/** How open the basket's wall is at a point of it: a fine sieve, a plain gray where its holes are too small to see. */
fn sieve(p: vec3f, y: f32) -> f32 {
  let g = vec2f(atan2(p.z, p.x) * 2.65, y) / vec2f(0.245, 0.212);
  let row = floor(g.y); let q = vec2f(fract(g.x + 0.5 * (row - 2.0 * floor(row * 0.5))) - 0.5, fract(g.y) - 0.5);
  let seen = smoothstep(0.10, 0.05, dot_size);
  return mix(0.34, smoothstep(0.40, 0.25, length(q)), seen) * smoothstep(1.16, 1.10, abs(y));
}
fn metal(p: vec3f, d: vec3f) -> vec3f {
  let n = steelNormal(p); let up = (1.0 - uniforms.basket) * 4.9;
  let r = reflect(d, n); let y = p.y - 3.9 - up;
  if (p.y > 12.6 && length(p.xz) > 0.2) { return vec3f(0.012) + 0.05 * room(r, 0.0); }
  let cage = abs(y) < 1.5 && length(p.xz) > 0.3;
  var c = room(r, select(0.12, 1.0, cage)) * vec3f(0.80, 0.79, 0.77) * 0.8 + 0.04;
  if (r.y < 0.0) { c = mix(c, vec3f(0.40, 0.31, 0.215), smoothstep(0.0, -0.5, r.y)); }
  // Turned steel: its top shows the light as two fans.
  if (n.y > 0.9) {
    let turn = atan2(p.z, p.x);
    c = vec3f(0.80, 0.80, 0.79) * (0.24 + 0.8 * pow(abs(cos(turn + 0.75)), 5.0) + 0.35 * pow(abs(cos(turn - 0.55)), 14.0));
    if (cage) { c *= 0.75; }
  }
  if (cage && n.y < 0.5) {
    c *= 0.62 + 0.30 * smoothstep(-1.4, 1.4, y);
    // Through the holes: the wet leaves, and over them light through the wall at the back.
    let a = dot(d.xz, d.xz); let back = p + d * max(-2.0 * dot(p.xz, d.xz) / max(a, 0.01), 0.0);
    let by = back.y - 3.9 - up;
    let heap = 0.25 + 0.35 * (noise(vec2f(p.x * 1.3, 4.0)) - 0.5) + 0.5 * (noise(vec2f(p.x * 5.0, 9.0)) - 0.5);
    let curl = noise(vec2f(p.x * 4.0 + p.y * 2.0, p.y * 7.0));
    let leaves = linear(uniforms.leaf) * (0.10 + 0.75 * curl * curl);
    let light = 0.10 + 0.75 * sieve(back, by) * step(abs(by), 1.2);
    c = mix(c, mix(vec3f(light), leaves, smoothstep(-0.10, 0.10, heap - y)), sieve(p, y) * 0.94);
  }
  return c;
}
fn trace(from0: vec3f, dir: vec3f) -> vec3f {
  var o = from0; var d = dir;
  // To the ball around it all.
  let m = vec3f(0.5, 9.0, 0.0); let b = dot(o - m, d); let h = b * b - dot(o - m, o - m) + 12.5 * 12.5;
  if (h < 0.0) { return beyond(o, d, true); }
  o += d * max(-b - sqrt(h), 0.0);
  var keep = vec3f(1.0); var sum = vec3f(0.0);
  var isGlass = false; var rim = 1.0; var touched = false;
  var steps = 0;
  for (var event = 0; event < 8; event++) {
    let s0 = inner(o, shell(o));
    let wet = !isGlass && s0 < 0.0 && o.y < LEVEL;
    var t = 0.0; var kind = 0;
    let plane = select(1e5, (LEVEL - o.y) / d.y, !isGlass && abs(d.y) > 1e-4 && (LEVEL - o.y) / d.y > 0.001);
    for (var i = 0; i < 70; i++) {
      steps++;
      let p = o + d * t;
      let g = abs(glass(p));
      var step = g;
      if (!isGlass) { let s = steel(p); if (s < 0.004) { kind = 2; break; } step = min(g, s); }
      if (g < 0.003) { kind = 1; break; }
      if (t < plane && t + step >= plane) {
        let q = o + d * plane;
        if (inner(q, shell(q)) < 0.0) { t = plane; kind = 3; break; }
      }
      t += max(step, 0.004);
      if (p.y < -0.02 && d.y < 0.0) { break; }
      if (t > 40.0 || steps > 260) { break; }
    }
    if (wet) {
      // Threads of color sink from the leaves.
      let young = (1.0 - smoothstep(0.05, 0.9, uniforms.brew)) * smoothstep(0.0, 0.03, uniforms.brew) * uniforms.basket;
      var more = 0.0;
      if (young > 0.01) {
        let run = nsh.time * 0.22;
        for (var i = 0; i < 6; i++) {
          let q = o + d * t * (f32(i) + 0.5) / 6.0;
          let sway = vec2f(noise(vec2f(q.y * 0.55 + run, 3.0)), noise(vec2f(q.y * 0.55 + run, 17.0))) * 1.5;
          let w = noise(q.xz * 1.15 + sway);
          let thread = pow(1.0 - min(abs(w - 0.5) * 2.0, 1.0), 14.0);
          let below = smoothstep(3.6, 1.6, length(q.xz)) * smoothstep(4.2, 2.6, q.y);
          more += thread * below * (0.5 + noise(vec2f(q.y * 0.9 + run * 2.0, w * 9.0))) + 0.10 * smoothstep(2.6, 0.7, q.y);
        }
        more *= young * 0.17;
      }
      // Paler toward the rim, where there is less of it.
      let deep = t * select(mix(0.30, 1.0, smoothstep(0.0, 0.62, rim)), 1.9, o.x > 5.6);
      keep *= exp(-(takes(uniforms.brew) + takes(min(uniforms.brew + 0.55, 1.0)) * more) * deep);
    }
    if (isGlass) { keep *= exp(-vec3f(0.030, 0.016, 0.022) * t); }
    let p = o + d * t;
    if (kind == 0) { return sum + keep * beyond(p, d, !touched); }
    if (kind == 2) { return sum + keep * metal(p, d); }
    var n: vec3f; var a: f32; var z: f32;
    if (kind == 3) { n = vec3f(0.0, 1.0, 0.0); a = select(1.0, 1.33, wet); z = select(1.33, 1.0, wet); }
    else {
      n = glassNormal(p);
      let q = p + d * 0.03;
      let far = select(1.0, 1.33, inner(q, shell(q)) < 0.0 && q.y < LEVEL);
      a = select(select(1.0, 1.33, wet), 1.5, isGlass); z = select(1.5, far, isGlass);
    }
    if (dot(n, d) > 0.0) { n = -n; }
    let c = -dot(n, d); let f0 = pow((a - z) / (a + z), 2.0);
    if (!touched) { rim = c; }
    let next = refract(d, n, a / z);
    let fresnel = f0 + (1.0 - f0) * pow(1.0 - c, 5.0);
    if (dot(next, next) < 0.5) {
      d = reflect(d, n); o = p + n * 0.02;
    } else {
      sum += keep * fresnel * room(reflect(d, n), 0.0) * select(0.55, 1.0, !touched);
      keep *= 1.0 - fresnel;
      d = next; o = p - n * 0.02;
      if (kind == 1) { isGlass = !isGlass; }
    }
    touched = true;
    if (max(keep.x, max(keep.y, keep.z)) < 0.01) { break; }
  }
  return sum + keep * vec3f(0.33, 0.29, 0.24);
}
fn view(at: vec2f) -> vec3f {
  let q = vec2f(at.x - uniforms.spot.x, uniforms.spot.y - at.y) / uniforms.unit;
  let eye = vec3f(0.0, 16.5, 60.0); let to = vec3f(0.7, 8.75, 0.0);
  let f = normalize(to - eye); let x = normalize(cross(f, vec3f(0.0, 1.0, 0.0))); let y = cross(x, f);
  return trace(eye, normalize(f * length(to - eye) + x * q.x + y * q.y));
}
fn shade(uv: vec2f) -> vec4f {
  let at = uv * nsh.size;
  dot_size = 1.0 / (nsh.scale * uniforms.unit);
  // More rays where pixels are large, and one where there is only the table and the wall.
  let from_pot = abs(at - uniforms.spot) / uniforms.unit;
  var rays = select(select(4, 2, nsh.scale > 1.5), 1, nsh.scale > 2.5);
  if (from_pot.x > 14.0 || from_pot.y > 12.5) { rays = 1; }
  var c = vec3f(0.0);
  for (var i = 0; i < rays; i++) {
    let turn = 0.4 + 6.28318 * f32(i) / f32(rays);
    c += view(at + select(0.0, 0.32, rays > 1) / nsh.scale * vec2f(cos(turn), sin(turn))) / f32(rays);
  }
  // Bright spots roll off.
  c = select(c, 0.72 + 0.28 * (1.0 - exp(-(c - 0.72) / 0.28)), c > vec3f(0.72));
  return vec4f(pow(c, vec3f(1.0 / 2.2)) + (hash(at) - 0.5) / 255.0, 1.0);
}
`;

/** What the time does to the color, from no tea to the darkest. */
const SCALE = /* wgsl */ `
struct Uniforms { colors: array<vec4f, 4> }
fn shade(uv: vec2f) -> vec4f {
  let k = clamp(uv.x, 0.0, 0.99999) * 3.0; let i = i32(floor(k));
  return vec4f(mix(uniforms.colors[i].rgb, uniforms.colors[i + 1].rgb, fract(k)), 1.0);
}`;

/** A porcelain cup seen from above, on the same table and in the same light. */
const CUP = /* wgsl */ `
struct Uniforms { tea: vec3f }
fn shade(uv: vec2f) -> vec4f {
  let p = (uv - 0.5) * nsh.size; let px = 0.7 / nsh.scale;
  let r = length(p); let n = p / max(r, 0.001); let sun = vec2f(-0.62, -0.78);
  let grip = max(abs(length((p - vec2f(16.5, 9.5)) / vec2f(1.0, 0.82)) - 4.6) - 1.5, 16.5 - r);
  let s = p - vec2f(3.0, 4.5);
  let dark = 0.42 * smoothstep(23.0, 14.0, length(s)) + 0.30 * smoothstep(3.0, -1.5, max(abs(length(s - vec2f(16.5, 9.5)) - 4.6) - 1.5, 0.0) - 0.5) * step(16.0, length(s));
  var c = vec3f(0.05, 0.05, 0.06); var a = min(dark, 0.5);
  let china = vec3f(0.95, 0.945, 0.93);
  let round = 0.90 + 0.10 * dot(n, sun);
  let g = smoothstep(px, -px, grip);
  c = mix(c, china * (0.82 + 0.12 * dot(normalize(p - vec2f(16.5, 9.5)), sun)), g); a = max(a, g);
  let body = smoothstep(px, -px, r - 17.5);
  c = mix(c, china * round, body); a = max(a, body);
  // Inside the rim: the far wall in the light, the near one in shade; then the tea, deeper toward the middle.
  let bowl = smoothstep(px, -px, r - 16.0);
  c = mix(c, china * (0.80 - 0.18 * dot(n, sun)), bowl);
  let q = p - vec2f(0.4, 0.6); let wet = length(q);
  let deep = smoothstep(14.2, 7.0, wet);
  var tea = mix(mix(china, uniforms.tea, 0.72), uniforms.tea * 0.93, deep);
  tea *= 1.0 - 0.28 * smoothstep(5.0, 15.0, dot(q, sun));
  let w = abs(p - vec2f(-4.6, -5.6) - vec2f(0.0, 0.25 * p.x)) - vec2f(3.0, 3.4);
  tea += 0.42 * smoothstep(0.5, -0.5, max(w.x, w.y)) * smoothstep(0.1, 0.5, abs(p.x + 4.6));
  c = mix(c, tea, smoothstep(px, -px, wet - 14.0));
  let edge = min(min(uv.x, 1.0 - uv.x) * nsh.size.x, min(uv.y, 1.0 - uv.y) * nsh.size.y);
  return vec4f(clamp(c, vec3f(0.0), vec3f(1.0)), a * smoothstep(0.0, 4.0, edge));
}`;

// ---------------------------------------------------------------- the pot's state

type Cup = { id: number; tea: string; seconds: number };
type Stage = "ready" | "steeping" | "done";

function createPot() {
  let ids = 0;
  const tea = signal<Tea>(TEAS[1]);
  const stage = signal<Stage>("ready");
  const seconds = signal(0);
  const cups = signal<Cup[]>(TEAS.flatMap((t) => t.cups.map((s) => ({ id: ids++, tea: t.id, seconds: s }))));
  const mine = () => cups().filter((c) => c.tea === tea().id);
  const aim = signal<number | null>(mine()[0]?.id ?? null);
  const target = () => mine().find((c) => c.id === aim())?.seconds;
  const brew = createAnimatedValue(0);
  const basket = createAnimatedValue(0);
  /** Whether the pot that is done left a cup. */
  const kept = signal(false);
  let earlier: number | null = null;
  let base = 0;
  let since = 0;
  let tick: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(tick));

  const now = () => Math.min(tea().longest, base + ((Date.now() - since) / 1000) * FASTER);
  const dip = (down: number) => {
    if (reduceMotion()) basket.set(down);
    else basket.spring(down, { stiffness: 90, damping: 19 });
  };
  /** The words follow every five seconds of tea; the color runs natively. */
  const count = () => {
    const was = seconds();
    const s = Math.floor(now() / 5) * 5;
    seconds.set(s);
    const at = target();
    if (at !== undefined && was < at && s >= at) announce(`${tea().name} is as you like it`);
    if (s < tea().longest) tick = setTimeout(count, ((s + 5 - now()) / FASTER) * 1000 + 8);
    else pot.stop(false);
  };
  const pot = {
    tea, stage, seconds, kept, cups: mine, aim, target, brew, basket,
    /** As the chosen cup was: from its color until a little after. */
    there: () => target() !== undefined && seconds() >= target()! && seconds() <= target()! + Math.max(15, target()! * 0.12),
    steep() {
      clearTimeout(tick);
      if (stage() === "ready") {
        base = 0;
        brew.set(0);
        seconds.set(0);
      }
      // Taken out too early: the cup it gave goes, and the tea steeps on.
      else if (stage() === "done" && kept()) {
        cups.set(cups().slice(1));
        aim.set(earlier);
      }
      since = Date.now();
      stage.set("steeping");
      dip(1);
      brew.timing(1, { duration: ((tea().longest - base) / FASTER) * 1000, easing: "linear" });
      count();
    },
    /** Takes the leaves out. A cup is kept unless it was forgotten (`meant` false) or is hardly tea. */
    stop(meant = true) {
      clearTimeout(tick);
      if (stage() !== "steeping") return;
      base = Math.max(1, now());
      brew.set(base / tea().longest);
      seconds.set(Math.round(base));
      stage.set("done");
      dip(0);
      kept.set(meant && base >= tea().longest * 0.12);
      announce(`${strength(tea(), base)}, ${clock(base)}${kept() ? ". Kept for next time." : ""}`);
      if (!kept()) return;
      earlier = aim();
      const cup = { id: ids++, tea: tea().id, seconds: Math.round(base) };
      cups.set([cup, ...cups()]);
      aim.set(cup.id);
    },
    empty() {
      clearTimeout(tick);
      stage.set("ready");
      seconds.set(0);
      base = 0;
      dip(0);
      if (reduceMotion()) brew.set(0);
      else brew.timing(0, { duration: 420, easing: "easeOut" });
    },
    choose(next: Tea) {
      if (next.id === tea().id) return;
      tea.set(next);
      pot.empty();
      aim.set(mine()[0]?.id ?? null);
    },
  };
  return pot;
}
type Pot = ReturnType<typeof createPot>;

// ---------------------------------------------------------------- its parts

function Words(props: { pot: Pot }) {
  const p = props.pot;
  const top = () =>
    p.stage() === "ready" ? "Ready to steep" : p.stage() === "steeping" && p.there() ? "As you like it" : strength(p.tea(), p.seconds());
  const under = () => {
    if (p.stage() === "ready")
      return p.target() === undefined ? "Stop it when the color looks right" : `Aiming for your cup of ${clock(p.target()!)}`;
    return p.stage() === "done" ? `${clock(p.seconds())}, ${p.kept() ? "kept for next time" : "not kept"}` : clock(p.seconds());
  };
  return (
    <View style={{ alignItems: "center", height: 64 }}>
      <Text role="header" style={{ fontSize: 28, lineHeight: 36, fontWeight: "600", color: ui.text }}>{top()}</Text>
      <Text style={{ fontSize: 17, lineHeight: 24, fontVariant: ["tabular-nums"], color: ui.mid }}>{under()}</Text>
    </View>
  );
}

function Scale(props: { pot: Pot; width: number }) {
  const p = props.pot;
  return (
    <View role="image" accessibilityLabel={`Color scale up to ${clock(p.tea().longest)}`} style={{ width: props.width, height: 46 }}>
      <Shader
        source={SCALE}
        paused
        uniforms={{ colors: [...p.tea().colors] }}
        style={{ position: "absolute", left: 0, right: 0, top: 6, height: 14, borderRadius: 7 }}
      />
      <View
        style={{
          position: "absolute",
          left: -10,
          top: 3,
          width: 20,
          height: 20,
          borderRadius: 10,
          borderWidth: 3,
          borderColor: ui.text,
          boxShadow: `0 0 0 2px ${ui.ring}`,
          backgroundColor: "rgba(255, 255, 255, 0.35)",
          transform: [{ translateX: p.brew.interpolate({ inputRange: [0, 1], outputRange: [0, props.width] }) }],
        }}
      />
      <If when={p.target() !== undefined && !(p.stage() === "done" && p.kept())}>
        <View
          style={{
            position: "absolute",
            left: ((p.target() ?? 0) / p.tea().longest) * props.width - 50,
            top: 23,
            width: 100,
            alignItems: "center",
          }}
        >
          <View style={{ width: 2, height: 5, borderRadius: 1, backgroundColor: ui.text }} />
          <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: "500", color: ui.text }}>{clock(p.target() ?? 0)}</Text>
        </View>
      </If>
    </View>
  );
}

/** The cups had of this tea, the latest first. A press makes one the aim. */
function Cups(props: { pot: Pot }) {
  const p = props.pot;
  return (
    <View accessibilityLabel="Cups you had" style={{ height: 84, flexDirection: "row", justifyContent: "center", gap: 4 }}>
      <If when={p.cups().length} else={<Text style={{ fontSize: 14, lineHeight: 84, color: ui.mid }}>Your cups will stand here</Text>}>
        <Each of={p.cups().slice(0, 5)} key={(cup) => cup.id}>
          {(cup) => {
            const on = () => p.aim() === cup().id;
            return (
              <Button
                selected={on()}
                accessibilityState={{ pressed: on() }}
                disabled={p.stage() === "done"}
                accessibilityLabel={`Steep like the cup of ${clock(cup().seconds)}`}
                onPress={() => p.aim.set(cup().id)}
                class={`h-21 w-16 items-center justify-end rounded-2xl pb-2 transition duration-150 hover:bg-white/20 active:scale-[0.97] selected:bg-white/35 ${FOCUS}`}
              >
                <Shader
                  source={CUP}
                  uniforms={{ tea: colorAt(p.tea(), cup().seconds) }}
                  style={{ width: 58, height: 50, marginBottom: 0 }}
                />
                <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: on() ? "700" : "500", color: on() ? ui.text : ui.mid }}>
                  {clock(cup().seconds)}
                </Text>
              </Button>
            );
          }}
        </Each>
      </If>
    </View>
  );
}

// ---------------------------------------------------------------- the screen

/** All that stands above and below the pot in one column. */
const AROUND = 400;
/** Of that, what stands above. */
const ABOVE = 144;

function App() {
  const pot = createPot();
  const width = () => Math.min(windowSize().width, 430);
  const tall = () => Math.round(width() * 0.84);
  // Where there is room beside it, the pot stands to the left of the rest. It is the same pot in both, so a
  // window that changes size keeps it, and the focus.
  const beside = () => windowSize().width >= 720;
  const high = () =>
    beside() ? Math.max(260, Math.min(640, (windowSize().width - 400) / 1.17, windowSize().height - 32)) : Math.max(260, Math.min(tall(), windowSize().height - AROUND));
  const wide = () => (beside() ? Math.min(Math.round(high() * 1.17), windowSize().width - 384) : width());
  const inner = () => (beside() ? 312 : width() - 48);
  // The room fills the page; the pot stands in it where the column leaves its place.
  const page = () => Math.max(windowSize().height, beside() ? high() + 32 : AROUND + high());
  const spot = (): [number, number] =>
    beside()
      ? [(windowSize().width - wide() - 360) / 2 + wide() / 2, page() / 2]
      : [windowSize().width / 2, (page() - AROUND - high()) / 2 + ABOVE + high() / 2];
  const unit = () => Math.min(wide() / 27, high() / 23);
  const main = () => (pot.stage() === "ready" ? "Put the leaves in" : pot.stage() === "steeping" ? "Take the leaves out" : "New pot");
  return (
    <Scroll
      style={{ flex: 1, backgroundColor: ui.page }}
      contentStyle={{ flexGrow: 1, alignItems: "center", justifyContent: "center", paddingVertical: 16 }}
    >
      <Shader
        source={POT}
        paused={pot.stage() !== "steeping" || reduceMotion()}
        uniforms={{ colors: [...pot.tea().colors], leaf: pot.tea().leaf, brew: pot.brew, basket: pot.basket, spot: spot(), unit: unit() }}
        style={{ position: "absolute", left: 0, top: 0, width: windowSize().width, height: page() }}
      />
      <View
        style={{
          width: beside() ? wide() + 360 : width(),
          minHeight: beside() ? high() : 0,
          paddingLeft: beside() ? wide() + 24 : 0,
          alignItems: "center",
          justifyContent: "center",
          gap: beside() ? 14 : 10,
        }}
      >
        <Tabs accessibilityLabel="Tea" class="h-11 flex-row rounded-full bg-black/8 p-1" indicatorClass="inset-y-1 rounded-full bg-white">
          <Each of={TEAS}>
            {(tea) => (
              <Tab
                selected={pot.tea().id === tea().id}
                onPress={() => pot.choose(tea())}
                class={`h-9 justify-center rounded-full px-4 ${FOCUS}`}
              >
                <Text style={{ fontSize: 15, fontWeight: "600", color: pot.tea().id === tea().id ? ui.text : ui.mid }}>{tea().name}</Text>
              </Tab>
            )}
          </Each>
        </Tabs>
        <Words pot={pot} />
        <View
          role="image"
          accessibilityLabel={`A glass pot of ${pot.tea().name}, ${pot.stage() === "ready" ? "clear water" : strength(pot.tea(), pot.seconds())}`}
          style={{ position: beside() ? "absolute" : "relative", left: 0, top: 0, width: wide(), height: high() }}
        />
        <Scale pot={pot} width={inner()} />
        <View style={{ height: 52, flexDirection: "row", gap: 8 }}>
          <Button
            onPress={() => (pot.stage() === "ready" ? pot.steep() : pot.stage() === "steeping" ? pot.stop() : pot.empty())}
            class={`h-13 w-52 items-center justify-center rounded-full bg-[#221c17] transition duration-150 hover:bg-[#3b322a] active:scale-[0.97] ${FOCUS}`}
          >
            <Text style={{ fontSize: 17, fontWeight: "600", color: "#ffffff" }}>{main()}</Text>
          </Button>
          <If when={pot.stage() === "done" && pot.seconds() < pot.tea().longest}>
            <Button
              onPress={() => pot.steep()}
              class={`h-13 items-center justify-center rounded-full bg-white/45 px-5 transition duration-150 hover:bg-white/60 active:scale-[0.97] ${FOCUS}`}
            >
              <Text style={{ fontSize: 17, fontWeight: "600", color: ui.text }}>Steep on</Text>
            </Button>
          </If>
        </View>
        <Cups pot={pot} />
        <Text style={{ fontSize: 13, lineHeight: 18, color: ui.mid }}>{`Shown ${FASTER} times faster`}</Text>
      </View>
    </Scroll>
  );
}

mount(App);
