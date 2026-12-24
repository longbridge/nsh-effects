// A recipe to read from across the kitchen. One step at a time in large type, the next one showing below it; a swipe, a
// press or an arrow key goes on. Amounts stand in the text and follow the number of guests, and so does the picture
// under it: a fuller pot, a longer piece of butter, one more half of a lemon. A step's timer moves from the step down into the
// bar, where it runs on whatever step is open, and a press on it leads back to its step.
//
// What to take: `createCooking` holds the guests and the timers; `Steps` is the pager; `Picture` draws a
// scene only while its amount moves, with fewer pixels then, and once more in full when it rests. Every scene is a
// shader made of `STAGE` (the room, its window, the hob, the camera) and one thing that stands on it. `SOLID` lights
// what is not clear: a scene of your own needs `thing` (its shape) and `skin` (its color at a point).
import {
  type AnimatedValue,
  announce,
  cleanup,
  createAnimatedValue,
  effect,
  Image,
  LayoutAnimation,
  type LayoutAnimationConfig,
  mount,
  pixelRatio,
  reduceMotion,
  safeArea,
  Scroll,
  type ScrollRef,
  setColorScheme,
  Shader,
  signal,
  Text,
  type TextStyle,
  View,
  type ViewRef,
  type ViewStyle,
} from "nsh";
import { Button } from "nsh/base";

/** Springs there, or is there at once for people who ask for less motion. */
function springTo(value: AnimatedValue, to: number, config: Parameters<AnimatedValue["spring"]>[1]) {
  if (reduceMotion()) value.set(to);
  else value.spring(to, config);
}

// ---------------------------------------------------------------------------------
// Data

/** An amount for two; `one` and `many` are the words after it. */
interface Amount {
  two: number;
  one: string;
  many: string;
}
interface Step {
  /** Text, with the ids of amounts in braces. */
  text: string;
  /** What stands on the hob for it. */
  picture?: Scene;
  /** Without a picture: the amounts, large, and what each is of. */
  large?: { amount: string; of?: string }[];
  timer?: { name: string; seconds: number };
}
const AMOUNTS: Record<string, Amount> = {
  lentils: { two: 150, one: "g", many: "g" },
  water: { two: 600, one: "ml", many: "ml" },
  onions: { two: 2, one: "onion", many: "onions" },
  butter: { two: 40, one: "g", many: "g" },
  garlic: { two: 2, one: "clove", many: "cloves" },
  cumin: { two: 1, one: "teaspoon", many: "teaspoons" },
  lemon: { two: 0.5, one: "lemon", many: "lemons" },
  yoghurt: { two: 80, one: "g", many: "g" },
};
/** What a cook can weigh or cut: grams by five, the rest by halves. */
function amount(id: string, guests: number) {
  const { two, one, many } = AMOUNTS[id];
  const exact = (two * guests) / 2;
  if (many === "ml" && exact >= 1000) return `${Math.round(exact / 100) / 10} litres`;
  if (exact >= 20) return `${Math.round(exact / 5) * 5} ${many}`;
  const halves = Math.max(1, Math.round(exact * 2));
  const number = halves === 1 ? "½" : `${Math.floor(halves / 2)}${halves % 2 ? "½" : ""}`;
  return `${number} ${halves <= 2 ? one : many}`;
}

/** A step's text as it is read aloud, its amounts filled in. */
const spoken = (step: Step, guests: number) => step.text.split(/[{}]/).map((part, i) => (i % 2 ? amount(part, guests) : part)).join("");

const time = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

// ---------------------------------------------------------------------------------
// State

interface Timer {
  step: number;
  name: string;
  /** Seconds left when it was last started or paused. */
  left: number;
  /** When it was started; none while it is paused. */
  since?: number;
}

function createCooking(steps: Step[]) {
  const guests = signal(2);
  const timers = signal<Timer[]>([]);
  const now = signal(Date.now());
  const left = (t: Timer) => Math.max(0, Math.ceil(t.left - (t.since === undefined ? 0 : (now() - t.since) / 1000)));
  const change = (step: number, to: (t: Timer) => Timer) => timers.set(timers().map((t) => (t.step === step ? to(t) : t)));

  let rung: number[] = [];
  const tick = setInterval(() => {
    if (!timers().some((t) => t.since !== undefined)) return;
    now.set(Date.now());
    for (const t of timers()) {
      if (left(t) > 0 || rung.includes(t.step)) continue;
      rung = [...rung, t.step];
      announce(`${t.name}: time is up`);
    }
  }, 250);
  cleanup(() => clearInterval(tick));

  return {
    steps,
    guests,
    timers,
    left,
    of: (step: number) => timers().find((t) => t.step === step),
    start(step: number) {
      const timer = steps[step].timer!;
      if (!reduceMotion()) LayoutAnimation.configureNext(MOVE);
      now.set(Date.now());
      timers.set([...timers(), { step, name: timer.name, left: timer.seconds, since: Date.now() }]);
    },
    pause(step: number) {
      now.set(Date.now());
      change(step, (t) => ({ ...t, left: left(t), since: t.since === undefined ? Date.now() : undefined }));
    },
    /** Ends it, or takes away one that has rung. */
    stop(step: number) {
      if (!reduceMotion()) LayoutAnimation.configureNext(MOVE);
      rung = rung.filter((r) => r !== step);
      timers.set(timers().filter((t) => t.step !== step));
    },
  };
}
type Cooking = ReturnType<typeof createCooking>;

// ---------------------------------------------------------------------------------
// Look

const INK = "#f4f2ee";
const GRAY = "#a5a29c";
const PAGE = "#121416";
const STEEL = "#25282c";
const BUTTERY = "#f0c75e";
/** On the yellow. */
const DARK = "#1c1708";
const AMBER = "#2e2a1c";
const EMBER = "#ff9d78";
const COLUMN = 640;
/** How much of the next step shows below the one that is open. */
const PEEK = 102;
const BAR = 60;

const SPRING = { type: "spring", stiffness: 330, damping: 36.5, mass: 1 } as const;
const MOVE: LayoutAnimationConfig = {
  duration: 320,
  create: { type: "easeOut", property: "opacity", duration: 180 },
  update: SPRING,
  delete: { type: "easeOut", property: "opacity", duration: 100 },
};

const FOCUS: ViewStyle = { outlineWidth: 2, outlineColor: BUTTERY, outlineOffset: 2 };
const QUICK: ViewStyle = {
  transitionProperty: "colors, opacity, transform",
  transitionDuration: 180,
  transitionTimingFunction: "ease-out",
};
const NOTE: TextStyle = { fontSize: 14.5, lineHeight: 20, color: GRAY, fontVariant: ["tabular-nums"], numberOfLines: 1 };
const LABEL: TextStyle = {
  fontSize: 17,
  lineHeight: 23,
  fontWeight: "600",
  letterSpacing: -0.2,
  fontVariant: ["tabular-nums"],
  numberOfLines: 1,
};

const glyph = (d: string, fill = "none") =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="${d}" fill="${fill}" stroke="#000" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`)}`;
const ICONS = {
  minus: glyph("M6 12h12"),
  plus: glyph("M6 12h12M12 6v12"),
  next: glyph("M12 5.5v13M6 12.5l6 6 6-6"),
  first: glyph("M12 18.5v-13M6 11.5l6-6 6 6"),
  timer: glyph("M12 20a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM12 9.5V13l2.2 1.5M10 3h4"),
  pause: glyph("M9 6.5v11M15 6.5v11"),
  play: glyph("M8.5 6.5v11l8.5-5.5z", "#000"),
  close: glyph("m7.5 7.5 9 9M16.5 7.5l-9 9"),
};

function Icon(props: { name: keyof typeof ICONS; size: number; color: string }) {
  return <Image src={ICONS[props.name]} fadeDuration={0} style={{ width: props.size, height: props.size, tintColor: props.color }} />;
}

// ---------------------------------------------------------------------------------
// The pictures: one kitchen at night, a window to the left, and what a step needs, as much of it as the guests need

/** A scene and how much of it there is; one that is always the same has no amount. */
interface Scene {
  source: string;
  amount?: (guests: number) => number;
}

