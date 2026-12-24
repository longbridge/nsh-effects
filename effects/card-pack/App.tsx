// Inspired by Holo card pack you can tear open by YASH: https://kitesmotion.com/a/holo-card-pack-you-can-tear-open-557870
// Inspired by Card Pack by ReactHive: https://21st.dev/@reacthive/components/card-pack
//
// Opening a pack of printed football cards on a desk mat. Everything on the
// mat shares one camera and one lamp: each object is a shader that traces its
// own sheets, edges and shadow, over a picture of what is printed on it. The
// photographs are real ones; players, clubs, sets and seasons are made up.
//
// Fingers move animated values and those feed the shaders, so a tear, a card
// or a lifted corner stays under the finger; only releases animate. The cards
// really lie inside the pack: its back is drawn under them, its front over
// them, and the strip on top.
//
// What to take:
// - a card to turn in the hand: `Card` with `createCard`, and `InHand`, which
//   turns it. Its look is the shader `CARD`; what is printed is the player's
//   `photo` under `drawFront`, and `drawBack`, so put your own there.
// - a pack to tear open: `createPack`, `Pack` and `TearHandle`, with the shaders
//   `WALL`, `PACK` and `STRIP`. `drawPack` is its print.
// - the whole of it: `PackOpening`, which is given the players and the packs.

import {
  Animated,
  type AnimatedNode,
  type AnimatedValue,
  Canvas,
  computed,
  type CanvasRenderingContext2D,
  cleanup,
  createAnimatedValue,
  Easing,
  effect,
  Image,
  mount,
  type PanEvent,
  platform,
  reduceMotion,
  setColorScheme,
  Shader,
  ShaderEffect,
  signal,
  Text,
  untracked,
  View,
  type ViewRef,
  type ViewStyle,
} from "nsh";
import { Button } from "nsh/base";

// ---- Shaders ---------------------------------------------------------------

/** Hashes, noise and a rounded box. */
const GRAIN = /* wgsl */ `
fn hash2(c: vec2f) -> vec2f {
  var n = bitcast<vec2u>(vec2i(c)) * vec2u(1597334673u, 3812015801u);
  let h = (n.x ^ n.y) * 1597334673u;
  let k = vec2u(h, h * 48271u) ^ (vec2u(h, h * 48271u) >> vec2u(15u));
  return vec2f(k & vec2u(65535u)) / 65535.0;
}
fn noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = p - i;
  let u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash2(i).x, hash2(i + vec2f(1.0, 0.0)).x, u.x),
    mix(hash2(i + vec2f(0.0, 1.0)).x, hash2(i + vec2f(1.0, 1.0)).x, u.x), u.y);
}
fn rounded(p: vec2f, half: vec2f, r: f32) -> f32 {
  let q = abs(p) - half + vec2f(r);
  return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - r;
}`;

/** The camera, the lamp and what they do to a surface: shared by everything on the mat. */
const WORLD = /* wgsl */ `
// Lengths are in points of the stage, z is up from the mat, y runs toward the
// viewer. The camera looks down at the middle of the stage at a slight angle.
const LEAN: f32 = 0.34;
const FAR: f32 = 3000.0;

${GRAIN}
fn eye() -> vec3f { return vec3f(0.0, FAR * sin(LEAN), FAR * cos(LEAN)); }
fn sight(s: vec2f) -> vec3f {
  let c = cos(LEAN);
  let n = sin(LEAN);
  return normalize(vec3f(s.x, s.y * c - FAR * n, -s.y * n - FAR * c));
}
// Where the eye's ray through a point of the stage meets the level z.
fn on_level(s: vec2f, z: f32) -> vec3f {
  let e = eye();
  let d = sight(s);
  return e + d * ((z - e.z) / d.z);
}
// The lamp: a wide paper shade over the desk, up and to the left.
fn lamp() -> vec3f { return vec3f(uniforms.lamp * uniforms.stage.y, 1.5 * uniforms.stage.y); }
// Its light also comes off the ceiling, so it falls more from above than its
// reflection says.
fn lit(p: vec3f, n: vec3f) -> f32 {
  let l = lamp() * vec3f(0.55, 0.40, 1.0) - p;
  let q = length(l) / lamp().z;
  return max(dot(n, l / length(l)), 0.0) / pow(q, 1.25) * 1.22;
}
// What a ray that leaves a surface sees: the shade, the dim ceiling round it,
// and a window far away on the right.
fn room(p: vec3f, r: vec3f, rough: f32) -> f32 {
  if (r.z < 0.02) { return 0.03; }
  let l = lamp();
  let at = (p + r * ((l.z - p.z) / r.z)).xy / l.z;
  let c = l.xy / l.z;
  let w = 0.02 + rough;
  let shade = 1.0 - smoothstep(-w, w, rounded(at - c, vec2f(0.34, 0.24), 0.10));
  let halo = exp(-dot(at - c, at - c) * 1.1);
  let window = (1.0 - smoothstep(-w, w, rounded(at - vec2f(1.35, -0.55), vec2f(0.16, 0.62), 0.03))) * smoothstep(0.012, 0.03 + rough * 0.2, abs(at.y + 0.55));
  return 0.055 + 0.20 * halo + shade * 1.25 / (1.0 + rough * 3.2) + window * 0.34 / (1.0 + rough * 3.0);
}
// How much of the lamp a rounded sheet hides from a point below it: sharp
// where the sheet nearly touches, wide and faint where it is high.
fn hidden(m: vec3f, center: vec3f, x: vec3f, y: vec3f, half: vec2f, r: f32) -> f32 {
  let z = cross(x, y);
  let l = lamp() - m;
  let t = dot(center - m, z) / dot(l, z);
  if (t < -0.02) { return 0.0; }
  let h = m + l * t - center;
  let q = vec2f(dot(h, x), dot(h, y));
  let w = 1.6 + max(t, 0.0) * lamp().z * 0.30;
  let d = rounded(q, half, r);
  let full = 1.0 - smoothstep(-w, w * 1.15, d);
  return full * min(1.0, min(half.x, half.y) * 1.6 / w);
}
fn over(under: vec4f, c: vec3f, a: f32) -> vec4f {
  let o = a + under.a * (1.0 - a);
  return vec4f((c * a + under.rgb * under.a * (1.0 - a)) / max(o, 0.0001), o);
}
// Film: keeps the highlights from clipping flat.
fn film(c: vec3f) -> vec3f { return clamp(c * (1.0 + c * 0.10) / (1.0 + c * 0.32) * 1.12, vec3f(0.0), vec3f(1.0)); }
const WARM = vec3f(1.0, 0.955, 0.885);`;

/** The desk mat: a woven top under the lamp. */
const MAT = /* wgsl */ `
struct Uniforms { stage: vec2f, lamp: vec2f }
${WORLD}
fn weave(p: vec2f) -> vec3f {
  // Threads a few points apart, each over one and under the next.
  let g = p / 4.4;
  let c = floor(g);
  let f = g - c - vec2f(0.5);
  let over_x = abs(fract((c.x + c.y) * 0.5) - 0.25) < 0.1;
  let v = hash2(c * vec2f(0.0, 1.0) + vec2f(7.0, 0.0)).x;
  let h = hash2(c * vec2f(1.0, 0.0) + vec2f(0.0, 9.0)).x;
  let across = select(f.x, f.y, over_x);
  let along = select(f.y, f.x, over_x);
  let n = select(vec2f(across, along * 0.55), vec2f(along * 0.55, across), over_x);
  return vec3f(n * 0.62, (1.0 - 0.42 * across * across * 4.0 * 0.6) * (0.96 + 0.08 * select(h, v, over_x)));
}
fn shade(uv: vec2f) -> vec4f {
  let s = (uv - vec2f(0.5)) * nsh.size;
  var c = vec3f(0.0);
  for (var i = 0; i < 4; i++) {
    let j = (vec2f(f32(i % 2), f32(i / 2)) - vec2f(0.5)) * 0.5 / nsh.scale;
    let p = on_level(s + j, 0.0);
    let w = weave(p.xy);
    let n = normalize(vec3f(w.xy * 0.75, 1.0));
    let l = pow(lit(p, n), 1.7);
    let r = reflect(sight(s), n);
    let wear = 0.90 + 0.20 * noise(p.xy * 0.009) + 0.08 * noise(p.xy * 0.05);
    let lint = smoothstep(0.985, 1.0, hash2(floor(p.xy * 0.9)).x) * 0.020;
    c += (vec3f(0.150, 0.153, 0.163) * w.z * wear + vec3f(lint)) * l * WARM * 0.92 + vec3f(0.020) * room(p, r, 0.5) * w.z;
  }
  let v = s / uniforms.stage;
  let edge = 1.0 - 0.42 * smoothstep(0.22, 0.80, dot(v, v) * 1.6);
  return vec4f(film(c * 0.25 * edge), 1.0);
}`;

/** The shaders' `hash2`. */
function hash2(x: number, y: number): [number, number] {
  const n = Math.imul(Math.imul(x, 1597334673) ^ Math.imul(y, 3812015801), 1597334673);
  const k = [n, Math.imul(n, 48271)].map((v) => v ^ (v >>> 15));
  return [(k[0] & 65535) / 65535, (k[1] & 65535) / 65535];
}
/** The hairlines in the case's lid, worked out once and not for every pixel. */
function scratches() {
  const all = Array.from({ length: 16 }, (_, i) => ({ h: hash2(i, 3), g: hash2(i, 17) }));
  const list = (name: string, type: string, rows: number[][]) =>
    `const ${name} = array<${type}, 16>(${rows.map((row) => `${type}(${row.map((v) => v.toFixed(6)).join(", ")})`).join(", ")});`;
  return [
    list("SCRATCHES", "vec4f", all.map(({ h, g }) => [(g[0] - 0.5) * 1.1, (g[1] - 0.5) * 1.6, Math.cos(h[0] * 6.28318), Math.sin(h[0] * 6.28318)])),
    list("SCRATCH_LOOKS", "vec2f", all.map(({ h, g }) => [h[1], 0.4 + 0.6 * g[0]])),
  ].join("\n");
}

