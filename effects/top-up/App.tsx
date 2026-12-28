// Inspired by Add money flow with a fintech card reveal by Ritu: https://kitesmotion.com/?prompt=add-money-flow-with-a-fintech-card-reveal-341525
//
// An amount becomes a card. Type it, choose where the money comes from, swipe: the screen blurs away, colors well up
// from the button, shoot through, and the card springs out with the new amount on it. Then it tilts after the finger.
//
// Everything works, on made-up money: nothing leaves the page.
//
// What to take: `createDigits` with GLYPHS for an amount whose digits blur and make room, SWIPE for the button,
// LEATHER with CARD for the card.
import { type AnimatedValue, announce, Canvas, cleanup, createAnimatedValue, Easing, effect, Image, type JSX, keymap, mount, reduceMotion, Shader, ShaderEffect, signal, Text, View, windowSize } from "nsh";
import type { ViewRef } from "nsh";

type Cx = any;
const INK = "#f4f3f0";
const ACCENT = "#b4b4ff";
const MONO = "ui-monospace";
const FONT = "-apple-system, 'SF Pro Display', system-ui, sans-serif";
const clamp = (v: number, low: number, high: number) => Math.min(Math.max(v, low), high);

// ---------------------------------------------------------------- the money, in cents

const SOURCES = [
  { name: "Everyday", digits: "3307", has: 124_000 },
  { name: "Savings", digits: "1164", has: 530_000 },
  { name: "Travel", digits: "9910", has: 8_640 },
  { name: "Shared", digits: "4821", has: 47_800 },
];
const BALANCE = 8_640;
const MOST = 200_000;
const grouped = (whole: string) => whole.replace(/\B(?=(\d{3})+$)/g, ",");
const money = (cents: number) => `$${grouped(String(Math.floor(cents / 100)))}.${String(cents % 100).padStart(2, "0")}`;
const cents = (typed: string) => Math.round(Number(typed || "0") * 100);
/** What is typed, with its commas: "1250.5" is "$1,250.5". */
const typeset = (typed: string) => { const [whole, part] = typed.split("."); return `$${grouped(whole)}${part === undefined ? "" : `.${part}`}`; };

// ---------------------------------------------------------------- digits that make room

const MARKS = "0123456789$.,";
const SIZE = 62; // their font
const CELL = { width: 66, height: 86, across: 5 };
const SLOTS = 14;
/** How wide each mark is, in points; measured when they are drawn. */
const widths = signal<number[]>(MARKS.split("").map((m) => (m === "." || m === "," ? 17 : 38)));

/** The marks once, for a shader to set them from. */
function Marks(props: { unit: number }) {
  return (
    <Canvas
      style={{ position: "absolute", left: 0, top: 0, width: CELL.width * CELL.across * props.unit, height: CELL.height * 3 * props.unit }}
      draw={(cx: Cx) => {
        cx.scale(props.unit, props.unit);
        cx.font = `700 ${SIZE}px ${FONT}`;
        cx.fillStyle = "#ffffff";
        cx.textAlign = "center";
        cx.textBaseline = "alphabetic";
        MARKS.split("").forEach((m, i) => cx.fillText(m, ((i % CELL.across) + 0.5) * CELL.width, Math.floor(i / CELL.across) * CELL.height + 65));
        const found = MARKS.split("").map((m) => cx.measureText(m).width as number);
        setTimeout(() => { if (found.some((w, i) => Math.abs(w - widths()[i]) > 0.1)) widths.set(found); }, 0);
      }}
    />
  );
}

const slots = Array.from({ length: SLOTS }, (_, i) => i);
const GLYPHS = /* wgsl */ `
struct Uniforms {
  unit: f32, zoom: f32, lit: f32, calm: f32, middle: vec2f, count: f32, last: f32, tight: f32,
  wide: array<vec4f, 4>,
  ${slots.map((i) => `is${i}: vec2f, in${i}: f32`).join(", ")},
}
fn width(m: i32) -> f32 { return uniforms.wide[m / 4][m % 4] + uniforms.tight; }

fn read(m: i32, at: vec2f) -> f32 {
  let cell = vec2f(${CELL.width}.0, ${CELL.height}.0);
  let inside = clamp(at + cell * 0.5, vec2f(0.7), cell - 0.7);
  let first = vec2f(f32(m % ${CELL.across}), f32(m / ${CELL.across})) * cell;
  return sample_content((first + inside) * uniforms.unit / nsh.size).a;
}

/** One mark at q from its middle: blurred by so many points. */
fn mark(m: i32, q: vec2f, blur: f32, turn: f32) -> f32 {
  if (abs(q.x) > 33.0 || abs(q.y) > 43.0) { return 0.0; }
  if (blur < 0.3) { return read(m, q); }
  var sum = 0.0; var all = 0.0;
  for (var i = 0; i < 20; i++) {
    let r = sqrt((f32(i) + 0.5) / 20.0); let a = f32(i) * 2.39996 + turn;
    let w = exp(-1.6 * r * r);
    sum += read(m, q + vec2f(cos(a), sin(a)) * r * blur) * w; all += w;
  }
  return sum / all;
}

/** Comes from below as t goes to 1, and leaves upwards as it goes on to 2. */
fn moving(is: vec2f, t: f32, p: vec2f, turn: f32) -> f32 {
  if (t <= 0.001 || t >= 1.999) { return 0.0; }
  let off = (1.0 - t) * (1.0 - uniforms.calm);
  return mark(i32(is.x + 0.5), p - vec2f(is.y, off * 17.0), abs(off) * 15.0, turn) * (1.0 - smoothstep(0.15, 1.0, abs(1.0 - t)));
}

fn shade(uv: vec2f) -> vec4f {
  let at = uv * nsh.size / uniforms.unit;
  let p = (at - uniforms.middle) / uniforms.zoom;
  if (abs(p.y) > 62.0) { return vec4f(0.0); }
  let px = uv * nsh.size * nsh.scale;
  let turn = 6.2832 * fract(52.9829189 * fract(dot(px, vec2f(0.06711056, 0.00583715))));
  var a = 0.0;
  if (uniforms.count < 0.0) {
    ${slots.map((i) => `a = max(a, moving(uniforms.is${i}, uniforms.in${i}, p, turn));`).join("\n    ")}
  } else {
    // An amount that runs up: its marks are found here, frame by frame.
    let n = i32(round(uniforms.count * 100.0)); let whole = n / 100;
    var marks: array<i32, 11>; var k = 0; var all = 0.0;
    marks[0] = n % 10; marks[1] = (n / 10) % 10; marks[2] = 11; k = 3;
    var rest = whole; var put = 0;
    for (var i = 0; i < 6; i++) {
      if (put > 0 && put % 3 == 0) { marks[k] = 12; k++; }
      marks[k] = rest % 10; k++; put++; rest = rest / 10;
      if (rest == 0) { break; }
    }
    marks[k] = 10; k++;
    for (var i = 0; i < k; i++) { all += width(marks[i]); }
    var x = all * 0.5;
    for (var i = 0; i < k; i++) {
      let w = width(marks[i]);
      if (abs(p.x - x + w * 0.5) < 33.0) { a = max(a, mark(marks[i], p - vec2f(x - w * 0.5, 0.0), 0.0, turn)); }
      x -= w;
    }
  }
  return vec4f(0.957, 0.953, 0.941, a * uniforms.lit);
}`;

/** The digits of an amount as native values: a new one comes in below, one that goes leaves above, the others move over. */
function createDigits(first: string) {
  const pool = slots.map(() => ({ mark: createAnimatedValue(0), x: createAnimatedValue(0), t: createAnimatedValue(0), key: "", is: -1, until: 0 }));
  const zoom = createAnimatedValue(1.1);
  let shown = first;
  const tight = -1.4;
  function show(text: string, still = false) {
    shown = text;
    const wide = text.split("").map((m) => widths()[MARKS.indexOf(m)] + tight);
    const all = wide.reduce((a, b) => a + b, 0);
    const keys = text.split("").map((m, i) => (m === "," ? `,${text.split(".")[0].length - i}` : `${i - text.slice(0, i).split(",").length + 1}`));
    let x = -all / 2;
    const now = Date.now();
    const calm = still || reduceMotion();
    for (const slot of pool) {
      const i = slot.key ? keys.indexOf(slot.key) : -1;
      if (!slot.key || (i >= 0 && MARKS.indexOf(text[i]) === slot.is)) continue;
      const replaced = i >= 0;
      slot.key = ""; slot.until = now + 260;
      if (still) slot.t.set(0);
      else slot.t.timing(replaced ? 2 : 0, { duration: 210, easing: "easeOut" });
    }
    text.split("").forEach((m, i) => {
      const to = x + wide[i] / 2;
      x += wide[i];
      const slot = pool.find((s) => s.key === keys[i]);
      if (slot) return calm ? slot.x.set(to) : void slot.x.spring(to, { stiffness: 420, damping: 34 });
      const free = pool.find((s) => !s.key && s.until <= now) ?? pool.find((s) => !s.key)!;
      free.key = keys[i]; free.is = MARKS.indexOf(m);
      free.mark.set(free.is); free.x.set(to);
      if (still) free.t.set(1);
      else { free.t.set(0); free.t.timing(1, { duration: 260, easing: "easeOut" }); }
    });
    const fit = Math.min(1.1, 318 / all);
    if (calm) zoom.set(fit); else zoom.spring(fit, { stiffness: 300, damping: 30 });
  }
  show(first, true);
  // Their widths are known only when they have been drawn.
  effect(() => { widths(); show(shown, true); });
  const uniforms = Object.fromEntries(pool.flatMap((s, i) => [[`is${i}`, [s.mark, s.x]], [`in${i}`, s.t]]));
  return { show, uniforms, zoom, tight };
}

