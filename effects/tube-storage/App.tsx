// What fills a phone, as one arch of clear tube with a liquid for each kind of thing. A press lifts a piece and its
// number runs. Cleaning up lets its liquid run out as far as there is something to clear; then the piece closes up
// round what is left, the others move together and the empty glass grows. Undo runs it back, from wherever it is.
//
// What to take: `createStorage` holds the sizes and moves the pieces, all with native values; `TUBE` draws any five
// shares of a whole and holds its picture while nothing moves; `Number` is a figure with rolling digits.
import {
  type AnimatedValue,
  announce,
  createAnimatedValue,
  Easing,
  effect,
  LayoutAnimation,
  mount,
  pixelRatio,
  reduceMotion,
  safeArea,
  Scroll,
  setColorScheme,
  Shader,
  signal,
  Text,
  type TextStyle,
  View,
  type ViewStyle,
} from "nsh";
import { Button } from "nsh/base";

const TUBE = /* wgsl */ `
struct Uniforms {
  /** Where the second to the fifth piece begin along the arch, 0 to 1. The fifth is what is free: glass alone. */
  start1: f32, start2: f32, start3: f32, start4: f32,
  /** How far each piece is lifted. */
  lift0: f32, lift1: f32, lift2: f32, lift3: f32,
  /** How high the liquid stands in each, 0 to 1. */
  level0: f32, level1: f32, level2: f32, level3: f32,
  inks: array<vec4f, 5>,
  fine: f32,
  page: vec3f,
}

const SWEEP = 4.5;
const GAP = 0.009;
const BORE = 0.215;
const WALL = 0.071;
/** Of the glass: low, so that the clear wall shows beside the liquid and is not all lens. */
const GLASS = 1.24;
const LIGHT = vec3f(-0.55, 0.62, 0.56);

fn hash(p: vec2f) -> f32 {
  let v = bitcast<vec2u>(vec2i(floor(p))) * vec2u(1597334677u, 3812015801u);
  let n = (v.x ^ v.y) * 1597334677u;
  return f32((n ^ (n >> 15u)) & 65535u) / 65535.0;
}

/** Each piece: where it begins and ends, how far it is lifted, how high its liquid stands (above everything when full). */
var<private> pieces: array<vec4f, 5>;
var<private> piece: i32;
/** How much of the picture's own light is left at this point: none at its edges. */
var<private> inPicture: f32;

fn setUp() {
  let u = uniforms;
  let at = array<f32, 6>(0.0, u.start1, u.start2, u.start3, u.start4, 1.0 + GAP);
  let lift = array<f32, 5>(u.lift0, u.lift1, u.lift2, u.lift3, 0.0);
  let level = array<f32, 5>(u.level0, u.level1, u.level2, u.level3, 0.0);
  for (var i = 0; i < 5; i++) {
    let a = at[i];
    let b = at[i + 1] - GAP;
    // The lowest and the highest place of its bore.
    let c0 = cos((a - 0.5) * SWEEP);
    let c1 = cos((b - 0.5) * SWEEP);
    let bore = BORE - WALL;
    let out = 1.0 + lift[i] * 0.1;
    let low = min(c0 * (out - sign(c0) * bore), c1 * (out - sign(c1) * bore));
    var high = max(c0 * (out + sign(c0) * bore), c1 * (out + sign(c1) * bore));
    if (a < 0.5 && b > 0.5) { high = out + bore; }
    var y = mix(low, high, level[i]);
    if (level[i] > 0.998) { y = 9.0; }
    if (level[i] < 0.002) { y = -9.0; }
    pieces[i] = vec4f(a, b, lift[i], y);
  }
}

/** Where a point is along the arch, from its left foot, in radians. */
fn along(p: vec3f) -> f32 { return atan2(p.x, p.y) + SWEEP * 0.5; }

/** A round bar bent to the arch, its ends flat with soft corners. */
fn bar(p: vec3f, i: i32, bore: f32, short: f32, soft: f32) -> f32 {
  let a = pieces[i];
  let lift = a.z;
  let r = length(p.xy);
  let ring = length(vec2f(r - 1.0 - lift * 0.1, p.z - lift * 0.16)) - bore * (1.0 + 0.05 * lift);
  let end = (abs(along(p) - (a.x + a.y) * 0.5 * SWEEP) - (a.y - a.x) * 0.5 * SWEEP) * r + short;
  // The corners of a very short piece are as round as it is long.
  let k = min(soft, max(((a.y - a.x) * 0.5 * SWEEP - short) * 0.8, 0.004));
  let d = vec2f(ring, end) + k;
  return min(max(d.x, d.y), 0.0) + length(max(d, vec2f(0.0))) - k;
}
fn find(p: vec3f) {
  let at = along(p) / SWEEP;
  var best = 9.0;
  for (var i = 0; i < 5; i++) {
    let a = pieces[i];
    let d = abs(at - (a.x + a.y) * 0.5) - (a.y - a.x) * 0.5;
    if (d < best) { best = d; piece = i; }
  }
}
fn outside(p: vec3f) -> f32 { return bar(p, piece, BORE, 0.0, 0.12); }
fn inside(p: vec3f) -> f32 {
  // Its ends have the wall's thickness too, less in a piece that is hardly longer than that.
  let half = (pieces[piece].y - pieces[piece].x) * 0.5 * SWEEP;
  return bar(p, piece, BORE - WALL, min(0.088, half * 0.36), 0.1);
}
fn outsideNormal(p: vec3f) -> vec3f {
  let e = vec2f(0.0012, -0.0012);
  return normalize(e.xyy * outside(p + e.xyy) + e.yyx * outside(p + e.yyx) + e.yxy * outside(p + e.yxy) + e.xxx * outside(p + e.xxx));
}
fn insideNormal(p: vec3f) -> vec3f {
  let e = vec2f(0.0012, -0.0012);
  return normalize(e.xyy * inside(p + e.xyy) + e.yyx * inside(p + e.yyx) + e.yxy * inside(p + e.yxy) + e.xxx * inside(p + e.xxx));
}

/** The room the glass mirrors: one large window at the upper left, a pale strip at the lower right. */
fn room(d: vec3f) -> vec3f {
  let l = normalize(LIGHT);
  let u = normalize(cross(vec3f(0.0, 1.0, 0.0), l));
  let v = cross(l, u);
  let q = vec2f(dot(d, u), dot(d, v)) / max(dot(d, l), 0.001);
  let e = abs(q) - vec2f(0.3, 0.42) + 0.1;
  let box = length(max(e, vec2f(0.0))) - 0.1;
  var c = vec3f(5.2, 5.4, 5.6) * smoothstep(0.05, -0.03, box) * step(0.0, dot(d, l));
  let s = normalize(vec3f(0.72, -0.5, 0.35));
  c += vec3f(0.75, 0.8, 0.85) * smoothstep(0.9, 0.99, dot(d, s));
  return c + mix(vec3f(0.02), vec3f(0.13, 0.135, 0.14), smoothstep(-0.6, 0.9, d.y * 0.7 + d.z * 0.5));
}

/** The wall behind: the page's own dark, a little lighter where the window falls on it, and the arch's shadow. */
fn wall(o: vec3f, d: vec3f) -> vec3f {
  let t = (-0.5 - o.z) / min(d.z, -0.02);
  let p = o + d * t;
  let q = p.xy + vec2f(0.2, -0.2);
  var c = uniforms.page + vec3f(0.014, 0.0155, 0.016) * smoothstep(1.5, 0.0, length(q)) * inPicture;
  let shifted = vec3f(p.xy + vec2f(-0.13, 0.16), 0.0);
  let at = clamp(along(shifted) / SWEEP, 0.0, 1.0);
  let angle = at * SWEEP - SWEEP * 0.5;
  let near = length(shifted.xy - vec2f(sin(angle), cos(angle)));
  c *= 1.0 - 0.6 * smoothstep(0.34, 0.03, near) * inPicture;
  return c;
}

/** Light inside a clear liquid: it comes in on the window's side, thins on its way, and gathers along the other. */
fn liquid(origin: vec3f, d: vec3f, long: f32, ink: vec3f) -> vec3f {
  let l = normalize(LIGHT);
  var c = vec3f(0.0);
  for (var i = 0; i < 5; i++) {
    let p = origin + d * long * (f32(i) + 0.5) / 5.0;
    let r = length(p.xy);
    let lift = pieces[piece].z;
    let middle = vec3f(p.xy / r * (1.0 + lift * 0.1), lift * 0.16);
    let out = (p - middle) / (BORE - WALL);
    let u = length(out);
    let side = dot(out, l);
    let way = max(sqrt(max(1.0 - u * u + side * side, 0.0)) - side, 0.0);
    let come = exp(-way * 2.1 * (1.06 - ink));
    let gather = smoothstep(0.3, 1.0, u) * pow(max(-side, 0.0), 1.7);
    c += ink * (0.045 + 0.36 * come * come) + (ink + 0.1) * gather * 2.3;
  }
  return c / 5.0 * min(long / (BORE - WALL), 1.3);
}

fn march(o: vec3f, d: vec3f, way_: f32, far: f32) -> f32 {
  var t = 0.0;
  for (var i = 0; i < 48; i++) {
    let p = o + d * t;
    find(p);
    let s = outside(p) * way_;
    if (s < 0.0006) { return t; }
    t += s * 0.9;
    if (t > far) { break; }
  }
  return -1.0;
}

fn see(at: vec2f) -> vec3f {
  let eye = vec3f(0.0, 0.05, 9.0);
  let d0 = normalize(vec3f(at, 0.0) - eye);
  let begin = eye + d0 * (8.55 / -d0.z);
  let back = wall(begin, d0);
  let far = length(at);
  if (far > 1.46 || far < 0.7) { return back; }
  let t = march(begin, d0, 1.0, 1.0);
  if (t < 0.0) { return back; }
  var p = begin + d0 * t;
  var n = outsideNormal(p);
  let cosine = max(-dot(n, d0), 0.0);
  let f = 0.04 + 0.96 * pow(1.0 - cosine, 5.0);
  var c = room(reflect(d0, n)) * f;
  // Seen along the wall, the glass is bright with what runs inside it: most toward the window, some across from it.
  let brim = pow(1.0 - cosine, 3.4);
  let toward = dot(normalize(n.xy + 0.0001), normalize(LIGHT.xy));
  c += vec3f(0.62, 0.7, 0.68) * brim * (0.3 + 1.15 * pow(max(toward, 0.0), 1.5) + 0.7 * pow(max(-toward, 0.0), 2.5));
  var light = vec3f(1.0 - f);
  // Into the glass.
  var d = refract(d0, n, 1.0 / GLASS);
  p -= n * 0.002;
  var hit = false;
  var k = 0.0;
  for (var i = 0; i < 40; i++) {
    let q = p + d * k;
    let s = inside(q);
    if (s < 0.0006) { hit = true; break; }
    if (outside(q) > 0.0) { break; }
    k += max(s, 0.001);
  }
  // Past the bore it has run out through the outside, by more or less: the way out is measured again, from here.
  if (!hit) { k = 0.0; }
  let tint = vec3f(0.9, 0.35, 0.55);
  light *= exp(-k * tint);
  p += d * k;
  if (hit) {
    let ink = uniforms.inks[piece].rgb;
    let top = pieces[piece].w;
    n = insideNormal(p);
    let wet = p.y < top;
    // The seam of glass and liquid, or of glass and air, has a light of its own: a thin line along the wall.
    let slant = 1.0 - max(-dot(n, d), 0.0);
    let seam = select(0.07, 0.006, wet);
    let g = seam + (1.0 - seam) * pow(slant, 5.0);
    let toward = abs(dot(normalize(n.xy + 0.0001), normalize(LIGHT.xy)));
    c += light * room(reflect(d, n)) * g * select(0.8, 1.0, wet);
    c += light * mix(vec3f(0.5, 0.56, 0.54), ink + 0.25, select(0.0, 0.6, wet)) * pow(slant, 3.0) * (0.3 + 0.6 * toward);
    light *= 1.0 - g;
    let e = refract(d, n, select(GLASS, GLASS / 1.3, wet));
    if (dot(e, e) > 0.5) { d = e; } else { d = reflect(d, n); }
    p -= n * 0.002;
    var m = 0.0;
    for (var i = 0; i < 40; i++) {
      let s = -inside(p + d * m);
      if (s < 0.0006) { break; }
      m += max(s, 0.001);
    }
    // Its surface is level, whichever way the piece leans.
    let crossing = (top - p.y) / select(d.y, 0.00001, abs(d.y) < 0.00001);
    let through = crossing > 0.0 && crossing < m;
    let from0 = select(0.0, crossing, !wet && through);
    let to0 = select(select(0.0, m, wet || through), crossing, wet && through);
    if (to0 > from0) {
      if (!wet) {
        // Looked down on: the window lies on it.
        c += light * (room(vec3f(d.x, -d.y, d.z)) * 0.08 + ink * 0.35);
      }
      c += light * liquid(p + d * from0, d, to0 - from0, ink);
      light *= exp(-(to0 - from0) * 7.0 * (1.05 - ink));
    }
    // Where it meets the wall it climbs a little, and is bright along that line.
    let line = abs(p.y - top);
    c += light * (ink + 0.2) * smoothstep(0.012, 0.0, line) * 0.7;
    p += d * m;
    let b = -insideNormal(p);
    // The far wall mirrors the window once more, small and upside down, and has a rim of its own.
    let far0 = 1.0 - max(-dot(d, b), 0.0);
    let filled = p.y < top;
    c += light * room(reflect(d, b)) * select(0.07, 0.2, filled);
    c += light * select(vec3f(0.16, 0.18, 0.175), ink * 1.1 + 0.12, filled) * pow(far0, 2.2);
    let onward = refract(d, b, select(1.0 / GLASS, 1.3 / GLASS, p.y < top));
    if (dot(onward, onward) > 0.5) { d = onward; }
  }
  // Out at the back.
  k = 0.0;
  p += d * 0.003;
  for (var i = 0; i < 60; i++) {
    let s = -outside(p + d * k);
    if (s < 0.0006) { break; }
    k += max(s, 0.001);
  }
  light *= exp(-k * tint);
  p += d * k;
  let b = -outsideNormal(p);
  // Light that meets the outside too flat stays in the glass and runs round it to the window's side.
  let steep = 1.0 - GLASS * GLASS * (1.0 - pow(dot(d, b), 2.0));
  let leave = refract(d, b, GLASS);
  let gone = select(d, leave, dot(leave, leave) > 0.5);
  return c + light * mix(vec3f(0.1, 0.11, 0.108), room(reflect(d, b)) * 0.01 + wall(p, gone), smoothstep(-0.12, 0.4, steep));
}

fn shade(uv: vec2f) -> vec4f {
  let size = nsh.size;
  let unit = 2.84 / size.x;
  let away = min(min(uv.x, 1.0 - uv.x) * size.x, min(uv.y, 1.0 - uv.y) * size.y) * unit;
  inPicture = smoothstep(0.0, 0.5, away);
  setUp();
  var c = vec3f(0.0);
  let n = select(1, 4, uniforms.fine > 0.5);
  for (var i = 0; i < n; i++) {
    let sub = select(vec2f(0.0), (vec2f(f32(i % 2), fract(f32(i) * 0.75)) - vec2f(0.5, 0.375)) * vec2f(0.5, 0.67), n > 1);
    let p = (uv - vec2f(0.5, 0.0)) * size + sub / nsh.scale;
    let s = see(vec2f(p.x * unit, 1.45 - p.y * unit));
    c += min(pow(max(s, vec3f(0.0)) / (1.0 + max(s - 0.75, vec3f(0.0)) * 0.75), vec3f(1.0 / 2.2)), vec3f(1.0));
  }
  c /= f32(n);
  return vec4f(c + (hash(uv * size * nsh.scale) - 0.5) * 0.008, 1.0);
}
`;