/** A card: its print, its finish, its paper edge, its shadow, and the hard case it can sit in. */
const CARD = /* wgsl */ `
struct Uniforms {
  stage: vec2f, lamp: vec2f, place: vec2f, tilt: vec2f, spin: f32, lift: f32, rests: f32, wide: f32,
  signed_: f32, back: f32, held: f32, bend: f32, corner: f32, sheet: vec2f, off: vec2f, wear: f32, seed: f32, ink: vec3f,
}
${WORLD}
// Everything below is in card widths: a card is 1 by 1.4.
const HALF = vec2f(0.5, 0.7);
// The signed card is cut from thicker board.
fn deep() -> f32 { return select(0.0135, 0.036, uniforms.signed_ > 0.5); }
const ROUND: f32 = 0.032;
// The paper left round the photograph.
const EDGE: f32 = 0.034;
// How far down the signature begins.
const SIGNED_AT: f32 = 0.800;
// The picture under the shader: the photograph with the type on it. For the
// signed card, each on its side to keep it small: its back below that, and what
// is stamped and signed at the right.
// Which side is seen: the shader can show both.
var<private> rear: bool;

fn sheet(at: vec2f) -> vec4f { return sample_content(at / uniforms.sheet); }

// ---- A corner lifted: the card rolls up along a line, as board does ----------

const ROLL_FROM: f32 = -0.15;
const ROLL_LONG: f32 = 1.05;
struct Roll { q: vec2f, turn: f32, high: f32, miss: f32 }
fn roll_way() -> vec2f { return vec2f(0.550 * uniforms.corner, 0.835); }
// A line that crosses the flat card's level at p and moves by k for each step
// up: where on the rolled sheet it lands. base is how far under the top it lies.
fn unroll(p: vec2f, k: vec2f, base: f32) -> Roll {
  var o: Roll;
  o.q = p;
  o.miss = 0.0;
  if (uniforms.bend < 0.002) { return o; }
  let b = roll_way();
  let r = ROLL_LONG / uniforms.bend + base;
  let u = (dot(p, b) - ROLL_FROM) / r;
  let c = dot(k, b);
  let big = sqrt(1.0 + c * c);
  let v = (u + c) / big;
  o.miss = max(v - 1.0, 0.0) * r;
  let t = asin(clamp(v, -1.0, 1.0)) - atan(c);
  if (t <= 0.0) { return o; }
  o.turn = t;
  o.high = r * (1.0 - cos(t));
  o.q = p + k * o.high + b * r * (t - sin(t));
  return o;
}

${scratches()}
struct Print { through: vec3f, solid: f32 }

// The front's inks at q (0..1 by 0..1.4): what light they let through, and
// how much white lies under them.
fn front(q: vec2f) -> Print {
  var o: Print;
  let frame = rounded(q - vec2f(0.5, 0.7), HALF - vec2f(EDGE), 0.012);
  let inside = 1.0 - smoothstep(-0.0012, 0.0012, frame);
  let t = sheet(clamp(q, vec2f(0.004), vec2f(0.996, 1.396)));
  // The club's ink until the photograph is there.
  let c = mix(uniforms.ink, t.rgb, t.a);
  o.through = mix(vec3f(1.0), c, inside);
  // On foil the photograph's lights are left thin, so the metal shines through them; the type stands on white.
  let light = dot(c, vec3f(0.30, 0.59, 0.11));
  o.solid = inside * max(mix(0.88, 0.50, smoothstep(0.25, 0.85, light)), 0.96 * smoothstep(1.16, 1.24, q.y));
  return o;
}

fn spectrum(t: f32) -> vec3f {
  let x = fract(t);
  let c = clamp(abs(fract(vec3f(x) + vec3f(0.0, 0.667, 0.333)) * 6.0 - vec3f(3.0)) - vec3f(1.0), vec3f(0.0), vec3f(1.0));
  return mix(vec3f(0.42), c * c * (3.0 - 2.0 * c), 0.82);
}

// Lights the card's face at q (centered), whose place is p.
fn face(q: vec2f, p: vec3f, x: vec3f, y: vec3f, z: vec3f, d: vec3f, fine: f32) -> vec3f {
  let at = q + HALF;
  let u = at;
  let grain = noise(u * 420.0) * 0.6 + noise(u * 900.0 + vec2f(uniforms.seed)) * 0.4 - 0.5;
  let fiber = noise(u * vec2f(60.0, 190.0) + vec2f(uniforms.seed * 3.0)) - 0.5;
  // Card stock is never quite flat.
  let bow = vec2f(q.x * 0.030 + 0.010 * (noise(u * 3.0 + vec2f(uniforms.seed)) - 0.5), q.y * 0.022 + 0.010 * (noise(u * 3.0 + vec2f(9.0)) - 0.5));
  let edge = -rounded(q, HALF, ROUND);
  // Handling: the ink at the rim is rubbed off, most at the corners.
  let rub = uniforms.wear * smoothstep(0.55, 0.9, noise(u * 90.0) * 0.6 + 0.62 * exp(-edge * 190.0) + 0.25 * exp(-length(HALF - abs(q)) * 26.0));

  if (rear || uniforms.back > 0.5) {
    let n = normalize(z + (x * (bow.x + grain * 0.05) + y * (bow.y + fiber * 0.04)));
    let at_ = clamp(u, vec2f(0.003), vec2f(0.997, 1.397));
    let t = sheet(select(at_, vec2f(at_.y, 2.43 - at_.x), uniforms.signed_ > 0.5));
    let stock = vec3f(0.905, 0.885, 0.835) * (1.0 + grain * 0.045 + fiber * 0.035);
    // Uncoated board drinks the ink: it is a little uneven.
    let c = mix(stock, t.rgb * (1.0 + grain * 0.16) + vec3f(0.02), t.a * (0.94 + 0.12 * grain));
    return mix(c, stock * 1.02, rub) * lit(p, n) * WARM * 1.02 + vec3f(0.016) * room(p, reflect(d, n), 0.6);
  }

  let print = front(u);
  let l = normalize(lamp() - p);
  let light = lit(p, z);
  if (uniforms.signed_ < 0.5) {
    let n = normalize(z + (x * (bow.x + grain * 0.020) + y * (bow.y + fiber * 0.020)));
    let stock = vec3f(0.955, 0.945, 0.915) * (1.0 + grain * 0.030);
    var c = stock * print.through * (1.0 + grain * 0.05);
    // Paper under the ink: a fine tooth, seen most in the middle tones.
    c *= 1.0 + (grain * 0.075 + fiber * 0.030) * (1.0 - abs(print.through.g * 2.0 - 1.0) * 0.5);
    c = mix(c, stock, rub);
    let r = reflect(d, n);
    let facing = 0.045 + 0.60 * pow(1.0 - max(dot(-d, n), 0.0), 5.0);
    return c * light * WARM * 1.04 + WARM * facing * 1.7 * room(p, r, 0.30);
  }

  // A mirror film under translucent inks, with grooves too fine to see that
  // split the light along the card.
  let n = normalize(z + x * bow.x * 1.3 + y * bow.y * 1.3 + (x * grain + y * fiber) * 0.012);
  let r = reflect(d, n);
  let h = l - d;
  let along = dot(h, y);
  let aside = dot(h, x);
  let g = u.y * 210.0;
  let groove = mix(0.80 + 0.32 * (0.5 + 0.5 * cos(6.28318 * g)), 0.96, clamp(fine * 1.2, 0.0, 1.0));
  let turn = along * 3.1 + aside * 0.55 + 0.08 * noise(u * 5.0) + 0.10;
  let split = (0.20 + 0.95 * exp(-aside * aside * 2.6)) * exp(-along * along * 0.55);
  let mirror = room(p, r, 0.16);
  let rainbow = spectrum(turn) * 0.62 + spectrum(turn * 1.9 + 0.3) * 0.22;
  var metal = vec3f(0.90, 0.92, 0.95) * (0.16 + 0.80 * mirror) + rainbow * split * 0.50;
  metal *= groove;
  let white = vec3f(0.93, 0.93, 0.93) * print.through * light * WARM;
  let ink = mix(print.through, vec3f(1.0), 0.06);
  var c = mix(metal * ink * 1.12, white * 0.92 + metal * ink * 0.20, print.solid);
  // The stamped number: foil pressed into the photograph.
  let m = u - vec2f(0.560, 0.016);
  if (m.x > 0.0 && m.x < 0.37 && m.y > 0.0 && m.y < 0.13) {
    let here = sheet(vec2f(1.06 + m.y, 1.40 - m.x)).a;
    let up = sheet(vec2f(1.06 + m.y - 0.0024, 1.40 - m.x + 0.0018)).a;
    let sweep = 0.5 + 0.5 * cos((m.x * 1.0 + m.y * 1.6 + along * 1.1) * 15.0);
    c = c * (1.0 - 0.6 * max(up - here, 0.0)) + vec3f(0.30) * max(here - up, 0.0);
    c = mix(c, vec3f(0.93, 0.945, 0.965) * (0.56 + 0.46 * sweep + 0.35 * mirror) + vec3f(0.35) * max(here - up, 0.0), here);
  }
  // The signature: a paint pen, straight on the photograph.
  let g2 = u - vec2f(0.0, SIGNED_AT);
  if (g2.y > 0.05 && g2.y < 0.36) {
    let pen = sheet(vec2f(1.03 + g2.y, 1.0 - g2.x));
    let wet = 0.82 + 0.36 * noise(u * 34.0);
    c = mix(c, vec3f(0.86, 0.87, 0.88) * light * wet + vec3f(0.16) * mirror, pen.a * 0.97);
  }
  // The clear coat over all of it.
  let coat = 0.05 + 0.75 * pow(1.0 - max(dot(-d, n), 0.0), 5.0);
  c += WARM * coat * 1.35 * room(p, r, 0.045);
  return mix(c, vec3f(0.9) * light, rub * 0.8);
}

fn shade(uv: vec2f) -> vec4f {
  let s = uniforms.place + uniforms.off + (uv - vec2f(0.5)) * nsh.size;
  let w = uniforms.wide;
  let d = sight(s);
  let e = eye();
  // The card's axes: spun on the mat, then tilted.
  let cs = cos(uniforms.spin);
  let ss = sin(uniforms.spin);
  let ca = cos(uniforms.tilt.x);
  let sa = sin(uniforms.tilt.x);
  let cb = cos(uniforms.tilt.y);
  let sb = sin(uniforms.tilt.y);
  let tx = vec3f(cb, 0.0, sb);
  let ty = vec3f(sb * sa, ca, -cb * sa);
  var x = normalize(tx * cs + ty * ss);
  let y = normalize(ty * cs - tx * ss);
  var z = cross(x, y);
  let thick = deep() * w;
  let middle = on_level(uniforms.place, uniforms.lift + thick * 0.5);
  // Turned over, the other side is the top one.
  rear = dot(z, normalize(middle - e)) > 0.0;
  if (rear) { z = -z; x = -x; }
  let center = middle + z * thick * 0.5;
  let px = 0.75 / (w * nsh.scale);
  let fine = clamp(1.0 / (w * nsh.scale) * 186.0 * 2.0 - 0.16, 0.0, 2.0);

  var out = vec4f(0.0);
  let boxed = uniforms.held > 0.001;
  // The shadow on what is below: its soft part, and the dark line of contact.
  let m = on_level(s, uniforms.rests);
  let case_half = vec2f(0.635, 0.860);
  // The case comes down over the card from above the desk.
  let to_come = 1.0 - uniforms.held;
  let shut = center + y * (-1.75 * to_come * w) + z * (0.55 * to_come * w);
  let gap = max(center.z - thick - m.z, 0.0);
  var dark = 0.0;
  let foot = m - center;
  // Neither the card nor its shadow reaches this far. What stands up from the mat is seen beside its foot.
  let reach = 18.0 + gap * 5.0 + w * (0.05 + 1.2 * (abs(sa) + abs(sb)) + 0.5 * uniforms.bend);
  if (rounded(vec2f(dot(foot, x), dot(foot, y)), HALF * w, ROUND * w) > reach) {
    if (!boxed) { return out; }
    let base = m - shut;
    if (rounded(vec2f(dot(base, x), dot(base, y)), case_half * w, 0.045 * w) > reach + w * (0.15 + 0.6 * to_come)) { return out; }
  }
  if (uniforms.bend < 0.002) {
    // Tilted in the hand it may reach below the mat on one side: no shadow there, and no hard line where it goes in.
    let steep = min((abs(sa) + abs(sb)) * 3.0, 1.0);
    let clear = dot(center - z * thick - m, z) / dot(lamp() - m, z);
    dark = 0.80 * hidden(m, center - z * thick, x, y, HALF * w, ROUND * w) * mix(1.0, smoothstep(0.0, 0.03, clear), steep);
    let near = rounded(vec2f(dot(foot, x), dot(foot, y)), HALF * w, ROUND * w);
    dark = max(dark, 0.62 * exp(-max(near, 0.0) / (2.2 + gap * 0.5)) * exp(-gap * 0.10) * (1.0 - steep));
  } else {
    let l = normalize(lamp() - m);
    let up = m + l * (dot(center - z * thick - m, z) / dot(l, z)) - center;
    let k = vec2f(dot(l, x), dot(l, y)) / dot(l, z);
    let r = unroll(vec2f(dot(up, x), dot(up, y)) / w, k, 0.0);
    let soft = (1.6 + gap * 0.4) / w + r.high * 0.34;
    dark = 0.80 * (1.0 - smoothstep(-soft, soft * 1.15, rounded(r.q, HALF, ROUND) + r.miss)) * (1.0 - 0.62 * smoothstep(0.02, 0.34, r.high));
    let near = rounded(vec2f(dot(foot, x), dot(foot, y)) / w, HALF, ROUND) * w;
    let lies = smoothstep(0.10, -0.05, dot(vec2f(dot(foot, x), dot(foot, y)) / w, roll_way()) - ROLL_FROM);
    dark = max(dark, lies * 0.62 * exp(-max(near, 0.0) / (2.2 + gap * 0.5)) * exp(-gap * 0.10));
  }
  if (boxed) {
    let cd = 0.50 * hidden(m, shut - z * thick, x, y, case_half * w, 0.045 * w);
    dark = mix(dark, 0.62 * dark, uniforms.held);
    dark = max(dark, cd);
  }
  out = vec4f(vec3f(0.004, 0.005, 0.008), dark);

  // Down through the case, if there is one: its lid bends the ray.
  var o = e;
  var ray = d;
  var glass = vec3f(0.0);
  var glass_a = 0.0;
  if (boxed) {
    let high = 0.105 * w;
    let top = shut + z * (high * 0.52);
    let low = shut - z * (high * 0.48);
    let tt = dot(top - e, z) / dot(d, z);
    let hp = e + d * tt;
    let q = vec2f(dot(hp - top, x), dot(hp - top, y)) / w;
    let lt = dot(low - e, z) / dot(d, z);
    let lp = e + d * lt;
    let ql = vec2f(dot(lp - low, x), dot(lp - low, y)) / w;
    let dt = rounded(q, case_half, 0.045);
    let dl = rounded(ql, case_half, 0.045);
    let body = min(dt, dl);
    let a = 1.0 - smoothstep(-px, px, body);
    if (a > 0.0) {
      let bevel = 0.022;
      // The bevel's slope, from the outline's own direction.
      let q2 = abs(q) - case_half + vec2f(0.045);
      let dir = select(select(vec2f(0.0, sign(q.y)), vec2f(sign(q.x), 0.0), q2.x > q2.y), normalize(max(q2, vec2f(0.0001))) * sign(q), min(q2.x, q2.y) > 0.0);
      let slant = smoothstep(-bevel, -bevel + 0.004, dt) * (1.0 - smoothstep(0.0, 0.002, dt));
      let side = smoothstep(-0.001, 0.001, dt);
      let n = normalize(z + (x * dir.x + y * dir.y) * (slant * 0.95 + side * 6.0));
      ray = normalize(mix(d, refract(d, n, 0.67), pow(uniforms.held, 8.0)));
      o = hp;
      let r = reflect(d, n);
      let f = 0.045 + 0.95 * pow(1.0 - max(dot(-d, n), 0.0), 5.0);
      // Scratches: hairlines that show only near the lamp's reflection.
      var scratch = 0.0;
      for (var i = 0; i < 16; i++) {
        // Its middle, its direction, and how long and how clear it is.
        let at = SCRATCHES[i];
        let v = q - at.xy;
        let al = v.x * at.z + v.y * at.w;
        let k = SCRATCH_LOOKS[i];
        let ac = v.y * at.z - v.x * at.w + al * al * (k.x - 0.5) * 1.2;
        if (abs(ac) < px * 1.2) { scratch += (1.0 - smoothstep(0.0, px * 1.2, abs(ac))) * (1.0 - smoothstep(0.02, 0.05 + 0.16 * k.x, abs(al))) * k.y; }
      }
      let sheen = room(hp, r, 0.02);
      glass = WARM * (f * 2.6 * sheen + scratch * (0.05 + 0.55 * room(hp, r, 0.42)) * 0.42);
      // Edges gather light; the inner wall of the recess draws a line.
      let rim = exp(-abs(dt + 0.002) * 420.0) + 0.65 * exp(-abs(dt + bevel) * 520.0);
      glass += vec3f(0.80, 0.90, 1.0) * rim * (0.26 + 0.85 * room(hp, normalize(r + (x * dir.x + y * dir.y) * 0.7), 0.30));
      // Through the side one sees the slab's own depth: bands of light and dark.
      let along_side = select(q.x, q.y, abs(dir.x) > abs(dir.y));
      let band = 0.5 + 0.5 * sin(dt * 230.0) ;
      glass += vec3f(0.80, 0.92, 1.0) * side * (0.06 + 0.34 * band * band * (0.35 + 0.65 * noise(vec2f(along_side * 7.0, 3.0))));
      let well = rounded(q, HALF + vec2f(0.012), 0.036);
      glass += vec3f(0.75, 0.85, 0.95) * exp(-abs(well) * 480.0) * (0.16 + 0.34 * smoothstep(-0.6, 0.6, -q.y - q.x));
      // The body is not quite colorless.
      out = over(out, vec3f(0.34, 0.375, 0.40) * (0.40 + 0.6 * lit(hp, z)), a * mix(0.20, 0.42, clamp(slant + side, 0.0, 1.0)) * step(0.0, well));
      // The magnet, a steel disc in the foot.
      let mg = length(q - vec2f(0.0, 0.778)) - 0.026;
      let steel = vec3f(0.62, 0.64, 0.67) * (0.35 + 0.9 * room(hp, normalize(r + x * 0.1), 0.25)) * (0.92 + 0.08 * cos(length(q - vec2f(0.0, 0.778)) * 900.0));
      out = over(out, steel * (1.0 - 0.5 * exp(-abs(mg) * 160.0)), a * (1.0 - smoothstep(-px, px, mg)));
      glass_a = a;
    }
  }

  // The card: its sheets from the top one down, so its core shows at a tilt.
  var card = vec4f(0.0);
  let flat = dot(ray, z);
  let slip = vec2f(dot(ray, x), dot(ray, y)) / flat;
  // Beside the top sheet by more than the board's side shows, there is no other.
  let above = o + ray * (dot(center - o, z) / flat) - center;
  let beside = rounded(vec2f(dot(above, x), dot(above, y)) / w, HALF, ROUND) - length(slip) * deep() - px;
  let sheets = select(12, 0, uniforms.bend < 0.002 && beside > 0.0);
  for (var i = 0; i < sheets; i++) {
    let f = f32(i) / 11.0;
    let c = center - z * (f * thick);
    let p0 = o + ray * (dot(c - o, z) / flat);
    let r = unroll(vec2f(dot(p0 - c, x), dot(p0 - c, y)) / w, slip, f * deep());
    if (r.miss > 0.0) { continue; }
    let q = r.q;
    let p = p0 + ray * (r.high * w / flat);
    let dd = rounded(q, HALF, ROUND);
    let a = 1.0 - smoothstep(-px, px, dd);
    if (a <= 0.0) { continue; }
    var col: vec3f;
    if (i == 0) {
      if (r.turn > 0.0) {
        // The sheet's own axes where it has rolled up.
        let b = roll_way();
        let b3 = x * b.x + y * b.y;
        let t3 = b3 * cos(r.turn) + z * sin(r.turn);
        let n3 = z * cos(r.turn) - b3 * sin(r.turn);
        col = face(q, p, x + (t3 - b3) * b.x, y + (t3 - b3) * b.y, n3, d, fine);
      } else { col = face(q, p, x, y, z, d, fine); }
    } else {
      // Pressed paper between two printed skins.
      let out_dir = normalize(q / HALF);
      let n = normalize(x * out_dir.x + y * out_dir.y + z * 0.35);
      let layer = select(vec3f(0.86, 0.84, 0.79), vec3f(0.52, 0.52, 0.54), i == 1 || i == 11);
      col = layer * (0.22 + 0.75 * lit(p, n)) * (0.88 + 0.24 * noise(vec2f(q.x + q.y, f * 9.0) * 160.0)) * WARM;
    }
    card = vec4f(card.rgb + col * a * (1.0 - card.a), card.a + a * (1.0 - card.a));
    if (card.a > 0.99) { break; }
  }
  if (card.a > 0.0) { out = over(out, card.rgb / card.a, card.a); }
  if (glass_a > 0.0) {
    // Light added by the glass, as cover: what is under it stays visible.
    let g = glass * glass_a;
    let ga = clamp(max(g.r, max(g.g, g.b)), 0.0, 1.0);
    let base = out.rgb * out.a + g;
    let a2 = max(out.a, ga);
    out = vec4f(base / max(a2, 0.0001), a2);
  }
  return vec4f(film(out.rgb), out.a);
}`;

/** The film of the pack as a relief: air, folds and creases. It never changes, so it is drawn once. */
const RELIEF = /* wgsl */ `
${GRAIN}
// In pack widths: 1 by 1.76, with a seal at each end.
const HALF = vec2f(0.5, 0.88);
const SEAL: f32 = 0.076;
// One fold of the film: a soft valley with a crisp bottom, fading at its ends.
fn fold(q: vec2f, a: vec2f, b: vec2f, w: f32) -> f32 {
  let ab = b - a;
  let l = length(ab);
  let t = dot(q - a, ab) / (l * l);
  let c = clamp(t, 0.0, 1.0);
  let bend = (noise(vec2f(t * 3.0, a.x * 31.0 + a.y * 17.0)) - 0.5) * 0.05;
  let d = abs(dot(q - a, vec2f(-ab.y, ab.x)) / l + bend * l);
  let past = length(q - a - ab * c);
  let k = w * (1.0 - 0.75 * c);
  return -exp(-(sqrt(d * d + 0.000016) - 0.004) / k) * k * (1.0 - c) * exp(-max(past - d, 0.0) * 30.0) * 0.95;
}
// A long soft fold of the film: a round ridge that bends a little on its way.
fn ridge(q: vec2f, x: f32, lean: f32, bow: f32, w: f32) -> f32 {
  let d = (q.x - x - lean * q.y - bow * q.y * q.y) / w;
  return exp(-d * d) * w;
}
// The film's height: a cushion of air, tight at the seals. A few long folds run
// in from the corners, where the film has too much width for its seal, and
// short ones between them.
fn height(q: vec2f) -> f32 {
  let inner = HALF.y - SEAL;
  let y = q.y / inner;
  if (abs(y) > 1.0) { return 0.0008 * sin(q.x * 420.0); }
  let across = 1.0 - pow(min(abs(q.x) / 0.492, 1.0), 2.8);
  let up = 1.0 - pow(abs(y), 4.5);
  var h = 0.074 * across * up;
  let end = sign(q.y);
  let foot = inner - abs(q.y);
  for (var i = 0; i < 6; i++) {
    let f = f32(i) + select(0.0, 9.0, end > 0.0);
    let k = hash2(vec2f(f, 5.0));
    // Two long ones from the corners, four short ones between.
    let long_ = i < 2;
    let side = select(-1.0, 1.0, i == 0);
    let a = vec2f(select((f32(i) - 3.5) * 0.23 + (k.x - 0.5) * 0.12, side * (0.44 - 0.04 * k.x), long_), end * inner);
    let b = a + vec2f(select((k.y - 0.5) * 0.10, -side * (0.10 + 0.10 * k.y), long_), -end * select(0.10 + 0.20 * k.y * k.x, 0.34 + 0.14 * k.x, long_));
    h += fold(q, a, b, select(0.017, 0.050, long_)) * select(1.0, 1.15, long_);
  }
  // Wide soft waves down the sides, where it is drawn over the cards.
  let calm = smoothstep(0.24, 0.46, abs(q.x)) * smoothstep(0.0, 0.10, foot);
  h += (noise(vec2f(q.x * 4.0 + 3.0, q.y * 3.2)) - 0.5) * 0.034 * calm + (noise(q * vec2f(3.0, 2.0) + vec2f(7.0)) - 0.5) * 0.016;
  h = 0.5 * (h + sqrt(h * h + 0.00002));
  return h * smoothstep(-0.02, 0.08 + 0.16 * noise(vec2f(q.x * 4.0 + 1.0, end * 3.0)), foot) * smoothstep(0.500, 0.455, abs(q.x));
}
// Its slope in red and green, how open it lies to the room in blue, and its
// height in alpha.
fn shade(uv: vec2f) -> vec4f {
  let q = (uv - vec2f(0.5)) * HALF * 2.0;
  let e = 0.0030;
  let s = vec2f(height(q + vec2f(e, 0.0)) - height(q - vec2f(e, 0.0)), height(q + vec2f(0.0, e)) - height(q - vec2f(0.0, e))) / (2.0 * e);
  let h = height(q);
  let open = clamp(0.80 + (h - height(q + vec2f(0.012)) * 0.5 - height(q - vec2f(0.012)) * 0.5) * 22.0, 0.55, 1.1);
  let grain = (hash2(uv * nsh.size * nsh.scale) - vec2f(0.5)) / 255.0;
  return vec4f(0.5 + 0.5 * s / (abs(s) + vec2f(0.3)) + grain, (open - 0.5) / 0.7 + grain.x, 0.6 + clamp(h * 3.0, 0.0, 0.4));
}`;