const wides = () => [0, 1, 2, 3].map((r) => [0, 1, 2, 3].map((c) => widths()[r * 4 + c] ?? 0));

// ---------------------------------------------------------------- what the screen passes through

/** The form goes out of focus and dark, from the top down. */
const AWAY = /* wgsl */ `
struct Uniforms { calm: f32 }
fn shade(uv: vec2f) -> vec4f {
  // With less motion it only goes dark, all of it at once.
  if (uniforms.calm > 0.5) { let c = sample_content(uv); return vec4f(c.rgb, c.a * (1.0 - nsh.progress)); }
  let t = smoothstep(0.0, 1.0, nsh.progress * 1.55 - uv.y * 0.55);
  if (t < 0.004) { return sample_content(uv); }
  let px = uv * nsh.size * nsh.scale;
  let turn = 6.2832 * fract(52.9829189 * fract(dot(px, vec2f(0.06711056, 0.00583715))));
  var sum = vec4f(0.0); var all = 0.0;
  for (var i = 0; i < 10; i++) {
    let r = sqrt((f32(i) + 0.5) / 10.0); let a = f32(i) * 2.39996 + turn;
    let c = sample_content(uv + vec2f(cos(a), sin(a)) * r * 15.0 * t * nsh.size.x / 390.0 / nsh.size);
    let w = exp(-1.5 * r * r);
    sum += vec4f(c.rgb * c.a, c.a) * w; all += w;
  }
  return vec4f(sum.rgb / max(sum.a, 0.0001), sum.a / all * (1.0 - 0.80 * t));
}`;

/** The screen's ground, nearly black, with a grain too fine to see: without it a gradient this dark has steps. */
const GROUND = /* wgsl */ `
fn shade(uv: vec2f) -> vec4f {
  let way = vec2f(0.1736, 0.9848);
  let t = dot((uv - 0.5) * nsh.size, way) / dot(nsh.size, way) + 0.5;
  let c = mix(mix(vec3f(18.0, 18.0, 42.0), vec3f(7.0, 7.0, 13.0), clamp(t / 0.42, 0.0, 1.0)), vec3f(11.0, 11.0, 15.0), clamp((t - 0.42) / 0.58, 0.0, 1.0));
  let p = uv * nsh.size * nsh.scale;
  let n = fract(52.9829189 * fract(vec3f(dot(p, vec2f(0.06711056, 0.00583715)), dot(p + 47.0, vec2f(0.06711056, 0.00583715)), dot(p.yx + 11.0, vec2f(0.06711056, 0.00583715))))) - 0.5;
  return vec4f((c + n * 1.4) / 255.0, 1.0);
}`;

/** The colors: they well up from the button, breathe, shoot through the screen, and stay as a dark drift. */
const GLOW = /* wgsl */ `
struct Uniforms { button: vec2f, half: vec2f, rise: f32, shoot: f32, gone: f32, drift: f32, clock: f32, aside: f32 }
const COLD = vec3f(0.25, 0.23, 0.66);
const PALE = vec3f(0.98, 0.89, 0.79);
const WARM = vec3f(0.94, 0.47, 0.41);

fn disc(p: vec2f, at: vec2f, size: vec2f, soft: f32) -> f32 { let d = length((p - at) / size); return 1.0 - smoothstep(1.0 - soft, 1.0 + soft * 1.15, d); }

/** The three, their middle at y; premultiplied by nothing yet. */
fn colors(p: vec2f, y: f32, up: f32, long: f32) -> vec4f {
  let t = uniforms.clock;
  var c = vec4f(PALE, 0.0);
  let k = 0.35 + 0.65 * up;
  let a = disc(p, vec2f(10.0 + 14.0 * sin(t * 1.3), y + 26.0 + 10.0 * sin(t * 1.9)), vec2f(158.0, 160.0 * long) * k, 0.66);
  c = vec4f(COLD, a);
  let b = disc(p, vec2f(386.0 + 12.0 * sin(t * 1.1 + 2.0), y + 16.0 + 12.0 * sin(t * 1.7 + 1.0)), vec2f(162.0, 166.0 * long) * k, 0.66);
  c = vec4f(mix(c.rgb, WARM, b / max(b + a * (1.0 - b), 0.0001)), b + a * (1.0 - b));
  let m = disc(p, vec2f(196.0 + 14.0 * sin(t * 1.5 + 4.0), y + 14.0 + 9.0 * sin(t * 2.1 + 3.0)), vec2f(116.0, 112.0 * long) * k, 0.82);
  let all = m + c.a * (1.0 - m);
  c = vec4f(mix(c.rgb, PALE, m / max(all, 0.0001)), all);
  return c;
}

fn shade(uv: vec2f) -> vec4f {
  // In a screen of 390 by 844, whatever its shape: they are soft enough for that.
  let tall = 844.0; let p = uv * vec2f(390.0, tall);
  let s = uniforms.shoot;
  var c = vec4f(0.0);
  if (uniforms.rise > 0.0 && uniforms.gone < 1.0) {
    let y = mix(tall * 0.915, tall * 0.02, s);
    let long = 1.0 + 1.1 * s * (1.0 - s) * 4.0 * 0.5;
    c = colors(p, y, uniforms.rise, long);
    // What follows behind as it shoots.
    if (s > 0.0 && s < 1.0) {
      let d = colors(p, y + tall * 0.30 * (1.0 - s), 1.0, 1.0);
      let a = d.a * smoothstep(0.0, 0.2, s) * (1.0 - smoothstep(0.35, 0.8, s));
      let all = c.a + a * (1.0 - c.a);
      c = vec4f(mix(d.rgb, c.rgb, c.a / max(all, 0.0001)), all);
    }
    c.a *= min(uniforms.rise * 1.6, 1.0) * (1.0 - uniforms.gone);
    // The button shows through as frosted glass.
    let q = abs(uv * nsh.size - uniforms.button) - vec2f(uniforms.half.x - uniforms.half.y, 0.0);
    let d = length(max(q, vec2f(0.0))) - uniforms.half.y;
    let frost = (1.0 - smoothstep(-5.0, 5.0, d)) * (1.0 - smoothstep(0.0, 0.25, s)) * (0.60 + 0.12 * sin(uniforms.clock * 2.6));
    let f = frost * min(uniforms.rise * 4.0, 1.0); let all = f + c.a * (1.0 - f);
    c = vec4f((c.rgb * c.a * (1.0 - f) + vec3f(0.97, 0.97, 0.96) * f) / max(all, 0.0001), all);
  }
  if (uniforms.drift > 0.0) {
    let t = uniforms.clock * 0.42; let o = uniforms.aside;
    let e = vec2f(195.0, tall * 0.5);
    let w = vec2f(120.0 + 45.0 * o, 150.0 + 40.0 * o);
    let g1 = (p - e - vec2f(-60.0 + 10.0 * sin(t), -110.0 + 14.0 * cos(t)) * vec2f(1.0 + o, 1.0)) / w;
    let g2 = (p - e - vec2f(110.0 + 12.0 * cos(t), -40.0 + 22.0 * sin(t)) * vec2f(1.0 + 0.5 * o, 1.0)) / w;
    let g3 = (p - e - vec2f(-44.0 - 12.0 * sin(t), 76.0 - 14.0 * cos(t)) * vec2f(1.0 + 2.2 * o, 1.0)) / w;
    let f = vec3f(0.26 * exp(-1.6 * dot(g1, g1)), 0.50 * exp(-1.6 * dot(g2, g2)), 0.44 * exp(-1.6 * dot(g3, g3))) * uniforms.drift * (1.0 - 0.62 * o);
    let light = PALE * f.x + COLD * f.y + WARM * f.z;
    c = vec4f(c.rgb * c.a + light * (1.0 - c.a), 1.0 - (1.0 - c.a) * (1.0 - max(max(light.r, light.g), light.b)));
    c = vec4f(c.rgb / max(c.a, 0.0001), c.a);
  }
  let n = fract(52.9829189 * fract(dot(uv * nsh.size * nsh.scale, vec2f(0.06711056, 0.00583715)))) - 0.5;
  if (c.a <= 0.0) { return vec4f(0.0); }
  // Dark light this wide has steps in eight bits: the grain hides them, in what is stored, the color times its alpha.
  let a = clamp(c.a + n / 255.0, 0.004, 1.0);
  return vec4f(clamp(c.rgb * c.a + 1.4 * n / 255.0, vec3f(0.0), vec3f(a)) / a, a);
}`;

// ---------------------------------------------------------------- the card

const CARD_W = 300;
const CARD_H = 476;
const HEAD = 84; // the strips that hold its metal: the chip's and the mark's
const FOOT = 72;