/** The room, the hob and the camera. A scene adds `shaded` (what it does to the light on the hob) and `see` (a point of the picture). */
const STAGE = /* wgsl */ `
struct Uniforms { amount: f32, fine: f32, page: vec3f }

const KEY = vec3f(-0.62, 0.62, 0.48);

fn hash2(p: vec2f) -> vec4f {
  var v = bitcast<vec2u>(vec2i(floor(p))) * vec2u(1597334677u, 3812015801u);
  let n = (v.x ^ v.y) * 1597334677u;
  let m = n ^ (n >> 15u);
  let a = m * 2246822519u;
  let b = (a ^ (a >> 13u)) * 3266489917u;
  return vec4f(f32(m & 65535u), f32((a >> 8u) & 65535u), f32(b & 65535u), f32((b >> 16u) & 65535u)) / 65535.0;
}
fn noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = p - i;
  let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i).x, hash2(i + vec2f(1.0, 0.0)).x, u.x), mix(hash2(i + vec2f(0.0, 1.0)).x, hash2(i + vec2f(1.0, 1.0)).x, u.x), u.y);
}
fn soft(a: f32, b: f32, k: f32) -> f32 {
  let h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}
/** The room: a window with bars on the left, a thin strip of light on the right, a dim kitchen. */
fn room(d: vec3f) -> vec3f {
  var c = mix(vec3f(0.012, 0.013, 0.015), vec3f(0.035, 0.037, 0.04), smoothstep(-0.2, 0.9, d.y));
  let a = atan2(d.x, d.z);
  let w = vec2f((a + 1.15) / 0.36, (d.y - 0.34) / 0.3);
  let pane = smoothstep(1.0, 0.94, abs(w.x)) * smoothstep(1.0, 0.94, abs(w.y));
  let bars = smoothstep(0.03, 0.06, abs(w.x)) * smoothstep(0.03, 0.06, abs(w.y - 0.15));
  c += vec3f(5.2, 5.7, 6.2) * pane * bars * (0.65 + 0.35 * w.y);
  let s = vec2f((a - 1.75) / 0.1, (d.y - 0.32) / 0.34);
  c += vec3f(2.6, 2.1, 1.5) * smoothstep(1.0, 0.7, abs(s.x)) * smoothstep(1.0, 0.8, abs(s.y));
  // Behind the pot, far out of focus: a lit shelf.
  let back = vec2f((abs(a) - 3.14159) * sign(a), d.y);
  c += vec3f(0.07, 0.06, 0.048) * exp(-dot((back - vec2f(0.12, 0.04)) * vec2f(1.7, 3.2), (back - vec2f(0.12, 0.04)) * vec2f(1.7, 3.2)));
  return c;
}

fn hob(p: vec3f) -> vec3f {
  let far = length(p.xz);
  var c = vec3f(0.011, 0.012, 0.014);
  let pool = p.xz - vec2f(-0.6, 0.3);
  c += vec3f(0.018, 0.02, 0.022) * exp(-dot(pool, pool) * 0.12);
  c = shaded(p, c);
  // The printed ring of the hob.
  c += vec3f(0.022) * smoothstep(0.014, 0.006, abs(far - 1.32));
  return c;
}

/** What a ray meets that has left the pot. */
fn world(o: vec3f, d: vec3f) -> vec3f {
  if (d.y < -0.001) {
    let p = o - d * (o.y / d.y);
    let f = 0.04 + 0.6 * pow(1.0 - max(-d.y, 0.0), 5.0);
    let there = hob(p) + room(vec3f(d.x, -d.y, d.z)) * f;
    return mix(room(vec3f(d.x, 0.0, d.z)), there, exp(-max(length(p) - 3.0, 0.0) * 0.22));
  }
  return room(d);
}

/** A ray from the eye through a point of the picture, about a place on the hob; near makes it larger. */
struct Ray { o: vec3f, d: vec3f }
fn look(at: vec2f, about: vec3f, near: f32) -> Ray {
  let eye = about + vec3f(0.0, 2.23, 7.4);
  let front = normalize(about - eye);
  let right = normalize(cross(front, vec3f(0.0, 1.0, 0.0)));
  return Ray(eye, normalize(front * 5.2 * near + right * at.x + cross(right, front) * at.y));
}

fn shade(uv: vec2f) -> vec4f {
  let size = nsh.size;
  let unit = 1.0 / min(size.y / 1.62, size.x / 2.75);
  var sum = vec3f(0.0);
  // At rest a pixel is the mean of four looks, or of two where the pixels are very small.
  let n = select(1, select(4, 2, nsh.scale > 2.5), uniforms.fine > 0.5);
  for (var i = 0; i < n; i++) {
    let sub = select(vec2f(0.0), (vec2f(f32(i % 2), fract(f32(i) * 0.75)) - vec2f(0.5, 0.375)) * vec2f(0.5, 0.67), n > 1);
    let p = uv * size + sub / nsh.scale;
    let c = see(vec2f(p.x - size.x * 0.5, size.y * 0.5 - p.y) * unit) * 1.25;
    // Film: a soft shoulder, so the window does not burn out.
    sum += clamp((c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14), vec3f(0.0), vec3f(1.0));
  }
  var c = pow(sum / f32(n), vec3f(1.0 / 2.2));
// The light ends before the picture does: at the top and the bottom, and all round where there is room beside it.
  let wide = smoothstep(440.0, 600.0, size.x);
  let out = abs(uv * 2.0 - 1.0);
  let round = 1.0 - smoothstep(0.3, 1.0, pow(out.x, 2.0) + pow(out.y, 3.0) * 0.8);
  let edge = smoothstep(0.0, 0.42, uv.y) * smoothstep(1.0, 0.8, uv.y) * mix(1.0, round, wide);
  c = mix(uniforms.page, c, edge);
  let grain = hash2(uv * size * nsh.scale).x - 0.5;
  return vec4f(c + grain * 0.012, 1.0);
}
`;

/** Lentils, three deep. */
const LENTILS = /* wgsl */ `
struct Hit { color: vec3f, normal: vec3f }
/** Lentils lying over each other on a surface, three deep: p in lentil widths. */
fn lentils(p: vec2f) -> Hit {
  var best = -1.0;
  var n = vec3f(0.0, 0.0, 1.0);
  var color = vec3f(0.0);
  for (var layer = 0; layer < 3; layer++) {
    let q = p + 0.5 * vec2f(noise(p * 0.6) , noise(p * 0.6 + 31.0)) + vec2f(0.37, 0.71) * f32(layer) * 5.3;
    let cell = floor(q);
    for (var k = 0; k < 9; k++) {
      let id = cell + vec2f(f32(k % 3) - 1.0, f32(k / 3) - 1.0);
      let r = hash2(id + f32(layer) * 91.0);
      let turn = r.z * 6.283;
      let tilt = 0.42 + 0.58 * sqrt(r.w);
      let away = q - id - 0.5 - (r.xy - 0.5) * 0.7;
      let axis = vec2f(cos(turn), sin(turn));
      let e = vec2f(dot(away, axis), dot(away, vec2f(-axis.y, axis.x)) / tilt) / 0.6;
      let rr = dot(e, e);
      if (rr < 1.0) {
        let up = sqrt(1.0 - rr);
        let height = up * 0.3 + r.x * 0.35 - f32(layer) * 0.34 + (1.0 - tilt) * e.x * 0.3;
        if (height > best) {
          best = height;
          let lens = e * (0.35 + 0.65 * rr);
          n = normalize(vec3f(axis * lens.x + vec2f(-axis.y, axis.x) * lens.y / tilt, 0.55 + 0.5 * up));
          let kind = hash2(id + 17.0 + f32(layer) * 3.0);
          color = mix(vec3f(0.105, 0.088, 0.03), vec3f(0.165, 0.105, 0.045), kind.x);
          color = mix(color, vec3f(0.068, 0.078, 0.036), step(0.62, kind.y));
          color *= 0.55 + 0.8 * kind.z;
          color *= 1.0 - 0.45 * smoothstep(0.62, 0.8, noise((q + r.xy * 40.0) * 9.0));
          color *= mix(1.0, 0.72, smoothstep(0.75, 1.0, rr));
        }
      }
    }
  }
  return Hit(color * pow(smoothstep(-0.8, 0.45, best), 1.5), n);
}
`;

/** Light on things that are not clear. They give `thing` (the distance to them), `skin`, `about` and `near` (the camera). */
const SOLID = /* wgsl */ `
/** The window as the solid things take it: from the side, a little behind them. */
const SIDE = vec3f(-0.66, 0.72, 0.16);

struct Skin { color: vec3f, bump: vec3f, wax: f32, gloss: f32 }

fn thingNormal(p: vec3f) -> vec3f {
  let e = vec2f(0.0015, -0.0015);
  return normalize(e.xyy * thing(p + e.xyy) + e.yyx * thing(p + e.yyx) + e.yxy * thing(p + e.yxy) + e.xxx * thing(p + e.xxx));
}
/** How much of the window a point sees. */
fn open(p: vec3f, n: vec3f) -> f32 {
  let l = normalize(SIDE);
  var o = 1.0;
  var t = 0.02;
  let begin = p + n * 0.006;
  let looks = select(10, 22, uniforms.fine > 0.5);
  for (var i = 0; i < looks; i++) {
    let s = thing(begin + l * t);
    o = min(o, 0.5 + 0.5 * s * 4.5 / t);
    if (o < 0.02 || t > 1.8) { break; }
    t += clamp(s, select(0.05, 0.02, uniforms.fine > 0.5), 0.16);
  }
  let k = clamp(o, 0.0, 1.0);
  return k * k * (3.0 - 2.0 * k);
}
fn corner(p: vec3f, n: vec3f) -> f32 {
  return clamp(0.35 + 0.65 * (thing(p + n * 0.05) / 0.05 * 0.45 + thing(p + n * 0.16) / 0.16 * 0.55), 0.0, 1.0);
}
fn lightOn(p: vec3f, d: vec3f) -> vec3f {
  let flat = thingNormal(p);
  let s = skin(p, flat);
  let n = normalize(flat + s.bump);
  let l = normalize(SIDE);
  let sun = open(p, flat);
  let around = corner(p, flat);
  // Light goes into wax, butter or fruit and comes out beside: soft past the edge of the shade, and warmer there.
  let facing = dot(n, l);
  let wrap = clamp((facing + s.wax) / (1.0 + s.wax), 0.0, 1.0);
  let bleed = pow(s.color, vec3f(1.0 + s.wax * 0.7 * (1.0 - wrap * mix(1.0, sun, 0.6))));
  var c = bleed * vec3f(1.12, 1.1, 1.05) * wrap * mix(sun, 1.0, s.wax * 0.22);
  c += bleed * vec3f(0.115, 0.125, 0.145) * (0.65 + 0.35 * n.y) * around;
  c += bleed * vec3f(0.1, 0.08, 0.055) * max(dot(n, normalize(vec3f(0.85, 0.25, 0.4))), 0.0) * around;
  let r = reflect(d, n);
  let f = 0.035 + 0.6 * pow(1.0 - max(-dot(n, d), 0.0), 5.0);
  c += room(vec3f(r.x, max(r.y, 0.0), r.z)) * f * s.gloss * around * (0.4 + 0.6 * sun) * smoothstep(-0.05, 0.2, r.y);
  let dull = pow(max(dot(r, l), 0.0), 9.0);
  return c + vec3f(0.12) * dull * (1.0 - s.gloss) * sun;
}
fn march(o: vec3f, d: vec3f, far: f32, steps: i32) -> f32 {
  var t = 0.0;
  for (var i = 0; i < steps; i++) {
    let s = thing(o + d * t);
    if (s < 0.0008 * (1.0 + t * 0.4)) { return t; }
    t += s;
    if (t > far) { break; }
  }
  return -1.0;
}
fn shaded(p: vec3f, bare: vec3f) -> vec3f {
  let far = length(p.xz - ABOUT.xz);
  if (far > 2.6) { return bare; }
  let up = vec3f(0.0, 1.0, 0.0);
  return bare * mix(0.18, 1.0, open(p, up)) * corner(p, up);
}
fn see(at: vec2f) -> vec3f {
  let ray = look(at, about(), near());
  // Skip the way down to the highest thing on the hob.
  let start = (ray.o.y - TOP) / -ray.d.y;
  let ground = ray.o.y / -ray.d.y;
  if (ray.d.y < -0.001) {
    let t = march(ray.o + ray.d * start, ray.d, ground - start, 80);
    if (t >= 0.0) { return lightOn(ray.o + ray.d * (start + t), ray.d); }
    let p = ray.o + ray.d * ground;
    let c = world(ray.o, ray.d);
    if (length(p.xz - ABOUT.xz) > 3.2) { return c; }
    let m = vec3f(ray.d.x, -ray.d.y, ray.d.z);
    let back = march(p + m * 0.004, m, TOP / m.y, 36);
    if (back >= 0.0) { return hob(p) + lightOn(p + m * back, m) * smoothstep(0.02, 0.09, back * m.y) * (0.05 + 0.6 * pow(1.0 - m.y, 5.0)) * 1.3; }
    return c;
  }
  return world(ray.o, ray.d);
}
`;