/** What is pressed into the film: the word. Drawn once. */
const DIE = /* wgsl */ `
${GRAIN}
const HALF = vec2f(0.5, 0.88);
// The shapes pressed into the film, in pack widths from its middle. The word is
// built from strokes, so its edge, its bevel and the outlines round it are all
// one distance.
fn box(p: vec2f, a: vec2f, b: vec2f) -> f32 {
  let d = abs(p - (a + b) * 0.5) - (b - a) * 0.5;
  return length(max(d, vec2f(0.0))) + min(max(d.x, d.y), 0.0);
}
// A box with its corners cut.
fn cut(p: vec2f, a: vec2f, b: vec2f, k: f32) -> f32 {
  let h = (b - a) * 0.5;
  let v = abs(p - (a + b) * 0.5);
  return max(box(p, a, b), (v.x + v.y - h.x - h.y + k) * 0.7071);
}
// A letter one high, its top left at 0: a stem is .32 wide, a bar .25 high.
fn letter(i: i32, p: vec2f) -> f32 {
  let s = 0.32;
  let b = 0.25;
  switch i {
    case 0: { return min(box(p, vec2f(0.0), vec2f(0.94, b)), box(p, vec2f(0.47 - s * 0.5, 0.0), vec2f(0.47 + s * 0.5, 1.0))); }
    case 1: { return max(cut(p, vec2f(0.0), vec2f(1.04, 1.0), 0.20), -cut(p, vec2f(s, b), vec2f(1.04 - s, 1.0 - b), 0.07)); }
    case 2: { return max(max(cut(p, vec2f(0.0, -0.6), vec2f(1.02, 1.0), 0.20), -p.y), -cut(p, vec2f(s, -1.0), vec2f(1.02 - s, 1.0 - b), 0.07)); }
    case 3: { return max(max(cut(p, vec2f(0.0), vec2f(0.98, 1.0), 0.20), -cut(p, vec2f(s, b), vec2f(0.98 - s, 1.0 - b), 0.07)), -box(p, vec2f(0.5, 0.385), vec2f(2.0, 0.615))); }
    case 4: { return min(min(box(p, vec2f(0.0), vec2f(s, 1.0)), box(p, vec2f(1.0 - s, 0.0), vec2f(1.0, 1.0))), box(p, vec2f(0.1, 0.375), vec2f(0.9, 0.625))); }
    case 5: { return min(box(p, vec2f(0.0), vec2f(s, 1.0)), box(p, vec2f(0.0, 1.0 - b), vec2f(0.84, 1.0))); }
    case 6: { return box(p, vec2f(0.0), vec2f(s, 1.0)); }
    case 7: {
      // Its diagonal runs from corner to corner.
      let way = normalize(vec2f(0.44, 1.0));
      let line = abs(dot(p - vec2f(0.53, 0.5), vec2f(way.y, -way.x))) - 0.185;
      return max(min(min(box(p, vec2f(0.0), vec2f(0.29, 1.0)), box(p, vec2f(0.77, 0.0), vec2f(1.06, 1.0))), line), box(p, vec2f(0.0), vec2f(1.06, 1.0)));
    }
    default: { return min(min(box(p, vec2f(0.0), vec2f(s, 1.0)), box(p, vec2f(0.0), vec2f(0.90, b))), min(box(p, vec2f(0.0, 0.385), vec2f(0.82, 0.615)), box(p, vec2f(0.0, 1.0 - b), vec2f(0.90, 1.0)))); }
  }
}
// The letters from..to in a line high, its top left at at, leaning by lean and
// drawn out to tall.
fn line_of(q: vec2f, at: vec2f, high: f32, tall: f32, lean: f32, first: i32, last: i32) -> f32 {
  var widths = array<f32, 9>(0.94, 1.04, 1.02, 0.98, 1.0, 0.84, 0.32, 1.06, 0.90);
  var p = (q - at) / high;
  p.y /= tall;
  p.x += (p.y - 1.0) * lean;
  var d = 9.0;
  var x = 0.0;
  for (var i = first; i <= last; i++) {
    d = min(d, letter(i, p - vec2f(x, 0.0)));
    x += widths[i] + 0.105;
  }
  return d * high;
}
const BEVEL: f32 = 0.0125;
fn word(q: vec2f) -> f32 {
  return min(line_of(q, vec2f(-0.395, -0.130), 0.1420, 1.0, 0.20, 0, 4), line_of(q, vec2f(-0.424, 0.032), 0.2180, 1.0, 0.20, 5, 8));
}
// Slope in red and green, distance from the word in blue.
fn shade(uv: vec2f) -> vec4f {
  let q = (uv - vec2f(0.5)) * HALF * 2.0;
  let e = 0.0011;
  let d = word(q);
  var slope = vec2f(0.0);
  if (d < 0.0) {
    // Its rim slopes down all round, its face is a shallow roof.
    let to = vec2f(word(q + vec2f(e, 0.0)) - word(q - vec2f(e, 0.0)), word(q + vec2f(0.0, e)) - word(q - vec2f(0.0, e))) / (2.0 * e);
    slope = to * smoothstep(BEVEL + 0.0012, BEVEL - 0.0012, -d);
  }
  let grain = (hash2(uv * nsh.size * nsh.scale) - vec2f(0.5)) / 255.0;
  return vec4f(0.5 + 0.5 * slope + grain, clamp((d + 0.03) / 0.10, 0.0, 1.0), 1.0);
}`;

/** The shape of the pack's film, and its silver inside. */
const FILM = /* wgsl */ `
// The film's own shape, in pack widths: 1 by 1.76, with a seal at each end.
const HALF = vec2f(0.5, 0.88);
const SEAL: f32 = 0.076;
const CUT: f32 = -0.725;
const LEAN_OF_FLAP = vec2f(0.98902, -0.14781);
fn cut_at(x: f32) -> f32 { return CUT + (noise(vec2f(x * 14.0, 3.0)) - 0.5) * 0.020 + (noise(vec2f(x * 60.0, 8.0)) - 0.5) * 0.008; }
fn outline(q: vec2f) -> f32 {
  let v = q.y / HALF.y;
  let pull = 0.016 * (1.0 - pow(abs(v), 5.0)) + 0.004 * (noise(vec2f(q.y * 7.0, sign(q.x) * 3.0)) - 0.5);
  let teeth = abs(fract(q.x * 56.0) - 0.5) * 0.008;
  return max(abs(q.x) - HALF.x + pull, abs(q.y) - HALF.y + teeth);
}
// The silver inside: it bends a little on its way, and long soft lights run along it.
fn inside(q: vec2f, p: vec3f, n: vec3f, d: vec3f) -> vec3f {
  let s = vec3f(0.10 * sin(q.x * 5.0 + 0.8), 0.14 * sin(q.x * 3.1 + q.y * 9.0), 0.0);
  let along = (q.y - CUT + 0.050 + 0.010 * sin(q.x * 4.0 + 1.0)) / 0.024;
  let second = (q.y - CUT + 0.118 + 0.008 * sin(q.x * 3.0)) / 0.014;
  let line = exp(-along * along) + 0.45 * exp(-second * second);
  return vec3f(0.80, 0.82, 0.86) * (0.15 + 0.46 * room(p, reflect(d, normalize(n + s)), 0.34) + 0.12 * lit(p, n) + 0.42 * line * lit(p, n));
}

// Where the tear has come to.
fn tip_of(t: f32) -> vec2f { return vec2f(-HALF.x - 0.02 + t * 1.10, CUT); }
struct Seat { p: vec3f, q: vec2f, x: vec3f, y: vec3f }
fn seat(s: vec2f, high: f32) -> Seat {
  var o: Seat;
  o.x = vec3f(cos(uniforms.spin), sin(uniforms.spin), 0.0);
  o.y = vec3f(-o.x.y, o.x.x, 0.0);
  o.p = on_level(s, high * uniforms.wide);
  let v = o.p - on_level(uniforms.place, 0.0);
  o.q = vec2f(dot(v, o.x), dot(v, o.y)) / uniforms.wide;
  return o;
}`;

/** What lies behind the cards: the back of the pack and its shadow. */
const WALL = /* wgsl */ `
struct Uniforms { stage: vec2f, lamp: vec2f, place: vec2f, spin: f32, wide: f32, tear: f32 }
${WORLD}
${FILM}
fn shade(uv: vec2f) -> vec4f {
  let s = uniforms.place + (uv - vec2f(0.5)) * nsh.size;
  let at = seat(s, 0.0);
  let t = uniforms.tear;
  let tip = tip_of(t);
  let px = 0.75 / (uniforms.wide * nsh.scale);
  // Shadows on the mat: a wide one from the lamp's side, a tight one below.
  let l = normalize(lamp() - at.p);
  let off = vec2f(dot(l, at.x), dot(l, at.y)) * 0.055;
  var wide_ = outline(at.q + off);
  var tight = outline(at.q);
  // Where the strip has gone, the wall behind still reaches almost as high.
  let short_ = max(CUT - 0.045 - at.q.y, 0.0) * smoothstep(0.0, 0.10, tip.x - at.q.x);
  wide_ = max(wide_, short_ * 1.2);
  tight = max(tight, short_);
  var dark = 0.70 * (1.0 - smoothstep(-0.045, 0.060, wide_));
  dark = max(dark, 0.72 * exp(-max(tight, 0.0) * 46.0));
  var out = vec4f(vec3f(0.004, 0.005, 0.008), dark);
  let q = at.q;
  if (t > 0.0 && q.x < tip.x) {
    let line = cut_at(q.x);
    let gape = smoothstep(0.0, 0.30, tip.x - q.x) * smoothstep(0.50, 0.40, abs(q.x));
    let lip = cut_at(q.x + 3.0) - 0.050 * gape;
    if (q.y > lip && q.y < line + 0.16 && abs(q.x) < HALF.x - 0.012) {
      let a = smoothstep(0.0, px * 2.0, q.y - lip);
      var c = inside(q, at.p, normalize(vec3f(0.0, 0.0, 1.0) + at.y * 0.5), sight(s)) * mix(0.78, 0.30, smoothstep(lip, line + 0.05, q.y));
      c = mix(c, vec3f(0.86), 0.7 * (1.0 - smoothstep(0.0, 0.004, q.y - lip)));
      out = over(out, c, a);
    }
  }
  return vec4f(film(out.rgb), out.a);
}`;

/** The front of the pack, over the cards. */
const PACK = /* wgsl */ `
struct Uniforms { stage: vec2f, lamp: vec2f, place: vec2f, spin: f32, wide: f32, tear: f32, flap: f32, press: f32, touch: vec2f, full: f32, sheet: vec2f, hand: vec2f }
${WORLD}
${FILM}
fn sheet(at: vec2f) -> vec4f { return sample_content(at / uniforms.sheet); }

// The film's relief at q, drawn once: slope, openness, height.
fn relief(q: vec2f) -> vec4f {
  let r = sheet(vec2f(1.05, 0.0) + clamp(q + HALF, vec2f(0.003), HALF * 2.0 - vec2f(0.003)));
  let k = r.xy * 2.0 - vec2f(1.0);
  return vec4f(0.3 * k / max(vec2f(1.0) - abs(k), vec2f(0.05)), 0.5 + 0.7 * r.z, max(r.w - 0.6, 0.0) / 3.0);
}
// A fingertip on the pack: the film gives, and creases run out from it.
fn dent(q: vec2f) -> vec2f {
  if (uniforms.press < 0.001) { return vec2f(0.0); }
  let v = q - uniforms.touch;
  let r = length(v) + 0.0001;
  let a = atan2(v.y, v.x);
  let out_ = v / r;
  let side = vec2f(-out_.y, out_.x);
  let hollow = 1.1 * (r / 0.085) * exp(-r * r / 0.0145);
  let ray = noise(vec2f(a * 3.2 + 9.0, 4.0)) - 0.5 + 0.6 * sin(a * 7.0 + 1.3);
  let fold = 0.26 * ray * smoothstep(0.02, 0.10, r) * exp(-r * 7.5);
  return (out_ * hollow * 0.85 + side * fold * 2.3) * uniforms.press;
}

// The foil's colours, one after another and as light as each other: rose, gold, aqua, violet.
const STOPS = array<vec3f, 5>(vec3f(1.0, 0.44, 0.60), vec3f(1.0, 0.76, 0.36), vec3f(0.36, 0.88, 0.86), vec3f(0.62, 0.48, 1.0), vec3f(1.0, 0.44, 0.60));
fn prism(t: f32) -> vec3f {
  let at = fract(t) * 4.0;
  let f = fract(at);
  let k = f * f * (3.0 - 2.0 * f);
  let i = i32(min(at, 3.0));
  return mix(STOPS[i], STOPS[i + 1], k);
}

// What a polished surface that leans by n shows of a studio: light above, a dark line at eye level, a pale floor.
fn studio(n: vec2f) -> f32 {
  let v = n.y * 1.05 + n.x * 0.42 + uniforms.hand.y * 2.2 + uniforms.hand.x * 1.5;
  let sky = mix(1.25, 0.30, smoothstep(-0.95, -0.06, v)) + 0.75 * exp(-pow((v + 0.50) / 0.13, 2.0));
  let floor_ = mix(0.10, 0.74, smoothstep(0.02, 0.62, v)) * mix(1.0, 0.35, smoothstep(0.62, 1.1, v));
  return mix(sky, floor_, smoothstep(-0.035, 0.035, v));
}
// The shards of the print: where the two lines of each cross x = 0, how far they lean, and its ink.
const SHARDS = array<vec4f, 9>(
  vec4f(-0.62, 0.10, 1.10, 0.95), vec4f(0.02, 0.34, 0.95, 1.25), vec4f(-0.30, -0.06, 1.05, 1.28),
  vec4f(0.42, 0.78, 1.10, 0.90), vec4f(-0.80, -0.66, 1.35, 1.02), vec4f(-0.13, 0.02, 1.62, 1.30),
  vec4f(0.20, 0.27, 0.80, 1.05), vec4f(-0.52, -0.44, 0.92, 1.24), vec4f(0.62, 0.70, 1.30, 1.02));
const INKS = array<vec3f, 9>(
  vec3f(0.022, 0.110, 0.78), vec3f(0.012, 0.045, 0.36), vec3f(0.060, 0.330, 1.0),
  vec3f(0.018, 0.080, 0.62), vec3f(0.050, 0.270, 0.98), vec3f(0.006, 0.010, 0.040),
  vec3f(0.110, 0.480, 1.0), vec3f(0.008, 0.016, 0.075), vec3f(0.045, 0.230, 0.90));
// The outside of the film at q, with its sheet's axes.
fn outside(q: vec2f, p: vec3f, x: vec3f, y: vec3f, z: vec3f, d: vec3f) -> vec3f {
  let film_at = relief(q);
  let s = film_at.xy * uniforms.full + dent(q) * smoothstep(0.5, 0.42, abs(q.x)) * smoothstep(HALF.y - SEAL, HALF.y - SEAL - 0.06, abs(q.y));
  let n = normalize(z - x * s.x - y * s.y);
  let light = lit(p, n);
  let px = 0.75 / (uniforms.wide * nsh.scale);
  let u = clamp(q + s * 0.0015 + HALF, vec2f(0.003), HALF * 2.0 - vec2f(0.003));
  // The film is metal: it shows the lamp, the dim room and a white card propped up by the near edge of the desk.
  let m = normalize(n - x * uniforms.hand.x - y * uniforms.hand.y);
  let rr = reflect(d, m);
  let at = (p + rr * (lamp().z / max(rr.z, 0.1))).xy / lamp().z;
  let card = smoothstep(-0.16, 0.16, at.y) * exp(-pow((at.x - 0.05) / 0.62, 2.0));
  let see = room(p, rr, 0.16) + 0.30 * card;
  let glint = pow(clamp(see, 0.0, 1.6), 2.4);
  let away = pow(1.0 - max(dot(-d, n), 0.0), 5.0);
  let h = normalize(lamp() - p) - d;
  let turn = dot(h, y) * 1.55 + dot(h, x) * 1.15 + (uniforms.hand.x + uniforms.hand.y) * 1.7 + s.x * 0.5 + s.y * 0.4;
  let die = sheet(vec2f(2.10, 0.0) + u);
  let lean = die.xy * 2.0 - vec2f(1.0);
  var far = die.z * 0.10 - 0.03;
  let band = smoothstep(-px, px, abs(q.y) - (HALF.y - SEAL));
  let v = q.y / HALF.y;
  let deep = smoothstep(0.05, 0.95, v);
  let foil = 0.20 + 0.36 * light + 0.95 * see;
  let gloss = pow(clamp(studio(s * 1.15 + vec2f(0.0, 0.12)) - 0.42, 0.0, 1.2), 1.6);
  // Shards laid over each other: each a wedge between two lines, with its own ink and its own grain in the foil.
  var ink_ = vec3f(0.010, 0.030, 0.20);
  var which = 9.0;
  var hair = 0.0;
  for (var i = 0; i < 9; i++) {
    let w = SHARDS[i];
    // Lines that climb to the right, as the word leans.
    let a = (q.y + q.x * w.z - w.x) / sqrt(1.0 + w.z * w.z);
    let b = (w.y - q.y - q.x * w.w) / sqrt(1.0 + w.w * w.w);
    let d_ = min(a, b);
    let on = smoothstep(-px, px, d_);
    ink_ = mix(ink_, INKS[i], on);
    which = select(which, f32(i), d_ > 0.0);
    hair = mix(hair, 1.0 - smoothstep(0.0016, 0.0016 + px * 2.0, d_), on);
  }
  // The pitch: the centre circle, run off the right edge, the halfway line against the lean of the shards, and the
  // spot. No ink on them but a breath of blue: the foil itself.
  let c0 = q - vec2f(0.335, -0.385);
  let ring = abs(length(c0) - 0.560) - 0.017;
  let half_ = abs(dot(c0, vec2f(0.966, -0.259))) - 0.017;
  let mark = 1.0 - smoothstep(-px, px, min(min(ring, half_), length(c0) - 0.052));
  ink_ = mix(ink_, mix(ink_, vec3f(0.46, 0.68, 1.0), 0.84), mark);
  ink_ *= 1.0 - 0.88 * deep;
  // Fine rules in the foil, turned from shard to shard: one after another they meet the lamp.
  let way = which * 2.39996 + mark * 1.1;
  let rule = dot(q, vec2f(cos(way), sin(way))) / 0.0085;
  let ruled = 0.5 + 0.5 * cos(6.28318 * rule);
  let flash = pow(0.5 + 0.5 * cos(6.28318 * (turn * 1.5 + which * 0.381 + dot(q, vec2f(sin(way), cos(way))) * 0.45)), 4.0);
  var c = ink_ * foil * (0.72 + 0.34 * ruled + 1.7 * flash * (0.45 + 0.55 * ruled));
  c += mix(vec3f(0.45, 0.70, 1.0), prism(turn * 1.4 + which * 0.3), 0.30) * (0.115 * flash * ruled + hair * (0.10 + 0.55 * flash)) * (1.0 - 0.85 * deep);
  c += mix(vec3f(0.80, 0.90, 1.0), ink_, 0.15) * (0.40 * glint + 0.26 * gloss) * (1.0 - 0.45 * deep);
  // The word: chrome, on a dark line, a bright one and its shape behind.
  let face = 0.5 - 0.5 * clamp(select((q.y + 0.059) / 0.071, (q.y - 0.141) / 0.109, q.y > 0.022), -1.0, 1.0);
  let rim = smoothstep(0.35, 0.75, length(lean));
  let polished = mix(studio(vec2f(s.x * 0.5, 0.62 - 1.25 * face + s.y * 0.6)), studio(lean * 0.80 + s * 0.4) * 1.12, rim);
  let chrome = mix(vec3f(0.80, 0.86, 1.0), vec3f(1.0, 0.985, 0.95), smoothstep(0.2, 0.9, polished)) * (0.10 + 0.90 * polished) * (0.60 + 0.42 * light) + vec3f(0.18) * glint;
  // What lies between the letters belongs to the shape.
  let gap = vec2f(q.x + (q.y - 0.10) * 0.20 - 0.010, q.y - 0.055);
  far = min(far, rounded(gap, vec2f(0.330, 0.160), 0.01) + 0.012);
  let accent = vec3f(0.62, 0.76, 0.10) * (0.52 * light + 0.60 * see + 0.16);
  c = mix(c, vec3f(0.0, 0.004, 0.02), 0.60 * smoothstep(0.066, 0.038, far));
  c = mix(c, accent, 1.0 - smoothstep(-px, px, far - 0.0370));
  c = mix(c, vec3f(0.006, 0.010, 0.035) * (0.6 + see), 1.0 - smoothstep(-px, px, far - 0.0285));
  c = mix(c, chrome, 1.0 - smoothstep(-px, px, die.z * 0.10 - 0.03));
  // The small print.
  let ink = sheet(u);
  c = mix(c, ink.rgb * (0.95 * light + 0.45 * see), ink.a);
  // The seals: bare metal, crimped.
  let bare = vec3f(0.80, 0.82, 0.86) * (0.16 + 0.36 * light + 0.95 * see) + vec3f(0.22) * glint;
  c = mix(c, bare, band);
  c = mix(c, ink.rgb * (0.70 * light + 0.30 * see), ink.a * band);
  c += WARM * 0.25 * away * see;
  // Hollows see less of the room.
  return c * film_at.z;
}
fn shade(uv: vec2f) -> vec4f {
  let s = uniforms.place + (uv - vec2f(0.5)) * nsh.size;
  let w = uniforms.wide;
  let first = seat(s, 0.03);
  // Nothing reaches this far.
  if (max(abs(first.q.x) - HALF.x, abs(first.q.y) - HALF.y) > 0.06) { return vec4f(0.0); }
  // The film's top stands over the mat: find it from the height under the ray.
  var at = first;
  for (var i = 0; i < 3; i++) {
    var h = 0.004;
    if (outline(at.q) < 0.0) { h = relief(at.q).w * uniforms.full; }
    at = seat(s, h);
  }
  let q = at.q;
  let px = 0.75 / (w * nsh.scale);
  let t = uniforms.tear;
  let tip = tip_of(t);
  let lean = LEAN_OF_FLAP;
  let z = vec3f(0.0, 0.0, 1.0);
  let line = cut_at(q.x);
  let od = outline(q);
  let from_fold = dot(tip - q, lean);
  let torn = t > 0.0 && q.x < tip.x;
  if (od > px || (q.y < line && torn && from_fold > 0.0)) { return vec4f(0.0); }
  var c = outside(q, at.p, at.x, at.y, z, sight(s));
  // Torn film: a ragged white hem where the ink let go.
  let hem = q.y - line;
  if (torn) { c = mix(c, vec3f(0.84, 0.85, 0.86) * lit(at.p, z), 1.0 - smoothstep(0.0035, 0.0085, hem + 0.004 * noise(vec2f(q.x * 120.0, 4.0)))); }
  // The film draws tight just ahead of the tear.
  let ahead = q - tip;
  if (t > 0.0) { c *= 1.0 + 0.30 * uniforms.flap * exp(-dot(ahead, ahead) * 160.0) * sin(ahead.x * 90.0 - abs(ahead.y) * 60.0); }
  // The flap's shadow.
  let sd = rounded(vec2f(dot(q - tip, lean) - 0.13, dot(q - tip, vec2f(-lean.y, lean.x)) - 0.005), vec2f(0.16 * min(t * 2.0, 1.0), 0.065), 0.03);
  c *= 1.0 - 0.55 * uniforms.flap * min(t * 12.0, 1.0) * (1.0 - smoothstep(-0.04, 0.06, sd));
  let a = (1.0 - smoothstep(-px, px, od)) * smoothstep(0.0, px * 1.5, hem + select(1.0, 0.0, torn));
  return vec4f(film(c), a);
}`;