/** Two feathers, one over the other. */
function feathers(cx: Cx, x: number, y: number, s: number) {
  for (const [dx, dy, k] of [[0, 0, 1], [0.34, 0.44, 0.68]]) {
    cx.beginPath();
    cx.moveTo(x + dx * s, y + (dy + 0.62 * k) * s);
    cx.quadraticCurveTo(x + (dx + 0.10 * k) * s, y + dy * s, x + (dx + 1.05 * k) * s, y + (dy - 0.02) * s);
    cx.quadraticCurveTo(x + (dx + 0.86 * k) * s, y + (dy + 0.62 * k) * s, x + dx * s, y + (dy + 0.62 * k) * s);
    cx.fill();
  }
}

/** What is printed in metal, white where it is. */
function drawInk(cx: Cx, unit: number, top: number) {
  cx.scale(unit, unit);
  cx.translate(0, -top);
  cx.fillStyle = cx.strokeStyle = "#ffffff";
  feathers(cx, 26, 423, 25);
  cx.textBaseline = "alphabetic";
  cx.font = `600 32px ${FONT}`;
  cx.fillText("ostrel", 62, 447);
  cx.font = `600 12.5px ${FONT}`;
  cx.textAlign = "right";
  // Set wide, letter by letter.
  let x = 277;
  for (const letter of "ETALS") { cx.fillText(letter, x, 46.5); x -= cx.measureText(letter).width + 2.8; }
  cx.lineCap = "round";
  cx.lineWidth = 2;
  for (const r of [5, 10, 15]) { cx.beginPath(); cx.arc(76, 42, r, -0.72, 0.72); cx.stroke(); }
}

/** Drawn once: the leather's relief and its dark creases, then where there is metal and how that lies. */
const LEATHER = /* wgsl */ `
struct Uniforms { unit: f32, top: f32, what: f32 }
fn hash2(p: vec2f) -> vec2f {
  var q = fract(vec3f(p.xyx) * vec3f(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33);
  return fract((q.xx + q.yz) * q.zy);
}
fn noise(p: vec2f) -> f32 {
  let i = floor(p); let f = fract(p); let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(hash2(i).x, hash2(i + vec2f(1.0, 0.0)).x, u.x), mix(hash2(i + vec2f(0.0, 1.0)).x, hash2(i + 1.0).x, u.x), u.y);
}
/** How far from the nearest crease between two pebbles, 0 in it. */
fn pebble(p: vec2f) -> vec2f {
  let i = floor(p); let f = p - i; var a = 9.0; var b = 9.0; var id = 0.0;
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let o = vec2f(f32(x), f32(y)); let h = hash2(i + o); let d = length(o + 0.14 + 0.72 * h - f);
    if (d < a) { b = a; a = d; id = h.x; } else if (d < b) { b = d; }
  } }
  return vec2f(b - a, id);
}
fn hide(p: vec2f) -> f32 {
  // Round pebbles close to each other, a millimeter and a bit across, in a hide that is itself not quite flat.
  let w = p + (vec2f(noise(p * 0.05), noise(p * 0.05 + 31.0)) - 0.5) * 7.0 + (vec2f(noise(p * 0.30), noise(p * 0.30 + 17.0)) - 0.5) * 1.5;
  let one = pebble(w / 6.6);
  let dome = 1.0 - exp(-3.4 * one.x * (0.55 + one.x));
  return dome * (1.10 + 0.25 * one.y) + 0.35 * noise(p * 0.09) + 0.05 * noise(p * 1.3);
}
fn dome(p: vec2f) -> f32 { return hide(p) * 0.72; }
fn ink(p: vec2f) -> f32 { return sample_content((p - vec2f(0.0, uniforms.top)) * uniforms.unit / nsh.size).a; }

const CHIP = vec2f(45.0, 42.0);
fn box(p: vec2f, half: vec2f, r: f32) -> f32 { let q = abs(p) - half + r; return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - r; }
/** Below 0 on the chip; y: how far to its nearest cut. */
fn chip(at: vec2f) -> vec2f {
  let p = at - CHIP; let d = box(p, vec2f(21.0, 16.5), 5.0);
  let core = box(p, vec2f(7.0, 9.5), 3.4);
  var cut = abs(core);
  if (core > 0.0) {
    cut = min(cut, abs(abs(p.y) - 5.6));
    if (abs(p.x) < 7.0) { cut = min(abs(core), abs(p.x)); }
    if (abs(p.x) >= 7.0 && abs(p.y) > 9.5) { cut = min(cut, 9.0); }
  }
  return vec2f(d, cut);
}
fn metal(p: vec2f) -> f32 { let c = chip(p); return 1.1 * smoothstep(0.4, -1.5, c.x) - 0.62 * (1.0 - smoothstep(0.25, 0.95, c.y)); }

fn shade(uv: vec2f) -> vec4f {
  if (uniforms.what < 0.0) { return vec4f(0.0); }
  let p = uv * nsh.size / uniforms.unit + vec2f(0.0, uniforms.top);
  let e = 0.34;
  if (uniforms.what < 0.5) {
    let on = ink(p);
    let h = hide(p);
    var n = vec2f(h - hide(p + vec2f(e, 0.0)), h - hide(p + vec2f(0.0, e))) / e;
    // Metal is pressed into the leather, which rolls in around it.
    let d = chip(p).x;
    let near = 1.0 - smoothstep(0.0, 5.0, d);
    n = n * mix(1.0, 0.35, near) + select(vec2f(0.0), normalize(p - CHIP) * -0.8 * near, d > 0.0);
    n = mix(n, vec2f(on - ink(p + vec2f(0.5, 0.0)), on - ink(p + vec2f(0.0, 0.5))) * -1.6, smoothstep(0.0, 0.5, on) * 0.8);
    return vec4f(clamp(n * 0.30 + 0.5, vec2f(0.0), vec2f(1.0)), clamp(dome(p) , 0.0, 1.0), 1.0);
  }
  let c = chip(p); let m = metal(p);
  let brushed = noise(vec2f(p.x * 0.6, p.y * 7.0)) - 0.5;
  var n = vec2f(m - metal(p + vec2f(e, 0.0)), m - metal(p + vec2f(0.0, e))) / e;
  let on = max(1.0 - smoothstep(-0.25, 0.25, c.x), 0.0);
  return vec4f(clamp(n * 0.4 + 0.5 + vec2f(0.0, brushed * 0.10), vec2f(0.0), vec2f(1.0)), on * (0.5 + 0.5 * smoothstep(0.2, 0.9, c.y)), max(max(on, ink(p)), 0.004));
}`;