const GLOW = /* wgsl */ `${STAGE}
fn shaded(p: vec3f, bare: vec3f) -> vec3f { return bare; }

/** The hob alone, its ring on: heat under black glass. */
fn see(at: vec2f) -> vec3f {
  let ray = look(at, vec3f(0.0, 0.1, -0.1), 1.0);
  var c = world(ray.o, ray.d);
  if (ray.d.y > -0.001) { return c; }
  let p = ray.o - ray.d * (ray.o.y / ray.d.y);
  let r = length(p.xz);
  let a = atan2(p.z, p.x);
  // The coil: a ribbon laid in waves, seen dimly through the glass.
  let band = smoothstep(1.29, 1.17, r) * smoothstep(0.74, 0.86, r);
  let wave = r * 92.0 + 0.55 * sin(a * 120.0);
  let coil = 0.62 + 0.38 * smoothstep(-0.7, 0.9, sin(wave));
  let uneven = 0.75 + 0.5 * noise(vec2f(a * 3.0, r * 4.0));
  c += vec3f(0.135, 0.012, 0.0011) * band * coil * uneven;
  let away = max(max(r - 1.24, 0.8 - r), 0.0);
  c += vec3f(0.036, 0.005, 0.0007) * exp(-away * 4.2);
  return c;
}
`;