/** The strip torn off the top. */
const STRIP = /* wgsl */ `
struct Uniforms { stage: vec2f, lamp: vec2f, place: vec2f, spin: f32, wide: f32, tear: f32, away: vec2f, turn: f32, up: f32, flat_: f32, home: vec2f }
${WORLD}
${FILM}
// The torn strip goes back over itself: round a small bend, then on, curling.
// When it has come off it turns about its middle and falls.
const BEND: f32 = 0.030;
fn loose(q: vec2f) -> vec2f {
  let m = vec2f(1.06, -0.955);
  let v = q - m - uniforms.away;
  let c = cos(uniforms.turn);
  let s = sin(uniforms.turn);
  return m + vec2f(v.x * c + v.y * s, v.y * c - v.x * s);
}
struct Foil { q: vec2f, along: f32, hem: f32, lip: f32, turn: f32 }
fn foil_at(q0: vec2f) -> Foil {
  var o: Foil;
  let q = loose(q0);
  let tip = tip_of(uniforms.tear);
  let lean = LEAN_OF_FLAP;
  o.along = dot(q - tip, lean);
  o.hem = -1.0;
  if (o.along < -BEND || o.along > 1.25) { return o; }
  let foot = q - lean * o.along;
  if (o.along < 0.0) {
    o.turn = asin(clamp(-o.along / BEND, 0.0, 1.0));
    o.q = foot - lean * (3.14159 - o.turn) * BEND;
  } else {
    o.q = foot - lean * (3.14159 * BEND + o.along);
  }
  o.lip = cut_at(o.q.x) - o.q.y;
  o.hem = min(o.lip, -outline(o.q));
  return o;
}
fn shade(uv: vec2f) -> vec4f {
  if (uniforms.tear <= 0.0) { return vec4f(0.0); }
  // Its box may lie beside the pack.
  let s = uniforms.home + (uv - vec2f(0.5)) * nsh.size;
  let px = 0.75 / (uniforms.wide * nsh.scale);
  let ground = seat(s, 0.0);
  let l = normalize(lamp() - ground.p);
  let high = 0.05 * (1.0 - uniforms.flat_) + uniforms.up;
  // Neither the strip nor its shadow reaches this far.
  let from_tip = loose(ground.q) - tip_of(uniforms.tear);
  let reach = 0.03 + high * 2.4;
  let along = dot(from_tip, LEAN_OF_FLAP);
  let across = dot(from_tip, vec2f(-LEAN_OF_FLAP.y, LEAN_OF_FLAP.x));
  if (abs(across) > 0.36 + reach || along < -0.05 - reach || along > 1.15 + reach) { return vec4f(0.0); }
  let toward = vec2f(dot(l, ground.x), dot(l, ground.y)) / l.z;
  // Its shadow: near and dark when it lies, wide and faint above the mat.
  var out = vec4f(0.0);
  let w = 0.012 + high * 0.55;
  var dark = 0.0;
  for (var i = 0; i < 5; i++) {
    let k = (f32(i) - 2.0) * w * 0.45;
    dark += smoothstep(-w, w, foil_at(ground.q + toward * high + vec2f(k, k * 0.4)).hem + w * 0.3) * 0.2;
  }
  out = vec4f(vec3f(0.004, 0.005, 0.008), dark * mix(0.66, 0.34, clamp(high * 4.0, 0.0, 1.0)));
  let at = seat(s, high * 0.8 + 0.004);
  let f = foil_at(at.q);
  if (f.hem > 0.0) {
    let z = vec3f(0.0, 0.0, 1.0);
    let ct = cos(uniforms.turn);
    let st = sin(uniforms.turn);
    let lq = vec2f(LEAN_OF_FLAP.x * ct - LEAN_OF_FLAP.y * st, LEAN_OF_FLAP.x * st + LEAN_OF_FLAP.y * ct);
    let lean = at.x * lq.x + at.y * lq.y;
    // It curls up again toward its free end, less so once it lies.
    var n = normalize(z - lean * (f.along * mix(1.7, 0.6, uniforms.flat_) - 0.10 + 0.10 * sin(f.along * 9.0 + 1.0)));
    if (f.along < 0.0) { n = normalize(z * cos(f.turn) - lean * sin(f.turn)); }
    var c = inside(f.q, at.p, n, sight(s)) * 0.95;
    c *= 1.0 + 0.16 * sin(f.q.x * 330.0) * step(HALF.y - SEAL, abs(f.q.y));
    c = mix(c, vec3f(0.88), 0.7 * (1.0 - smoothstep(0.0, 0.005, f.lip)));
    out = over(out, c, smoothstep(0.0, px * 1.6, f.hem));
  }
  return vec4f(film(out.rgb), out.a);
}`;

// ---- What is printed -------------------------------------------------------

interface Player {
  first: string;
  last: string;
  club: string;
  short: string;
  place: string;
  number: string;
  photo: string;
  /** The pen went over this one, and it is printed on foil. */
  signed?: boolean;
  /** The club's ink. */
  ink: string;
  born: string;
  tall: string;
  foot: string;
  seasons: [string, string, number, number, number][];
  bio: string;
}

const PLAYERS: Player[] = [
  {
    first: "Teo",
    last: "Marlund",
    club: "Castermoor",
    short: "CM",
    place: "Forward",
    number: "14",
    photo: "/effects/photos/card-sky.webp",
    ink: "#bd1529",
    born: "3 Mar 2004",
    tall: "1.84 m",
    foot: "Right",
    seasons: [
      ["2022-23", "Castermoor B", 21, 9, 2],
      ["2023-24", "Castermoor", 17, 3, 1],
      ["2024-25", "Castermoor", 31, 12, 5],
      ["2025-26", "Castermoor", 34, 16, 8],
    ],
    bio: "Joined the club at eleven, and still takes the ferry to training. Scored on his first start with his weaker foot, and has not left the side since.",
  },
  {
    first: "Bram",
    last: "Oskarl",
    club: "Norrvik",
    short: "NV",
    place: "Midfield",
    number: "31",
    photo: "/effects/photos/card-lines.webp",
    ink: "#0b6b4f",
    born: "11 Jan 2000",
    tall: "1.76 m",
    foot: "Right",
    seasons: [
      ["2022-23", "Norrvik", 30, 2, 8],
      ["2023-24", "Norrvik", 34, 5, 7],
      ["2024-25", "Norrvik", 28, 3, 10],
      ["2025-26", "Norrvik", 35, 6, 12],
    ],
    bio: "Reads the game a pass ahead. No one in the league won the ball back more often last season, and few gave it away less.",
  },
  {
    first: "Luca",
    last: "Ferrane",
    club: "Varrick Vale",
    short: "VV",
    place: "Defence",
    number: "45",
    photo: "/effects/photos/card-seats.webp",
    ink: "#0d5a66",
    born: "8 Jun 1998",
    tall: "1.79 m",
    foot: "Left",
    seasons: [
      ["2022-23", "Varrick Vale", 36, 1, 6],
      ["2023-24", "Varrick Vale", 33, 2, 9],
      ["2024-25", "Varrick Vale", 37, 0, 11],
      ["2025-26", "Varrick Vale", 36, 3, 14],
    ],
    bio: "Takes every corner from the left, and has scored from two of them. Four seasons, four games missed.",
  },
  {
    first: "Ruben",
    last: "Askari",
    club: "Port Ellery",
    short: "PE",
    place: "Midfield",
    number: "52",
    photo: "/effects/photos/card-snow.webp",
    ink: "#123f9c",
    born: "19 Aug 2001",
    tall: "1.78 m",
    foot: "Left",
    seasons: [
      ["2022-23", "Norrvik", 28, 4, 9],
      ["2023-24", "Norrvik", 33, 7, 11],
      ["2024-25", "Port Ellery", 30, 6, 14],
      ["2025-26", "Port Ellery", 36, 11, 13],
    ],
    bio: "Played every minute of the autumn run that took the harbour club from ninth to second, most of it in the rain.",
  },
  {
    first: "Jonas",
    last: "Dufray",
    club: "Norrvik",
    short: "NV",
    place: "Forward",
    number: "87",
    photo: "/effects/photos/card-net.webp",
    signed: true,
    ink: "#0b6b4f",
    born: "27 Nov 2006",
    tall: "1.81 m",
    foot: "Both",
    seasons: [
      ["2022-23", "Norrvik U17", 22, 17, 3],
      ["2023-24", "Norrvik U19", 24, 19, 6],
      ["2024-25", "Norrvik B", 18, 11, 4],
      ["2025-26", "Norrvik", 29, 14, 7],
    ],
    bio: "Learned to volley against the wall of a bakery. Scored on his first start; the volley against Castermoor, struck from the corner flag in the rain, was voted goal of the year.",
  },
];
type Pen = CanvasRenderingContext2D;
interface Type {
  size: number;
  weight?: number;
  color?: string;
  /** How narrow: 1 is the font's own width. */
  narrow?: number;
  /** Space between letters, in sizes. */
  space?: number;
  align?: "left" | "center" | "right";
}
const FAMILY = '"Helvetica Neue", Helvetica, Arial, sans-serif';

/** Sets a line of type with its baseline's start, middle or end at (x, y). */
function type(
  cx: Pen,
  text: string,
  x: number,
  y: number,
  { size, weight = 700, color = "#ffffff", narrow = 1, space = 0, align = "left" }: Type,
) {
  // Set large and drawn small: widths of tiny type come back rounded.
  const scale = size / 100;
  cx.font = `${weight} 100px ${FAMILY}`;
  cx.fillStyle = color;
  cx.textAlign = "left";
  const letters = space ? [...text] : [text];
  const widths = letters.map((letter) => cx.measureText(letter).width + space * 100);
  const width = (widths.reduce((sum, w) => sum + w, 0) - space * 100) * narrow * scale;
  cx.save();
  cx.translate(x - (align === "center" ? width / 2 : align === "right" ? width : 0), y);
  cx.scale(narrow * scale, scale);
  let at = 0;
  letters.forEach((letter, i) => {
    cx.fillText(letter, at, 0);
    at += widths[i];
  });
  cx.restore();
  return width;
}

/** The letters of the word as outlines, each one high: what is pressed into the pack, for print. Holes run the other way round. */
const LETTERS: Record<string, { wide: number; outlines: number[][][] }> = {
  T: { wide: 0.94, outlines: [[[0, 0], [0.94, 0], [0.94, 0.25], [0.63, 0.25], [0.63, 1], [0.31, 1], [0.31, 0.25], [0, 0.25]]] },
  O: {
    wide: 1.04,
    outlines: [
      [[0.2, 0], [0.84, 0], [1.04, 0.2], [1.04, 0.8], [0.84, 1], [0.2, 1], [0, 0.8], [0, 0.2]],
      [[0.39, 0.25], [0.32, 0.32], [0.32, 0.68], [0.39, 0.75], [0.65, 0.75], [0.72, 0.68], [0.72, 0.32], [0.65, 0.25]],
    ],
  },
  U: { wide: 1.02, outlines: [[[0, 0], [0.32, 0], [0.32, 0.68], [0.39, 0.75], [0.63, 0.75], [0.7, 0.68], [0.7, 0], [1.02, 0], [1.02, 0.8], [0.82, 1], [0.2, 1], [0, 0.8]]] },
  C: {
    wide: 0.98,
    outlines: [
      [
        [0.2, 0], [0.78, 0], [0.98, 0.2], [0.98, 0.385], [0.66, 0.385], [0.66, 0.32], [0.59, 0.25], [0.39, 0.25], [0.32, 0.32], [0.32, 0.68],
        [0.39, 0.75], [0.59, 0.75], [0.66, 0.68], [0.66, 0.615], [0.98, 0.615], [0.98, 0.8], [0.78, 1], [0.2, 1], [0, 0.8], [0, 0.2],
      ],
    ],
  },
  H: { wide: 1, outlines: [[[0, 0], [0.32, 0], [0.32, 0.375], [0.68, 0.375], [0.68, 0], [1, 0], [1, 1], [0.68, 1], [0.68, 0.625], [0.32, 0.625], [0.32, 1], [0, 1]]] },
  L: { wide: 0.84, outlines: [[[0, 0], [0.32, 0], [0.32, 0.75], [0.84, 0.75], [0.84, 1], [0, 1]]] },
  I: { wide: 0.32, outlines: [[[0, 0], [0.32, 0], [0.32, 1], [0, 1]]] },
  N: { wide: 1.06, outlines: [[[0, 0], [0.512, 0], [0.77, 0.586], [0.77, 0], [1.06, 0], [1.06, 1], [0.548, 1], [0.29, 0.414], [0.29, 1], [0, 1]]] },
  E: { wide: 0.9, outlines: [[[0, 0], [0.9, 0], [0.9, 0.25], [0.32, 0.25], [0.32, 0.385], [0.82, 0.385], [0.82, 0.615], [0.32, 0.615], [0.32, 0.75], [0.9, 0.75], [0.9, 1], [0, 1]]] },
};
/** Its two lines as they stand on the pack: left end, top and height, in pack widths from the mark's corner. */
const WORD: [string, number, number, number][] = [
  ["TOUCH", 0.066, 0.037, 0.142],
  ["LINE", 0.037, 0.199, 0.218],
];

/** The pack's mark in small, its top left at (x, y): chrome letters on a dark shape with a lime rim. */
function drawMark(cx: Pen, x: number, y: number, wide: number) {
  const outline = () => {
    cx.beginPath();
    for (const [word, left, top, high] of WORD) {
      let at = left;
      for (const { wide, outlines } of [...word].map((letter) => LETTERS[letter])) {
        for (const points of outlines) {
          points.forEach(([px, py], i) => {
            const to = [at + (px + (1 - py) * 0.2) * high, top + py * high] as const;
            if (i) cx.lineTo(...to);
            else cx.moveTo(...to);
          });
          cx.closePath();
        }
        at += (wide + 0.105) * high;
      }
    }
  };
  cx.save();
  cx.translate(x, y);
  cx.scale(wide / 0.868, wide / 0.868);
  cx.lineJoin = "round";
  for (const [color, rim] of [["#aebf35", 0.037], ["#06080f", 0.026]] as const) {
    outline();
    cx.strokeStyle = color;
    cx.lineWidth = rim * 2;
    cx.stroke();
  }
  // What lies between the letters belongs to the shape.
  shape(cx, "#06080f", [[0.16, 0.06], [0.80, 0.06], [0.74, 0.40], [0.09, 0.40]]);
  const chrome = cx.createLinearGradient(0, 0.037, 0, 0.417);
  for (const [at, color] of [[0, "#ffffff"], [0.18, "#e4e8f0"], [0.22, "#a9b0bd"], [0.37, "#f1f3f7"], [0.43, "#ffffff"], [0.70, "#dfe3eb"], [0.74, "#9aa1af"], [1, "#f4f5f8"]] as const) chrome.addColorStop(at, color);
  outline();
  cx.fillStyle = chrome;
  cx.fill();
  cx.restore();
}

function shape(cx: Pen, color: string, points: number[][]) {
  cx.beginPath();
  points.forEach(([x, y], i) => (i ? cx.lineTo(x, y) : cx.moveTo(x, y)));
  cx.closePath();
  cx.fillStyle = color;
  cx.fill();
}

/** The type on the photograph, in card widths times `w`: small, in the shade at its foot. */
function drawFront(cx: Pen, player: Player, w: number) {
  cx.save();
  cx.scale(w, w);
  // The photograph has gone where the words begin: no line of it runs behind them.
  const shade = cx.createLinearGradient(0, 0.90, 0, 1.20);
  for (const [at, dark] of [[0, 0], [0.25, 0.10], [0.5, 0.40], [0.75, 0.80], [1, 0.97]]) shade.addColorStop(at, `rgba(8,11,12,${dark})`);
  cx.fillStyle = shade;
  cx.fillRect(0, 0.90, 1, 0.50);
  drawMark(cx, 0.072, 0.066, 0.215);
  type(cx, player.first, 0.078, 1.246, { size: 0.038, weight: 500, color: "#e9e6de" });
  type(cx, player.last, 0.077, 1.311, { size: 0.062, weight: 700 });
  type(cx, player.place, 0.922, 1.262, { size: 0.032, weight: 500, align: "right", color: "#e9e6de" });
  type(cx, player.club, 0.922, 1.309, { size: 0.032, weight: 500, align: "right", color: "#e9e6de" });
  cx.restore();
}

/** Draws on its side: what stands `at` a corner reads upward from there. */
function sideways(cx: Pen, x: number, y: number, draw: () => void) {
  cx.save();
  cx.translate(x, y);
  cx.rotate(-Math.PI / 2);
  draw();
  cx.restore();
}

/** What is stamped or signed: drawn beside the print, picked up by the shader. */
function drawExtras(cx: Pen, serial: string, w: number) {
  cx.save();
  cx.scale(w, w);
  sideways(cx, 0.03, 1.40, () => type(cx, serial, 0.360, 0.096, { size: 0.050, weight: 700, narrow: 0.92, space: 0.03, align: "right", color: "#ffffff" }));
  sideways(cx, 0, 1, () => drawSignature(cx));
  cx.restore();
}