// ---------------------------------------------------------------------------------
// Data

interface Kind {
  name: string;
  /** Gigabytes, and how many of them could go. */
  size: number;
  spare: number;
  what: string;
  /** The liquid's color, linear, and the same for the eye beside the name. */
  ink: [number, number, number, number];
  dot: string;
}
const KINDS: Kind[] = [
  { name: "Photos", size: 41.8, spare: 9.6, what: "duplicates and blurred shots", ink: [0.2, 0.86, 0.035, 1], dot: "#5fe02f" },
  { name: "Apps", size: 27.3, spare: 11.2, what: "apps not opened this year", ink: [0.05, 0.4, 1, 1], dot: "#3b9bff" },
  { name: "Messages", size: 14.6, spare: 6.4, what: "old attachments", ink: [1, 0.6, 0.02, 1], dot: "#ffb52e" },
  { name: "Recordings", size: 8.2, spare: 3.7, what: "recordings already shared", ink: [1, 0.13, 0.085, 1], dot: "#ff6052" },
];
const ALL = 128;
/** Between two pieces, of the whole arch; the shader has the same. */
const GAP = 0.009;
/** The angle the arch covers, in radians. */
const SWEEP = 4.5;

// ---------------------------------------------------------------------------------
// State

const SPRING = { stiffness: 210, damping: 29, mass: 1 };
const LIFT = { stiffness: 420, damping: 38, mass: 1 };
/** How long the liquid takes to run out. */
const RUN = 900;