const POT: Scene = {
  amount: (guests) => guests,
  source: /* wgsl */ `${STAGE}${LENTILS}
const R = 1.0;
const H = 1.2;
const WALL = 0.05;
const GLASS = 1.47;
const WATER = 1.33;

/** A round box standing on y = 0, in the plane through the axis. */
fn cup(q: vec2f, r: f32, low: f32, high: f32, corner: f32) -> f32 {
  let c = select(0.0, corner, q.y < (low + high) * 0.5);
  let d = abs(q - vec2f(0.0, (low + high) * 0.5)) - vec2f(r, (high - low) * 0.5) + c;
  return min(max(d.x, d.y), 0.0) + length(max(d, vec2f(0.0))) - c;
}
fn cavity(p: vec3f) -> f32 {
  return cup(vec2f(length(p.xz), p.y), R - WALL, 0.085, H + 1.0, 0.2);
}
fn glass(p: vec3f) -> f32 {
  let q = vec2f(length(p.xz), p.y);
  let outer = cup(q, R, 0.015, H, 0.24);
  let inner = cup(q, R - WALL, 0.085, H + 1.0, 0.2);
  var d = -soft(-outer, inner, 0.03);
  d = soft(d, length(q - vec2f(R + 0.005, H)) - 0.043, 0.05);
  if (abs(p.x) < 0.7 || abs(p.y - 0.93) > 0.3) { return d; }
  // Two loops to hold it by.
  let h = vec3f(abs(p.x) - 1.05, p.y - 0.93, p.z);
  let ring = vec2f(length(vec2f(h.x * 0.92, h.z * 0.72)) - 0.23, h.y);
  let ears = max(length(ring) - 0.05, 0.93 - length(p.xz));
  return soft(d, max(ears, -inner), 0.06);
}
fn glassNormal(p: vec3f) -> vec3f {
  let e = vec2f(0.0012, -0.0012);
  return normalize(e.xyy * glass(p + e.xyy) + e.yyx * glass(p + e.yyx) + e.yxy * glass(p + e.yxy) + e.xxx * glass(p + e.xxx));
}
fn waterTop() -> f32 { return 0.27 + uniforms.amount * 0.065; }
fn lentilBase() -> f32 { return 0.14 + uniforms.amount * 0.045; }
fn lentilTop(p: vec2f) -> f32 {
  return lentilBase() + 0.035 * (noise(p * 3.1 + 7.0) - 0.5) + 0.02 * (noise(p * 9.0) - 0.5);
}
fn surface(p: vec3f) -> f32 {
  let edge = R - WALL - length(p.xz);
  return p.y - waterTop() - 0.045 * exp(-max(edge, 0.0) / 0.035) - 0.006 * (noise(p.xz * 7.0) - 0.5);
}

/** Froth: small bubbles along the glass and in a few rafts. Its cover, and its light. */
fn froth(p: vec3f) -> vec2f {
  let far = length(p.xz);
  var cover = 0.0;
  var shine = 0.0;
  for (var size = 0; size < 2; size++) {
    let scale = select(17.0, 34.0, size == 1);
    let q = p.xz * scale + f32(size) * 40.0;
    for (var k = 0; k < 9; k++) {
      let id = floor(q) + vec2f(f32(k % 3) - 1.0, f32(k / 3) - 1.0);
      let r = hash2(id + 5.0);
      let at = id + 0.5 + (r.xy - 0.5) * 0.7;
      let there = (at - f32(size) * 40.0) / scale;
      let raft = smoothstep(0.86, 0.945, length(there)) + 0.75 * smoothstep(0.6, 0.78, noise(there * 2.3 + 3.0));
      if (r.z > raft) { continue; }
      let radius = 0.28 + 0.3 * r.w;
      let e = (q - at) / radius;
      let rr = dot(e, e);
      if (rr < 1.0) {
        cover = max(cover, 0.16 + 0.5 * pow(rr, 3.0));
        shine = max(shine, smoothstep(0.3, 0.05, length(e - vec2f(-0.4, -0.35))));
      }
    }
  }
  return vec2f(cover, shine);
}

fn shaded(p: vec3f, bare: vec3f) -> vec3f {
  let far = length(p.xz);
  var c = bare;
  // The pot keeps the light off where it stands, and throws some of it on through the water.
  let shade = p.xz - vec2f(0.45, -0.3);
  c *= 1.0 - 0.6 * exp(-dot(shade, shade) * 0.7);
  c *= smoothstep(0.86, 1.12, far) * 0.9 + 0.1;
  let t = normalize(vec2f(0.86, 0.5));
  let along = dot(p.xz, t);
  let across = dot(p.xz, vec2f(-t.y, t.x));
  let width = 0.16 + 0.42 * abs(along - 1.55);
  let throwing = exp(-pow(across / width, 2.0)) * smoothstep(0.98, 1.1, along) * smoothstep(2.5, 1.3, along);
  c += vec3f(0.04, 0.03, 0.016) * throwing * (0.55 + 0.45 * noise(p.xz * 5.0)) * 0.2 / width;
  return c;
}

fn lit(h: Hit, at: vec3f, u: vec3f, v: vec3f, w: vec3f, d: vec3f) -> vec3f {
  let n = normalize(u * h.normal.x + v * h.normal.y + w * h.normal.z);
  let key = max(dot(n, normalize(KEY)), 0.0);
  let side = 0.35 + 0.65 * smoothstep(1.0, -0.8, at.x);
  var c = h.color * (vec3f(4.3, 4.2, 4.0) * key * side + vec3f(0.34, 0.35, 0.38) * (0.6 + 0.4 * n.y));
  let g = pow(max(dot(reflect(d, n), normalize(KEY)), 0.0), 26.0);
  return c + vec3f(0.4) * g * side * step(0.01, h.color.x);
}

/** The lentils that lie against the glass. */
fn atGlass(p: vec3f, d: vec3f) -> vec3f {
  let outward = normalize(vec3f(p.x, 0.0, p.z));
  var h: Hit;
  if (p.y < 0.13) { h = lentils(p.xz * 13.0); } else { h = lentils(vec2f(atan2(p.z, p.x) * 12.4, p.y * 13.0)); }
  return lit(h, p, vec3f(-outward.z, 0.0, outward.x), vec3f(0.0, 1.0, 0.0), outward, d) * (0.45 + 0.55 * smoothstep(0.02, 0.4, p.y));
}

/**
 * The same light while something moves, without the marching: the wall is thin and only shifts a ray, and what is
 * behind it is a plane of water, a bed of lentils and a cylinder.
 */
fn quick(start: Ray, into: bool) -> vec3f {
  var o = start.o;
  var d = start.d;
  var sum = vec3f(0.0);
  var light = vec3f(1.0);
  var wet = false;
  if (into) {
    let n = glassNormal(o);
    let c = max(-dot(n, d), 0.0);
    let f = min(0.075 + 0.92 * pow(1.0 - c, 5.0), 1.0);
    sum = f * world(o, reflect(d, n));
    light = (1.0 - f) * exp(-WALL / max(c, 0.2) * vec3f(0.34, 0.16, 0.2));
    o += d * WALL / max(c, 0.3);
    if (o.y < lentilTop(o.xz)) { return sum + light * atGlass(o, d); }
    wet = surface(o) < 0.0;
    if (wet) { d = refract(d, n, 1.0 / WATER); }
  }
  let inner = R - WALL;
  for (var k = 0; k < 4; k++) {
    let a = max(dot(d.xz, d.xz), 0.0001);
    let b = dot(o.xz, d.xz);
    var t = (-b + sqrt(max(b * b - a * (dot(o.xz, o.xz) - inner * inner), 0.0))) / a;
    let level = (waterTop() - o.y) / d.y;
    if (!wet && d.y < 0.0 && level < t) {
      let p = o + d * max(level, 0.0);
      let e = 0.004;
      let y = surface(p);
      let n = normalize(vec3f(surface(p + vec3f(e, 0.0, 0.0)) - y, e, surface(p + vec3f(0.0, 0.0, e)) - y));
      let w = froth(p);
      let side = 0.4 + 0.6 * smoothstep(1.0, -0.8, p.x);
      sum += light * (vec3f(0.34, 0.33, 0.28) * w.x + vec3f(1.3) * w.y) * side;
      let f = 0.02 + 0.98 * pow(1.0 - max(-dot(n, d), 0.0), 5.0);
      light *= 1.0 - w.x;
      sum += light * f * world(p, reflect(d, n));
      light *= 1.0 - f;
      d = refract(d, n, 1.0 / WATER);
      o = p;
      wet = true;
      continue;
    }
    if (wet) {
      var what = 0;
      if (d.y < 0.0) {
        var bed = (lentilBase() - o.y) / d.y;
        for (var i = 0; i < 2; i++) { bed = max((lentilTop(o.xz + d.xz * bed) - o.y) / d.y, 0.0); }
        if (bed < t) { t = bed; what = 1; }
      } else if (level < t) { t = level; what = 2; }
      let clear = exp(-t * vec3f(0.2, 0.26, 0.5));
      sum += light * (1.0 - clear) * vec3f(0.06, 0.055, 0.03);
      light *= clear;
      o += d * t;
      if (what == 1) {
        return sum + light * lit(lentils(o.xz * 13.0), o, vec3f(1.0, 0.0, 0.0), vec3f(0.0, 0.0, 1.0), vec3f(0.0, 1.0, 0.0), d);
      }
      if (what == 2) { d.y = -d.y; continue; }
      let n = -normalize(vec3f(o.x, 0.0, o.z));
      let on = refract(d, n, WATER);
      if (dot(on, on) < 0.5) { d = reflect(d, n); o += n * 0.002; continue; }
      return sum + light * world(o, on) * 0.92;
    }
    let p = o + d * t;
    if (p.y > H) { return sum + light * world(o, d); }
    let n = -normalize(vec3f(p.x, 0.0, p.z));
    let f = min(0.075 + 0.92 * pow(1.0 - max(-dot(n, d), 0.0), 5.0), 1.0);
    return sum + light * (f * room(reflect(d, n)) + (1.0 - f) * world(p, d));
  }
  return sum;
}

fn trace(start: Ray) -> vec3f {
  var o = start.o;
  var d = start.d;
  var light = vec3f(1.0);
  var sum = vec3f(0.0);
  /** 0 air, 1 glass, 2 water */
  var inside = 0;
  let close = select(0.002, 0.0007, uniforms.fine > 0.5);
  let most = select(6, 9, uniforms.fine > 0.5);
  let steps = select(36, 70, uniforms.fine > 0.5);
  for (var bounce = 0; bounce < most; bounce++) {
    if (max(light.x, light.y) < 0.02) { return sum; }
    var t = 0.0;
    var what = 0;
    for (var i = 0; i < steps; i++) {
      let p = o + d * t;
      let g = glass(p);
      var s = select(g, -g, inside == 1);
      what = 1;
      if (inside != 1) {
        let deep = cavity(p);
        if (deep < 0.03) {
          var top = abs(p.y - waterTop()) - 0.05;
          if (top < 0.02) { top = abs(surface(p)) * 0.8; }
          if (top < s && deep < 0.004) { s = top; what = 2; }
          var l = p.y - lentilBase() - 0.03;
          if (l < 0.02) { l = p.y - lentilTop(p.xz); }
          if (l * 0.8 < s && deep < 0.004) { s = l * 0.8; what = 3; }
        }
      }
      if (s < close) { break; }
      t += max(s, close * 1.3);
      if (t > 14.0 || (inside == 0 && d.y < 0.0 && p.y < 0.0) || (inside == 0 && p.y > 1.4 && d.y > 0.0)) { what = 0; break; }
    }
    let p = o + d * t;
    if (inside == 1) { light *= exp(-t * vec3f(0.34, 0.16, 0.2)); }
    if (inside == 2) { 
      let clear = exp(-t * vec3f(0.2, 0.26, 0.5));
      sum += light * (1.0 - clear) * vec3f(0.06, 0.055, 0.03);
      light *= clear;
    }
    if (what == 0) { return sum + light * world(o, d); }
    if (what == 3) {
      return sum + light * lit(lentils(p.xz * 13.0), p, vec3f(1.0, 0.0, 0.0), vec3f(0.0, 0.0, 1.0), vec3f(0.0, 1.0, 0.0), d);
    }
    var n: vec3f;
    var to = 1;
    if (what == 2) {
      let e = 0.004;
      let y = surface(p);
      n = normalize(vec3f(surface(p + vec3f(e, 0.0, 0.0)) - y, e, surface(p + vec3f(0.0, 0.0, e)) - y));
      to = select(2, 0, inside == 2);
    } else {
      n = glassNormal(p);
      if (inside == 1) {
        to = 0;
        if (cavity(p) < 0.01) {
          if (p.y < lentilTop(p.xz)) {
            return sum + light * atGlass(p, d);
          }
          if (surface(p) < 0.0) { to = 2; }
        }
      }
    }
    if (dot(n, d) > 0.0) { n = -n; }
    if (what == 2) {
      let b = froth(p);
      let side = 0.4 + 0.6 * smoothstep(1.0, -0.8, p.x);
      sum += light * (vec3f(0.34, 0.33, 0.28) * b.x + vec3f(1.3) * b.y) * side;
      light *= 1.0 - b.x;
    }
    let index = array<f32, 3>(1.0, GLASS, WATER);
    let eta = index[inside] / index[to];
    let cosine = -dot(n, d);
    let back = reflect(d, n);
    let on = refract(d, n, eta);
    if (dot(on, on) < 0.5) {
      o = p + n * 0.003;
      d = back;
      continue;
    }
    let f0 = pow((index[inside] - index[to]) / (index[inside] + index[to]), 2.0);
    let c = select(cosine, sqrt(max(1.0 - eta * eta * (1.0 - cosine * cosine), 0.0)), eta > 1.0);
    let f = f0 + (1.0 - f0) * pow(1.0 - c, 5.0);
    sum += light * f * world(p, back);
    light *= 1.0 - f;
    o = p - n * 0.003;
    d = on;
    inside = to;
  }
  return sum + light * world(o, d) * 0.5;
}

/** A cheaper pot for its reflection in the hob. */
fn mirrored(o: vec3f, d: vec3f) -> vec4f {
  var t = 0.0;
  for (var i = 0; i < 40; i++) {
    let p = o + d * t;
    let s = cup(vec2f(length(p.xz), p.y), R, 0.015, H, 0.24);
    if (s < 0.002) {
      let n = normalize(vec3f(p.x, 0.0, p.z));
      let f = 0.04 + 0.9 * pow(1.0 - max(-dot(n, d), 0.0), 5.0);
      let shine = room(reflect(d, n)) * f;
      let side = 0.35 + 0.65 * smoothstep(1.0, -0.8, p.x);
      let deep = smoothstep(lentilTop(p.xz) + 0.03, lentilTop(p.xz) - 0.03, p.y);
      let grain = lentils(vec2f(atan2(p.z, p.x) * 12.4, p.y * 13.0)).color;
      let body = mix(vec3f(0.035, 0.036, 0.035), (grain * 0.6 + vec3f(0.05, 0.045, 0.018)) * 2.0 * side, deep);
      return vec4f(shine + body, 1.0);
    }
    t += s;
    if (t > 6.0) { break; }
  }
  return vec4f(0.0);
}

fn see(at: vec2f) -> vec3f {
  let ray = look(at, vec3f(0.0, 0.52, 0.0), 1.0);
  let eye = ray.o;
  let d = ray.d;
  // Nothing is worth following far from the pot.
  let near = cross(vec3f(0.0, 0.6, 0.0) - eye, d);
  if (dot(near, near) < 2.6) {
    var t = 5.4;
    for (var i = 0; i < 60; i++) {
      let s = glass(eye + d * t);
      if (s < 0.001) {
        // Over the rim: the water may come before the glass at the back.
        let p = eye + d * t;
        let over = dot(p.xz, d.xz) > 0.0 && length(p.xz) < R - 0.4 * WALL;
        if (over) {
          let level = (waterTop() + 0.05 - eye.y) / d.y;
          if (length(eye.xz + d.xz * level) < R - WALL) { t = min(t, level); }
        }
        let body = p.y < H - 0.075 && length(p.xz) < R + 0.012;
        if (uniforms.fine < 0.5 && body) { return quick(Ray(eye + d * (t - select(0.0, 0.01, over)), d), !over); }
        return trace(Ray(eye + d * (t - 0.01), d));
      }
      t += s;
      if (t > 11.0) { break; }
    }
  }
  var c = world(eye, d);
  if (d.y < 0.0) {
    let p = eye - d * (eye.y / d.y);
    if (abs(p.x) > 1.3 || p.z < -0.6) { return c; }
    let mirror = vec3f(d.x, -d.y, d.z);
    let m = mirrored(p, mirror);
    let f = 0.05 + 0.6 * pow(1.0 - mirror.y, 5.0);
    c = mix(c, hob(p) + m.rgb * f * 2.2, m.a);
  }
  return c;
}
`,
};