/** "J. Dufray" in one hurried go. */
function drawSignature(cx: Pen) {
  cx.translate(0.128, 0.074);
  cx.scale(0.92, 0.92);
  cx.strokeStyle = "#ffffff";
  cx.lineCap = "round";
  cx.lineJoin = "round";
  const strokes: [number, (cx: Pen) => void][] = [
    [
      0.0125,
      (p) => {
        p.moveTo(0.03, 0.05);
        p.bezierCurveTo(0.075, 0.02, 0.12, 0.012, 0.15, 0.02);
      },
    ],
    [
      0.014,
      (p) => {
        p.moveTo(0.108, 0.012);
        p.bezierCurveTo(0.085, 0.08, 0.07, 0.14, 0.04, 0.196);
        p.bezierCurveTo(0.03, 0.214, 0.008, 0.206, 0.018, 0.186);
      },
    ],
    [
      0.0135,
      (p) => {
        p.moveTo(0.205, 0.022);
        p.bezierCurveTo(0.192, 0.08, 0.176, 0.14, 0.158, 0.186);
      },
    ],
    [
      0.0125,
      (p) => {
        p.moveTo(0.15, 0.046);
        p.bezierCurveTo(0.25, -0.03, 0.372, 0.02, 0.336, 0.11);
        p.bezierCurveTo(0.312, 0.17, 0.226, 0.206, 0.15, 0.19);
        p.bezierCurveTo(0.24, 0.206, 0.33, 0.18, 0.35, 0.13);
        p.bezierCurveTo(0.346, 0.16, 0.35, 0.176, 0.366, 0.172);
        p.bezierCurveTo(0.386, 0.166, 0.394, 0.144, 0.402, 0.126);
        p.bezierCurveTo(0.396, 0.156, 0.4, 0.172, 0.416, 0.168);
        p.bezierCurveTo(0.446, 0.158, 0.492, 0.06, 0.49, 0.01);
        p.bezierCurveTo(0.488, -0.026, 0.462, -0.006, 0.452, 0.05);
        p.bezierCurveTo(0.44, 0.12, 0.424, 0.2, 0.404, 0.262);
      },
    ],
    [
      0.011,
      (p) => {
        p.moveTo(0.424, 0.112);
        p.bezierCurveTo(0.46, 0.104, 0.49, 0.098, 0.506, 0.104);
        p.bezierCurveTo(0.5, 0.13, 0.494, 0.15, 0.494, 0.162);
        p.bezierCurveTo(0.506, 0.126, 0.53, 0.092, 0.584, 0.112);
        p.bezierCurveTo(0.552, 0.096, 0.522, 0.118, 0.524, 0.144);
        p.bezierCurveTo(0.528, 0.172, 0.572, 0.156, 0.586, 0.112);
        p.bezierCurveTo(0.578, 0.146, 0.586, 0.16, 0.6, 0.15);
        p.bezierCurveTo(0.616, 0.138, 0.624, 0.122, 0.63, 0.108);
        p.bezierCurveTo(0.624, 0.146, 0.64, 0.15, 0.66, 0.112);
        p.bezierCurveTo(0.648, 0.17, 0.622, 0.25, 0.584, 0.262);
        p.bezierCurveTo(0.548, 0.268, 0.58, 0.196, 0.69, 0.15);
        p.bezierCurveTo(0.73, 0.134, 0.77, 0.122, 0.8, 0.118);
      },
    ],
    [
      0.009,
      (p) => {
        p.moveTo(0.25, 0.246);
        p.bezierCurveTo(0.42, 0.214, 0.6, 0.196, 0.76, 0.2);
        p.bezierCurveTo(0.64, 0.206, 0.56, 0.216, 0.5, 0.232);
      },
    ],
  ];
  for (const [width, draw] of strokes) {
    cx.beginPath();
    draw(cx);
    cx.lineWidth = width * 0.68;
    cx.stroke();
  }
}

function lines(cx: Pen, text: string, width: number, narrow: number) {
  const out: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    const next = line ? `${line} ${word}` : word;
    if (cx.measureText(next).width * narrow > width && line) {
      out.push(line);
      line = word;
    } else line = next;
  }
  return [...out, line];
}

function drawBack(cx: Pen, player: Player, w: number) {
  cx.save();
  cx.scale(w, w);
  const dark = "#22242a";
  const ink = player.ink;
  // The head: name, club and the card's number in the set.
  shape(cx, ink, [[0.05, 0.05], [0.95, 0.05], [0.95, 0.262], [0.05, 0.290]]);
  type(cx, player.first, 0.088, 0.112, { size: 0.046, weight: 500, color: "#f3efe4" });
  type(cx, player.last.toUpperCase(), 0.086, 0.186, { size: 0.082, weight: 800, narrow: 0.84, space: 0.01, color: "#f3efe4" });
  type(cx, `${player.club}, ${player.place.toLowerCase()}`, 0.088, 0.238, { size: 0.040, weight: 500, color: "#f3efe4" });
  cx.beginPath();
  cx.arc(0.846, 0.160, 0.076, 0, Math.PI * 2);
  cx.fillStyle = "#ece7da";
  cx.fill();
  type(cx, player.number, 0.846, 0.186, { size: 0.076, weight: 800, narrow: 0.86, align: "center", color: ink });
  // Vitals.
  [["Born", player.born], ["Height", player.tall], ["Foot", player.foot]].forEach(([label, value], i) => {
    const x = [0.066, 0.420, 0.690][i];
    type(cx, label, x, 0.344, { size: 0.038, weight: 500, color: "#45433f" });
    type(cx, value, x, 0.392, { size: 0.042, weight: 700, color: dark });
  });
  // The seasons.
  const columns = [0.066, 0.250, 0.672, 0.792, 0.934];
  const top = 0.462;
  cx.fillStyle = ink;
  cx.fillRect(0.05, top - 0.034, 0.9, 0.048);
  ["Season", "Club", "Games", "Goals", "Assists"].forEach((label, i) =>
    type(cx, label, columns[i], top + 0.002, { size: 0.037, weight: 700, narrow: 0.88, align: i > 1 ? "right" : "left", color: "#f3efe4" }),
  );
  const row = 0.056;
  const total = [0, 0, 0];
  player.seasons.forEach((season, r) => {
    const y = top + row * (r + 1);
    if (r % 2) {
      cx.globalAlpha = 0.11;
      cx.fillStyle = ink;
      cx.fillRect(0.05, y - 0.034, 0.90, row);
      cx.globalAlpha = 1;
    }
    season.forEach((cell, i) => {
      if (i > 1) total[i - 2] += cell as number;
      type(cx, `${cell}`, columns[i], y, { size: 0.040, weight: 500, narrow: 0.92, align: i > 1 ? "right" : "left", color: dark });
    });
  });
  const foot = top + row * (player.seasons.length + 1) + 0.006;
  cx.fillStyle = dark;
  cx.fillRect(0.05, foot - 0.037, 0.9, 0.003);
  type(cx, "Career", columns[0], foot, { size: 0.04, weight: 800, narrow: 0.94, color: dark });
  total.forEach((sum, i) =>
    type(cx, `${sum}`, columns[i + 2], foot, { size: 0.04, weight: 800, narrow: 0.94, align: "right", color: dark }),
  );
  // The bio.
  cx.font = `400 40px ${FAMILY}`;
  const bio = lines(cx, player.bio, 860, 1);
  bio.forEach((line, i) => type(cx, line, 0.066, foot + 0.092 + i * 0.056, { size: 0.040, weight: 400, color: dark }));
  // The foot: the set and the card's number in it.
  cx.fillStyle = ink;
  cx.fillRect(0.05, 1.212, 0.90, 0.004);
  drawMark(cx, 0.066, 1.238, 0.215);
  type(cx, "First Series", 0.318, 1.27, { size: 0.04, weight: 700, color: dark });
  type(cx, "Season 26/27", 0.318, 1.33, { size: 0.038, weight: 500, color: "#45433f" });
  if (player.signed) type(cx, "Signed", 0.934, 1.27, { size: 0.04, weight: 700, align: "right", color: dark });
  type(cx, `TL26-${player.number}`, 0.934, 1.33, { size: 0.038, weight: 500, align: "right", color: "#45433f" });
  cx.restore();
}

/** The small print: the season above the word, and below it the series, the count and the fine line. */
function drawPack(cx: Pen, w: number) {
  cx.save();
  cx.scale(w, w);
  type(cx, "SEASON", 0.075, 0.206, { size: 0.026, weight: 800, narrow: 1.15, space: 0.12 });
  type(cx, "26/27", 0.073, 0.264, { size: 0.068, weight: 900, narrow: 1.12, space: -0.02 });
  type(cx, "FIRST SERIES", 0.5, 1.262, { size: 0.056, weight: 900, narrow: 1.22, space: 0.06, align: "center" });
  type(cx, "FOOTBALL TRADING CARDS", 0.5, 1.306, { size: 0.027, weight: 700, narrow: 1.15, space: 0.13, align: "center", color: "#b9c6e6" });
  // The plate leans like the word.
  shape(cx, "#bfd730", [[0.176, 1.385], [0.848, 1.385], [0.824, 1.497], [0.152, 1.497]]);
  type(cx, "5", 0.196, 1.480, { size: 0.108, weight: 900, narrow: 1.10, color: "#05070f" });
  type(cx, "CARDS PER PACK", 0.290, 1.436, { size: 0.043, weight: 900, narrow: 1.17, space: 0.02, color: "#05070f" });
  type(cx, "1 SIGNED CARD IN EVERY PACK", 0.290, 1.476, { size: 0.0235, weight: 700, narrow: 1.12, space: 0.045, color: "#05070f" });
  type(cx, "Players, clubs and seasons are made up. Any likeness is chance.", 0.5, 1.600, { size: 0.0205, weight: 500, space: 0.02, align: "center", color: "#aab6d6" });
  cx.restore();
}

// ---- Things on the mat -----------------------------------------------------

const LAYER = { position: "absolute", left: 0, top: 0, right: 0, bottom: 0 } as const;
/** The least room between a card on the mat and the window's edge, and at its foot, where the buttons are. */
const RIM = 14;
const BUTTONS = 62;
/** How far a card that lies there reaches from its middle, as it may be turned, and how near the last card's middle that may be: in card widths. */
const PILE = { x: 0.6, y: 0.74 };
const NEAREST = 1.06;
const LAMP: [number, number] = [-0.40, -0.80];
const COUNT = 5;
/** The last card, at the bottom of the stack. */
const HIT = COUNT - 1;
/**
 * What is drawn of a card: a speck in the sealed pack, so that its shaders are ready and its pictures take no room;
 * the strip along its top edge, all that a torn pack shows of the lower ones; or all of it.
 */
type Part = "speck" | "edge" | "all";
const SPECK = { width: 9, height: 9 };
const SPECK_WIDE = SPECK.height / 2.47;
/** A card's thickness, in card widths, as the shader has it. */
const BOARD = 0.0135;
const rad = (degrees: number) => (degrees * Math.PI) / 180;

/** How long the pack is, in its widths. */
const LONG = 1.76;

/** How the sealed pack lies, in degrees. */
const PACK_SPIN = -2.6;

type Num = number | AnimatedNode;

interface Size {
  width: number;
  height: number;
}
interface Spot {
  x: number;
  y: number;
}

/** The photograph under the type, `long` times as high as it is wide. */
function Photo(props: { src: string; wide: number; long: number }) {
  return (
    <Image
      src={props.src}
      style={{ position: "absolute", left: 0, top: 0, width: props.wide, height: props.wide * props.long }}
    />
  );
}

/** Nothing to see: a drawing that is the same as before is not made again. */
const mark = (cx: Pen, times: number) => cx.fillRect(0, 0, 0, times);

/**
 * How often a print has been drawn: once more, `after` so many milliseconds, whenever `what` it reads changes. Chrome
 * draws type on a canvas from letters it keeps on the GPU, and now and then (about one opening in 500) one is used before
 * it is there in full: half an "e" is missing. The second time they are all there.
 */
function drawnTwice(what: () => unknown, after: () => number) {
  const times = signal(0);
  let later: ReturnType<typeof setTimeout> | undefined;
  effect(() => {
    what();
    clearTimeout(later);
    later = setTimeout(() => times.set(untracked(times) + 1), untracked(after));
  });
  cleanup(() => clearTimeout(later));
  return times;
}

interface CardLook {
  x: Num;
  y: Num;
  spin: Num;
  lift: Num;
  rests: Num;
  pitch: Num;
  yaw: Num;
  bend: Num;
  corner: Num;
  cased: Num;
  /** How wide it is now, in points. */
  size: Num;
}

function Card(props: {
  player: Player;
  serial: string;
  back: boolean;
  box: Size;
  /** How much of it is drawn: its pictures are large. */
  part: Part;
  wide: number;
  /** Its width while the pack is sealed. */
  packed: number;
  stage: Size;
  seed: number;
  look: CardLook;
  /** When its print is drawn again, in milliseconds. */
  again: number;
}) {
  const times = drawnTwice(() => [props.part, props.back, props.wide], () => props.again);
  const look = computed(() => props.look);
  const all = () => props.part === "all";
  const edge = () => props.part === "edge";
  const box = (): Size =>
    all() ? props.box : edge() ? { width: Math.round(props.packed * 0.65) * 2, height: Math.round(props.packed * 0.15) * 2 } : SPECK;
  /** Where the middle of what is drawn is, from the middle of the card. */
  const off = () => (edge() ? -Math.round(props.packed * 0.68) : 0);
  const wide = () => (all() ? props.wide : edge() ? props.packed : SPECK_WIDE);
  /** How far the print goes. */
  const printed = () => Math.min(box().width, Math.ceil(wide() * 1.02));
  const below = () => (edge() ? box().height : Math.ceil(wide() * 1.41));
  return (
    <ShaderEffect
      source={CARD}
      uniforms={{
        stage: [props.stage.width, props.stage.height],
        lamp: LAMP,
        place: [look().x, look().y],
        tilt: [look().pitch, look().yaw],
        spin: look().spin,
        lift: look().lift,
        rests: look().rests,
        wide: look().size,
        signed_: props.player.signed ? 1 : 0,
        back: props.back ? 1 : 0,
        held: look().cased,
        bend: look().bend,
        corner: look().corner,
        sheet: [box().width / wide(), box().height / wide()],
        off: [0, off()],
        wear: 0.05,
        seed: props.seed,
        ink: props.player.ink,
      }}
      style={{
        pointerEvents: "none",
        position: "absolute",
        left: (props.box.width - box().width) / 2,
        top: (props.box.height - box().height) / 2 + off(),
        width: box().width,
        height: box().height,
      }}
    >
      {!props.back && <Photo src={props.player.photo} wide={wide()} long={1.4} />}
      <Canvas
        draw={(cx) => {
          mark(cx, times());
          if (props.back) drawBack(cx, props.player, wide());
          else drawFront(cx, props.player, wide());
        }}
        style={{ position: "absolute", left: 0, top: 0, width: printed(), height: below() }}
      />
      {!props.back && !edge() && props.player.signed && (
        <>
          {/* Both sides of the last card show as it turns. */}
          <Canvas
            draw={(cx) => sideways(cx, 0, wide(), () => drawBack(cx, props.player, wide()))}
            style={{ position: "absolute", left: 0, top: wide() * 1.43, width: wide() * 1.41, height: wide() * 1.02 }}
          />
          <Canvas
            draw={(cx) => drawExtras(cx, props.serial, wide())}
            style={{ position: "absolute", left: wide() * 1.03, top: 0, width: wide() * 0.42, height: wide() * 1.42 }}
          />
        </>
      )}
    </ShaderEffect>
  );
}

/** What moves a card. */
function createCard() {
  return {
    x: createAnimatedValue(0),
    y: createAnimatedValue(0),
    /** Degrees. */
    spin: createAnimatedValue(0),
    lift: createAnimatedValue(0),
    rests: createAnimatedValue(0),
    /** The finger's drag, in points of the screen, and how much it turns the card. */
    drag: { x: createAnimatedValue(0), y: createAnimatedValue(0) },
    grip: createAnimatedValue(0),
    /** The finger's pull on a corner, which corner, and the first give under it. */
    pull: { x: createAnimatedValue(0), y: createAnimatedValue(0) },
    corner: createAnimatedValue(1),
    nip: createAnimatedValue(0),
    /** Held in the hand: the finger's drag turns it, the pointer tips it. */
    turn: { x: createAnimatedValue(0), y: createAnimatedValue(0) },
    hover: { x: createAnimatedValue(0), y: createAnimatedValue(0) },
    tip: { x: createAnimatedValue(0), y: createAnimatedValue(0) },
    flip: createAnimatedValue(0),
    cased: createAnimatedValue(0),
  };
}

type CardMotion = ReturnType<typeof createCard>;

// How far a pulled corner has come for each bend, in card widths; the shader's
// ROLL_FROM and ROLL_LONG. Read backwards, it keeps the corner under the finger.
const BENDS = [0, 0.12, 0.28, 0.5, 0.75, 1, 1.25];
const PULLS = BENDS.map((turn) =>
  turn
    ? 1.01 - (1.05 / turn) * Math.sin(turn * (1.01 / 1.05)) + (1.05 / turn) * (1 - Math.cos(turn * (1.01 / 1.05))) * Math.tan(0.34) * 0.835
    : 0,
);

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v));

/** Slides to a stop: heavy, and never past the mark. */
const GLIDE = { stiffness: 74, damping: 19 };
const HAND = { stiffness: 210, damping: 30 };
const SLOW = Easing.inOut(Easing.sin);

/** One frame of the display, in seconds. */
const FRAME = 1 / 60;

/**
 * Lets go of `value` at `from` with the hand's speed. A spring's first frame shows where it starts, so what was just
 * let go would stand still for it: this one starts where it is a frame later, on the same curve.
 */
function letGo(value: AnimatedValue, from: number, to: number, velocity: number, spring: { stiffness: number; damping: number }) {
  const steps = 16;
  let off = from - to;
  let speed = velocity;
  for (let i = 0; i < steps; i++) {
    speed -= ((spring.stiffness * off + spring.damping * speed) * FRAME) / steps;
    off += (speed * FRAME) / steps;
  }
  value.set(to + off);
  return value.spring(to, { ...spring, velocity: speed });
}

/** As `letGo`, and at rest once it is within `near` of the end for good: the spring would draw for as long again what nobody sees. */
function comeToRest(value: AnimatedValue, from: number, to: number, velocity: number, spring: { stiffness: number; damping: number }, near: number) {
  const step = FRAME / 4;
  let off = from - to;
  let speed = velocity;
  let time = 0;
  for (let t = step; t < 4; t += step) {
    speed -= (spring.stiffness * off + spring.damping * speed) * step;
    off += speed * step;
    if (Math.abs(off) > near) time = t;
  }
  const rest = setTimeout(() => value.set(to), time * 1000);
  letGo(value, from, to, velocity, spring).then(() => clearTimeout(rest));
}
const STOP = Easing.out(Easing.cubic);

/** What to do next. "busy" while the pack opens or a new one comes. */
type Step = "sealed" | "busy" | "cards" | "last";