/** The card in space: a flat ray, the kept relief, a wide light above, a small one that follows the finger, a narrow one that crosses once. */
const CARD = /* wgsl */ `
struct Uniforms { unit: f32, middle: vec2f, scale: f32, tilt: vec2f, turn: f32, size: f32, blur: f32, seen: f32, light: vec2f, near: f32, sweep: f32, metal: vec4f }
const HALF = vec2f(${CARD_W / 2}.0, ${CARD_H / 2}.0);
const ROUND = 17.0;
fn away(p: vec2f) -> f32 { let q = abs(p) - HALF + ROUND; return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - ROUND; }
fn kept(p: vec2f, at: vec2f) -> vec4f { return sample_content((p + at) * uniforms.unit * uniforms.scale / nsh.size); }
fn hash(p: vec2f) -> f32 { return fract(52.9829189 * fract(dot(p, vec2f(0.06711056, 0.00583715)))); }

/** What is kept at a point; out of focus, the mean of what lies around it. Only this is looked up more than once, the light is not. */
fn seen(p: vec2f, high: f32, at: vec2f, grain: f32) -> vec4f {
  if (uniforms.blur < 0.25) { return kept(p, at); }
  var sum = vec4f(0.0);
  for (var i = 0; i < 12; i++) {
    let r = sqrt((f32(i) + 0.5) / 12.0) * uniforms.blur; let a = f32(i) * 2.39996 + grain * 6.2832;
    let c = kept(clamp(p + vec2f(cos(a), sin(a)) * r, vec2f(0.5), vec2f(${CARD_W}.0, high) - 0.5), at);
    sum += vec4f(c.rgb * c.a, c.a);
  }
  return vec4f(sum.rgb / max(sum.a, 0.0001), sum.a / 12.0);
}

fn sky(r: vec3f) -> f32 {
  // A studio: a wide soft window above, a strip at the left, dark below.
  let up = -r.y / max(abs(r.z), 0.2); let side = r.x / max(abs(r.z), 0.2);
  return 0.10 + 0.95 * smoothstep(0.02, 0.9, up + side * -0.25) + 0.55 * smoothstep(0.35, 0.0, abs(side + 0.55)) ;
}

fn card(at: vec2f, x: vec3f, y: vec3f, z: vec3f, pixel: f32, grain: f32) -> vec4f {
  let eye = vec3f(0.0, 0.0, 1150.0);
  let ray = normalize(vec3f(at, 0.0) - eye);
  let t = -dot(eye, z) / dot(ray, z);
  let hit = eye + ray * t;
  let p = vec2f(dot(hit, x), dot(hit, y)) / uniforms.size;
  let d = away(p);
  let soft = max(0.6 * pixel, uniforms.blur * 0.9);
  let body = 1.0 - smoothstep(-soft, soft, d);
  // Its thickness shows on the side that is turned to the eye.
  let deep = eye + ray * (-(dot(eye, z) + 2.6 * uniforms.size) / dot(ray, z));
  let back = away(vec2f(dot(deep, x), dot(deep, y)) / uniforms.size);
  let edge = 1.0 - smoothstep(-soft, soft, back);
  if (max(body, edge) <= 0.0) { return vec4f(0.0); }
  let rim = mix(0.04, 0.42, smoothstep(-0.2, 1.0, dot(normalize(p + 0.001), vec2f(-0.35, -0.94))));
  if (body <= 0.0) { return vec4f(vec3f(rim) * vec3f(0.92, 0.96, 1.06), edge); }

  let q = clamp(p, -HALF + 0.5, HALF - 0.5) + HALF;
  let k = seen(q, ${CARD_H}.0, vec2f(0.0), grain);
  var n2 = (k.rg - 0.5) / 0.30;
  // The top rolls over into the edge.
  let roll = smoothstep(-2.2, 0.0, d);
  let e = 0.5; let out = vec2f(away(p + vec2f(e, 0.0)) - away(p - vec2f(e, 0.0)), away(p + vec2f(0.0, e)) - away(p - vec2f(0.0, e)));
  n2 = n2 * (1.0 - roll) + out * roll * 1.3;
  let local = normalize(vec3f(n2 * 0.34, 1.0));
  let n = normalize(x * local.x + y * local.y + z * local.z);
  let v = -ray;
  let up = normalize(vec3f(-0.50, -0.72, 0.48));
  let crease = mix(0.50, 1.0, smoothstep(0.08, 0.62, k.b));
  // Black hide has hardly any color of its own. A broad soft window at the top left lies on all of it: that is its form,
  // and the pebbles show where that light grazes.
  let place = dot(q / vec2f(${CARD_W}.0, ${CARD_H}.0), vec2f(0.42, 0.72));
  let form = 1.0 - smoothstep(-0.10, 1.02, place - z.x * 0.55 - z.y * 0.75);
  let face = dot(n, up);
  let sheen = 0.052 * form * form + 0.030 * form * smoothstep(0.30, 0.95, face) + 0.060 * form * pow(max(dot(n, normalize(up + v)), 0.0), 16.0);
  var c = (vec3f(0.90, 0.95, 1.06) * sheen * (0.72 + 0.62 * (face - 0.48) / 0.52) + vec3f(0.0030, 0.0030, 0.0036)) * crease;
  // The small light hangs over the card, wide and soft.
  let l = vec3f(uniforms.light - p, 150.0);
  let ln = normalize(l);
  let lw = normalize(x * ln.x + y * ln.y + z * ln.z);
  let fall = 1.0 / (1.0 + dot(uniforms.light - p, uniforms.light - p) / 15000.0);
  c += vec3f(1.0, 0.985, 0.96) * uniforms.near * fall * fall * crease * 0.030 * pow(max(dot(n, lw), 0.0), 3.0);
  // The narrow one: the grain breaks its edges.
  let across = dot(p, vec2f(0.906, 0.423)) + dot(n2, vec2f(0.906, 0.423)) * 5.0;
  let band = (across - uniforms.sweep) / 12.0;
  let strip = exp(-band * band) * crease;
  c += vec3f(0.94, 0.97, 1.0) * strip * 0.12;

  // Metal: the chip and what is printed.
  if (q.y < ${HEAD}.0 || q.y > ${CARD_H - FOOT}.0) {
    let low = q.y > ${HEAD}.0;
    let m = seen(vec2f(q.x, select(q.y, q.y - ${CARD_H - FOOT}.0, low)), select(${HEAD}.0, ${FOOT}.0, low), select(uniforms.metal.xy, uniforms.metal.zw, low), grain);
    let on = smoothstep(0.02, 0.98, m.a);
    if (on > 0.0) {
      if (m.b < 0.1) {
        // Printed: light grey, flat, a little brighter where the light is.
        c = mix(c, vec3f(0.50, 0.505, 0.52) * (0.80 + 0.35 * form + 0.4 * strip), clamp(m.a * 1.04 - 0.02, 0.0, 1.0));
      } else {
      let ml = normalize(vec3f((m.rg - 0.5) / 0.4 * 0.55, 1.0));
      let mn = normalize(x * ml.x + y * ml.y + z * ml.z);
      let r = reflect(ray, mn);
      let mirrored = sky(r + vec3f((p / 520.0), 0.0) + vec3f(0.0, -0.10, 0.0)) + 0.20 * uniforms.near * fall + 0.8 * strip;
      let tone = vec3f(0.52, 0.54, 0.58) * (smoothstep(0.35, 1.0, m.b) * 0.85 + 0.15);
      c = mix(c, tone * (0.14 + 0.85 * mirrored), on);
      }
    }
  }
  c = mix(c, vec3f(rim * rim), smoothstep(-1.1, -0.1, d) * 0.8 * (1.0 - min(uniforms.blur / 4.0, 1.0)));
  let shown = pow(clamp(c, vec3f(0.0), vec3f(1.0)), vec3f(1.0 / 2.2));
  let all = body + edge * (1.0 - body);
  return vec4f(mix(vec3f(rim), shown, body / all), all);
}

fn shade(uv: vec2f) -> vec4f {
  if (uniforms.seen <= 0.0) { return vec4f(0.0); }
  let at = (uv * nsh.size / uniforms.unit - uniforms.middle) / uniforms.scale;
  let reach = (HALF + 40.0) * max(uniforms.size, 1.0) + vec2f(20.0 + 120.0 * abs(uniforms.turn));
  if (abs(at.x) > reach.x || abs(at.y) > reach.y + 24.0) { return vec4f(0.0); }
  let cz = cos(uniforms.turn); let sz = sin(uniforms.turn);
  let cx = cos(uniforms.tilt.x); let sx = sin(uniforms.tilt.x); let cy = cos(uniforms.tilt.y); let sy = sin(uniforms.tilt.y);
  // Its axes: turned in its plane, then tipped over the horizontal one and the upright one.
  let z = vec3f(sy * cx, sx, cy * cx);
  let x0 = normalize(vec3f(z.z, 0.0, -z.x)); let y0 = cross(z, x0);
  let x = x0 * cz + y0 * sz; let y = y0 * cz - x0 * sz;
  let pixel = 1.0 / (nsh.scale * uniforms.unit * uniforms.scale * uniforms.size);
  let grain = hash(uv * nsh.size * nsh.scale);
  let c = card(at, x, y, z, pixel, grain);
  let q = vec2f(dot(at, vec2f(cz, sz)), dot(at, vec2f(-sz, cz))) / uniforms.size - vec2f(uniforms.tilt.y * -40.0, 20.0);
  let shadow = 0.62 * (1.0 - smoothstep(-26.0, 34.0, away(q)));
  let all = c.a + shadow * (1.0 - c.a);
  return vec4f(c.rgb * c.a / max(all, 0.0001) + (grain - 0.5) / 255.0, clamp(all * uniforms.seen + (grain - 0.5) / 255.0, 0.0, 1.0));
}`;

/** One kept picture of the card. */
function Kept(props: { unit: number; top: number; height: number; at: number[]; what: number }) {
  const inked = signal(false);
  const timer = setTimeout(() => inked.set(true), 60);
  cleanup(() => clearTimeout(timer));
  const box = () => ({ position: "absolute" as const, left: 0, width: CARD_W * props.unit, height: props.height * props.unit });
  return (
    <ShaderEffect source={LEATHER} uniforms={{ unit: props.unit, top: props.top, what: inked() ? props.what : -1 }} style={{ ...box(), left: props.at[0] * props.unit, top: props.at[1] * props.unit }}>
      <Canvas draw={(cx: Cx) => drawInk(cx, props.unit, props.top)} style={{ ...box(), top: 0 }} />
    </ShaderEffect>
  );
}

// ---------------------------------------------------------------- the button