const BUTTER: Scene = {
  // A packet of 240 g; the piece that is cut off is what the step needs.
  amount: (guests) => guests,
  source: /* wgsl */ `${STAGE}${SOLID}
const TOP = 0.42;
const ABOUT = vec3f(0.0, 0.0, 0.0);
const LONG = 1.24;
fn about() -> vec3f { return vec3f(0.04, 0.13, 0.0); }
fn near() -> f32 { return 1.62; }

/** Turned a little on the hob. */
fn turned(p: vec3f) -> vec3f { return vec3f(p.x * 0.956 - p.z * 0.292, p.y, p.x * 0.292 + p.z * 0.956); }
fn cutAt() -> f32 { return LONG * (uniforms.amount / 12.0 - 0.5); }
fn block(p: vec3f, a: f32, b: f32) -> f32 {
  let half = vec3f((b - a) * 0.5, 0.17, 0.32);
  let box = abs(p - vec3f((a + b) * 0.5, 0.2, 0.0)) - half;
  let away = length(max(box, vec3f(0.0)));
  if (away > 0.05) { return away - 0.01; }
  let sag = 0.012 * (noise(p.xz * 3.7 + p.y * 2.0) - 0.5);
  let q = abs(p - vec3f((a + b) * 0.5, 0.2, 0.0)) - half + 0.02 + sag;
  return length(max(q, vec3f(0.0))) + min(max(q.x, max(q.y, q.z)), 0.0) - 0.02;
}
/** The rest stands a little away from the piece, and not quite straight. */
fn rest(p: vec3f) -> vec3f {
  let o = p - vec3f(cutAt() + 0.13, 0.0, 0.0);
  return vec3f(o.x * 0.9976 - o.z * 0.07, o.y, o.x * 0.07 + o.z * 0.9976);
}
fn blocks(p: vec3f) -> vec2f {
  let c = cutAt();
  let piece = block(p, -LONG * 0.5, c);
  let left = LONG * 0.5 - c;
  if (left < 0.05) { return vec2f(piece, 0.0); }
  let other = block(rest(p), 0.0, left);
  return select(vec2f(piece, 0.0), vec2f(other, 1.0), other < piece);
}
/** The wrapper it lies on: paper that keeps the folds of the block. */
fn paperHeight(p: vec2f) -> f32 {
  let q = p * 2.3 + 0.35 * noise(p * 3.0);
  var h = 0.026 * abs(noise(q) - 0.5) + 0.014 * abs(noise(q * 2.3 + 9.0) - 0.5);
  h += 0.012 * exp(-abs(abs(p.y) - 0.47) * 40.0) + 0.012 * exp(-abs(abs(p.x - 0.05) - 0.86) * 40.0);
  let out = max(abs(p.x - 0.05) - 0.86, abs(p.y) - 0.47);
  return h + 0.13 * max(out, 0.0) * (0.4 + noise(p * 1.7 + 4.0)) + 0.014;
}
fn paper(p: vec3f) -> f32 {
  let q = abs(p.xz - vec2f(0.05, 0.0)) - vec2f(1.03, 0.62) - 0.012 * noise(p.xz * 9.0);
  let side = max(q.x, q.y);
  if (p.y > 0.11) { return p.y - 0.08; }
  if (side > 0.05) { return side; }
  return max(abs(p.y - paperHeight(p.xz)) - 0.003, side) * 0.7;
}
fn thing(world: vec3f) -> f32 {
  let p = turned(world);
  return min(blocks(p).x, paper(p));
}
fn skin(world: vec3f, n: vec3f) -> Skin {
  let p = turned(world);
  let b = blocks(p);
  if (b.x > paper(p)) {
    // Greaseproof: white, a shade of butter where the block has lain, a mark every 20 g.
    var c = vec3f(0.5, 0.5, 0.49);
    let grease = smoothstep(0.09, -0.06, max(abs(p.x) - 0.62, abs(p.z) - 0.33) + 0.12 * (noise(p.xz * 5.0) - 0.5));
    c = mix(c, vec3f(0.46, 0.41, 0.27), grease * 0.8);
    let unit = LONG / 12.0;
    let k = (p.x + LONG * 0.5) / unit;
    let mark = abs(fract(k + 0.5) - 0.5) * unit;
    let long = select(0.045, 0.085, abs(fract(k / 3.0 + 0.5) - 0.5) < 0.1);
    let on = smoothstep(0.006, 0.003, mark) * step(0.375, p.z) * step(p.z, 0.375 + long) * step(-0.3, k) * step(k, 12.3);
    c = mix(c, vec3f(0.03, 0.055, 0.12), on * 0.85);
    return Skin(c, 0.12 * vec3f(noise(p.xz * 60.0) - 0.5, 0.0, noise(p.xz * 60.0 + 7.0) - 0.5), 0.25, 0.12);
  }
  var q = p;
  if (b.y > 0.5) { q = rest(p); }
  var c = vec3f(0.86, 0.64, 0.25);
  // The skin is a shade deeper than the inside; the knife leaves fine lines on the cut.
  let isCut = smoothstep(0.7, 0.95, abs(turned(n).x));
  let bend = q.y * 90.0 + 7.0 * noise(vec2f(q.z * 5.0, q.y * 3.0));
  let drag = (noise(vec2f(bend, q.z * 2.0)) - 0.5) * isCut;
  c *= mix(vec3f(0.96, 0.92, 0.84), vec3f(1.0), isCut);
  c *= 0.97 + 0.06 * noise(q.xz * 7.0 + q.y * 5.0);
  let dent = vec3f(noise(q.xz * 9.0) - 0.5, 0.0, noise(q.xz * 9.0 + 20.0) - 0.5) * 0.12;
  let grain = vec3f(noise(q.xz * 48.0 + q.y * 31.0) - 0.5, noise(q.zy * 48.0) - 0.5, noise(q.xy * 48.0) - 0.5) * 0.05;
  return Skin(c, dent * (1.0 - isCut) + grain + vec3f(0.0, drag * 0.28, 0.0), 0.62, 0.42);
}
`,
};