function createStorage(kinds: Kind[]) {
  const chosen = signal(0);
  const cleaned = signal<boolean[]>(kinds.map(() => false));
  const size = (i: number) => kinds[i].size - (cleaned()[i] ? kinds[i].spare : 0);
  const used = () => kinds.reduce((sum, _, i) => sum + size(i), 0);

  /** What the tube shows: it follows the sizes only once the liquid has run out. */
  const shown = kinds.map((k) => k.size);
  const starts = () => {
    const room = 1 - GAP * kinds.length;
    let at = 0;
    return shown.map((s) => (at += (s / ALL) * room + GAP));
  };
  const start = starts().map((s) => createAnimatedValue(s));
  const lift = kinds.map((_, i) => createAnimatedValue(i === 0 ? 1 : 0));
  const level = kinds.map(() => createAnimatedValue(1));

  const moving = signal(0);
  /** Counts what moves, so that the picture is drawn in full once all of it rests. */
  const move = async (animation: Promise<{ finished: boolean }>) => {
    moving.set(moving() + 1);
    const { finished } = await animation;
    moving.set(moving() - 1);
    return finished;
  };
  const spring = (value: AnimatedValue, to: number, config: typeof SPRING) => {
    if (!reduceMotion()) return move(value.spring(to, config));
    value.set(to);
    return Promise.resolve(true);
  };
  const run = (value: AnimatedValue, to: number, duration: number) => {
    if (!reduceMotion()) return move(value.timing(to, { duration, easing: Easing.inOut(Easing.quad) }));
    value.set(to);
    return Promise.resolve(true);
  };
  const close = () => starts().forEach((s, i) => void spring(start[i], s, SPRING));

  return {
    kinds,
    chosen,
    cleaned,
    size,
    used,
    start,
    lift,
    level,
    moving,
    /** Chooses a kind; the one that is chosen, or none (-1), leaves the whole. */
    choose(i: number) {
      const next = i === chosen() ? -1 : i;
      chosen.set(next);
      lift.forEach((l, k) => void spring(l, k === next ? 1 : 0, LIFT));
    },
    async clean(i: number) {
      const { name, size: all, spare } = kinds[i];
      cleaned.set(cleaned().map((c, k) => (k === i ? true : c)));
      announce(`${spare} gigabytes of ${name} removed. ${(ALL - used()).toFixed(1)} gigabytes free`);
      if (!(await run(level[i], (all - spare) / all, RUN)) || !cleaned()[i]) return;
      // The same liquid in a shorter piece: it fills it again while the piece closes up.
      shown[i] = all - spare;
      close();
      void spring(level[i], 1, SPRING);
    },
    async undo(i: number) {
      const { name, size: all, spare } = kinds[i];
      cleaned.set(cleaned().map((c, k) => (k === i ? false : c)));
      announce(`${name} is back at ${all} gigabytes`);
      if (shown[i] !== all) {
        shown[i] = all;
        close();
        if (!(await spring(level[i], (all - spare) / all, SPRING)) || cleaned()[i]) return;
      }
      void run(level[i], 1, RUN * 0.7);
    },
  };
}
type Storage = ReturnType<typeof createStorage>;