const TRACK = { width: 336, height: 56, knob: 48 };
const WAY = TRACK.width - TRACK.height;
const SWIPE = /* wgsl */ `
struct Uniforms { unit: f32, x: f32, done: f32 }
fn seg(p: vec2f, a: vec2f, b: vec2f) -> f32 { let q = p - a; let d = b - a; return length(q - d * clamp(dot(q, d) / dot(d, d), 0.0, 1.0)); }
fn shade(uv: vec2f) -> vec4f {
  let p = uv * nsh.size / uniforms.unit; let px = 1.0 / (nsh.scale * uniforms.unit);
  let r = ${TRACK.height / 2}.0; let x = r + uniforms.x * ${WAY}.0;
  let d = length(p - vec2f(clamp(p.x, r, ${TRACK.width}.0 - r), r)) - r;
  let track = 1.0 - smoothstep(-px, 0.0, d);
  // The fill ends round the knob, and is brightest there.
  let f = length(p - vec2f(clamp(p.x, r, max(x, r)), r)) - r;
  let fill = (1.0 - smoothstep(-px, 0.0, f)) * smoothstep(0.0, 0.03, uniforms.x);
  var c = vec3f(0.118, 0.120, 0.135) + 0.05 * smoothstep(-1.4, -0.4, d) * smoothstep(40.0, 0.0, p.y);
  c = mix(c, mix(vec3f(0.13, 0.12, 0.24), vec3f(0.36, 0.34, 0.80), clamp(p.x / max(x, r), 0.0, 1.0)), fill);
  let q = p - vec2f(x, r); let k = length(q) - ${TRACK.knob / 2}.0;
  c *= 1.0 - 0.35 * exp(-max(k, 0.0) / 3.0);
  let knob = mix(vec3f(0.965, 0.962, 0.950), vec3f(0.76, 0.76, 1.0), smoothstep(0.80, 1.0, uniforms.x)) * (1.0 - 0.05 * q.y / 24.0);
  c = mix(c, knob, 1.0 - smoothstep(-px, 0.0, k));
  let arrow = min(seg(q, vec2f(-6.0, 0.0), vec2f(6.0, 0.0)), min(seg(q, vec2f(1.4, -4.8), vec2f(6.0, 0.0)), seg(q, vec2f(1.4, 4.8), vec2f(6.0, 0.0))));
  let check = min(seg(q, vec2f(-5.6, 0.4), vec2f(-1.8, 4.2)), seg(q, vec2f(-1.8, 4.2), vec2f(5.8, -4.2)));
  let sign = mix(1.0 - smoothstep(0.8 - px, 0.8 + px, arrow), 1.0 - smoothstep(0.9 - px, 0.9 + px, check), uniforms.done);
  c = mix(c, vec3f(0.05, 0.07, 0.14), sign);
  return vec4f(c, track);
}`;

// ---------------------------------------------------------------- the flow

type Phase = "enter" | "processing" | "confirmed" | "card";

function createTopUp() {
  const typed = signal("0");
  const from = signal(0);
  const phase = signal<Phase>("enter");
  const paid = signal(0);
  const notice = signal("");
  /** The form is on its way out: drawn through AWAY. */
  const leaving = signal(false);
  const byKey = signal(false);
  const v = (at = 0) => createAnimatedValue(at);
  const lit = v(0.36), shake = v(), roll = v(), open = v();
  const swipe = v(), done = v();
  const away = v(), rise = v(), shoot = v(), gone = v(), drift = v(), aside = v(), clock = v(), blink = v(1);
  const line = v(), lineUp = v(), said = v(), form = v(1);
  const size = v(0.6), turn = v(), blur = v(14), seen = v(), tiltX = v(), tiltY = v(), lightX = v(72), lightY = v(128), near = v(1), sweep = v(-400);
  const count = v(), sum = v(), after = v(), close = v();
  const digits = createDigits("$0");

  const timers = new Set<ReturnType<typeof setTimeout>>();
  const later = (ms: number, run: () => void) => { const id = setTimeout(() => (timers.delete(id), run()), ms); timers.add(id); };
  cleanup(() => timers.forEach(clearTimeout));
  /** Moves there, or with less motion is there. */
  const to = (value: AnimatedValue, at: number, duration: number, easing: any = "easeOut") => value.timing(at, { duration, easing });
  const spring = (value: AnimatedValue, at: number, stiffness: number, damping: number, velocity?: number) =>
    reduceMotion() ? value.set(at) : void value.spring(at, { stiffness, damping, ...(velocity === undefined ? {} : { velocity }) });

  const amount = () => cents(typed());
  const source = () => SOURCES[from()];
  const over = () => amount() > source().has;
  /** Why it does not go through; empty when it does. */
  const why = () => (amount() === 0 ? "Enter an amount first" : over() ? `${source().name} has ${money(source().has)}, a little less than that` : "");

  let hush: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(hush));
  function tell(what: string) {
    notice.set(what);
    announce(what);
    clearTimeout(hush);
    hush = setTimeout(() => notice.set(""), 2600);
    if (!reduceMotion()) shake.keyframes([0, -7, 6, -4, 2, 0], { duration: 360, easing: "easeOut" });
  }
  function put(next: string) {
    typed.set(next);
    notice.set("");
    digits.show(typeset(next));
    to(lit, next === "0" ? 0.36 : 1, 180);
    announce(`${typeset(next)}`);
  }
  function key(k: string) {
    if (phase() !== "enter") return;
    const now = typed();
    if (k === "back") return put(now.length > 1 ? now.slice(0, -1) : "0");
    if (k === ".") { if (!now.includes(".")) put(`${now}.`); return; }
    if (now.includes(".") && now.split(".")[1].length === 2) return;
    const next = now === "0" ? k : now + k;
    if (cents(next) > MOST) return tell(`Up to ${money(MOST).slice(0, -3)} at a time`);
    if (next !== now) put(next);
  }

  /** The knob, 0 to 1. Where the money is not enough it hardly gives. */
  let knob = 0;
  function pull(x: number) {
    if (phase() !== "enter") return;
    knob = clamp(x, 0, 1);
    swipe.set(why() ? 0.13 * (1 - Math.exp(-knob * 5)) : knob);
  }
  function release(speed: number) {
    if (phase() !== "enter") return;
    const no = why();
    if (!no && (knob > 0.88 || (knob > 0.45 && speed > 2.2))) return go(speed);
    if (no && knob > 0.12) tell(no);
    knob = 0;
    spring(swipe, 0, 260, 24, no ? undefined : speed);
  }
  /** The knob gives a little, to show which way it goes. */
  function nudge() {
    if (phase() !== "enter") return;
    if (why()) return tell(why());
    if (!reduceMotion()) swipe.keyframes([0, 0.09, 0], { duration: 420, easing: "easeInOut" });
  }
  function go(speed = 0, keyed = false) {
    if (phase() !== "enter") return;
    if (why()) return tell(why());
    timers.forEach(clearTimeout); timers.clear();
    away.set(0); rise.set(0); shoot.set(0); gone.set(0); drift.set(0); aside.set(0); line.set(0); form.set(1); done.set(0);
    byKey.set(keyed);
    phase.set("processing");
    const left = Math.max(1 - knob, 0);
    const way = clamp(speed > 1.5 ? (left / speed) * 1000 : left * 420, 0, 420);
    knob = 0;
    to(swipe, 1, way);
    later(way, () => { to(done, 1, 80, "linear"); later(105, process); });
  }

  // The times are the original's, from the moment the knob has arrived.
  function process() {
    const calm = reduceMotion();
    leaving.set(true);
    announce("Processing deposit");
    clock.set(0);
    clock.timing(6, { duration: 6000, easing: "linear" });
    lineUp.set(0); said.set(0);
    blink.keyframes([1, 0.25, 1], { duration: 900, easing: "easeInOut", iterations: 3 });
    to(away, 1, calm ? 300 : 500, calm ? "easeInOut" : Easing.out(Easing.sin));
    later(130, () => to(line, 1, 180));
    later(370, () => to(rise, 1, 520, "easeOut"));
    later(2350, () => {
      if (calm) to(gone, 1, 400);
      else {
        shoot.timing(1, { duration: 200, easing: Easing.in(Easing.quad) });
        later(170, () => to(gone, 1, 260));
      }
      later(120, () => { form.set(0); to(said, 1, 160); });
      later(calm ? 100 : 170, () => to(drift, 1, 560));
    });
    later(2500, () => {
      phase.set("confirmed");
      const spent = amount();
      paid.set(spent);
      announce(`Deposit confirmed. ${money(spent)} added, balance ${money(BALANCE + spent)}`);
    });
    later(3290, () => {
      phase.set("card");
      to(aside, 1, 900, "easeInOut");
      // The drift comes to rest, from the pace it has.
      clock.timing(6.35, { duration: 9000, easing: Easing.out(Easing.cubic) });
      if (calm) { lineUp.set(1); size.set(1); blur.set(0); turn.set(0); to(seen, 1, 300); return; }
      lineUp.timing(1, { duration: 250, easing: Easing.out(Easing.quad) });
      later(95, () => {
        size.set(0.42); turn.set(-10 * Math.PI / 180); blur.set(14); tiltX.set(0.22); tiltY.set(-0.30);
        to(seen, 1, 130);
        to(blur, 0, 290);
        spring(size, 1, 270, 19); spring(turn, 0, 170, 13.5); spring(tiltX, 0, 120, 13); spring(tiltY, 0, 120, 13);
      });
    });
    later(3785, () => {
      to(sum, 1, 160);
      if (calm) count.set(paid() / 100);
      else { count.set(0); count.timing(paid() / 100, { duration: 770, easing: Easing.out(Easing.cubic) }); }
    });
    later(4260, () => to(close, 1, 260));
    later(4370, () => to(after, 1, 260));
    if (!calm) later(4390, () => { sweep.set(-270); sweep.timing(290, { duration: 620, easing: Easing.inOut(Easing.sin) }); });
  }

  function again() {
    if (phase() !== "card") return;
    leaving.set(false);
    phase.set("enter");
    timers.forEach(clearTimeout); timers.clear();
    for (const value of [seen, sum, after, close, line, drift]) to(value, 0, 240);
    spring(size, 0.94, 300, 30);
    // Each round begins with the same made-up money.
    later(190, () => { from.set(0); roll.set(0); });
    typed.set("0"); digits.show("$0", true); lit.set(0.36);
    swipe.set(0); done.set(0); away.set(0); rise.set(0); shoot.set(0); gone.set(0);
    later(190, () => to(form, 1, 280));
    later(480, () => { clock.stop(); aside.set(0); count.set(0); lineUp.set(0); sweep.set(-400); });
    announce("Add money");
  }

  /** The finger at a point of the card, from its middle; nothing: it has gone. */
  function hold(at?: { x: number; y: number }) {
    if (phase() !== "card" || reduceMotion()) return;
    spring(tiltY, at ? (at.x / 150) * -0.20 : 0, 130, 15);
    spring(tiltX, at ? (at.y / 238) * -0.17 : 0, 130, 15);
    spring(lightX, at ? at.x : 72, 170, 22);
    spring(lightY, at ? at.y : 128, 170, 22);
    spring(near, at ? 1.6 : 1, 120, 20);
  }

  /** The source of the money, one row on or back. */
  function choose(i: number, speed?: number) {
    const next = clamp(i, 0, SOURCES.length - 1);
    if (next !== from()) { from.set(next); notice.set(""); }
    spring(roll, next, 210, 24, speed);
  }

  return {
    typed, from, phase, leaving, byKey, paid, notice, amount, source, over, why, key, pull, release, nudge, go, again, hold, choose, digits,
    lit, shake, roll, open, swipe, done, away, rise, shoot, gone, drift, aside, clock, blink, line, lineUp, said, form,
    size, turn, blur, seen, tiltX, tiltY, lightX, lightY, near, sweep, count, sum, after, close, to,
  };
}