const LEMON: Scene = {
  // Halves.
  amount: (guests) => Math.max(1, Math.round(guests / 2)),
  source: /* wgsl */ `${STAGE}${SOLID}
const TOP = 0.66;
const ABOUT = vec3f(0.0, 0.0, 0.0);
const WIDE = 0.33;
const DEEP = 0.41;

/** Where each half lies, in the order in which they come. */
fn slot(i: i32) -> vec2f {
  let all = array<vec2f, 6>(vec2f(0.0, 0.12), vec2f(0.76, 0.0), vec2f(-0.75, -0.04), vec2f(0.4, -0.72), vec2f(-0.4, -0.74), vec2f(1.14, -0.78));
  return all[i];
}
fn how(values: array<f32, 6>) -> f32 {
  let k = clamp(uniforms.amount - 1.0, 0.0, 5.0);
  let i = i32(floor(k));
  return mix(values[i], values[min(i + 1, 5)], k - f32(i));
}
fn about() -> vec3f {
  return vec3f(how(array<f32, 6>(0.0, 0.38, 0.0, 0.05, 0.0, 0.2)), 0.26, how(array<f32, 6>(0.1, 0.05, 0.0, -0.2, -0.3, -0.35)));
}
fn near() -> f32 { return how(array<f32, 6>(1.75, 1.6, 1.3, 1.2, 1.15, 1.05)); }

/** The way its cut looks. */
fn faces(i: i32) -> vec3f {
  let r = hash2(vec2f(f32(i) + 3.0, 8.0));
  return normalize(vec3f((r.x - 0.5) * 0.7, 0.62 + 0.25 * r.y, 0.8));
}
fn middle(i: i32) -> vec3f {
  let a = faces(i);
  let s = slot(i);
  let out = pow(1.0 - clamp(uniforms.amount - f32(i), 0.0, 1.0), 1.4) * 3.4;
  let y = sqrt(WIDE * WIDE * (1.0 - a.y * a.y) + DEEP * DEEP * a.y * a.y);
  return vec3f(s.x + out * select(1.0, -1.0, s.x < -0.1), y - 0.004, s.y);
}
fn half(p: vec3f, i: i32) -> f32 {
  let q = p - middle(i);
  let a = faces(i);
  let along = dot(q, a);
  let across = length(q - a * along);
  // An egg with the knob of the stalk's end.
  let e = vec2f(across / WIDE, along / DEEP);
  let k = length(e);
  let egg = (k - 1.0) * k / max(length(e / vec2f(WIDE, DEEP)), 0.001);
  let knob = length(vec2f(across, along + DEEP * 0.97)) - 0.055;
  return max(soft(egg, knob, 0.12), along - 0.004 * smoothstep(0.9, 0.7, e.x));
}
fn which(p: vec3f) -> vec2f {
  var best = vec2f(9.0, 0.0);
  for (var i = 0; i < 6; i++) {
    if (f32(i) >= uniforms.amount - 0.001) { break; }
    let ball = length(p - middle(i)) - 0.46;
    if (ball > best.x) { continue; }
    let d = select(half(p, i), ball + 0.03, ball > 0.12);
    if (d < best.x) { best = vec2f(d, f32(i)); }
  }
  return best;
}
fn thing(p: vec3f) -> f32 { return which(p).x * 0.85; }

fn skin(p: vec3f, n: vec3f) -> Skin {
  let i = i32(which(p).y);
  let a = faces(i);
  let q = p - middle(i);
  let u = normalize(cross(a, vec3f(0.0, 1.0, 0.1)));
  let v = cross(a, u);
  let f = vec2f(dot(q, u), dot(q, v)) / WIDE;
  let r = length(f);
  if (dot(n, a) < 0.75 || r > 0.965) {
    // Peel: pores set in a wax.
    let w = vec2f(atan2(f.y, f.x) * 4.0, dot(q, a) / WIDE * 5.0) * 4.2;
    let pore = vec2f(noise(w), noise(w + 13.0)) - 0.5;
    var c = mix(vec3f(0.8, 0.43, 0.012), vec3f(0.86, 0.52, 0.025), noise(w * 0.2));
    c *= 0.93 + 0.1 * noise(w);
    return Skin(c, (u * pore.x + v * pore.y + a * pore.y) * 0.16, 0.3, 0.7);
  }
  // The core is never quite in the middle.
  let g0 = f - (hash2(vec2f(f32(i), 4.0)).xy - 0.5) * 0.16 * (1.0 - r);
  let turn = atan2(g0.y, g0.x) / 6.28318 + 0.5 + 0.006 * (noise(f * 6.0) - 0.5);
  let many = 9.0 + f32(i % 2);
  let s = turn * many + 0.3 * sin(turn * 6.28318 * 2.0 + f32(i)) + 0.2 * sin(turn * 6.28318 * 3.0 + f32(i) * 2.0);
  let cell = floor(s);
  let inCell = abs(fract(s) - 0.5);
  // How far a point is from the skins between the segments, from the pith and from the core.
  let skinAway = (0.5 - inCell) / many * 6.28318 * r;
  let rim = 0.89 + 0.02 * noise(vec2f(turn * 14.0, f32(i))) - 0.05 * smoothstep(0.07, 0.0, skinAway);
  let away = min(min(skinAway - 0.004 - 0.007 * noise(f * 9.0), rim - r), r - 0.05 - 0.05 * noise(f * 14.0));
  let flesh = smoothstep(-0.004, 0.012, away);
  // The juice sacs: long drops that point to the core.
  var sac = 0.0;
  var lean = vec2f(0.0);
  var tone = 0.5;
  for (var layer = 0; layer < 2; layer++) {
    let g = vec2f((fract(s) - 0.5) / many * 6.28318 * r * 19.0, r * 6.2 + f32(layer) * 0.5) + cell * vec2f(31.0, 7.0) + f32(layer) * 19.0;
    for (var k = 0; k < 9; k++) {
      let id = floor(g) + vec2f(f32(k % 3) - 1.0, f32(k / 3) - 1.0);
      let h = hash2(id);
      let e = (g - id - 0.5 - (h.xy - 0.5) * 0.7) / vec2f(0.52, 0.95);
      let up = 1.0 - dot(e, e) + h.z * 0.35;
      if (up > sac && dot(e, e) < 1.0) { sac = up; lean = e; tone = h.w; }
    }
  }
  let radial = f / max(r, 0.001);
  let aside = vec2f(-radial.y, radial.x);
  var c = mix(vec3f(0.6, 0.36, 0.035), vec3f(0.86, 0.64, 0.17), clamp(sac * 0.85, 0.0, 1.0));
  c *= 0.8 + 0.3 * tone;
  // Deep, clear flesh: darker toward the skins, each segment a little its own.
  c *= 0.8 + 0.2 * hash2(vec2f(cell, f32(i) + 40.0)).x + 0.12 * noise(f * 4.0);
  c = mix(c * vec3f(0.86, 0.72, 0.5), c, smoothstep(0.0, 0.07, away));
  c = mix(c, vec3f(0.86, 0.72, 0.34), 0.4 * smoothstep(0.014, 0.0, away));
  let pith = mix(vec3f(0.74, 0.68, 0.49), vec3f(0.88, 0.68, 0.16), smoothstep(0.925, 0.965, r));
  c = mix(pith, c, flesh);
  let bumped = (radial * lean.y * 0.3 + aside * lean.x * 0.5) * flesh + radial * 0.3 * smoothstep(0.02, 0.0, abs(away)) * 0.5;
  return Skin(c, u * bumped.x * 0.85 + v * bumped.y * 0.85, 0.5, mix(0.2, 2.6, flesh));
}
`,
};

const BOWL: Scene = {
  source: /* wgsl */ `${STAGE}${LENTILS}${SOLID}
const TOP = 0.8;
const ABOUT = vec3f(0.0, 0.0, 0.0);
const RIM = 0.56;
fn about() -> vec3f { return vec3f(0.0, 0.3, 0.0); }
fn near() -> f32 { return 1.32; }

fn clay(p: vec3f) -> f32 {
  let q = vec2f(length(p.xz), p.y);
  let wob = 0.006 * sin(atan2(p.z, p.x) * 3.0 + 1.0);
  let e = (q - vec2f(0.0, 0.62)) / vec2f(0.9, 0.58);
  let k = length(e);
  let shell = abs((k - 1.0) * k / max(length(e / vec2f(0.9, 0.58)), 0.001)) - 0.026;
  var d = -soft(-shell, -(p.y - RIM - wob), 0.03);
  let foot = max(abs(q.x - 0.36) - 0.03, abs(q.y - 0.05) - 0.05);
  return soft(d, foot, 0.05);
}
fn spoonful(p: vec2f) -> f32 {
  let q = p - vec2f(0.1, 0.02);
  let r = length(q);
  let a = atan2(q.y, q.x);
  // Left by a spoon: a swirl that rises to a tip.
  let swirl = sin(a - r * 24.0) * 0.02 * smoothstep(0.02, 0.1, r) * smoothstep(0.34, 0.24, r);
  let body = 0.115 * pow(max(1.0 - pow(r / (0.36 + 0.025 * sin(a * 2.0 + 0.6)), 2.4), 0.0), 0.55);
  return body + swirl + 0.035 * exp(-r * r * 260.0);
}
fn heap(p: vec2f) -> f32 {
  let r = length(p);
  return 0.43 + 0.1 * smoothstep(0.85, 0.0, r) + 0.03 * (noise(p * 5.0) - 0.5) + 0.018 * (noise(p * 14.0) - 0.5);
}
fn food(p: vec3f) -> vec2f {
  let r = length(p.xz);
  let e = vec2f(r / 0.9, (p.y - 0.62) / 0.58);
  let inside = (length(e) - 1.0) * 0.55;
  if (inside > 0.06) { return vec2f(inside, 0.0); }
  let base = heap(p.xz);
  let l = max((p.y - base) * 0.75, inside);
  let s = spoonful(p.xz);
  if (s < 0.004) { return vec2f(l, 0.0); }
  let y = (p.y - 0.49 - s) * 0.33;
  return select(vec2f(l, 0.0), vec2f(y, 1.0), y < l);
}
fn thing(p: vec3f) -> f32 {
  let c = clay(p) * 0.85;
  return min(c, food(p).x);
}
fn skin(p: vec3f, n: vec3f) -> Skin {
  let f = food(p);
  if (clay(p) * 0.85 < f.x) {
    // A grey blue glaze, thin and brown where it ran off the rim, with iron specks.
    let a = atan2(p.z, p.x);
    var c = mix(vec3f(0.23, 0.285, 0.33), vec3f(0.3, 0.35, 0.385), noise(vec2f(a * 5.0, p.y * 9.0)));
    let rim = smoothstep(RIM - 0.05 - 0.02 * noise(vec2f(a * 14.0, 1.0)), RIM - 0.005, p.y);
    c = mix(c, vec3f(0.17, 0.085, 0.04), rim * 0.85);
    c = mix(c, vec3f(0.2, 0.13, 0.085), smoothstep(0.12, 0.09, p.y));
    let g = vec2f(a * 26.0, p.y * 30.0);
    let h = hash2(g);
    let speck = smoothstep(0.32 * h.w, 0.1 * h.w, length(fract(g) - 0.5 - (h.xy - 0.5) * 0.5)) * step(0.72, h.z);
    c = mix(c, vec3f(0.05, 0.03, 0.02), speck * 0.8);
    let throwing = (noise(vec2f(p.y * 46.0, a * 0.6)) - 0.5) * 0.1;
    return Skin(c, vec3f(0.0, throwing, 0.0), 0.05, 0.9 * smoothstep(0.1, 0.16, p.y));
  }
  // Pepper, coarse, over everything.
  var pepper = 0.0;
  var bump = vec3f(0.0);
  var kind = 0.0;
  for (var size = 0; size < 2; size++) {
    let g = p.xz * select(24.0, 46.0, size == 1) + f32(size) * 30.0;
    let h = hash2(g);
    let e = fract(g) - 0.5 - (h.xy - 0.5) * 0.7;
    let turn = h.w * 6.28;
    let o = abs(vec2f(dot(e, vec2f(cos(turn), sin(turn))), dot(e, vec2f(-sin(turn), cos(turn)))));
    let grain = max(o.x + o.y * 0.6, o.y * 1.2) - 0.07 - 0.15 * h.w * h.w;
    let sown = step(h.z, 0.3 * smoothstep(0.75, 0.1, length(p.xz - vec2f(0.08, 0.0))));
    let on = smoothstep(0.05, -0.02, grain) * sown;
    if (on > pepper) { pepper = on; kind = h.x; bump = vec3f(e.x, 0.2, e.y) * 1.6; }
  }
  let ground = mix(vec3f(0.025, 0.018, 0.012), vec3f(0.16, 0.1, 0.055), step(0.7, kind));
  if (f.y > 0.5) {
    let c = vec3f(0.83, 0.82, 0.78);
    return Skin(mix(c, ground, pepper), bump * pepper * 0.5, mix(0.5, 0.0, pepper), 0.55);
  }
  let l = lentils(p.xz * 13.0);
  let nearSpoon = smoothstep(0.42, 0.3, length(p.xz - vec2f(0.1, 0.02)));
  let c = mix(l.color, vec3f(0.115, 0.075, 0.032) * dot(l.color, vec3f(5.0)), 0.55) * 1.7 * (1.0 - 0.25 * nearSpoon);
  return Skin(mix(c, ground, pepper * 0.8), vec3f(l.normal.x, 0.0, l.normal.y) * 1.5, 0.12, 0.8 * smoothstep(0.02, 0.06, l.color.x));
}
`,
};