/** What moves the pack and its tear. `wide` is its width in points. */
function createPack(wide: () => number) {
  const at = { x: createAnimatedValue(0), y: createAnimatedValue(0), spin: createAnimatedValue(PACK_SPIN) };
  const nudge = { x: createAnimatedValue(0), y: createAnimatedValue(0) };
  const touch = { x: createAnimatedValue(0), y: createAnimatedValue(0) };
  const press = createAnimatedValue(0);
  const full = createAnimatedValue(1);
  // The tear: the finger's drag, and what brings it to where the finger is.
  const drag = createAnimatedValue(0);
  const start = createAnimatedValue(0);
  let startNow = 0;
  let dragged = 0; // `drag`, as the last hand left it
  let grabbed = 0;
  let torn = 0;
  const finger = drag.add(start);
  // Torn film stays torn: the furthest the finger has been. What is left of the
  // way there is held between this and 0.
  const memory = createAnimatedValue(-1_000_000);
  let forgetting: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(forgetting));
  const furthest = finger.sub(finger.diffClamp(memory, 0));
  const guide = createAnimatedValue(0);
  const cue = createAnimatedValue(0);
  const lifted = guide.interpolate({ inputRange: [0, 0.10, 0.24, 0.60, 0.80, 1], outputRange: [0, 0.03, 0.085, 0.115, 0, 0] }).mul(cue);
  const tear = () => furthest.interpolate({ inputRange: [0, wide() * 1.1], outputRange: [0, 1] }).add(lifted);
  const flap = createAnimatedValue(1);
  const strip = {
    x: createAnimatedValue(0),
    y: createAnimatedValue(0),
    turn: createAnimatedValue(0),
    up: createAnimatedValue(0),
    flat: createAnimatedValue(0),
  };

  /** A finger lifts the corner and starts across, once; then the pack waits. */
  const showGuide = async (delay = 0) => {
    if (reduceMotion()) return;
    guide.set(0);
    cue.timing(1, { duration: 200, delay });
    const { finished } = await guide.timing(1, { duration: 2300, delay, easing: SLOW });
    if (finished) cue.timing(0, { duration: 200 });
  };
  const hideGuide = () => cue.timing(0, { duration: 90 });

  return {
    at, nudge, touch, press, full, tear, flap, strip, guide, cue, drag, showGuide, hideGuide,
    /** Sealed again, before the next opening. */
    reset() {
      for (const value of [nudge.x, nudge.y, press, drag, start, strip.x, strip.y, strip.turn, strip.up, strip.flat, cue]) value.set(0);
      full.set(1);
      flap.set(1);
      startNow = 0;
      dragged = 0;
      torn = 0;
      // Forget how far the last one was torn.
      memory.set(0);
      clearTimeout(forgetting);
      forgetting = setTimeout(() => memory.set(-1_000_000), 80);
    },
    /** The finger comes down `x` points from the pack's left edge. */
    grab: (x: number) => (grabbed = x),
    /** The tear runs on to the finger, then stays under it. */
    pull() {
      hideGuide();
      const gap = grabbed - torn;
      if (gap > wide() * 0.4) return;
      // Not from where it is torn to: the last hand may have gone back from there.
      startNow = grabbed - dragged;
      start.timing(startNow, { duration: gap > 0 ? 110 : 1, easing: Easing.out(Easing.quad) });
    },
    /** Whether it is torn far enough to open. It has to be a pull: holding the far end alone tears nothing. */
    release(e: PanEvent) {
      dragged = e.value?.x ?? dragged;
      torn = Math.max(torn, dragged + startNow);
      const done = torn / wide();
      return !e.cancelled && (done > 0.86 || (done > 0.30 && e.velocity.x > 900));
    },
    /** Tears what is left: from the hand that let go, at its speed, or by itself. */
    finish(hand?: { at: number; speed: number }) {
      const left = clamp(1 - torn / wide(), 0, 1);
      const to = wide() * 1.16 - startNow;
      const duration = 90 + 620 * left;
      const way = hand ? to - hand.at : 0;
      if (!hand || way <= 0) return drag.timing(to, { duration, easing: left > 0.5 ? Easing.inOut(Easing.quad) : Easing.out(Easing.quad) });
      // It slows down like `Easing.out(Easing.quad)`, which starts at 2: here at the hand's speed.
      const pace = (hand.speed * duration) / 1000 / way;
      const p = clamp(left > 0.5 ? pace : Math.max(2, pace), 0, 3) / 3;
      // The first frame of the way is gone already, as in `letGo`; the rest is the same curve, cut there.
      const t = (FRAME * 1000) / duration;
      const mix = (a: number, b: number) => a + (b - a) * t;
      const [a, b, c] = [mix(0, p), mix(p, 1), 1];
      const [d, e] = [mix(a, b), mix(b, c)];
      const gone = mix(d, e);
      drag.set(hand.at + way * gone);
      return drag.timing(to, {
        duration: duration - FRAME * 1000,
        easing: Easing.bezier(1 / 3, (e - gone) / (1 - gone), 2 / 3, 1),
      });
    },
  };
}
type Foil = ReturnType<typeof createPack>;

type Camera = (x: AnimatedNode, y: AnimatedNode) => ViewStyle["transform"];

/** For what only the pointer uses: the keyboard and screen readers have the button under it all. */
const POINTER = { focusable: false, accessibilityElementsHidden: true, importantForAccessibility: "no-hide-descendants" } as const;
/** The keyboard's focus: a clear line on the dark mat. */
const RING: ViewStyle = { outlineStyle: "solid", outlineWidth: 2, outlineColor: "#f4f1ea", outlineOffset: 8 };

/** A box in the middle of the stage. */
const inMiddle = (stage: Size, box: Size) =>
  ({
    position: "absolute",
    left: stage.width / 2 - box.width / 2,
    top: stage.height / 2 - box.height / 2,
    width: box.width,
    height: box.height,
  }) as const;

/** How far the finger has pushed the pack: it comes a little after it. */
const pushOf = (foil: Foil) => ({
  x: foil.nudge.x.interpolate({ inputRange: [-260, 0, 260], outputRange: [-34, 0, 34] }),
  y: foil.nudge.y.interpolate({ inputRange: [-260, 0, 260], outputRange: [-34, 0, 34] }),
});

/** Where the pack lies. */
const placeOf = (foil: Foil) => ({
  x: foil.at.x.add(pushOf(foil).x),
  y: foil.at.y.add(pushOf(foil).y),
  turn: foil.at.spin.add(foil.nudge.x.interpolate({ inputRange: [-260, 0, 260], outputRange: [-1.6, 0, 1.6] })).mul(Math.PI / 180),
});

/** How far a push tilts the pack: its foil turns in the light. */
const tilt = (pushed: AnimatedNode) => pushed.interpolate({ inputRange: [-260, 0, 260], outputRange: [-0.16, 0, 0.16] });

/** The pack in its three layers: the back under the cards, the front over them until they are out, the strip on top. */
function Pack(props: { foil: Foil; wide: number; stage: Size; home: Spot; camera: Camera; frontOver: boolean; stripOver: boolean; packGone: boolean; stripGone: boolean; cardsLaid: boolean }) {
  const { foil } = props;
  const { x, y, turn } = placeOf(foil);
  const origin = createAnimatedValue(0);
  const times = drawnTwice(() => props.wide, () => 440);
  // Its height is the pack's with a rim for its shadow, taken off both ends alike so that it stays on the same pixels.
  const frontBox = (): Size => ({
    width: Math.round(props.wide * 3.15),
    height: Math.round(props.wide * 2.27) - 2 * Math.round(props.wide * 0.08),
  });
  /** From the stage's top to where the strip ends when it lies upright, and where its middle is. */
  const stripBox = () => {
    const height = Math.min(props.stage.height, Math.round(props.stage.height / 2 + props.home.y + props.wide * 0.62 + 40));
    return { width: props.stage.width, height, middle: (height - props.stage.height) / 2 };
  };
  const wallBox = (): Size => ({ width: Math.round(props.wide * 1.30), height: Math.round(props.wide * 2.07) });
  return (
    <>
      <View style={{ pointerEvents: "none", zIndex: 1, opacity: props.packGone ? 0 : 1, ...inMiddle(props.stage, wallBox()), transform: props.camera(x, y) }}>
        <Shader
          source={WALL}
          uniforms={{
            stage: [props.stage.width, props.stage.height],
            lamp: LAMP,
            place: [x, y],
            spin: turn,
            wide: props.wide,
            tear: foil.tear(),
          }}
          style={{ flex: 1 }}
        />
      </View>
      <View
        style={{
          pointerEvents: "none",
          zIndex: props.frontOver ? 20 : 2,
          opacity: props.packGone ? 0 : 1,
          ...inMiddle(props.stage, frontBox()),
          transform: props.camera(x, y),
        }}
      >
        <ShaderEffect
          source={PACK}
          uniforms={{
            stage: [props.stage.width, props.stage.height],
            lamp: LAMP,
            place: [x, y],
            spin: turn,
            wide: props.wide,
            tear: foil.tear(),
            flap: foil.flap,
            press: foil.press,
            touch: [foil.touch.x, foil.touch.y],
            full: foil.full,
            sheet: [frontBox().width / props.wide, frontBox().height / props.wide],
            hand: [tilt(foil.nudge.x), tilt(foil.nudge.y)],
          }}
          style={frontBox()}
        >
          <Canvas
            draw={(cx) => {
              mark(cx, times());
              drawPack(cx, props.wide);
            }}
            style={{ position: "absolute", left: 0, top: 0, width: props.wide, height: props.wide * LONG }}
          />
          <Shader
            source={RELIEF}
            style={{ position: "absolute", left: props.wide * 1.05, top: 0, width: props.wide, height: props.wide * LONG }}
          />
          <Shader
            source={DIE}
            style={{ position: "absolute", left: props.wide * 2.1, top: 0, width: props.wide, height: props.wide * LONG }}
          />
        </ShaderEffect>
      </View>
      <If when={props.cardsLaid}>
        <View style={{ pointerEvents: "none", zIndex: props.stripOver ? 30 : 3, opacity: props.stripGone ? 0 : 1, ...inMiddle(props.stage, stripBox()), transform: props.camera(origin, origin.add(stripBox().middle)) }}>
          <Shader
            source={STRIP}
            uniforms={{
              stage: [props.stage.width, props.stage.height],
              lamp: LAMP,
              place: [props.home.x, props.home.y],
              home: [0, stripBox().middle],
              spin: rad(PACK_SPIN),
              wide: props.wide,
              tear: foil.tear(),
              away: [foil.strip.x, foil.strip.y],
              turn: foil.strip.turn,
              up: foil.strip.up,
              flat_: foil.strip.flat,
            }}
            style={{ flex: 1 }}
          />
        </View>
      </If>
    </>
  );
}

/** Lies over the sealed pack: torn along its top, pushed about elsewhere. */
function TearHandle(props: { foil: Foil; wide: number; stage: Size; onTouch: () => void; onOpen: (hand: { at: number; speed: number }) => void }) {
  const { foil } = props;
  const { x, y } = placeOf(foil);
  return (
    <View
      style={{
        pointerEvents: "box-none",
        zIndex: 40,
        ...inMiddle(props.stage, { width: props.wide, height: props.wide * LONG }),
        transform: [{ translateX: x }, { translateY: y }, { rotate: foil.at.spin }],
      }}
    >
      <View
        {...POINTER}
        pan={foil.nudge}
        onTouchStart={(e) => {
          foil.touch.x.set(e.locationX / props.wide - 0.5);
          foil.touch.y.set(e.locationY / props.wide - LONG / 2);
          foil.press.spring(1, { stiffness: 320, damping: 30 });
        }}
        onTouchEnd={() => foil.press.spring(0.16, { stiffness: 120, damping: 24 })}
        onPress={(e) => e.clickCount > 0 && foil.showGuide()}
        onPanEnd={(e) => {
          const at = { x: e.value?.x ?? 0, y: e.value?.y ?? 0 };
          letGo(foil.nudge.x, at.x, at.x * 0.3, e.velocity.x, HAND);
          letGo(foil.nudge.y, at.y, at.y * 0.3, e.velocity.y, HAND);
        }}
        style={{ ...LAYER, cursor: "grab" }}
      />
      <View
        {...POINTER}
        testID="tear"
        pan={{ x: foil.drag }}
        onTouchStart={(e) => {
          props.onTouch();
          foil.grab(e.locationX - 30);
        }}
        onPress={(e) => e.clickCount > 0 && foil.showGuide()}
        onPanStart={() => foil.pull()}
        onPanEnd={(e) => foil.release(e) && props.onOpen({ at: e.value?.x ?? 0, speed: e.velocity.x })}
        style={{ position: "absolute", left: -30, right: -30, top: -26, height: props.wide * 0.30 + 26, cursor: "grab" }}
      />
      {/* The guide: a fingertip that lifts the corner. */}
      <View
        style={{
          pointerEvents: "none",
          position: "absolute",
          left: -22,
          top: props.wide * 0.155 - 22,
          width: 44,
          height: 44,
          borderRadius: 22,
          borderWidth: 1.5,
          borderColor: "#ffffffb0",
          backgroundColor: "#ffffff3a",
          opacity: foil.guide.interpolate({ inputRange: [0, 0.08, 0.78, 0.92], outputRange: [0, 1, 1, 0] }).mul(foil.cue),
          transform: [
            {
              translateX: foil.guide
                .interpolate({ inputRange: [0, 0.1, 0.24, 0.6, 0.8, 1], outputRange: [0, 0.03, 0.09, 0.125, 0.46, 0.5] })
                .mul(props.wide * 1.1),
            },
            { scale: foil.guide.interpolate({ inputRange: [0, 0.1], outputRange: [1.35, 1] }) },
          ],
        }}
      />
    </View>
  );
}

/** Over the top card of the stack: thrown off with a drag or a press, or peeled by a corner. */
function StackTop(props: {
  card: CardMotion;
  wide: number;
  /** Its width before the camera came closer: what is far enough goes by this. */
  atRest: number;
  /** A finger came down on it or left it. */
  onHold: (on: boolean) => void;
  /** The same for a corner. */
  onLift: (on: boolean) => void;
  onPress: () => void;
  /** Let go far or fast enough, `to` that side. */
  onThrow: (hand: PanEvent, to: Spot) => void;
  /** Rolled up by its corner until it came off. */
  onRolledOff: (hand: PanEvent, way: Spot) => void;
}) {
  const { card } = props;
  const side = () => props.atRest * 0.32;
  const corner = (at: 1 | -1) => (
    <View
      pan={card.pull}
      onTouchStart={() => {
        card.corner.set(at);
        card.nip.spring(0.10, HAND);
        props.onLift(true);
      }}
      onTouchEnd={() => {
        card.nip.spring(0, HAND);
        props.onLift(false);
      }}
      onPanEnd={(e) => {
        const far = -(e.translation.x * at * 0.55 + e.translation.y * 0.835) / props.wide;
        if (!e.cancelled && far > PULLS[PULLS.length - 1] + 0.42) return props.onRolledOff(e, { x: e.translation.x, y: 0 });
        card.nip.spring(0, HAND);
        letGo(card.pull.x, e.value?.x ?? 0, 0, e.velocity.x, HAND);
        letGo(card.pull.y, e.value?.y ?? 0, 0, e.velocity.y, HAND);
      }}
      style={{
        position: "absolute",
        bottom: -12,
        ...(at > 0 ? { right: -12 } : { left: -12 }),
        width: side(),
        height: side(),
        cursor: "grab",
      }}
    />
  );
  return (
    <View style={{ pointerEvents: "box-none", ...LAYER }}>
      <View
        {...POINTER}
        testID="top"
        pan={card.drag}
        onTouchStart={(e) => {
          // Held below its middle it swings one way, above it the other.
          card.grip.set((0.5 - e.locationY / (props.wide * 1.4)) * 0.07);
          props.onHold(true);
        }}
        onTouchEnd={() => props.onHold(false)}
        onPress={(e) => e.clickCount > 0 && props.onPress()}
        onPanEnd={(e) => {
          const far = Math.hypot(e.translation.x, e.translation.y);
          const speed = Math.hypot(e.velocity.x, e.velocity.y);
          if (!e.cancelled && (far > props.atRest * 0.45 || (speed > 480 && far > 24))) {
            const way = { x: e.translation.x + e.velocity.x * 0.2, y: e.translation.y + e.velocity.y * 0.2 };
            const long = Math.max(1, Math.hypot(way.x, way.y));
            return props.onThrow(e, { x: way.x / long, y: way.y / long });
          }
          props.onHold(false);
          letGo(card.drag.x, e.value?.x ?? 0, 0, e.velocity.x, HAND);
          letGo(card.drag.y, e.value?.y ?? 0, 0, e.velocity.y, HAND);
        }}
        style={{ ...LAYER, cursor: "grab" }}
      />
      {corner(1)}
      {corner(-1)}
    </View>
  );
}

/** A quiet button on the mat. */
function MatButton(props: { label: string; disabled?: boolean; onPress: () => void }) {
  return (
    <Button
      disabled={props.disabled}
      onPress={props.onPress}
      hitSlop={platform.desktop ? 0 : 2}
      style={{
        height: 36,
        paddingHorizontal: 16,
        borderRadius: 7,
        borderCurve: "continuous",
        borderWidth: 1,
        borderColor: "#454952",
        backgroundColor: "#2c2f36",
        backgroundImage: "linear-gradient(180deg, #32353c 0%, #2c2f36 100%)",
        boxShadow: "0 1px 0 rgba(0,0,0,0.35)",
        alignItems: "center",
        justifyContent: "center",
        transitionProperty: "background-color, border-color, box-shadow, opacity, transform",
        transitionDuration: 150,
        transitionTimingFunction: "ease-out",
      }}
      hoverStyle={
        props.disabled
          ? undefined
          : { borderColor: "#4f535d", backgroundColor: "#32353c", backgroundImage: "linear-gradient(180deg, #383b43 0%, #32353c 100%)" }
      }
      activeStyle={
        props.disabled
          ? undefined
          : {
              borderColor: "#3f434b",
              backgroundColor: "#292c32",
              backgroundImage: "linear-gradient(180deg, #292c32 0%, #292c32 100%)",
              boxShadow: "none",
              scale: reduceMotion() ? 1 : 0.97,
            }
      }
      disabledStyle={{ opacity: 0.5 }}
      focusVisibleStyle={{ ...RING, outlineOffset: 2 }}
    >
      <Text style={{ fontSize: 14, fontWeight: "500", color: "#eeeff1" }}>{props.label}</Text>
    </Button>
  );
}

/** Over a card in the hand: a drag turns it, the pointer tips it a little. */
function InHand(props: {
  card: CardMotion;
  wide: number;
  onTurn: () => void;
  /** Let go: where it turns on to. Without it, it turns back. */
  onTurned?: (e: PanEvent) => void;
  onPress: () => void;
}) {
  const { card } = props;
  const tip = (value: AnimatedValue, at: number, most: number) =>
    value.timing(clamp(at - 0.5, -0.5, 0.5) * most, { duration: 90, easing: Easing.linear });
  return (
    <View
      {...POINTER}
      pan={card.turn}
      onPanStart={() => {
        props.onTurn();
        card.hover.x.timing(0, { duration: 160 });
        card.hover.y.timing(0, { duration: 160 });
      }}
      onPanEnd={(e) => {
        letGo(card.turn.y, e.value?.y ?? 0, 0, e.velocity.y, { stiffness: 90, damping: 19 });
        if (props.onTurned) props.onTurned(e);
        else letGo(card.turn.x, e.value?.x ?? 0, 0, e.velocity.x, { stiffness: 90, damping: 19 });
      }}
      onMouseMove={(e) => {
        tip(card.hover.x, e.position.x / props.wide, 0.44);
        tip(card.hover.y, e.position.y / (props.wide * 1.4), 0.36);
      }}
      onMouseLeave={() => {
        card.hover.x.spring(0, { stiffness: 60, damping: 16 });
        card.hover.y.spring(0, { stiffness: 60, damping: 16 });
      }}
      onPress={props.onPress}
      style={{ ...LAYER, cursor: "grab" }}
    />
  );
}

/** Which player each of its cards shows, the last one the signed card, and that card's number. */
interface PackOf {
  order: number[];
  serial: string;
}