// ---------------------------------------------------------------------------------
// Look

const PAGE = "#0c0e10";
const INK = "#f3f5f4";
const GRAY = "#a0a6a6";
const CARD = "#17191c";
const FOCUS: ViewStyle = { outlineWidth: 2, outlineStyle: "solid", outlineColor: INK, outlineOffset: 2 };
const LABEL: TextStyle = { fontSize: 17, lineHeight: 22, fontWeight: "500", color: INK, fontVariant: ["tabular-nums"] };
/** Pixels for each point while something moves. */
const MOVING = 2.2;
/** The picture's width by its height, and how many of the arch's radii its width is. */
const ASPECT = 1.19;
const RADII = 2.84;

/** One digit's place: a strip of ten that rolls to its value. */
function Digit(props: { value: number; size: number }) {
  const at = createAnimatedValue(props.value);
  effect(() => {
    const to = props.value;
    if (reduceMotion()) at.set(to);
    else at.spring(to, { stiffness: 170, damping: 26 });
  });
  const line = () => Math.round(props.size * 1.16);
  const style = (): TextStyle => ({
    fontSize: props.size,
    lineHeight: line(),
    height: line(),
    fontWeight: "600",
    color: INK,
    fontVariant: ["tabular-nums"],
  });
  return (
    <View style={{ height: line(), overflow: "hidden", maskImage: "linear-gradient(180deg, transparent 2%, black 20%, black 84%, transparent 100%)" }}>
      <Text style={{ ...style(), opacity: 0 }}>0</Text>
      <View style={{ position: "absolute", left: 0, top: 0, transform: [{ translateY: at.mul(-line()) }] }}>
        {Array.from({ length: 10 }, (_, d) => (
          <Text style={style()}>{d}</Text>
        ))}
      </View>
    </View>
  );
}
/** Gigabytes below a hundred, with a tenth. */
function Number(props: { value: number; size: number }) {
  const tenths = () => Math.round(props.value * 10);
  const tens = createAnimatedValue(1);
  effect(() => {
    const to = tenths() >= 100 ? 1 : 0;
    if (reduceMotion()) tens.set(to);
    else tens.spring(to, { stiffness: 260, damping: 32 });
  });
  const mark: TextStyle = { fontWeight: "600", color: INK };
  return (
    <View
      accessibilityElementsHidden
      style={{
        flexDirection: "row",
        alignItems: "flex-end",
        // One digit fewer: the rest moves to the middle.
        transform: [{ translateX: tens.interpolate({ inputRange: [0, 1], outputRange: [-props.size * 0.31, 0] }) }],
      }}
    >
      <View style={{ opacity: tens }}>
        <Digit value={Math.floor(tenths() / 100)} size={props.size} />
      </View>
      <Digit value={Math.floor(tenths() / 10) % 10} size={props.size} />
      <Text style={{ ...mark, fontSize: props.size, lineHeight: Math.round(props.size * 1.16) }}>.</Text>
      <Digit value={tenths() % 10} size={props.size} />
      <Text style={{ fontSize: props.size * 0.42, lineHeight: props.size * 0.8, fontWeight: "500", color: GRAY }}> GB</Text>
    </View>
  );
}