function Picture(props: { cooking: Cooking; scene: Scene; index: number; current: boolean }) {
  const wanted = () => props.scene.amount?.(props.cooking.guests()) ?? 0;
  let shown = wanted();
  const amount = createAnimatedValue(shown);
  const still = signal(true);
  const ready = signal(false);
  let later: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(later));
  effect(() => {
    const to = wanted();
    if (to === shown) return;
    clearTimeout(later);
    if (props.current && !reduceMotion()) {
      still.set(false);
      shown = to;
      amount.spring(to, SPRING).then(({ finished }) => finished && still.set(true));
    } else {
      // Nobody looks at it: it is drawn once, after the last press, and not at the same time as the others.
      later = setTimeout(
        () => {
          amount.set(to);
          still.set(true);
          shown = to;
        },
        props.current ? 0 : 500 + props.index * 120,
      );
    }
  });
  return (
    <Shader
      accessibilityElementsHidden
      source={props.scene.source}
      uniforms={{ amount, fine: still() ? 1 : 0, page: PAGE }}
      renderScale={still() ? 1 : Math.min(1, MOVING / pixelRatio())}
      onReady={() => ready.set(true)}
      style={{ ...PICTURE, opacity: ready() ? 1 : 0, ...QUICK }}
    />
  );
}
/** Pixels for each point that are drawn while the amount moves. */
const MOVING = 1.4;
const PICTURE: ViewStyle = { flex: 1, minHeight: 0, marginTop: 4, marginBottom: 6, marginHorizontal: -24, pointerEvents: "none" };

/** For a step without a picture: how much, to be read from the other side of the kitchen, over the hob's glow. */
function Large(props: { cooking: Cooking; amounts: { amount: string; of?: string }[]; type: number }) {
  const height = signal(300);
  const size = () => Math.round(Math.min(props.type * 2.9, height() * 0.5));
  return (
    <Shader
      onLayout={(e) => height.set(e.bounds.size.height)}
      accessibilityElementsHidden
      source={GLOW}
      uniforms={{ fine: 1, page: PAGE }}
      style={{ ...PICTURE, flexDirection: "row", justifyContent: "center", alignItems: "center", gap: 36 }}
    >
      {props.amounts.map((a) => {
        const words = () => amount(a.amount, props.cooking.guests()).split(" ");
        return (
          <View style={{ alignItems: "center" }}>
            <Text
              style={{
                fontSize: size(),
                lineHeight: size() * 1.04,
                fontWeight: "600",
                letterSpacing: -size() * 0.035,
                color: INK,
                fontVariant: ["tabular-nums"],
              }}
            >
              {words()[0]}
            </Text>
            <Text style={{ ...LABEL, color: INK }}>{[...words().slice(1), a.of].filter(Boolean).join(" ")}</Text>
          </View>
        );
      })}
    </Shader>
  );
}

const STEPS: Step[] = [
  { picture: POT, text: "Boil {lentils} of green lentils in {water} of salted water until soft.", timer: { name: "Lentils", seconds: 18 * 60 } },
  { large: [{ amount: "onions" }], text: "Peel {onions} and slice into thin rings." },
  { picture: BUTTER, text: "Melt {butter} of butter over medium heat. Add the onions and let them brown slowly.", timer: { name: "Onions", seconds: 12 * 60 } },
  {
    large: [{ amount: "garlic", of: "of garlic" }, { amount: "cumin", of: "of cumin" }],
    text: "Push the onions aside. Fry {garlic} of garlic and {cumin} of cumin until you smell them.",
    timer: { name: "Garlic", seconds: 20 },
  },
  { picture: LEMON, text: "Drain the lentils and stir them in with the juice of {lemon}." },
  { picture: BOWL, text: "Serve with {yoghurt} of yoghurt and plenty of black pepper." },
];

// ---------------------------------------------------------------------------------
// The steps

/** A step's own timer, to be read from the other side of the kitchen. */
function Running(props: { cooking: Cooking; index: number; onRef: (pause: ViewRef) => void; onClear: () => void }) {
  const { cooking, index } = props;
  const left = () => (cooking.of(index) ? cooking.left(cooking.of(index)!) : 0);
  const paused = () => cooking.of(index)?.since === undefined;
  const button: ViewStyle = {
    height: 48,
    paddingHorizontal: 20,
    borderRadius: 24,
    justifyContent: "center",
    backgroundColor: STEEL,
    ...QUICK,
  };
  return (
    <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 8 }}>
      <Text
        accessibilityElementsHidden
        style={{
          flex: 1,
          fontSize: 58,
          lineHeight: 60,
          fontWeight: "600",
          letterSpacing: -2,
          color: left() === 0 ? EMBER : BUTTERY,
          fontVariant: ["tabular-nums"],
        }}
      >
        {left() === 0 ? "Ready" : time(left())}
      </Text>
      <If when={left() > 0}>
        <Button
          ref={(r: ViewRef) => props.onRef(r)}
          onPress={() => cooking.pause(index)}
          style={button}
          activeStyle={{ scale: 0.96 }}
          focusVisibleStyle={FOCUS}
        >
          <Text style={{ ...LABEL, color: INK }}>{paused() ? "Go on" : "Pause"}</Text>
        </Button>
      </If>
      <If when={left() === 0 || paused()}>
        <Button
          onPress={() => {
            cooking.stop(index);
            props.onClear();
          }}
          style={button} activeStyle={{ scale: 0.96 }} focusVisibleStyle={FOCUS}>
          <Text style={{ ...LABEL, color: INK }}>Clear</Text>
        </Button>
      </If>
    </View>
  );
}

function StepPage(props: {
  cooking: Cooking;
  index: number;
  height: number;
  type: number;
  scrolled: ReturnType<typeof createAnimatedValue>;
  current: boolean;
  /** Its picture may be drawn; the next step's waits until this one's is there. */
  drawn: boolean;
  onOpen: () => void;
}) {
  const { cooking, index } = props;
  const step = cooking.steps[index];
  const running = () => cooking.of(index);
  // Starting and clearing swap the buttons: the focus goes on to the one that comes.
  let start: ViewRef | undefined;
  let pause: ViewRef | undefined;
  let focusing: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(focusing));
  // The step that is open is dark, its neighbours are not yet; the finger moves between the two.
  const color = () =>
    props.scrolled.interpolate({
      inputRange: [(index - 1) * props.height, index * props.height, (index + 1) * props.height],
      outputRange: [GRAY, INK, GRAY],
      extrapolate: "clamp",
    });
  return (
    <View style={{ height: props.height, paddingTop: 22 }}>
      <Text style={NOTE}>
        Step {index + 1} of {cooking.steps.length}
      </Text>
      <Text
        role="header"
        style={{
          marginTop: 8,
          fontSize: props.type,
          lineHeight: Math.round(props.type * 1.24),
          fontWeight: "500",
          letterSpacing: -props.type * 0.022,
          color: color(),
        }}
      >
        {step.text
          .split(/[{}]/)
          .map((part, i) => (i % 2 ? <Text style={{ fontWeight: "700" }}>{amount(part, cooking.guests())}</Text> : part))}
      </Text>
      <If when={step.timer !== undefined}>
        <View style={{ marginTop: 26, height: 60, flexDirection: "row", alignItems: "center" }}>
          <If when={!running()}>
            <View sharedElement={`timer-${index}`} sharedTransition={SPRING} style={{ borderRadius: BAR / 2 }}>
              <Button
                ref={(r: ViewRef) => (start = r)}
                disabled={!props.current}
                onPress={() => {
                  cooking.start(index);
                  focusing = setTimeout(() => pause?.focus(), 0);
                }}
                style={{
                  height: 60,
                  paddingLeft: 20,
                  paddingRight: 26,
                  borderRadius: 30,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 10,
                  backgroundColor: BUTTERY,
                }}
                activeStyle={{ opacity: 0.8 }}
                focusVisibleStyle={FOCUS}
              >
                <Icon name="timer" size={24} color={DARK} />
                <Text style={{ ...LABEL, fontSize: 19, color: DARK }}>
                  Start {step.timer!.seconds < 60 ? `${step.timer!.seconds} seconds` : `${step.timer!.seconds / 60} minutes`}
                </Text>
              </Button>
            </View>
          </If>
          <If when={running() !== undefined}>
            <Running
              cooking={cooking}
              index={index}
              onRef={(r) => (pause = r)}
              onClear={() => (focusing = setTimeout(() => start?.focus(), 0))}
            />
          </If>
        </View>
      </If>
      <If when={props.drawn && step.picture !== undefined}>
        <Picture cooking={cooking} scene={step.picture!} index={index} current={props.current} />
      </If>
      <If when={props.drawn && step.large !== undefined}>
        <Large cooking={cooking} amounts={step.large!} type={props.type} />
      </If>
      {/* A press on the step that peeks in opens it; the keyboard and screen readers have Next step. */}
      <If when={!props.current}>
        <View
          accessibilityElementsHidden
          focusable={false}
          onPress={() => props.onOpen()}
          style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, cursor: "pointer" }}
        />
      </If>
    </View>
  );
}