// ---------------------------------------------------------------- the screen

const BACK = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" fill="none" stroke="#f4f3f0" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H6M11.5 6.5 6 12l5.5 5.5"/></svg>')}`;
const CHECK = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" fill="none"><circle cx="12" cy="12" r="10" fill="#c3c3ff"/><path d="m7.6 12.4 3 3 5.8-6.2" stroke="#0b1020" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>')}`;
const FOCUS = { outlineStyle: "solid", outlineWidth: 2, outlineColor: ACCENT, outlineOffset: 2 } as const;
const KEYS = [["1", "2", "3"], ["4", "5", "6"], ["7", "8", "9"], [".", "0", "back"]];
const ROW = 28;
/** The least height the drawing needs for a width of 390. */
const HIGH = 731;

// ---------------------------------------------------------------------------------
// The phone round the screen, in a window wider than high: a thin black body, the camera's island, the status bar and the
// home bar. In points of a screen of 393 by 852.

const SCREEN = { width: 393, height: 852 };
const EDGE = 9;
const BODY = { width: SCREEN.width + 2 * EDGE, height: SCREEN.height + 2 * EDGE };
/** The screen's corner. */
const CORNER = 54;
/** How large a point of the screen is drawn: the body takes most of the window's height, up to where its text is as large as a desktop's. */
const scaleIn = (height: number) => Math.min(0.875, (height * 0.92) / BODY.height);

/** The body's outline, `inset` into it, as a path: its corners are continuous, they begin early and tighten. */
function outline(inset: number, radius: number): string {
  const [a, b, c, d, e, f, g] = [1.528665, 1.08849296, 0.86840694, 0.63149379, 0.37282383, 0.16905956, 0.07491139].map((k) => k * radius);
  const [l, t, r, m] = [inset, inset, BODY.width - inset, BODY.height - inset];
  const n = (...v: number[]) => v.map((x) => Math.round(x * 100) / 100).join(" ");
  return [
    `M${n(l + a, t)}H${n(r - a)}`,
    `C${n(r - b, t, r - c, t, r - d, t + g)}C${n(r - e, t + f, r - f, t + e, r - g, t + d)}C${n(r, t + c, r, t + b, r, t + a)}`,
    `V${n(m - a)}C${n(r, m - b, r, m - c, r - g, m - d)}C${n(r - f, m - e, r - e, m - f, r - d, m - g)}C${n(r - c, m, r - b, m, r - a, m)}`,
    `H${n(l + a)}C${n(l + b, m, l + c, m, l + d, m - g)}C${n(l + e, m - f, l + f, m - e, l + g, m - d)}C${n(l, m - c, l, m - b, l, m - a)}`,
    `V${n(t + a)}C${n(l, t + b, l, t + c, l + g, t + d)}C${n(l + f, t + e, l + e, t + f, l + d, t + g)}C${n(l + c, t, l + b, t, l + a, t)}Z`,
  ].join("");
}

const SHELL = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${BODY.width}" height="${BODY.height}" viewBox="0 0 ${BODY.width} ${BODY.height}" fill="none">
<path d="${outline(0, CORNER + EDGE)}${outline(EDGE, CORNER)}" fill="#0b0c0c" fill-rule="evenodd"/>
<path d="${outline(1.5, CORNER + EDGE - 1.5)}" stroke="#3a403d"/>
<rect x="142.5" y="20" width="126" height="37" rx="18.5" fill="#000"/>
<rect x="138.5" y="848" width="134" height="5" rx="2.5" fill="${INK}"/>
<g transform="translate(3 1.5)">
<path d="M295 39h2.8v3.6H295zM299.7 36.5h2.8v6.1h-2.8zM304.4 33.7h2.8v8.9h-2.8zM309.2 30.9h2.8v11.7h-2.8z" fill="${INK}"/>
<path transform="translate(318 28.5) scale(.7083)" d="M12 20h.01M2 8.82a15 15 0 0 1 20 0M5 12.859a10 10 0 0 1 14 0M8.5 16.429a5 5 0 0 1 7 0" stroke="${INK}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
<rect x="341.5" y="31.25" width="24" height="11.5" rx="3.5" stroke="${INK}" stroke-opacity=".4"/>
<rect x="344" y="33.75" width="19" height="6.5" rx="1.5" fill="${INK}"/>
<rect x="367.5" y="34.75" width="1.5" height="4.5" rx=".75" fill="${INK}" fill-opacity=".4"/>
</g>
</svg>`)}`;

/** A screen `width` by `height`; `framed` puts the phone round it, `unit` being how large a point of it is drawn. */
function Phone(props: { framed: boolean; unit: number; width: number; height: number; color: string; children?: JSX.Element }) {
  const s = (points: number) => points * props.unit;
  return (
    <View
      style={{
        padding: props.framed ? s(EDGE) : 0,
        borderRadius: props.framed ? s(CORNER + EDGE) : 0,
        boxShadow: props.framed ? `0 ${s(2)}px ${s(6)}px #0e181414, 0 ${s(24)}px ${s(48)}px ${s(-16)}px #0e181433, 0 ${s(60)}px ${s(90)}px ${s(-40)}px #0e181440` : "none",
      }}
    >
      {/* The body's black goes on under the screen: at some sizes the two end a pixel apart. */}
      <If when={props.framed}>
        <View style={{ position: "absolute", left: s(3), top: s(3), right: s(3), bottom: s(3), borderRadius: s(CORNER + EDGE - 3), backgroundColor: "#0b0c0c" }} />
      </If>
      {/* Its corners end under the body's edge. */}
      <View style={{ width: props.width, height: props.height, overflow: "hidden", borderRadius: props.framed ? s(CORNER - 4) : 0, backgroundColor: props.color }}>
        {props.children}
      </View>
      <If when={props.framed}>
        <View style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0, pointerEvents: "none" }} accessibilityElementsHidden>
          <Image src={SHELL} style={{ width: s(BODY.width), height: s(BODY.height) }} />
          <Text style={{ position: "absolute", left: s(EDGE + 48), top: s(EDGE + 19.5), color: INK, fontSize: s(16), lineHeight: s(20), fontWeight: "600", letterSpacing: s(-0.2) }}>9:41</Text>
        </View>
      </If>
    </View>
  );
}