function Arch(props: { storage: Storage; width: number }) {
  const { storage } = props;
  const { start, lift, level } = storage;
  const still = () => storage.moving() === 0;
  const size = () => Math.min(76, props.width * 0.135);
  /** Where the press began. */
  let down: [number, number] = [0, 0];
  /** The kind whose piece is at a point; -1 for the empty glass, nothing beside the arch. */
  const pieceAt = (x: number, y: number) => {
    const unit = RADII / props.width;
    const [px, py] = [(x - props.width / 2) * unit, 1.45 - y * unit];
    if (Math.abs(Math.hypot(px, py) - 1) > 0.3) return undefined;
    const at = Math.atan2(px, py) / SWEEP + 0.5;
    if (at < -0.03 || at > 1.03) return undefined;
    const room = 1 - GAP * storage.kinds.length;
    let end = 0;
    const piece = storage.kinds.findIndex((_, i) => at < (end += (storage.size(i) / ALL) * room + GAP));
    return piece;
  };
  return (
    <Shader
      source={TUBE}
      uniforms={{
        start1: start[0],
        start2: start[1],
        start3: start[2],
        start4: start[3],
        lift0: lift[0],
        lift1: lift[1],
        lift2: lift[2],
        lift3: lift[3],
        level0: level[0],
        level1: level[1],
        level2: level[2],
        level3: level[3],
        inks: [...storage.kinds.map((k) => k.ink), [1, 1, 1, 1]],
        fine: still() ? 1 : 0,
        // The page's color, linear.
        page: [0.00119, 0.00168, 0.00225],
      }}
      renderScale={still() ? 1 : Math.min(1, MOVING / pixelRatio())}
      // The list has the same as buttons, for keys and screen readers.
      focusable={false}
      accessibilityElementsHidden
      onTouchStart={(e) => (down = [e.locationX, e.locationY])}
      onPress={() => {
        const piece = pieceAt(...down);
        if (piece === undefined || (piece < 0 && storage.chosen() < 0)) return;
        if (!reduceMotion()) LayoutAnimation.configureNext(OPEN);
        storage.choose(piece < 0 ? storage.chosen() : piece);
      }}
      style={{ width: props.width, height: props.width / ASPECT, alignItems: "center", paddingTop: props.width * 0.385, cursor: "pointer" }}
    >
      <Number value={storage.chosen() < 0 ? storage.used() : storage.size(storage.chosen())} size={size()} />
      <Text style={{ ...LABEL, fontSize: Math.max(17, size() * 0.36), lineHeight: Math.max(22, size() * 0.48), color: GRAY }}>
        {storage.chosen() < 0 ? `used of ${ALL} GB` : storage.kinds[storage.chosen()].name}
      </Text>
    </Shader>
  );
}