function Steps(props: {
  cooking: Cooking;
  at: number;
  onAt: (step: number) => void;
  onGo: (step: number) => void;
  onRef: (ref: ScrollRef) => void;
  width: number;
  onPage: (height: number) => void;
}) {
  const viewport = signal(600);
  const page = () => Math.max(240, viewport() - PEEK);
  const scrolled = createAnimatedValue(0);
  const drawn = signal(0);
  effect(() => {
    const next = props.at + 1;
    const wait = setTimeout(() => next > drawn() && drawn.set(next), 500);
    cleanup(() => clearTimeout(wait));
  });
  /** Where the finger took hold. */
  let from = 0;
  let last = { y: 0, t: 0 };
  /** Points per millisecond, over the last moves. */
  let speed = 0;
  /** As large as the longest step allows. */
  const type = () => Math.round(Math.min(44, Math.max(26, Math.min(props.width / 9.4, page() / 13.5))));
  return (
    <View
      style={{ flex: 1 }}
      onLayout={(e) => {
        viewport.set(e.bounds.size.height);
        props.onPage(page());
      }}
    >
      <Scroll
        ref={props.onRef}
        style={{ flex: 1 }}
        scrollbar={false}
        scrollValue={scrolled}
        snapToInterval={page()}
        disableIntervalMomentum
        decelerationRate="fast"
        fadingEdgeLength={{ start: 24, end: 14 }}
        onScrollDragStart={(e) => (from = Math.round(e.offset.y / page()))}
        // A quick swipe turns the page by itself; a slow short one is meant as well.
        onScrollDragEnd={(e) => {
          const moved = e.offset.y - from * page();
          if (Math.abs(moved) > 48 && Math.abs(speed) < 0.45) props.onGo(from + Math.sign(moved));
        }}
        onScroll={(e) => {
          const now = Date.now();
          if (now > last.t) speed = speed * 0.4 + ((e.offset.y - last.y) / (now - last.t)) * 0.6;
          last = { y: e.offset.y, t: now };
          props.onAt(Math.min(props.cooking.steps.length - 1, Math.max(0, Math.round(e.offset.y / page()))));
        }}
        contentStyle={{ paddingBottom: PEEK, paddingHorizontal: 24, alignItems: "center" }}
      >
        <View style={{ width: "100%", maxWidth: COLUMN }}>
          {props.cooking.steps.map((_, i) => (
            <StepPage
              cooking={props.cooking}
              index={i}
              height={page()}
              type={type()}
              scrolled={scrolled}
              current={props.at === i}
              drawn={i <= drawn()}
              onOpen={() => props.onGo(i)}
            />
          ))}
        </View>
      </Scroll>
    </View>
  );
}

// ---------------------------------------------------------------------------------
// The bar

/** `tight` leaves out the button when three or more share the bar; the step has it too. */
function TimerPill(props: { cooking: Cooking; timer: Timer; tight: boolean; onOpen: () => void }) {
  const { cooking } = props;
  const timer = () => cooking.of(props.timer.step) ?? props.timer;
  const ready = () => cooking.left(timer()) === 0;
  const ink = () => (ready() ? EMBER : BUTTERY);
  return (
    <View
      sharedElement={`timer-${props.timer.step}`}
      sharedTransition={SPRING}
      style={{
        flex: 1,
        maxWidth: 260,
        height: BAR,
        borderRadius: BAR / 2,
        flexDirection: "row",
        alignItems: "center",
        backgroundColor: ready() ? "#3a231b" : AMBER,
        overflow: "hidden",
        ...QUICK,
      }}
    >
      <Button
        accessibilityLabel={`${timer().name}, ${ready() ? "ready" : `${time(cooking.left(timer()))} left`}. Go to its step`}
        onPress={() => props.onOpen()}
        style={{ flex: 1, height: BAR, paddingLeft: props.tight ? 16 : 18, justifyContent: "center", borderRadius: BAR / 2 }}
        activeStyle={{ opacity: 0.6 }}
        focusVisibleStyle={{ ...FOCUS, outlineOffset: -3 }}
      >
        <Text style={{ ...NOTE, fontSize: 13, lineHeight: 17, color: ink() }}>{timer().name}</Text>
        <Text style={{ ...LABEL, lineHeight: 21, color: ink() }}>{ready() ? "Ready" : time(cooking.left(timer()))}</Text>
      </Button>
      <If when={!props.tight}>
        <Button
          accessibilityLabel={
            ready() ? `Clear ${timer().name}` : timer().since === undefined ? `Go on with ${timer().name}` : `Pause ${timer().name}`
          }
          onPress={() => (ready() ? cooking.stop(timer().step) : cooking.pause(timer().step))}
          style={{ width: 48, height: BAR, alignItems: "center", justifyContent: "center", borderRadius: 24 }}
          activeStyle={{ opacity: 0.5 }}
          focusVisibleStyle={{ ...FOCUS, outlineOffset: -4 }}
        >
          <Icon name={ready() ? "close" : timer().since === undefined ? "play" : "pause"} size={22} color={ink()} />
        </Button>
      </If>
    </View>
  );
}

function Cook(props: { steps: Step[] }) {
  const cooking = createCooking(props.steps);
  const at = signal(0);
  const width = signal(390);
  let page = 500;
  let scroll: ScrollRef | undefined;
  const go = (step: number) => {
    const to = Math.min(props.steps.length - 1, Math.max(0, step));
    scroll?.scrollTo({ y: to * page, animated: !reduceMotion() });
    if (to !== at()) announce(`Step ${to + 1} of ${props.steps.length}. ${spoken(props.steps[to], cooking.guests())}`);
  };
  const last = () => at() === props.steps.length - 1;
  const onKey = (key: string) => {
    if (key === "ArrowDown" || key === "PageDown") go(at() + 1);
    if (key === "ArrowUp" || key === "PageUp") go(at() - 1);
  };
  return (
    <View
      onLayout={(e) => width.set(e.bounds.size.width)}
      captureKeys={["down", "up", "pagedown", "pageup"]}
      onKeyDown={(e) => onKey(e.key)}
      style={{ flex: 1, backgroundColor: PAGE, paddingTop: safeArea().top + 18, paddingBottom: safeArea().bottom + 20 }}
    >
      <View style={{ alignItems: "center", paddingHorizontal: 24 }}>
        <View style={{ width: "100%", maxWidth: COLUMN, height: 52, flexDirection: "row", alignItems: "center" }}>
          <Text style={{ ...LABEL, flex: 1, color: INK }}>Lentils and onions</Text>
          <Button
            accessibilityLabel="One guest fewer"
            disabled={cooking.guests() === 1}
            onPress={() => cooking.guests.set(cooking.guests() - 1)}
            hitSlop={4}
            style={{
              width: 40,
              height: 40,
              borderRadius: 20,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: STEEL,
              ...QUICK,
            }}
            activeStyle={{ scale: 0.94 }}
            disabledStyle={{ opacity: 0.4 }}
            focusVisibleStyle={FOCUS}
          >
            <Icon name="minus" size={20} color={INK} />
          </Button>
          <Text accessibilityLiveRegion="polite" style={{ ...LABEL, width: 76, fontSize: 16, textAlign: "center", color: INK }}>
            {cooking.guests() === 1 ? "for 1" : `for ${cooking.guests()}`}
          </Text>
          <Button
            accessibilityLabel="One guest more"
            disabled={cooking.guests() === 12}
            onPress={() => cooking.guests.set(cooking.guests() + 1)}
            hitSlop={4}
            style={{
              width: 40,
              height: 40,
              borderRadius: 20,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: STEEL,
              ...QUICK,
            }}
            activeStyle={{ scale: 0.94 }}
            disabledStyle={{ opacity: 0.4 }}
            focusVisibleStyle={FOCUS}
          >
            <Icon name="plus" size={20} color={INK} />
          </Button>
        </View>
      </View>

      <Steps
        cooking={cooking}
        at={at()}
        width={Math.min(width(), COLUMN + 48) - 48}
        onRef={(r) => (scroll = r)}
        onPage={(h) => (page = h)}
        onAt={(step) => at() !== step && at.set(step)}
        onGo={go}
      />

      <View style={{ alignItems: "center", paddingHorizontal: 16, paddingTop: 10 }}>
        <View style={{ width: "100%", maxWidth: COLUMN + 16, height: BAR, flexDirection: "row", gap: 8 }}>
          <Each of={cooking.timers()} key={(t: Timer) => t.step}>
            {(t) => <TimerPill cooking={cooking} timer={t()} tight={cooking.timers().length > 2} onOpen={() => go(t().step)} />}
          </Each>
          <Button
            accessibilityLabel={last() ? "Back to the first step" : "Next step"}
            onPress={() => go(last() ? 0 : at() + 1)}
            style={{
              marginLeft: "auto",
              flexGrow: cooking.timers().length ? 0 : 1,
              width: BAR,
              height: BAR,
              borderRadius: BAR / 2,
              flexDirection: "row",
              gap: 8,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: STEEL,
            }}
            activeStyle={{ opacity: 0.7 }}
            focusVisibleStyle={FOCUS}
          >
            <Icon name={last() ? "first" : "next"} size={24} color={INK} />
            <If when={cooking.timers().length === 0}>
              <Text style={{ ...LABEL, color: INK }}>{last() ? "From the start" : "Next step"}</Text>
            </If>
          </Button>
        </View>
      </View>
    </View>
  );
}

setColorScheme("dark");
mount(() => <Cook steps={STEPS} />);