const PACKS: PackOf[] = [
  { order: [1, 0, 2, 3, 4], serial: "07/25" },
  { order: [0, 2, 1, 3, 4], serial: "18/25" },
  { order: [2, 0, 1, 3, 4], serial: "11/25" },
];

// ---- The opening ------------------------------------------------------------

/** A pack to tear open, its cards to take off one by one, and the last to turn and to put in its case. */
function PackOpening(props: { players: Player[]; packs: PackOf[] }) {
  const stage = signal<Size>({ width: 1240, height: 820 });
  const step = signal<Step>("sealed");
  const pack = signal(0);
  /** How many cards have been taken off the stack. */
  const taken = signal(0);
  const cased = signal(false);
  /** The card picked up from the mat again, or -1, and whether its back shows. */
  const picked = signal(-1);
  const backs = signal<boolean[]>(Array(COUNT).fill(false));
  const orders = signal<number[]>([14, 13, 12, 11, 10]);
  /** The front of the pack lies over the cards until they are out, and the strip over all until it falls. */
  const frontOver = signal(true);
  const stripOver = signal(true);
  /** What has left the stage is not drawn. */
  const packGone = signal(false);
  const stripGone = signal(false);
  /** The steps done once already, and whether the top card is held. */
  const learned = signal({ sealed: false, cards: false, last: false });
  const held = signal(false);
  /** How many cards are drawn full size, from the top one: only that one in a sealed pack. Each one's pictures are large. */
  const made = signal(0);
  /** How many have at least their edges, and how many are there at all: the pack comes first, alone. */
  const edged = signal(0);
  const laid = signal(0);
  let skipping = false;
  const learn = (what: "sealed" | "cards" | "last") => {
    if (!skipping) learned.update((all) => ({ ...all, [what]: true }));
  };
  /** Changes with each pack, so what still runs for the last one stops. */
  let run = 0;
  cleanup(() => ++run);

  // ---- Sizes and places, from the middle of the stage ----

  const w = () => stage().width;
  const h = () => stage().height;
  /** Higher than wide: the cards taken lie below the stack and not beside it. */
  const narrow = () => h() > w() * 1.1 || (w() < 700 && w() < h() * 1.6);
  /** A phone on its side: the words under the pack need their room. */
  const low = () => h() < 480;
  /** How wide the last card can be between the piles, once the camera is close: in a wide window all of them stay whole. */
  const widest = () => (w() / 2 - RIM) / (NEAREST + PILE.x);
  const cardWide = () =>
    Math.round(narrow() ? Math.min(w() * 0.66, h() * 0.33) : Math.min(w() * 0.35, h() * (low() ? 0.375 : 0.42), widest() / 1.12));
  const cardTall = () => cardWide() * 1.4;
  const packWide = () => Math.round(cardWide() / 0.86);
  const packTall = () => packWide() * LONG;
  const sealedAt = (): Spot => ({ x: 0, y: -h() * (narrow() ? 0.01 : low() ? 0.028 : 0.004) });
  const stackAt = (): Spot => (narrow() ? { x: 0, y: -h() * 0.195 } : { x: 0, y: -4 });
  /** Below the stage, wholly: the empty pack is pulled off that way. */
  const gone = (): Spot => ({ x: -packWide() * 0.18, y: h() / 2 + packTall() * 0.56 + 30 });
  /** Where each card lies in the stack: squared by hand, not by a machine, and turned as it was in the pack. */
  const jitter = (i: number) => ({ x: [2, -3, 4, -2, 0][i], y: [0, 3, -2, 4, 2][i], spin: PACK_SPIN + [0.1, 1.6, -1.1, 1.9, 0.6][i] });
  const levels = () => {
    const board = cardWide() * BOARD;
    const thick = cardWide() * 0.036;
    return [0, 1, 2, 3, 4].map((i) => (i === HIT ? 0 : thick + (HIT - 1 - i) * board));
  };
  /** Which way each card was thrown. */
  let ways: Spot[] = [];
  /** Where a card comes to rest when it is thrown that way: clear of the stack, on the others. */
  const landing = (n: number, way = ways[n] ?? { x: 1, y: 0.1 }): Spot & { spin: number } => {
    const loose = [{ x: 6, y: -10, spin: 7 }, { x: -14, y: 14, spin: -5 }, { x: 12, y: 2, spin: 3 }, { x: -4, y: -6, spin: -9 }][n];
    const side = way.x < 0 ? -1 : 1;
    // Below the stack, and so far down that the edge cuts the photograph and never the words at its foot.
    if (narrow()) return { x: clamp(way.x, -1, 1) * w() * 0.17 + loose.x, y: h() / 2 - cardWide() * 0.37 + loose.y * 0.6, spin: loose.spin + side * 4 };
    // Whole in the window when the camera is close, too, and above the buttons.
    const near = Math.max(closest(), 1);
    const room = (w() / 2 - RIM) / near / cardWide();
    // With little room it lies straighter, so that the stack does not cover its name.
    const tight = room < 1.1 + PILE.x;
    const far = (room - (tight ? 0.565 : PILE.x)) * cardWide();
    const high = (h() / 2 - RIM) / near - PILE.y * cardWide();
    // With little room at the sides the hint under the last card would reach it, too.
    const foot = tight ? Math.min(h() / 2 - BUTTONS, (cardTall() * near) / 2 + 22) : h() / 2 - BUTTONS;
    const deep = foot / near - PILE.y * cardWide();
    return {
      x: side * Math.min(cardWide() * 1.1 + loose.x * side, far - 7 + loose.x * 0.5),
      y: clamp(clamp(way.y, -0.8, 0.8) * h() * 0.14 + loose.y * 1.5, -high, deep),
      spin: (loose.spin + 2) * side * (tight ? 0.5 : 1),
    };
  };

  // ---- The camera ----

  /** How close it is, and how far it has come from the middle of the mat to the stack. */
  const zoom = createAnimatedValue(1);
  const aim = createAnimatedValue(0);
  const closest = () => (narrow() ? 1.24 : Math.min(1.24, (h() * (low() ? 0.77 : 0.82)) / cardTall(), widest() / cardWide()));
  const caseClose = () => {
    if (narrow()) return Math.min(closest(), (w() * 0.94) / (cardWide() * 1.27));
    // On a small phone's side the buttons stand beside the case.
    const beside = low() ? Math.max(1, (w() / 2 - 252) / (cardWide() * 0.62)) : 9;
    return Math.min(closest(), (h() * 0.93) / (cardWide() * 1.72), beside);
  };
  const seen = (value: AnimatedNode, axis: "x" | "y") => value.sub(aim.mul(stackAt()[axis])).mul(zoom);
  /** Everything but the mat, when a new pack is laid down. */
  const slide = createAnimatedValue(0);
  /** The rest of the desk steps back while the last card is in the hand. */
  const dim = createAnimatedValue(0);
  const fade = createAnimatedValue(1);

  const cards = Array.from({ length: COUNT }, createCard);
  const foil = createPack(packWide);
  /** The cards in it go with the pack when it is pushed. */
  const pushed = pushOf(foil);
  /** Carries the whole stack out of the pack; the cards keep their picture on the way. */
  const haul = { x: createAnimatedValue(0), y: createAnimatedValue(0) };
  const inPack = (): Spot => {
    const down = -0.036 * packWide();
    return {
      x: sealedAt().x - Math.sin(rad(PACK_SPIN)) * down - stackAt().x,
      y: sealedAt().y + Math.cos(rad(PACK_SPIN)) * down - stackAt().y,
    };
  };

  /** Puts everything where it belongs before the pack is opened. */
  const lay = () => {
    const level = levels();
    for (const [i, card] of cards.entries()) {
      const off = jitter(i);
      card.x.set(stackAt().x + off.x);
      card.y.set(stackAt().y + off.y);
      card.spin.set(off.spin);
      card.lift.set(level[i]);
      card.rests.set(i === HIT ? 0 : level[i] - 0.5);
      for (const value of [
        card.drag.x,
        card.drag.y,
        card.grip,
        card.pull.x,
        card.pull.y,
        card.nip,
        card.turn.x,
        card.turn.y,
        card.hover.x,
        card.hover.y,
        card.tip.x,
        card.tip.y,
        card.flip,
        card.cased,
      ])
        value.set(0);
    }
    foil.at.x.set(sealedAt().x);
    foil.at.y.set(sealedAt().y);
    foil.at.spin.set(PACK_SPIN);
    haul.x.set(inPack().x);
    haul.y.set(inPack().y);
    foil.reset();
  };

  /** After a change of size: the same step, laid out again. */
  const settle = () => {
    const now = untracked(step);
    if (now === "sealed" || now === "busy") lay();
    if (opening) {
      // What is on its way was sent to places in the old size: it is there at once instead.
      run++;
      return opened();
    }
    if (now === "sealed" || now === "busy") return;
    if (!untracked(stripGone)) restStrip();
    const off = untracked(taken);
    for (const [i, card] of cards.entries()) {
      const up = i === untracked(picked);
      const at = i < off && !up ? landing(i) : { x: stackAt().x + (up ? 0 : jitter(i).x), y: stackAt().y + (up ? 0 : jitter(i).y) };
      card.x.set(at.x);
      card.y.set(at.y);
    }
    foil.at.x.set(gone().x);
    foil.at.y.set(gone().y);
    if (off > 2) zoom.set(untracked(cased) ? caseClose() : closest());
  };

  // ---- Opening ----

  /**
   * The top card, and of the others the edges that show in the torn mouth: made while nothing moves yet, or at the
   * latest under the first touch. Nothing large is made while the finger tears.
   */
  const makeFirst = () => {
    if (made() === 0) made.set(1);
    edged.set(COUNT);
    laid.set(COUNT);
  };
  /** Before the guide's fingertip comes in, one card at a time, so that no frame waits for them all. */
  const makeFirstSoon = async () => {
    const mine = run;
    await wait(60);
    while (mine === run && edged() < COUNT) {
      const n = edged() + 1;
      if (made() === 0) made.set(1);
      edged.set(n);
      laid.set(Math.max(laid(), n));
      await wait(48);
    }
  };
  /** The others once the strip is off, one at a time, before they are pushed out of the pack. */
  const makeRest = async () => {
    const mine = run;
    while (mine === run && made() < COUNT) {
      made.set(made() + 1);
      await wait(48);
    }
  };

  /** The strip where it lies in the end. */
  const restStrip = () => {
    const land = stripRest();
    foil.strip.x.set(land.x);
    foil.strip.y.set(land.y);
    foil.strip.turn.set(land.turn);
    foil.strip.up.set(0);
    foil.strip.flat.set(1);
  };
  /** While the pack comes open by itself. */
  let opening = false;
  /** The pack is open and off the desk, the cards lie there: all at once. */
  const opened = () => {
    opening = false;
    made.set(COUNT);
    foil.drag.set(packWide() * 1.2);
    foil.flap.set(0);
    restStrip();
    foil.at.x.set(gone().x);
    foil.at.y.set(gone().y);
    foil.at.spin.set(-7);
    foil.full.set(0.6);
    haul.x.set(0);
    haul.y.set(0);
    stripOver.set(false);
    frontOver.set(false);
    packGone.set(true);
    step.set("cards");
  };

  /** Tears what is left, drops the strip and brings the cards out. */
  const open = async (hand?: { at: number; speed: number }) => {
    if (step() !== "sealed") return;
    const mine = run;
    learn("sealed");
    step.set("busy");
    makeFirst();
    foil.hideGuide();
    foil.press.timing(0, { duration: 200 });
    foil.nudge.x.spring(0, HAND);
    foil.nudge.y.spring(0, HAND);
    if (reduceMotion()) {
      await fade.timing(0, { duration: 140 });
      if (mine !== run) return;
      opened();
      await fade.timing(1, { duration: 200 });
      return;
    }
    opening = true;
    await foil.finish(hand);
    if (mine !== run) return;
    makeRest();

    // The strip comes away in the hand, and is let fall.
    const land = stripRest();
    const fall = 620;
    foil.strip.up.keyframes(
      [{ offset: 0, value: 0, easing: "easeOut" }, { offset: 0.34, value: 0.15, easing: "easeIn" }, { offset: 0.78, value: 0 }, 0],
      { duration: fall },
    );
    foil.strip.x.timing(land.x, { duration: fall, easing: Easing.out(Easing.quad) });
    foil.strip.y.timing(land.y, { duration: fall, easing: Easing.inOut(Easing.quad) });
    foil.strip.turn.timing(land.turn, { duration: fall + 60, easing: Easing.out(Easing.quad) });
    foil.strip.flat.timing(1, { duration: 200, delay: 420 });
    foil.flap.timing(0, { duration: 180 });
    await wait(420);
    if (mine !== run) return;

    // Thumbs push the stack up, twice; the pack gives a little under them.
    const up = { x: Math.sin(rad(PACK_SPIN)), y: -Math.cos(rad(PACK_SPIN)) };
    const from = inPack();
    const push = (share: number, duration: number) => {
      haul.y.timing(from.y + up.y * cardTall() * share, { duration, easing: SLOW });
      return haul.x.timing(from.x + up.x * cardTall() * share, { duration, easing: SLOW });
    };
    foil.at.y.timing(sealedAt().y + 9, { duration: 260, easing: SLOW });
    foil.full.timing(0.82, { duration: 500 });
    await push(0.17, 300);
    await wait(70);
    if (mine !== run) return;
    stripOver.set(false);
    push(0.46, 420);
    await wait(110);
    if (mine !== run) return;
    // The empty pack is pulled off below, out of the stage.
    foil.at.y.timing(gone().y, { duration: 760, easing: Easing.inOut(Easing.quad) });
    foil.full.timing(0.6, { duration: 500 });
    await wait(370);
    if (mine !== run) return;
    frontOver.set(false);
    foil.at.x.timing(gone().x, { duration: 390, easing: SLOW });
    foil.at.spin.timing(-7, { duration: 390, easing: SLOW });
    haul.x.timing(0, { duration: 520, easing: SLOW });
    await haul.y.timing(0, { duration: 560, easing: Easing.inOut(Easing.cubic) });
    if (mine !== run) return;
    opening = false;
    packGone.set(true);
    step.set("cards");
  };

  /**
   * Where the strip lies in the end, from where it comes off, in pack widths: close beside the pack and whole in view,
   * as level as the room there lets it, and upright along the edge of a narrow screen. Or, `out`, over that edge: it
   * goes with the first card.
   */
  const stripRest = (out = false) => {
    const wide = packWide();
    const edge = 12;
    const beside = wide * 0.55;
    const room = (w() / 2 - edge - beside) / wide;
    // It is 0.18 as high as it is long: leaning by this much it is just as wide as the room.
    const lean = narrow() ? 90 : clamp(10.2 + (Math.acos(Math.min(1, room / 1.016)) * 180) / Math.PI, 14, 90);
    const half = {
      x: (Math.cos(rad(lean)) / 2 + Math.sin(rad(lean)) * 0.09) * wide,
      y: (Math.sin(rad(lean)) / 2 + Math.cos(rad(lean)) * 0.09) * wide,
    };
    const at = {
      x: out ? w() / 2 + half.x + 50 : Math.min(beside + half.x, w() / 2 - edge - half.x),
      y: Math.max(sealedAt().y - packTall() * (narrow() ? 0 : 0.3), half.y + edge - h() / 2),
    };
    const v = { x: (at.x - sealedAt().x) / wide, y: (at.y - sealedAt().y) / wide };
    const c = Math.cos(rad(PACK_SPIN));
    const s = Math.sin(rad(PACK_SPIN));
    // Torn off it leans the other way already, by 20 degrees.
    return { x: v.x * c + v.y * s - 1.06, y: v.y * c - v.x * s + 0.845, turn: rad(lean + 20) };
  };

  // ---- The cards ----

  const raise = (i: number, on: boolean) => {
    const level = levels()[i];
    held.set(on);
    cards[i].lift.spring(level + (on ? cardWide() * 0.05 : 0), HAND);
  };

  /** Pushes the torn strip off the desk. */
  const dropStrip = async () => {
    const mine = run;
    if (!reduceMotion()) {
      const { x, y } = stripRest(true);
      foil.strip.x.timing(x, { duration: 520, easing: Easing.in(Easing.quad) });
      await foil.strip.y.timing(y, { duration: 520, easing: Easing.in(Easing.quad) });
    } else await wait(120);
    if (mine === run) stripGone.set(true);
  };

  /** Takes the top card off, the way it is thrown: by the hand, which held it or its corner, or by itself. */
  const take = async (hand?: PanEvent, way: Spot = narrow() ? { x: 0.2, y: 1 } : { x: 1, y: 0.1 }, by: "drag" | "pull" = "drag") => {
    const n = taken();
    if (step() !== "cards" || n >= HIT) return;
    const mine = run;
    const card = cards[n];
    ways[n] = way;
    const to = landing(n);
    learn("cards");
    held.set(false);
    taken.set(n + 1);
    orders.update((all) => all.map((z, i) => (i === n ? 40 + n : z)));
    if (n + 1 === HIT) step.set("last");
    if (n === 0) dropStrip();
    const at = { x: hand?.value?.x ?? 0, y: hand?.value?.y ?? 0 };
    if (by === "pull") {
      letGo(card.pull.x, at.x, 0, 0, HAND);
      letGo(card.pull.y, at.y, 0, 0, HAND);
    }
    card.nip.spring(0, HAND);
    if (reduceMotion()) {
      await fade.timing(0, { duration: 120 });
      if (mine !== run) return;
      for (const value of [card.drag.x, card.drag.y]) value.set(0);
      card.x.set(to.x);
      card.y.set(to.y);
      card.spin.set(to.spin);
      card.lift.set(n * cardWide() * BOARD);
      card.rests.set(Math.max(0, n * cardWide() * BOARD - 0.5));
      if (n === 2) {
        zoom.set(closest());
        aim.set(1);
      }
      fade.timing(1, { duration: 180 });
    } else {
      // The throw's speed goes into the glide; a hand's push does the rest.
      const speed = { x: clamp(hand?.velocity.x ?? 0, -3200, 3200), y: clamp(hand?.velocity.y ?? 0, -3200, 3200) };
      const home = { x: stackAt().x + jitter(n).x, y: stackAt().y + jitter(n).y, spin: jitter(n).spin };
      comeToRest(card.x, home.x, to.x, speed.x, GLIDE, 0.12);
      comeToRest(card.y, home.y, to.y, speed.y, GLIDE, 0.12);
      if (by === "drag") {
        comeToRest(card.drag.x, at.x, 0, 0, GLIDE, 0.12);
        comeToRest(card.drag.y, at.y, 0, 0, GLIDE, 0.12);
      }
      comeToRest(card.spin, home.spin, to.spin, clamp((hand?.velocity.x ?? 0) * 0.05, -120, 120), { stiffness: 60, damping: 16 }, 0.02);
      const board = cardWide() * BOARD;
      card.rests.timing(Math.max(0, n * board - 0.5), { duration: 260 });
      Animated.sequence([
        Animated.timing(card.lift, { toValue: levels()[n] + cardWide() * 0.07, duration: 130, easing: Easing.out(Easing.quad) }),
        Animated.timing(card.lift, { toValue: n * board, duration: 330, easing: Easing.in(Easing.quad) }),
      ]).start();
      if (n === 2) {
        // One left over the last: the camera comes in, slowly.
        zoom.timing(closest(), { duration: 3200, easing: SLOW });
        aim.timing(1, { duration: 3000, easing: SLOW });
      }
    }
    if (n + 1 === HIT) lookAtHit();
    await wait(520);
    if (mine === run) orders.update((all) => all.map((z, i) => (i === n ? 4 + n : z)));
  };

  /** The last card is picked up by its edge, and the light runs over it. */
  const lookAtHit = async () => {
    const card = cards[HIT];
    const mine = run;
    dim.timing(0.5, { duration: reduceMotion() ? 1 : 900, delay: 560, easing: SLOW });
    if (reduceMotion()) {
      card.lift.set(cardWide() * 0.07);
      return;
    }
    await wait(300);
    if (mine !== run) return;
    card.spin.timing(0, { duration: 900, easing: SLOW });
    card.lift.timing(cardWide() * 0.09, { duration: 900, easing: SLOW });
    card.tip.x.keyframes([0, { offset: 0.34, value: 0.2, easing: "easeInOut" }, { offset: 0.7, value: -0.13, easing: "easeInOut" }, 0], {
      duration: 2600,
      easing: "easeInOut",
    });
    card.tip.y.keyframes([0, { offset: 0.3, value: -0.17, easing: "easeInOut" }, { offset: 0.66, value: 0.21, easing: "easeInOut" }, 0], {
      duration: 2600,
      easing: "easeInOut",
    });
  };

  /** Half a turn takes this much of a drag. */
  const halfTurn = () => cardWide() * closest() * 0.85;
  let turned = 0;
  const turnHit = (to: number, hand?: PanEvent) => {
    turned = to;
    const card = cards[HIT];
    if (reduceMotion()) return card.turn.x.timing(to * halfTurn(), { duration: 1 });
    const spring = { stiffness: 70, damping: 16.5 };
    if (hand) return letGo(card.turn.x, hand.value?.x ?? 0, to * halfTurn(), hand.velocity.x, spring);
    return card.turn.x.spring(to * halfTurn(), { ...spring, velocity: 0 });
  };
  const still = (i: number) => {
    const card = cards[i];
    card.tip.x.timing(0, { duration: 220 });
    card.tip.y.timing(0, { duration: 220 });
  };

  /** Lowers the case over the card, or lifts it off. */
  const toggleCase = async () => {
    const on = !cased();
    const card = cards[HIT];
    learn("last");
    cased.set(on);
    still(HIT);
    card.turn.y.spring(0, HAND);
    if (reduceMotion()) {
      await fade.timing(0, { duration: 120 });
      card.cased.set(on ? 1 : 0);
      zoom.set(on ? caseClose() : closest());
      fade.timing(1, { duration: 180 });
      return;
    }
    if (on) turnHit(Math.round(turned));
    zoom.timing(on ? caseClose() : closest(), { duration: 760, easing: SLOW });
    card.lift.timing(cardWide() * (on ? 0.03 : 0.09), { duration: 700, easing: SLOW });
    card.cased.timing(on ? 1 : 0, { duration: on ? 820 : 620, easing: on ? Easing.out(Easing.cubic) : Easing.in(Easing.cubic) });
  };

  /** Picks a card up from the mat, or puts it back where it was. */
  const pick = async (i: number) => {
    const card = cards[i];
    const board = cardWide() * BOARD;
    const lying = picked();
    if (lying >= 0) {
      const old = cards[lying];
      const to = landing(lying);
      picked.set(-1);
      still(lying);
      old.turn.x.spring(0, HAND);
      old.turn.y.spring(0, HAND);
      const time = reduceMotion() ? 1 : 460;
      old.x.timing(to.x, { duration: time, easing: SLOW });
      old.y.timing(to.y, { duration: time, easing: SLOW });
      old.spin.timing(to.spin, { duration: time, easing: SLOW });
      old.lift.timing(lying * board, { duration: time, easing: SLOW });
      old.rests.timing(Math.max(0, lying * board - 0.5), { duration: time });
      const mine = run;
      setTimeout(() => {
        if (mine === run && picked() !== lying) orders.update((all) => all.map((z, n) => (n === lying ? 4 + lying : z)));
      }, time);
      if (lying === i) return;
    }
    picked.set(i);
    orders.update((all) => all.map((z, n) => (n === i ? 60 : z)));
    const time = reduceMotion() ? 1 : 460;
    card.x.timing(stackAt().x, { duration: time, easing: SLOW });
    card.y.timing(stackAt().y, { duration: time, easing: SLOW });
    card.spin.timing(0, { duration: time, easing: SLOW });
    card.lift.timing(cardWide() * 0.16, { duration: time, easing: SLOW });
    card.rests.timing(cardWide() * 0.12, { duration: time });
  };

  /** Turns over the card in the hand. */
  const turnOver = async () => {
    const i = picked();
    if (i < 0) {
      still(HIT);
      turnHit(Math.round(turned) + 1);
      return;
    }
    const card = cards[i];
    const time = reduceMotion() ? 1 : 190;
    await card.flip.timing(Math.PI / 2, { duration: time, easing: Easing.in(Easing.quad) });
    backs.update((all) => all.map((on, n) => (n === i ? !on : on)));
    // Seen edge on while its other side is printed.
    await wait(40);
    card.flip.set(-Math.PI / 2);
    card.flip.timing(0, { duration: time * 1.6, easing: Easing.out(Easing.quad) });
  };

  // ---- Going on ----

  /** Sweeps the desk and lays down a new pack. */
  const another = async () => {
    const mine = ++run;
    step.set("busy");
    const calm = reduceMotion();
    // The old one fades where it lies; nothing large crosses the screen.
    await fade.timing(0, { duration: 240 });
    if (mine !== run) return;
    pack.set((pack() + 1) % props.packs.length);
    taken.set(0);
    made.set(0);
    edged.set(0);
    cased.set(false);
    picked.set(-1);
    ways = [];
    turned = 0;
    backs.set(Array(COUNT).fill(false));
    orders.set([14, 13, 12, 11, 10]);
    frontOver.set(true);
    stripOver.set(true);
    packGone.set(false);
    stripGone.set(false);
    lay();
    dim.set(0);
    zoom.timing(1, { duration: calm ? 1 : 420, easing: SLOW });
    await aim.timing(0, { duration: calm ? 1 : 420, easing: SLOW });
    if (mine !== run) return;
    if (!calm) {
      slide.set(-26);
      slide.timing(0, { duration: 420, easing: STOP });
    }
    await fade.timing(1, { duration: calm ? 200 : 320 });
    if (mine !== run) return;
    step.set("sealed");
    makeFirstSoon();
  };

  /** Enter or Space: whatever comes next. */
  const next = () => {
    if (step() === "sealed") return open();
    if (step() === "cards") return take();
    if (step() !== "last") return;
    if (picked() >= 0) return pick(picked());
    return cased() ? another() : toggleCase();
  };

  /** Straight to the last card. */
  const skip = async () => {
    const mine = run;
    skipping = true;
    if (step() === "sealed") await open();
    while (mine === run && step() === "cards") {
      take();
      await wait(reduceMotion() ? 330 : 240);
    }
    skipping = false;
  };

  const label = () => {
    if (step() === "sealed") return "Tear the pack open";
    if (step() === "cards")
      return `Take the card of ${playerOf(taken()).first} ${playerOf(taken()).last}, ${HIT - taken()} left before the last`;
    if (picked() >= 0) return `Put the card of ${playerOf(picked()).first} ${playerOf(picked()).last} back`;
    if (step() === "last") return cased() ? "Open another pack" : "Put the last card in its case";
    return "Opening";
  };

  /** The button for the keyboard: it lies around what it acts on, so that its ring does. It takes the focus of a button that goes away. */
  let main: ViewRef | undefined;
  const around = () => {
    if (step() === "sealed")
      return {
        ...centered({ width: packWide(), height: packTall() }),
        borderRadius: 6,
        transform: [...camera(origin.add(sealedAt().x), origin.add(sealedAt().y)), { rotate: `${PACK_SPIN}deg` }],
      };
    // The last card is held up, nearer to the eye.
    const near = step() === "last" ? 1.04 : 1;
    const box = cased() ? { width: cardWide() * 1.24, height: cardWide() * 1.68 } : { width: cardWide() * near, height: cardTall() * near };
    return {
      ...centered(box),
      borderRadius: 10,
      transform: camera(origin.add(stackAt().x), origin.add(stackAt().y + (step() === "last" ? cardWide() * 0.02 : 0))),
    };
  };

  // Each hint is there until its step has been done once, by hand or by key,
  // and steps aside while a card is held over it.
  const HINTS = { sealed: "Tear across the top", cards: "Drag the top card away", last: "Drag to tilt it. Tap to put it in a case." };
  const hint = signal<keyof typeof HINTS | "">("");
  const hintShown = createAnimatedValue(0);
  effect(() => {
    const now = step();
    const wanted = now !== "busy" && !learned()[now] && !held() && picked() < 0 && !(now === "last" && cased());
    if (wanted) {
      hint.set(now);
      hintShown.timing(1, { duration: 240 });
      return;
    }
    hintShown.timing(0, { duration: 140 }).then(({ finished }) => finished && hint.set(""));
  });
  /** Under the pack or the stack; over the last card in a narrow window, where the others lie below it. */
  const hintTop = () => {
    const middle = h() / 2;
    if (hint() === "sealed") return Math.min(middle + sealedAt().y + packTall() / 2 + 27, h() - 26);
    if (hint() !== "last") return middle + stackAt().y + cardTall() / 2 + 20;
    const half = (cardTall() * closest()) / 2;
    return narrow() ? middle - half - 44 : Math.min(middle + half + 36, h() - 26);
  };

  /** Its middle: that of the stage, or on a small phone's side as far left of it as the buttons beside it need. */
  const hintMiddle = () => (hint() === "last" && low() && !narrow() ? Math.min(w() / 2, w() - 385) : w() / 2);

  const playerOf = (i: number) => props.players[props.packs[pack()].order[i]];

  // ---- What each card shows ----

  const near = (i: number) => i >= HIT - 1;
  /** Which of these two follow the camera themselves. The fourth card, once it lies, is scaled with the mat: it need not be drawn for each step of the camera. */
  const follows = (i: number) => i === HIT || (near(i) && taken() <= i);
  /** Drawn this large; the last two grow with the camera, the others are scaled with the mat. */
  const drawn = (i: number) => (near(i) ? Math.round(cardWide() * closest()) : cardWide());
  /** What a card is drawn in: room for its shadow, and for the last one's pictures and its case, but no more than is seen: empty pixels take time as well. */
  const boxOf = (i: number): Size => {
    const wide = drawn(i);
    if (i !== HIT) return { width: Math.round(wide * 1.7), height: Math.round(wide * 1.85) };
    return {
      width: Math.round(Math.max(wide * 1.46, Math.min(wide * 2.1, w() + 72))),
      height: Math.round(Math.max(wide * 2.47, h() + 2 * stackAt().y + 40)),
    };
  };
  const lookOf = (i: number): CardLook => {
    const card = cards[i];
    // How large the camera shows it, and where from the middle of the stage.
    const scale = follows(i) ? zoom : near(i) ? closest() : 1;
    const at = (axis: "x" | "y") => (follows(i) ? seen(card[axis], axis) : near(i) ? card[axis].sub(stackAt()[axis]).mul(closest()) : card[axis]).add(card.drag[axis]);
    const pulled = card.pull.x.mul(card.corner).mul(-0.55).add(card.pull.y.mul(-0.835)).div(typeof scale === "number" ? scale * cardWide() : scale.mul(cardWide()));
    const half = i === HIT ? halfTurn() : cardWide() * 1.3;
    return {
      x: at("x"),
      y: at("y"),
      spin: card.spin.add(card.drag.x.mul(card.grip)).mul(Math.PI / 180),
      lift: card.lift,
      rests: card.rests,
      pitch: card.turn.y
        .interpolate({ inputRange: [-half, 0, half], outputRange: [-0.85, 0, 0.85] })
        .add(card.hover.y)
        .add(card.tip.x),
      yaw: (i === HIT
        ? card.turn.x.mul(Math.PI / half)
        : card.turn.x.interpolate({ inputRange: [-half, 0, half], outputRange: [-0.9, 0, 0.9] })
      )
        .add(card.hover.x)
        .add(card.tip.y)
        .add(card.flip),
      bend: pulled.interpolate({ inputRange: PULLS, outputRange: BENDS }).add(card.nip),
      corner: card.corner,
      cased: card.cased,
      size: typeof scale === "number" ? scale * cardWide() : scale.mul(cardWide()),
    };
  };

  const camera = (x: AnimatedNode, y: AnimatedNode) => [{ translateX: seen(x, "x") }, { translateY: seen(y, "y") }, { scale: zoom }];
  const centered = (box: Size) => inMiddle(stage(), box);
  /** Room round the mat, for the camera to move in. */
  const spare = () => (narrow() ? Math.round(h() * 0.13) : 12);
  const origin = createAnimatedValue(0);

  let ready = false;
  const layout = (size: Size) => {
    if (ready && size.width === stage().width && size.height === stage().height) return;
    stage.set(size);
    settle();
    if (!ready) {
      foil.showGuide(600);
      makeFirstSoon();
    }
    ready = true;
  };

  return (
    <View style={{ flex: 1, backgroundColor: "#0e1016", overflow: "hidden" }} onLayout={({ bounds }) => layout(bounds.size)}>
      <Shader
        source={MAT}
        uniforms={{ stage: [w(), h()], lamp: LAMP }}
        style={{ pointerEvents: "none", ...centered({ width: w() + 24, height: h() + spare() * 2 }), transform: camera(origin, origin) }}
      />
      <View style={{ pointerEvents: "box-none", ...LAYER, opacity: fade, transform: [{ translateY: slide }] }}>
        <Pack
          foil={foil}
          wide={packWide()}
          stage={stage()}
          home={sealedAt()}
          camera={camera}
          frontOver={frontOver()}
          stripOver={stripOver()}
          packGone={packGone()}
          stripGone={stripGone()}
          cardsLaid={laid() > 0}
        />

        <View
          style={{
            pointerEvents: "none",
            position: "absolute",
            left: -40,
            right: -40,
            top: -40,
            bottom: -40,
            zIndex: 9,
            backgroundColor: "#0b0c10",
            opacity: dim,
          }}
        />
        {/* The next step for the keyboard; the pointer has the things themselves. */}
        <View
          ref={(r) => (main = r)}
          role="button"
          accessibilityLabel={label()}
          onPress={(e) => e.clickCount === 0 && next()}
          focusVisibleStyle={RING}
          style={{ zIndex: 9, ...around() }}
        />
        {/* And the cards that lie on the mat, each with its ring over the others. */}
        <Each of={cards}>
          {(card, index) => {
            const i = untracked(index);
            const c = untracked(card);
            return (
              <If when={step() === "last" && i !== HIT && picked() !== i}>
                <View
                  role="button"
                  accessibilityLabel={`Pick up the card of ${playerOf(i).first} ${playerOf(i).last}`}
                  onPress={() => (pick(i), main?.focus())}
                  focusVisibleStyle={RING}
                  style={{
                    pointerEvents: "none",
                    zIndex: 9,
                    ...centered({ width: cardWide(), height: cardTall() }),
                    borderRadius: 10,
                    transform: [...camera(c.x, c.y), { rotate: c.spin }],
                  }}
                />
              </If>
            );
          }}
        </Each>
        <Each of={cards}>
          {(card, index) => {
            const i = untracked(index);
            const c = untracked(card);
            return (
              <View
                style={{
                  pointerEvents: "box-none",
                  zIndex: orders()[i],
                  ...centered(boxOf(i)),
                  transform: [
                    { translateX: (near(i) ? seen(c.x, "x").add(c.drag.x) : seen(c.x.add(c.drag.x), "x")).add(haul.x).add(pushed.x) },
                    { translateY: (near(i) ? seen(c.y, "y").add(c.drag.y) : seen(c.y.add(c.drag.y), "y")).add(haul.y).add(pushed.y) },
                    { scale: follows(i) ? 1 : near(i) ? zoom.div(closest()) : zoom },
                  ],
                }}
              >
                <If when={laid() > i}>
                  <Card
                    player={playerOf(i)}
                    serial={props.packs[pack()].serial}
                    back={backs()[i]}
                    box={boxOf(i)}
                    part={made() > i ? "all" : edged() > i ? "edge" : "speck"}
                    wide={drawn(i)}
                    packed={cardWide()}
                    stage={stage()}
                    seed={i * 7 + 3}
                    look={lookOf(i)}
                    // The first while the pack is sealed, the others once the stack lies still.
                    again={i === 0 || step() === "last" ? 500 : 2100}
                  />
                </If>
                <View
                  style={{
                    pointerEvents: "box-none",
                    position: "absolute",
                    left: boxOf(i).width / 2 - drawn(i) / 2,
                    top: boxOf(i).height / 2 - drawn(i) * 0.7,
                    width: drawn(i),
                    height: drawn(i) * 1.4,
                    transform: [{ rotate: c.spin }, { scale: follows(i) ? zoom.div(closest()) : 1 }],
                  }}
                >
                  {/* On top of the stack: dragged off, or a corner lifted. */}
                  {step() === "cards" && taken() === i && (
                    <StackTop
                      card={c}
                      wide={drawn(i)}
                      atRest={cardWide()}
                      onHold={(on) => (on || taken() === i) && raise(i, on)}
                      onLift={(on) => held.set(on)}
                      onPress={() => take()}
                      onThrow={(hand, to) => take(hand, to)}
                      onRolledOff={(hand, way) => take(hand, way, "pull")}
                    />
                  )}
                  {/* In the hand: the last card, or one picked up again. */}
                  {step() === "last" && (i === HIT || picked() === i) && (
                    <InHand
                      card={c}
                      wide={drawn(i)}
                      onTurn={() => still(i)}
                      onTurned={
                        i === HIT
                          ? (e) => turnHit(Math.round(((e.value?.x ?? 0) + e.velocity.x * 0.16) / halfTurn()), e)
                          : undefined
                      }
                      onPress={() => (i === HIT ? toggleCase() : pick(i))}
                    />
                  )}
                  {step() === "last" && i !== HIT && picked() !== i && (
                    <View {...POINTER} onPress={() => (pick(i), main?.focus())} style={{ ...LAYER, cursor: "pointer" }} />
                  )}
                </View>
              </View>
            );
          }}
        </Each>

        {step() === "sealed" && <TearHandle foil={foil} wide={packWide()} stage={stage()} onTouch={makeFirst} onOpen={open} />}
      </View>

      <Text
        style={{
          pointerEvents: "none",
          position: "absolute",
          left: 20,
          right: w() + 20 - 2 * hintMiddle(),
          top: hintTop(),
          fontSize: 15,
          lineHeight: 20,
          color: "#d6d9e0",
          textAlign: "center",
          opacity: hintShown,
        }}
      >
        {hint() && HINTS[hint() as keyof typeof HINTS]}
      </Text>
      <View style={{ pointerEvents: "box-none", position: "absolute", right: 16, bottom: 14, flexDirection: "row", gap: 8 }}>
        {step() === "last" && <MatButton label="Turn over" onPress={turnOver} />}
        {step() === "last" ? (
          <MatButton label="Open another" onPress={() => (another(), main?.focus())} />
        ) : (
          <MatButton label="Skip" disabled={step() === "busy"} onPress={() => (skip(), main?.focus())} />
        )}
      </View>
    </View>
  );
}

function App() {
  setColorScheme("dark");
  return <PackOpening players={PLAYERS} packs={PACKS} />;
}

mount(() => <App />);