function App() {
  // In a window wider than high it is a phone's screen in the middle; else it is all of the window, and on a phone that
  // lies on its side the keys stand beside the amount. Each is one drawing that only grows and shrinks, with the height
  // alone where the window is wider than it: a picture of one window then fits every other.
  const lying = () => windowSize().height < 480 && windowSize().width > windowSize().height * 2.1;
  const wide = () => !lying() && windowSize().width > windowSize().height;
  const high = () => (wide() ? SCREEN.height * scaleIn(windowSize().height) : windowSize().height);
  /** The drawing's height for a width of 390: a phone's whole screen has room for all of it. */
  const full = () => (wide() ? 844 : HIGH);
  const u = () => (lying() ? high() / 360 : wide() ? scaleIn(windowSize().height) : Math.min(windowSize().width / 390, high() / HIGH));
  const broad = () => (wide() ? SCREEN.width * u() : windowSize().width);
  const tall = () => high() / u();
  const over390 = () => broad() / u();
  /** A height on a screen of 844, on this one: what a higher one has over is left above and below. */
  const y = (at: number) => (tall() - full()) / 2 + (at * full()) / 844;
  /** The middles of things. */
  const at = (): Record<"title" | "amount" | "usd" | "note" | "source" | "keys" | "swipe" | "middle" | "badge" | "card" | "sum" | "after" | "done", [number, number]> => {
    const m = over390() / 2;
    if (!lying()) return {
      title: [m, y(88)], amount: [m, y(216)], usd: [m, y(270)], note: [m, y(293)], source: [m, y(376)], keys: [m, y(472)], swipe: [m, y(774)],
      middle: [m, y(445)], badge: [m, y(88)], card: [m, y(361)], sum: [m, y(646)], after: [m, y(700)], done: [m, y(774)],
    };
    const l = m - 178, r = m + 178, c = tall() / 2;
    return {
      title: [l, c - 152], amount: [l, c - 90], usd: [l, c - 42], note: [l, c - 20], source: [l, c + 40], keys: [r, c - 120], swipe: [l, c + 132],
      middle: [m, c], badge: [r, c - 120], card: [l, c], sum: [r, c - 40], after: [r, c + 14], done: [r, c + 110],
    };
  };
  const step = () => (lying() ? 80 : (68 * full()) / 844);
  const t = createTopUp();
  const calm = () => (reduceMotion() ? 1 : 0);
  const enter = () => t.phase() === "enter";

  keymap.bind(Object.fromEntries("0123456789.".split("").map((k) => [k, () => t.key(k)])));
  keymap.bind({ backspace: () => t.key("back") }, { repeat: true });
  keymap.bind({ enter: () => (t.phase() === "card" ? t.again() : t.go(0, true)) });

  const box = (left: number, top: number, width: number, height: number) => ({ position: "absolute" as const, left: left * u(), top: top * u(), width: width * u(), height: height * u() });
  const text = (size: number, more: Record<string, any> = {}) => ({ fontSize: size * u(), color: INK, textAlign: "center" as const, ...more });
  const line = ([x, y]: [number, number], height: number) => box(x - 195, y - height / 2, 390, height);

  // The source's wheel.
  let began = 0, start = 0, rolled = 0, held = 0, turned = 0, when = 0, pace = 0, close: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(close));
  const opened = (on: boolean) => {
    clearTimeout(close);
    if (on) t.to(t.open, 1, 160);
    else close = setTimeout(() => t.to(t.open, 0, 260), 420);
  };
  const next = (by: number) => { opened(true); t.choose((t.from() + by + SOURCES.length) % SOURCES.length); opened(false); };

  // The knob.
  let down = 0, last = 0, moved = 0, speed = 0, pointed = false;

  // The card is as large as the screen allows.
  // Where the metal's strips lie in what the card is drawn from. A picture outside the window is not drawn, so in a low
  // window they lie beside the leather, else under it.
  const metal = () => (lying() ? [CARD_W + 4, 0, CARD_W + 4, HEAD + 4] : [0, CARD_H + 4, 0, CARD_H + HEAD + 8]);
  const scale = () => (lying() ? (tall() - 36) / CARD_H : full() / 844);
  const middle = () => at().card;
  const over = (e: { pageX: number; pageY: number }, frame: { x: number; y: number }) => ({ x: (e.pageX - frame.x) / u() / scale(), y: (e.pageY - frame.y) / u() / scale() });
  const corner = () => ({ x: (windowSize().width - broad()) / 2, y: wide() ? (windowSize().height - high()) / 2 : 0 });
  const centre = () => ({ x: corner().x + middle()[0] * u(), y: corner().y + middle()[1] * u() });

  // Who came by the keys goes on by them.
  let finish: ViewRef | undefined;
  effect(() => { if (t.phase() === "card" && t.byKey()) { const id = setTimeout(() => finish?.focus(), 900); cleanup(() => clearTimeout(id)); } });

  // The first run on a machine waits for its graphics driver at every shader. What is not seen yet comes after the first
  // picture, one at a time.
  const come = signal(0);
  let coming = setTimeout(function more() {
    come.set(come() + 1);
    if (come() < 2) coming = setTimeout(more, 50);
  }, 50);
  cleanup(() => clearTimeout(coming));

  const Screen = () => (
    <>
      <ShaderEffect source={t.leaving() ? AWAY : undefined} uniforms={t.leaving() ? { calm: calm() } : undefined} progress={t.away} style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0, opacity: t.form, pointerEvents: enter() ? "auto" : "none" }} accessibilityElementsHidden={!enter()}>
        <Text role="header" style={{ ...line(at().title, 22), ...text(15, { fontWeight: "600", lineHeight: 22 * u() }) }}>Add money</Text>
        <View style={{ ...box(at().amount[0] - 195, at().amount[1] - 50, 390, 260), translate: [t.shake.mul(u()), 0] }} accessible role="text" accessibilityLabel={`Amount ${typeset(t.typed())}`} testID="amount">
          <ShaderEffect
            source={GLYPHS}
            uniforms={{ unit: u(), middle: [195, 50], zoom: t.digits.zoom, lit: t.lit, calm: calm(), count: -1, last: 0, tight: t.digits.tight, wide: wides(), ...t.digits.uniforms }}
            style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0 }}
          >
            <Marks unit={u()} />
          </ShaderEffect>
        </View>
        <Text style={{ ...line(at().usd, 18), ...text(12, { fontWeight: "600", lineHeight: 18 * u() }) }}>USD</Text>
        <Text style={{ ...line(at().note, 18), ...text(12.5, { lineHeight: 18 * u(), color: t.notice() || t.over() ? "#ffb48c" : "#8b8d96" }) }}>
          {t.notice() || (t.over() ? t.why() : `Balance after ${money(BALANCE + t.amount())}`)}
        </Text>

        <View
          accessible focusable={enter()} role="adjustable" testID="source"
          accessibilityLabel="From" accessibilityHint="Swipe up or down to choose where the money comes from"
          accessibilityValue={{ min: 1, max: SOURCES.length, now: t.from() + 1, text: `${t.source().name}, ending in ${t.source().digits}, ${money(t.source().has)}` }}
          accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
          onAccessibilityAction={(e) => next(e.actionName === "increment" ? 1 : -1)}
          onKeyDown={(e) => { if (e.key === "ArrowDown" || e.key === "ArrowRight") next(1); if (e.key === "ArrowUp" || e.key === "ArrowLeft") next(-1); }}
          onWheel={(e) => { turned += e.delta.y * (e.deltaMode === "lines" ? 40 : 1); if (Math.abs(turned) > 45) { next(Math.sign(turned)); turned = 0; } }}
          onStartShouldSetResponder={() => true}
          onResponderTerminationRequest={() => false}
          onResponderGrant={(e) => { began = held = e.nativeEvent.pageY; start = rolled = t.from(); when = e.nativeEvent.timestamp; pace = 0; opened(true); }}
          onResponderMove={(e) => {
            const now = e.nativeEvent.pageY, passed = Math.max(e.nativeEvent.timestamp - when, 1) / 1000;
            pace += ((held - now) / (ROW * u()) / passed - pace) * (1 - Math.exp(-passed / 0.04));
            held = now; when = e.nativeEvent.timestamp;
            rolled = start + (began - now) / (ROW * u());
            const past = rolled - clamp(rolled, 0, SOURCES.length - 1);
            t.roll.set(rolled - past + past * 0.35);
          }}
          onResponderRelease={(e) => {
            if (Math.abs(e.nativeEvent.pageY - began) < 4) return next(1);
            const fast = e.nativeEvent.timestamp - when > 80 ? 0 : pace;
            t.choose(Math.round(rolled + clamp(fast * 0.12, -1.2, 1.2)), fast);
            opened(false);
          }}
          onResponderTerminate={() => { t.choose(t.from()); opened(false); }}
          class="cursor-ns-resize"
          style={{ ...box(at().source[0] - 168, at().source[1] - 42, 336, 84), overflow: "hidden", borderRadius: 14 * u() }}
          focusVisibleStyle={FOCUS}
        >
          {SOURCES.map((s, i) => {
            const off = t.roll.sub(i);
            const near = off.interpolate({ inputRange: [-1.22, -1, -0.45, 0, 0.45, 1, 1.22], outputRange: [0, 0.34, 0.5, 0, 0.5, 0.34, 0] });
            const here = off.interpolate({ inputRange: [-0.6, 0, 0.6], outputRange: [0, 1, 0] });
            return (
              <View style={{ position: "absolute", left: 0, right: 0, top: 31 * u(), height: 22 * u(), flexDirection: "row", justifyContent: "center", alignItems: "center", gap: 8 * u(), translate: [0, off.mul(-ROW * u())], opacity: near.mul(t.open).add(here) }}>
                <Text style={text(14.5, { fontWeight: "500" })}>{`${s.name} •• ${s.digits}`}</Text>
                <Text style={text(12.5, { color: "#8b8d96", fontVariant: ["tabular-nums"] })}>{money(SOURCES[i].has)}</Text>
              </View>
            );
          })}
          <Canvas
            style={{ position: "absolute", right: 6 * u(), top: 32 * u(), width: 12 * u(), height: 20 * u() }}
            draw={(cx: Cx) => { cx.scale(u(), u()); cx.strokeStyle = "#6d6f79"; cx.lineWidth = 1.4; cx.lineCap = cx.lineJoin = "round"; for (const [a, b] of [[7.5, 4], [12.5, 16]]) { cx.beginPath(); cx.moveTo(2.5, a); cx.lineTo(6, b); cx.lineTo(9.5, a); cx.stroke(); } }}
          />
        </View>

        {KEYS.map((row, r) => row.map((k, c) => (
          <View
            role="button" focusable={enter()} testID={`key-${k}`}
            accessibilityLabel={k === "back" ? "Delete" : k === "." ? "Decimal point" : k}
            onPress={() => t.key(k)}
            onLongPress={k === "back" ? () => { while (t.typed() !== "0") t.key("back"); } : undefined}
            style={{ ...box(at().keys[0] - 38 + (c - 1) * 114, at().keys[1] + r * step() - 28, 76, 56), borderRadius: 28 * u(), alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0)", transitionProperty: "colors,transform", transitionDuration: 220 }}
            hoverStyle={{ backgroundColor: "rgba(255,255,255,0.05)" }}
            activeStyle={{ backgroundColor: "rgba(255,255,255,0.18)", scale: 0.92 }}
            focusVisibleStyle={FOCUS}
          >
            {k === "back" ? <Image src={BACK} style={{ width: 22 * u(), height: 22 * u() }} /> : <Text style={text(25, { fontWeight: "400" })}>{k}</Text>}
          </View>
        )))}

        <View
          role="button" focusable={enter()} testID="swipe"
          accessibilityLabel={`Top up ${typeset(t.typed())}`} accessibilityHint={t.why() || "Swipe right, or press Enter"}
          onPress={() => { if (pointed) { pointed = false; t.nudge(); } else t.go(0, true); }}
          onStartShouldSetResponder={() => true}
          onResponderTerminationRequest={() => false}
          onResponderGrant={(e) => { down = last = e.nativeEvent.pageX; moved = e.nativeEvent.timestamp; speed = 0; pointed = true; }}
          onResponderMove={(e) => {
            const now = e.nativeEvent.pageX, passed = Math.max(e.nativeEvent.timestamp - moved, 1) / 1000;
            speed += ((now - last) / (WAY * u()) / passed - speed) * (1 - Math.exp(-passed / 0.04));
            last = now; moved = e.nativeEvent.timestamp;
            t.pull((now - down) / (WAY * u()));
          }}
          onResponderRelease={(e) => {
            pointed = false;
            if (Math.abs(e.nativeEvent.pageX - down) < 4) return t.nudge();
            t.release(e.nativeEvent.timestamp - moved > 80 ? 0 : speed);
          }}
          onResponderTerminate={() => t.release(0)}
          class="cursor-grab"
          style={{ ...box(at().swipe[0] - 168, at().swipe[1] - 28, TRACK.width, TRACK.height), borderRadius: 28 * u() }}
          focusVisibleStyle={FOCUS}
        >
          <Shader source={SWIPE} uniforms={{ unit: u(), x: t.swipe, done: t.done }} style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0, borderRadius: 28 * u() }} />
          <View style={{ position: "absolute", left: 56 * u(), right: 24 * u(), top: 0, bottom: 0, alignItems: "center", justifyContent: "center", pointerEvents: "none", opacity: t.swipe.interpolate({ inputRange: [0, 0.12, 0.42], outputRange: [1, 0.9, 0] }) }}>
            <Text style={text(14, { fontWeight: "500" })}>{`Swipe to top up ${t.typed().includes(".") ? money(cents(t.typed())) : typeset(t.typed())}  `}<Text style={{ color: "#7d808b" }}>»</Text></Text>
          </View>
        </View>
      </ShaderEffect>

      <If when={come() > 0}>
        <Shader
          source={GLOW} renderScale={0.5}
          uniforms={{ button: [at().swipe[0] * u(), at().swipe[1] * u()], half: [168 * u(), 28 * u()], rise: t.rise, shoot: t.shoot, gone: t.gone, drift: t.drift, clock: t.clock, aside: t.aside }}
          style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0, pointerEvents: "none" }}
        />
      </If>

      <If when={come() > 1}>
        <ShaderEffect
          source={CARD}
          uniforms={{
            unit: u(), middle: middle(), scale: scale(), tilt: [t.tiltX, t.tiltY], turn: t.turn, size: t.size, blur: t.blur, seen: t.seen,
            light: [t.lightX, t.lightY], near: t.near, sweep: t.sweep, metal: metal(),
          }}
          style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0, pointerEvents: "none" }}
        >
          <Kept unit={u() * scale()} top={0} height={CARD_H} at={[0, 0]} what={0} />
          <Kept unit={u() * scale()} top={0} height={HEAD} at={metal().slice(0, 2)} what={1} />
          <Kept unit={u() * scale()} top={CARD_H - FOOT} height={FOOT} at={metal().slice(2)} what={1} />
        </ShaderEffect>
      </If>

      <View style={{ ...line(at().middle, 28), flexDirection: "row", justifyContent: "center", opacity: t.line, translate: [t.lineUp.mul((at().badge[0] - at().middle[0]) * u()), t.lineUp.mul((at().badge[1] - at().middle[1]) * u())], pointerEvents: "none" }} accessibilityElementsHidden>
        <View style={{ height: 28 * u(), paddingLeft: 11 * u(), paddingRight: 11 * u(), borderRadius: 14 * u(), justifyContent: "center", backgroundColor: t.lineUp.interpolate({ inputRange: [0.35, 1], outputRange: ["rgba(98,94,214,0)", "rgba(98,94,214,0.30)"] }) }}>
          <Text style={{ ...text(11, { fontFamily: MONO, fontWeight: "600", letterSpacing: 1.9 * u(), paddingLeft: 21 * u() }), opacity: t.said, color: t.lineUp.interpolate({ inputRange: [0.35, 1], outputRange: [INK, "#c3c3ff"] }) }}>DEPOSIT CONFIRMED</Text>
          <Image src={CHECK} style={{ position: "absolute", left: 11 * u(), top: 7 * u(), width: 14 * u(), height: 14 * u(), opacity: t.said }} />
        </View>
        <View style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10 * u(), opacity: t.said.interpolate({ inputRange: [0, 0.5], outputRange: [1, 0] }) }}>
          <View style={{ width: 6 * u(), height: 6 * u(), backgroundColor: INK, opacity: t.blink }} />
          <Text style={text(11, { fontFamily: MONO, fontWeight: "600", letterSpacing: 1.9 * u() })}>PROCESSING DEPOSIT</Text>
        </View>
      </View>

      <View style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0, pointerEvents: t.phase() === "card" ? "box-none" : "none" }} accessibilityElementsHidden={t.phase() !== "card"}>
        <View
          testID="card" accessible role="image" accessibilityLabel={`Ostrel Slate card, topped up by ${money(t.paid())}`}
          onMouseMove={(e) => t.hold(over({ pageX: e.pagePosition.x, pageY: e.pagePosition.y }, centre()))}
          onMouseLeave={() => t.hold()}
          onStartShouldSetResponder={() => true}
          onResponderTerminationRequest={() => false}
          onResponderGrant={(e) => t.hold(over(e.nativeEvent, centre()))}
          onResponderMove={(e) => t.hold(over(e.nativeEvent, centre()))}
          onResponderRelease={() => t.hold()}
          onResponderTerminate={() => t.hold()}
          style={{ position: "absolute", left: (middle()[0] - 150 * scale()) * u(), top: (middle()[1] - 238 * scale()) * u(), width: 300 * scale() * u(), height: 476 * scale() * u() }}
        />
        <View style={{ ...box(at().sum[0] - 195, at().sum[1] - 36, 390, 200), opacity: t.sum, pointerEvents: "none" }} accessible role="text" accessibilityLabel={`${money(t.paid())} added`}>
          <ShaderEffect source={GLYPHS} uniforms={{ unit: u() * 0.72, middle: [195 / 0.72, 50], zoom: 1, lit: 1, calm: 1, count: t.count, last: 0, tight: t.digits.tight, wide: wides() }} style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0 }}>
            <Marks unit={u() * 0.72} />
          </ShaderEffect>
        </View>
        <View style={{ ...line(at().after, 26), flexDirection: "row", justifyContent: "center", opacity: t.after, pointerEvents: "none" }}>
          <View style={{ height: 26 * u(), paddingLeft: 11 * u(), paddingRight: 11 * u(), borderRadius: 13 * u(), justifyContent: "center", backgroundColor: "rgba(255,255,255,0.09)" }}>
            <Text style={text(12.5, { color: "#a5a7b0" })}>{"Balance "}<Text style={{ color: INK, fontWeight: "600" }}>{money(BALANCE + t.paid())}</Text></Text>
          </View>
        </View>
        <View
          ref={(view: ViewRef) => (finish = view)} role="button" focusable={t.phase() === "card"} testID="done" accessibilityLabel="Done" onPress={() => t.again()}
          style={{ ...box(at().done[0] - 168, at().done[1] - 25, 336, 50), borderRadius: 25 * u(), alignItems: "center", justifyContent: "center", backgroundColor: INK, opacity: t.close, translate: [0, t.close.interpolate({ inputRange: [0, 1], outputRange: [8 * u(), 0] })] }}
          focusVisibleStyle={FOCUS}
        >
          <Text style={text(15, { color: "#101116", fontWeight: "600" })}>Done</Text>
        </View>
      </View>
    </>
  );

  return (
    // The phone stands on a pale ground, whatever the theme: a black one would be lost in the dark.
    <View style={{ flex: 1, backgroundColor: wide() ? "#f1f4f2" : "#07070b", alignItems: "center", justifyContent: "center" }}>
      <Phone framed={wide()} unit={u()} width={broad()} height={high()} color="#07070b">
        <Shader source={GROUND} style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0 }} />
        <Screen />
      </Phone>
    </View>
  );
}
mount(App);