const OPEN = {
  duration: 260,
  create: { type: "easeOut", property: "opacity", duration: 200 },
  update: { type: "spring", stiffness: 330, damping: 36, mass: 1 },
  delete: { type: "easeOut", property: "opacity", duration: 90 },
} as const;

/** `by` scales it: larger where there is room beside the arch. */
function Row(props: { storage: Storage; index: number; by: number }) {
  const { storage, index } = props;
  const label = (): TextStyle => ({ ...LABEL, fontSize: 17 * props.by, lineHeight: Math.round(22 * props.by) });
  const kind = storage.kinds[index];
  const open = () => storage.chosen() === index;
  const gone = () => storage.cleaned()[index];
  const share = () => Math.round((storage.size(index) / ALL) * 100);
  return (
    <View style={{ borderRadius: 18, backgroundColor: open() ? "#202327" : "#20232700", transitionProperty: "colors", transitionDuration: 200 }}>
      <Button
        accessibilityLabel={`${kind.name}, ${storage.size(index).toFixed(1)} gigabytes, ${share()} percent of the phone`}
        accessibilityState={{ expanded: open() }}
        onPress={() => {
          if (!reduceMotion()) LayoutAnimation.configureNext(OPEN);
          storage.choose(index);
        }}
        style={{ height: Math.round(60 * props.by), borderRadius: 18, paddingHorizontal: 16, flexDirection: "row", alignItems: "center", gap: 14 }}
        activeStyle={{ opacity: 0.6 }}
        focusVisibleStyle={{ ...FOCUS, outlineOffset: -2 }}
      >
        <View style={{ width: 11, height: 11, borderRadius: 6, backgroundColor: kind.dot }} />
        <Text style={{ ...label(), flex: 1 }}>{kind.name}</Text>
        <Text style={{ ...label(), color: open() ? INK : GRAY }}>{storage.size(index).toFixed(1)} GB</Text>
      </Button>
      <If when={open()}>
        <View style={{ height: Math.round(60 * props.by), paddingLeft: 41, paddingRight: 10, paddingBottom: 10, flexDirection: "row", alignItems: "center", gap: 12 }}>
          <Text style={{ flex: 1, fontSize: 15 * props.by, lineHeight: Math.round(20 * props.by), color: GRAY }}>
            {gone() ? `${kind.spare} GB removed` : `${kind.spare} GB of ${kind.what}`}
          </Text>
          <Button
            accessibilityLabel={gone() ? `Undo, bring back ${kind.spare} gigabytes` : `Clean up ${kind.spare} gigabytes of ${kind.what}`}
            onPress={() => void (gone() ? storage.undo(index) : storage.clean(index))}
            style={{
              height: Math.round(44 * props.by),
              minWidth: 104 * props.by,
              paddingHorizontal: 18,
              borderRadius: 22 * props.by,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: gone() ? "#363a3f" : INK,
              transitionProperty: "colors, transform",
              transitionDuration: 160,
            }}
            activeStyle={{ scale: 0.97 }}
            focusVisibleStyle={FOCUS}
          >
            <Text style={{ fontSize: 16 * props.by, lineHeight: Math.round(20 * props.by), fontWeight: "600", color: gone() ? INK : PAGE }}>{gone() ? "Undo" : "Clean up"}</Text>
          </Button>
        </View>
      </If>
    </View>
  );
}

function App() {
  const storage = createStorage(KINDS);
  const bounds = signal({ width: 390, height: 844 });
  /** Side by side: on a wide stage, and on a phone that lies on its side. */
  const wide = () => bounds().width >= 900 || (bounds().width >= 740 && bounds().width > bounds().height);
  const arch = () => (wide() ? Math.min(640, bounds().width * 0.51, (bounds().height - 90) * ASPECT) : Math.min(bounds().width, 460));
  const list = () => (wide() ? Math.min(480, bounds().width - arch() - 64) : arch());
  const by = () => (list() >= 440 && wide() && bounds().height >= 600 ? 1.2 : 1);
  return (
    <View
      onLayout={(e) => bounds.set({ width: e.bounds.size.width, height: e.bounds.size.height })}
      style={{ flex: 1, backgroundColor: PAGE, paddingTop: safeArea().top, paddingBottom: safeArea().bottom }}
    >
      <Scroll style={{ flex: 1 }} scrollbar={false} contentStyle={{ flexGrow: 1, alignItems: "center", justifyContent: wide() ? "center" : "flex-start" }}>
        <View style={{ flexDirection: wide() ? "row" : "column", alignItems: "center", gap: wide() ? 40 : 0, paddingVertical: wide() ? 24 : 18 }}>
          <If when={!wide()}>
            <Title width={list()} by={1} />
          </If>
          <Arch storage={storage} width={arch()} />
          <View style={{ width: list() }}>
            <If when={wide()}>
              <Title width={list()} by={by()} />
            </If>
            <View style={{ marginHorizontal: 14, marginTop: 14, borderRadius: 24, backgroundColor: CARD, padding: 6 }}>
              {KINDS.map((_, i) => (
                <Row storage={storage} index={i} by={by()} />
              ))}
            </View>
            <Text style={{ ...LABEL, marginTop: 16, textAlign: "center", fontSize: 15 * by(), lineHeight: Math.round(20 * by()), color: GRAY }}>
              {(ALL - storage.used()).toFixed(1)} GB of {ALL} GB free
            </Text>
          </View>
        </View>
      </Scroll>
    </View>
  );
}
function Title(props: { width: number; by: number }) {
  return (
    <Text
      role="header"
      style={{ width: props.width, paddingHorizontal: 20, fontSize: 28 * props.by, lineHeight: Math.round(34 * props.by), fontWeight: "700", letterSpacing: -0.6, color: INK }}
    >
      Storage
    </Text>
  );
}

setColorScheme("dark");
mount(() => <App />);
