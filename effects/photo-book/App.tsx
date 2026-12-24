import {
  type AnimatedNode,
  Canvas,
  type CanvasRenderingContext2D,
  cleanup,
  computed,
  createAnimatedValue,
  Easing,
  effect,
  type GestureResponderEvent,
  Image,
  keymap,
  mount,
  type PanEvent,
  reduceMotion,
  safeArea,
  setColorScheme,
  Shader,
  ShaderEffect,
  signal,
  Text,
  untracked,
  View,
  type ViewRef,
} from "nsh";
import { Button } from "nsh/base";

// A printed photo book. A page can be taken anywhere: the point under the
// finger stays under it, and the paper bends over to follow. The picture on its
// back comes with it, and while the lamp is behind the paper, what is printed on
// the other side shows through a little.
//
// The pages lying flat are plain views with real text. Only a page in the air is
// drawn by a shader, from a picture of its two sides; the leaves next in turn are
// kept ready, so that a page moves with the first touch. `createBook` is all of
// the turning and knows nothing about photos.

// ---- The leaf ---------------------------------------------------------------------

// A leaf in the air is an arc of a circle seen from the side. It leaves the spine
// at angle a and ends at angle b; both go from 0, lying on the right, to π, lying
// on the left, the free edge first. `solve` finds how far the leaf is turned when
// the point held is seen under the finger. The shader has the same three functions.
const LEAF = /* wgsl */ `
struct Uniforms { page: vec2f, spine: vec2f, eye: vec2f, turn: f32, hold: f32, pull: f32, grab: f32, at: f32, slant: f32, way: f32, single: f32, paper: vec3f }
const PI = 3.14159265;
const LAMP = vec2f(-0.48, 0.64);

fn pose(t: f32) -> vec2f { return PI * vec2f(pow(t, 2.2), 1.0 - pow(1.0 - t, 2.2)); }
/// Where the point s along the leaf is: sideways and up.
fn place(s: f32, t: f32) -> vec2f {
  let p = pose(t);
  let k = max(p.y - p.x, 0.02) / uniforms.page.x;
  return vec2f(sin(p.x + k * s) - sin(p.x), cos(p.x) - cos(p.x + k * s)) / k;
}
fn seen(p: vec2f) -> f32 { return uniforms.eye.x + (p.x - uniforms.eye.x) * uniforms.eye.y / (uniforms.eye.y - p.y); }
fn solve(s: f32, x: f32) -> f32 {
  var lo = 0.0;
  var hi = 1.0;
  for (var i = 0; i < 12; i++) {
    let mid = (lo + hi) * 0.5;
    if (seen(place(s, mid)) > x) { lo = mid; } else { hi = mid; }
  }
  return (lo + hi) * 0.5;
}
/// How far this height of the page is turned: the height of the finger is given, and what is not held lags behind.
fn row(t: f32, v: f32) -> f32 {
  let d = v - uniforms.at;
  return clamp(t + uniforms.way * 4.0 * t * (1.0 - t) * (-uniforms.slant * d - 0.13 * d * d), 0.0, 1.0);
}

struct Hit { s: f32, angle: f32, up: f32, edge: f32 }
/// The two places where the line from o along d meets the leaf, the nearer to the eye first.
fn meet(o: vec2f, d: vec2f, t: f32) -> array<Hit, 2> {
  let p = pose(t);
  let k = max(p.y - p.x, 0.02) / uniforms.page.x;
  let c = vec2f(-sin(p.x), cos(p.x)) / k;
  let n = normalize(d);
  let m = c - o;
  let along = dot(m, n);
  let off = abs(m.x * n.y - m.y * n.x);
  let r = 1.0 / k;
  var out: array<Hit, 2>;
  let half = sqrt(max(r * r - off * off, 0.0));
  for (var i = 0; i < 2; i++) {
    let at = o + n * (along + select(half, -half, i == 1));
    let v = (at - c) * k;
    var angle = atan2(v.x, -v.y);
    if (angle < -1.5708) { angle += 2.0 * PI; }
    out[i] = Hit((angle - p.x) / k, angle, at.y, r - off);
  }
  return out;
}

fn printed(s: f32, y: f32, back: bool) -> vec3f {
  let x = select(clamp(s, 0.5, uniforms.page.x - 0.5), -clamp(s, 0.5, uniforms.page.x - 0.5), back);
  let c = sample_content((uniforms.spine + vec2f(x, clamp(y, 0.5, uniforms.page.y - 0.5))) / nsh.size);
  return mix(uniforms.paper, c.rgb, c.a);
}
fn gutter(s: f32) -> f32 {
  let x = max(s, 0.0) / uniforms.page.x;
  return 1.0 - 0.30 * exp(-x / 0.035) - 0.13 * exp(-x / 0.16);
}
fn side(h: Hit, at_x: f32, y: f32) -> vec4f {
  let front = vec2f(-sin(h.angle), cos(h.angle));
  let to = normalize(uniforms.eye - vec2f(at_x, h.up));
  let shows = dot(front, to) > 0.0;
  let n = select(-front, front, shows);
  let light = min(0.60 + 0.40 * max(dot(n, LAMP), 0.0) / 0.64, 1.05);
  // The lamp on the far side comes through the paper and brings its print along.
  let through = max(dot(-n, LAMP), 0.0);
  var c: vec3f;
  if (shows) {
    c = printed(h.s, y, false);
  } else if (uniforms.single > 0.5) {
    c = uniforms.paper * 0.97;
  } else {
    c = printed(h.s, y, true);
  }
  let edge_on = 1.0 - abs(cos(h.angle));
  let far = printed(h.s, y, shows && uniforms.single < 0.5);
  let ghost = select(far, uniforms.paper, shows && uniforms.single > 0.5);
  c = c * light * (1.0 - 0.12 * edge_on * (1.0 - dot(ghost, vec3f(0.33)) / 0.87)) + c * ghost * through * 0.36;
  let half_way = normalize(vec3f(-0.48, -0.60, 1.64));
  c += vec3f(1.0, 0.97, 0.92) * 0.08 * (pow(max(n.x * half_way.x + n.y * half_way.z, 0.0), 26.0) - pow(half_way.z, 26.0));
  return vec4f(c * gutter(h.s), 1.0);
}
/// Less than a step of colour of noise, so that slow ramps show no bands.
fn grained(uv: vec2f) -> f32 {
  return (fract(52.9829189 * fract(dot(floor(uv * nsh.size * nsh.scale), vec2f(0.06711056, 0.00583715)))) - 0.5) / 255.0;
}
fn over(under: vec4f, c: vec3f, a: f32) -> vec4f {
  let k = a + under.a * (1.0 - a);
  return vec4f((c * a + under.rgb * under.a * (1.0 - a)) / max(k, 0.0001), k);
}

fn shade(uv: vec2f) -> vec4f {
  let p = uv * nsh.size - uniforms.spine;
  let size = uniforms.page;
  let px = 0.5 / nsh.scale;
  let t = select(uniforms.turn, solve(uniforms.grab, uniforms.pull), uniforms.hold > 0.5);
  if (t < 0.0005 || t > 0.9995) {
    // Lying flat, it is the page itself.
    let left = t > 0.5;
    if (left && uniforms.single > 0.5) { return vec4f(0.0); }
    let s = select(p.x, -p.x, left);
    if (s < 0.0 || s > size.x || p.y < 0.0 || p.y > size.y) { return vec4f(0.0); }
    return vec4f(printed(s, p.y, left) * gutter(s) + grained(uv), 1.0);
  }

  // What it takes from the pages below: rays towards a wide lamp up on the left. The room is bright, so that
  // paper high above the page takes little: the shadow is deep beside the leaf and thins out soon.
  var dark = 0.0;
  let below = row(t, clamp((p.y - 14.0) / size.y, 0.0, 1.0));
  // A little noise hides the steps between the rays.
  let grain = fract(52.9829189 * fract(dot(floor(uv * nsh.size * nsh.scale), vec2f(0.06711056, 0.00583715))));
  for (var i = 0; i < 14; i++) {
    let lean = -1.6 + (f32(i) + grain) * 0.15;
    let hits = meet(vec2f(p.x, 0.0), vec2f(lean, 1.0), below);
    var on = 0.0;
    for (var j = 0; j < 2; j++) {
      let h = hits[j];
      let soft = 2.0 + h.up * 0.36;
      let y = p.y - h.up * 0.20;
      on = max(
        on,
        step(0.0, h.up) * smoothstep(0.0, 4.0 + size.x * 0.05, h.edge) * smoothstep(-2.0, 2.0, h.s)
          * (1.0 - smoothstep(size.x - soft, size.x + soft, h.s)) * smoothstep(-soft, soft, y)
          * (1.0 - smoothstep(size.y - soft, size.y + soft, y)) * exp(-h.up / (size.x * 0.40)),
      );
    }
    dark += on * exp(-pow((lean + 0.42) / 0.52, 2.0)) * 0.165;
  }
  dark *= 0.62 * smoothstep(0.0, 0.05, t) * smoothstep(0.0, 0.05, 1.0 - t);
  let rim = min(min(uv.x, 1.0 - uv.x) * nsh.size.x, min(uv.y, 1.0 - uv.y) * nsh.size.y);
  var out = vec4f(0.02, 0.016, 0.012, dark * smoothstep(0.0, 24.0, rim));

  // The leaf: up from below, so that its nearer side covers the other.
  let eye = uniforms.eye;
  let mid = size.y * 0.5;
  for (var j = 1; j >= 0; j--) {
    var y = p.y;
    var h: Hit;
    for (var i = 0; i < 3; i++) {
      h = meet(vec2f(p.x, 0.0), vec2f(eye.x - p.x, eye.y), row(t, clamp(y / size.y, 0.0, 1.0)))[j];
      y = mid + (p.y - mid) * (eye.y - h.up) / eye.y;
    }
    if (h.edge <= 0.0 || h.up < -1.0 || h.s < -px || h.s > size.x + px || y < -px || y > size.y + px) { continue; }
    let slope = max(abs(cos(h.angle)), 0.05);
    var a = clamp(0.5 + min(size.x - h.s, h.s + 1.0) * slope / (2.0 * px), 0.0, 1.0);
    a *= clamp(0.5 + min(y, size.y - y) / (2.0 * px), 0.0, 1.0) * clamp(h.edge / px, 0.0, 1.0);
    out = over(out, side(h, p.x, y).rgb + grained(uv), a);
  }
  return out;
}
`;

/** The shade beside the spine on a page that lies flat, the same as the leaf's. */
const SHADE = /* wgsl */ `
struct Uniforms { left: f32, page: f32 }
fn shade(uv: vec2f) -> vec4f {
  let x = select(uv.x, 1.0 - uv.x, uniforms.left > 0.5) * nsh.size.x / uniforms.page;
  let dark = 0.30 * exp(-x / 0.035) + 0.13 * exp(-x / 0.16);
  // Noise of less than one step of colour either way: a ramp this slow would show its steps as bands.
  let dot_at = floor(uv * nsh.size * nsh.scale);
  let grain = fract(52.9829189 * fract(dot(dot_at, vec2f(0.06711056, 0.00583715))));
  return vec4f(0.0, 0.0, 0.0, max(dark + (grain - 0.5) * 1.6 / 255.0, 0.0));
}
`;

interface Paper {
  /** The size of a page. */
  width: number;
  height: number;
  /** Where the eye is: over the middle of what is shown, this high. */
  eye: number;
  high: number;
}
const pose = (t: number) => [Math.PI * Math.pow(t, 2.2), Math.PI * (1 - Math.pow(1 - t, 2.2))];
/** Where a point of the leaf is seen, from the spine. */
function seen(paper: Paper, s: number, t: number) {
  const [a, b] = pose(t);
  const k = Math.max(b - a, 0.02) / paper.width;
  const x = (Math.sin(a + k * s) - Math.sin(a)) / k;
  const up = (Math.cos(a) - Math.cos(a + k * s)) / k;
  return paper.eye + ((x - paper.eye) * paper.high) / (paper.high - up);
}
function solve(paper: Paper, s: number, x: number) {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    if (seen(paper, s, mid) > x) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

// ---- The turning --------------------------------------------------------------------

const FALL = { stiffness: 180, damping: 27 };

interface Leaf {
  key: string;
  /** The openings on either side of it: it lies on the right in `low` and on the left in `high`. */
  low: number;
  high: number;
  turn: ReturnType<typeof createAnimatedValue>;
  hold: ReturnType<typeof createAnimatedValue>;
  /** Added to the drag: where the finger took hold. */
  reach: ReturnType<typeof createAnimatedValue>;
  grab: ReturnType<typeof createAnimatedValue>;
  at: ReturnType<typeof createAnimatedValue>;
  tip: ReturnType<typeof createAnimatedValue>;
  way: ReturnType<typeof createAnimatedValue>;
  /** Past the upright: of several in the air, the later ones now lie on top. */
  over: ReturnType<typeof signal<boolean>>;
  run: number;
}

/**
 * A book of `count()` openings, open at `first`. `single()` says that an opening is one page, whose leaf is blank on the back and
 * leaves the screen on the left.
 */
function createBook(count: () => number, single: () => boolean, paper: () => Paper, first = 0) {
  const at = signal(first);
  const air = signal<Leaf[]>([]);
  const pan = { x: createAnimatedValue(0), y: createAnimatedValue(0) };
  const still = reduceMotion();
  const kept = new Map<string, Leaf>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  cleanup(() => timers.forEach(clearTimeout));
  const later = (ms: number, run: () => void) => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      run();
    }, ms);
    timers.add(timer);
  };

  const leaf = (one: number, other: number) => {
    const low = Math.min(one, other);
    const high = Math.max(one, other);
    const key = `${single()}-${low}-${high}`;
    let it = kept.get(key);
    if (!it) {
      const v = createAnimatedValue;
      it = {
        key,
        low,
        high,
        turn: v(0),
        hold: v(0),
        reach: v(0),
        grab: v(0),
        at: v(0.85),
        tip: v(0),
        way: v(1),
        over: signal(false),
        run: 0,
      };
      kept.set(key, it);
    }
    return it;
  };
  /** The leaves in the air and the two that may be next: each holds a picture of its pages, so no more than these. */
  const mounted = computed(() => {
    const here = at();
    const next = [
      [here, here + 1],
      [here - 1, here],
    ]
      .filter(([low, high]) => low >= 0 && high < count())
      .map(([low, high]) => leaf(low, high));
    return [...air(), ...next.filter((it) => !air().includes(it))];
  });

  const land = (it: Leaf) => {
    it.run++;
    it.hold.set(0);
    air.set(air().filter((other) => other !== it));
  };
  const settle = () => air().forEach(land);

  /** Lets a leaf fall to one side; `speed` in turns a second. */
  const fall = async (it: Leaf, side: 0 | 1, speed = 0) => {
    const mine = ++it.run;
    later(130, () => it.run === mine && it.over.set(true));
    // The last hair of the way takes a spring as long again; the page is flat to the eye by now.
    // With one page at a time it has left the screen sooner.
    later(single() && side ? 460 : 640, () => it.run === mine && land(it));
    const { finished } = still
      ? await it.turn.timing(side, { duration: 180, easing: Easing.out(Easing.quad) })
      : await it.turn.spring(side, { ...FALL, velocity: speed });
    if (finished && it.run === mine) land(it);
  };

  const go = (to: number, height = 0.85) => {
    const from = at();
    if (to === from || to < 0 || to >= count()) return;
    if (held) return;
    const flying = air().find((it) => it.low === Math.min(from, to) && it.high === Math.max(from, to));
    if (flying) {
      at.set(to);
      flying.way.set(to > from ? 1 : -1);
      void fall(flying, to > from ? 1 : 0);
      return;
    }
    if (Math.abs(to - from) > 1) settle();
    if (still) {
      settle();
      at.set(to);
      return;
    }
    const it = leaf(from, to);
    const ready = mounted().includes(it);
    it.turn.set(to > from ? 0 : 1);
    it.over.set(false);
    it.hold.set(0);
    it.tip.set(0);
    it.at.set(height);
    it.way.set(to > from ? 1 : -1);
    air.set([...air(), it]);
    at.set(to);
    // A leaf made for a jump needs a moment before its two sides are drawn.
    if (ready) void fall(it, to > from ? 1 : 0);
    else later(50, () => air().includes(it) && fall(it, to > from ? 1 : 0));
  };

  // The finger.
  let held: { it: Leaf; way: 1 | -1; at: number; grab: number; reach: number; moved: boolean } | undefined;
  /** Takes the page at x from the spine and at this share of its height. `way` is 1 to turn on, -1 to turn back. */
  const take = async (x: number, height: number, way: 1 | -1, fresh = false): Promise<void> => {
    if (held) return;
    const sheet = paper();
    /** The point of the leaf seen nearest to x, never too close to the spine. */
    const nearest = (t: number) => {
      let best = sheet.width;
      for (let s = sheet.width * 0.35; s <= sheet.width; s += 2)
        if (Math.abs(seen(sheet, s, t) - x) < Math.abs(seen(sheet, best, t) - x)) best = s;
      return best;
    };
    // A leaf still falling can be caught, where it is.
    const last = air()[air().length - 1];
    const caught = last && Math.abs(last.high - last.low) === 1 && !fresh ? last : undefined;
    const to = at() + way;
    if (!caught && (to < 0 || to >= count())) return;
    const it = caught ?? leaf(at(), to);
    const mine = { it, way, at: height, grab: 0, reach: 0, moved: false };
    held = mine;
    let t = way > 0 ? 0 : 1;
    if (caught) {
      caught.run++;
      t = clamp((await caught.turn.stop()).value, 0, 1);
      if (held !== mine) return;
      if (t < 0.06 || t > 0.94 || Math.abs(seen(sheet, nearest(t), t) - x) > 40) {
        // The finger is on another page.
        held = undefined;
        void fall(caught, at() === caught.high ? 1 : 0);
        return take(x, height, way, true);
      }
    }
    const entering = single() && way < 0 && !caught;
    const grab = entering ? sheet.width : nearest(t);
    mine.grab = grab;
    mine.reach = seen(sheet, grab, t);
    pan.x.set(0);
    pan.y.set(0);
    it.turn.set(t);
    it.grab.set(grab);
    it.reach.set(mine.reach);
    if (entering) {
      // It comes in from outside, to the finger.
      it.reach.timing(x, { duration: 200, easing: Easing.out(Easing.quad) });
      mine.reach = x;
    }
    it.at.set(height);
    it.way.set(way);
    it.tip.set(0);
    it.hold.set(1);
    it.over.set(false);
    if (!caught) air.set([...air(), it]);
  };
  /** The first points of a drag, before the platform calls it one. */
  const nudge = (dx: number) => {
    if (held && !held.moved && !(single() && held.way < 0)) held.it.reach.set(held.reach + dx);
  };
  const start = () => {
    if (!held) return;
    held.moved = true;
    if (!(single() && held.way < 0)) held.it.reach.set(held.reach);
  };
  const release = (drag: { x: number; y: number }, speed: { x: number }) => {
    const mine = held;
    if (!mine) return;
    held = undefined;
    const { it } = mine;
    const sheet = paper();
    const t = solve(sheet, mine.grab, mine.reach + drag.x);
    it.turn.set(t);
    it.tip.set(slant(drag.y, sheet));
    it.at.set(mine.at + drag.y / sheet.height);
    it.tip.timing(0, { duration: 260, easing: Easing.out(Easing.quad) });
    it.hold.set(0);
    const on = speed.x < -320 ? true : speed.x > 320 ? false : t > (single() ? 0.3 : 0.5);
    at.set(on ? it.high : it.low);
    void fall(it, on ? 1 : 0, clamp(-speed.x / (sheet.width * 1.9), -5, 5));
  };
  const slant = (y: number, sheet: Paper) => clamp((y / sheet.height) * 0.6, -0.3, 0.3);

  return { at, air, mounted, pan, go, take, nudge, start, release, settle, holding: () => held !== undefined };
}
type Book = ReturnType<typeof createBook>;

/** How much of a page's corner a finger can take in any direction. */
const CORNER = 64;

// ---- The photographs ----------------------------------------------------------------

/**
 * Each photograph with its short name, what is on it and its quiet colour, shown until it is there and if it never comes.
 * They lie on the page's own site: a shader can draw no others.
 */
const PHOTOS = {
  gable: {
    title: "The yellow house",
    alt: "A yellow wooden house by the water, a snowy peak behind it",
    color: "#97acb0",
    src: "/effects/photos/village-gable.webp",
    small: "/effects/photos/village-gable-small.webp",
  },
  red: {
    title: "Our cabin",
    alt: "Red cabins on stilts above grey water, snow and grass on their roofs",
    color: "#b4acb0",
    src: "/effects/photos/village-red.webp",
    small: "/effects/photos/village-red-small.webp",
  },
  dawn: {
    title: "The bay at dawn",
    alt: "Red cabins on a snowy shore under a steep rock, the sky pink at its edge",
    color: "#8f9ab6",
    src: "/effects/photos/village-dawn.webp",
    small: "/effects/photos/village-dawn-small.webp",
  },
  snowfield: {
    title: "The boat",
    alt: "A fishing boat pulled up beside a red shed, between a field of snow and the sea",
    color: "#d9e3f0",
    src: "/effects/photos/village-snowfield.webp",
    small: "/effects/photos/village-snowfield-small.webp",
  },
  rail: {
    title: "Before the snow",
    alt: "Dark water and red huts seen along a wooden railing, the first flakes in the air",
    color: "#464852",
    src: "/effects/photos/village-rail.webp",
    small: "/effects/photos/village-rail-small.webp",
  },
  harbour: {
    title: "The harbour",
    alt: "A still harbour below snowy mountains, lit houses along the quay",
    color: "#778e97",
    src: "/effects/photos/village-harbour.webp",
    small: "/effects/photos/village-harbour-small.webp",
  },
  window: {
    title: "The window",
    alt: "A white window in a red wall under a snowy roof",
    color: "#866a6a",
    src: "/effects/photos/village-window.webp",
    small: "/effects/photos/village-window-small.webp",
  },
  reflection: {
    title: "The water",
    alt: "A yellow house upside down in dark water",
    color: "#505d62",
    src: "/effects/photos/village-reflection.webp",
    small: "/effects/photos/village-reflection-small.webp",
  },
  surf: {
    title: "Surf",
    alt: "White surf around dark rocks, seen from above",
    color: "#374049",
    src: "/effects/photos/village-surf.webp",
    small: "/effects/photos/village-surf-small.webp",
  },
  lights: {
    title: "The lights",
    alt: "Fishing boats at the quay, the lights of the houses in the water",
    color: "#8b8c82",
    src: "/effects/photos/village-lights.webp",
    small: "/effects/photos/village-lights-small.webp",
  },
};
type PhotoName = keyof typeof PHOTOS;

/** A photograph that fills its box; `half` shows one half of it, on either page of a spread. */
function Photo(props: { name: PhotoName; width: number; height: number; load: boolean; small?: boolean; half?: "left" | "right" }) {
  const wide = () => props.width * (props.half ? 2 : 1);
  return (
    <View style={{ width: props.width, height: props.height, overflow: "hidden", backgroundColor: PHOTOS[props.name].color }}>
      {props.load && (
        <Image
          src={props.small ? PHOTOS[props.name].small : PHOTOS[props.name].src}
          style={{ objectFit: "cover", position: "absolute", top: 0, left: props.half === "right" ? -props.width : 0, width: wide(), height: props.height }}
        />
      )}
    </View>
  );
}

// ---- The pages -----------------------------------------------------------------------

const PAPER = "#e8e7e4";
const PRINT = "#26272a";
const SOFT = "#5a5c61";
const CLOTH = "#7c2a24";
const LINING = "#6b241f";

type Sheet =
  | { kind: "end" }
  | { kind: "title"; title: string; line: string }
  | { kind: "full"; photo: PhotoName }
  | { kind: "half"; photo: PhotoName; half: "left" | "right" }
  | { kind: "framed"; photo: PhotoName; day?: string; text: string }
  | { kind: "pair"; photos: [PhotoName, PhotoName]; day: string; text: string }
  | { kind: "words"; day: string; text: string };

const PAGES: Sheet[] = [
  { kind: "end" },
  { kind: "title", title: "Four days in the snow", line: "Pictures from the second week of January" },
  { kind: "full", photo: "gable" },
  { kind: "framed", photo: "red", day: "Thursday", text: "Ours was the first cabin, with grass on its roof." },
  { kind: "half", photo: "dawn", half: "left" },
  { kind: "half", photo: "dawn", half: "right" },
  { kind: "framed", photo: "snowfield", day: "Friday", text: "One boat, pulled up until spring." },
  { kind: "full", photo: "rail" },
  { kind: "full", photo: "harbour" },
  { kind: "pair", photos: ["window", "reflection"], day: "Saturday", text: "Our window, and the yellow house upside down." },
  { kind: "full", photo: "surf" },
  {
    kind: "words",
    day: "Sunday",
    text: "We missed the early ferry, on purpose. There was time for one more breakfast, for snow in both boots, and for the shop that sells only rope and postcards.",
  },
  { kind: "framed", photo: "lights", text: "Home by dark. Next year, five days." },
  { kind: "end" },
];
const photosOf = (page: Sheet): PhotoName[] => (page.kind === "pair" ? page.photos : "photo" in page ? [page.photo] : []);
/** With one page at a time, a photograph across both pages fills the first and is shown whole on the second. */
const isWhole = (page: Sheet, single: boolean) => single && page.kind === "half" && page.half === "right";
/** What a page is called in the strip. */
const nameOf = (page: Sheet, single: boolean) =>
  page.kind === "end"
    ? "Endpaper"
    : page.kind === "title"
      ? page.title
      : page.kind === "words"
        ? page.day
        : photosOf(page).map((name) => PHOTOS[name].title).join(" and ").replace(" The", " the") + (isWhole(page, single) ? ", whole" : "");

/** What an opening is called; a photograph across both pages once. */
const namesOf = (pages: number[], single: boolean) =>
  [...new Set(pages.filter((i) => PAGES[i].kind !== "end").map((i) => nameOf(PAGES[i], single)))].join(" · ");

/** One page as printed; `load` fetches its photographs. The outer margin is on the right of odd pages. */
function Printed(props: { index: number; width: number; height: number; single: boolean; load: boolean }) {
  const page = PAGES[props.index];
  // Read where they are used, so that a page follows the size of the window.
  const width = () => props.width;
  const height = () => props.height;
  // A book as small as on a phone on its side has smaller print, so that all of a page is on it.
  const k = () => Math.min(clamp(props.width / 440, 0.82, 1.1), props.width / 340);
  const margin = () => Math.round(props.width * 0.10);
  const inner = () => props.width - margin() * 2;
  const words = (text: string, size = 20) => (
    <Text style={{ fontSize: size * k(), lineHeight: size * 1.4 * k(), color: PRINT }}>{text}</Text>
  );
  const day = (text: string) => (
    <Text style={{ fontSize: 34 * k(), lineHeight: 40 * k(), fontWeight: "600", letterSpacing: -0.6, color: PRINT }}>{text}</Text>
  );
  const number = () => (
    <Text
      style={{
        position: "absolute",
        bottom: margin() * 0.55,
        [props.index % 2 ? "right" : "left"]: margin(),
        fontSize: 13 * k(),
        lineHeight: 18 * k(),
        fontVariant: ["tabular-nums"],
        color: SOFT,
      }}
    >
      {props.index}
    </Text>
  );
  const box = () =>
    ({ width: width(), height: height(), overflow: "hidden", backgroundColor: page.kind === "end" ? LINING : PAPER }) as const;
  if (page.kind === "end") return <View style={box()} />;
  if (page.kind === "full" || page.kind === "half") {
    return (
      <View style={box()}>
        {isWhole(page, props.single) ? (
          <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
            <Photo name={page.photo} width={inner()} height={Math.round(inner() / 1.5)} load={props.load} />
          </View>
        ) : (
          <Photo
            name={page.photo}
            half={page.kind === "half" && !props.single ? page.half : undefined}
            width={width()}
            height={height()}
            load={props.load}
          />
        )}
      </View>
    );
  }
  if (page.kind === "title") {
    return (
      <View style={{ ...box(), paddingHorizontal: margin(), justifyContent: "center", gap: 10 }}>
        <Text style={{ fontSize: 50 * k(), lineHeight: 54 * k(), fontWeight: "700", letterSpacing: -1.4, color: PRINT }}>{page.title}</Text>
        <Text style={{ fontSize: 18 * k(), lineHeight: 26 * k(), color: SOFT }}>{page.line}</Text>
      </View>
    );
  }
  if (page.kind === "words") {
    return (
      <View style={{ ...box(), padding: margin(), gap: 14 * k(), justifyContent: "center" }}>
        {day(page.day)}
        {words(page.text, 24)}
        {number()}
      </View>
    );
  }
  if (page.kind === "pair") {
    const half = () => (inner() - 10) / 2;
    return (
      <View style={{ ...box(), padding: margin(), gap: 18 * k(), justifyContent: "center" }}>
        <View style={{ flexDirection: "row", gap: 10 }}>
          {page.photos.map((name) => (
            <Photo name={name} width={half()} height={Math.round(half() * 1.5)} load={props.load} />
          ))}
        </View>
        <View style={{ gap: 8 * k() }}>
          {day(page.day)}
          {words(page.text)}
        </View>
        {number()}
      </View>
    );
  }
  return (
    <View style={{ ...box(), padding: margin(), gap: 8 * k() }}>
      <View style={{ marginBottom: 12 * k() }}>
        <Photo name={page.photo} width={inner()} height={Math.round(inner() / 1.5)} load={props.load} />
      </View>
      {page.day && day(page.day)}
      {words(page.text)}
      {number()}
    </View>
  );
}

// ---- The screen ----------------------------------------------------------------------

const INK = "#f4f5f7";
const QUIET = "#a9afba";
/** The keyboard's focus, light enough for the dark table. */
const FOCUS = { outlineWidth: 2, outlineStyle: "solid", outlineColor: "#8fc1ff", outlineOffset: 2 } as const;
interface Stage {
  width: number;
  height: number;
}

/** A line through points, in a box of 20. */
const line = (cx: CanvasRenderingContext2D, points: number[]) => {
  cx.beginPath();
  cx.moveTo(points[0], points[1]);
  for (let i = 2; i < points.length; i += 2) cx.lineTo(points[i], points[i + 1]);
  cx.stroke();
};
const GLYPHS = {
  back: (cx: CanvasRenderingContext2D) => line(cx, [12.5, 5, 7.5, 10, 12.5, 15]),
  chevron: (cx: CanvasRenderingContext2D) => line(cx, [7.5, 5, 12.5, 10, 7.5, 15]),
};
function Icon(props: { name: keyof typeof GLYPHS; size: number; tint: string }) {
  return (
    <Canvas
      class="rtl:-scale-x-100"
      style={{ pointerEvents: "none", width: props.size, height: props.size }}
      draw={(cx, { width }) => {
        cx.scale(width / 20, width / 20);
        cx.strokeStyle = props.tint;
        cx.lineWidth = 1.8;
        cx.lineCap = "round";
        cx.lineJoin = "round";
        GLYPHS[props.name](cx);
      }}
    />
  );
}

function LeafView(props: {
  book: Book;
  it: Leaf;
  paper: Paper;
  single: boolean;
  spine: { x: number; y: number };
  box: Stage;
  front: number;
  back?: number;
}) {
  const { it, book } = props;
  const flying = () => book.air().includes(it);
  const slant = (): AnimatedNode =>
    book.pan.y
      .interpolate({ inputRange: [-props.paper.height / 2, props.paper.height / 2], outputRange: [-0.3, 0.3], extrapolate: "clamp" })
      .mul(it.hold)
      .add(it.tip);
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        position: "absolute",
        left: 0,
        top: 0,
        pointerEvents: "none",
        opacity: flying() ? 1 : 0,
        zIndex: flying() ? (it.over() ? 20 + book.air().indexOf(it) : 20 - book.air().indexOf(it)) : 1,
      }}
    >
      <ShaderEffect
        source={LEAF}
        uniforms={{
          page: [props.paper.width, props.paper.height],
          spine: [props.spine.x, props.spine.y],
          eye: [props.paper.eye, props.paper.high],
          turn: it.turn,
          hold: it.hold,
          pull: book.pan.x.add(it.reach),
          grab: it.grab,
          at: book.pan.y.mul(it.hold).div(props.paper.height).add(it.at),
          slant: slant(),
          way: it.way,
          single: props.single ? 1 : 0,
          paper: PAPER,
        }}
        style={{ width: props.box.width, height: props.box.height }}
      >
        <View style={{ position: "absolute", left: props.spine.x, top: props.spine.y }}>
          <Printed index={props.front} width={props.paper.width} height={props.paper.height} single={props.single} load />
        </View>
        {props.back !== undefined && (
          <View style={{ position: "absolute", left: props.spine.x - props.paper.width, top: props.spine.y }}>
            <Printed index={props.back} width={props.paper.width} height={props.paper.height} single={props.single} load />
          </View>
        )}
      </ShaderEffect>
    </View>
  );
}

/** The leaves under the open page: each a little further out, and a little smaller as it lies deeper. */
function Edges(props: { paper: Stage; left: number; top: number; leaves: number; flip?: boolean }) {
  return (
    <>
      {[5, 4, 3, 2, 1].map((deep) => {
        const out = () => deep * 2;
        return (
          <View
            style={{
              position: "absolute",
              left: props.left - (props.flip ? out() : 0),
              top: props.top + deep * 0.5,
              width: props.paper.width + out(),
              height: props.paper.height - deep,
              borderRadius: 1.5,
              opacity: deep <= props.leaves ? 1 : 0,
              backgroundColor: ["#dddcd9", "#d3d2cf", "#c9c8c5", "#bfbebb", "#b4b3b1"][deep - 1],
              [props.flip ? "borderLeftWidth" : "borderRightWidth"]: 0.5,
              borderColor: "#00000052",
            }}
          />
        );
      })}
    </>
  );
}

function Screen(props: { stage: Stage }) {
  const single = computed(() => props.stage.width < 700);
  /** Openings: pairs of pages, or, one at a time, the pages without the endpapers. */
  const count = () => (single() ? PAGES.length - 2 : PAGES.length / 2);
  const foot = () => 116 + safeArea().bottom;
  const size = computed(() => {
    const { width, height } = props.stage;
    const room = height - foot() - 76 - safeArea().top;
    const shape = single() ? 0.71 : 0.76;
    const wide = single() ? width - 44 : Math.min(500, (width - 150) / 2);
    const tall = Math.max(160, Math.min(room, wide / shape));
    return { width: Math.round(Math.min(wide, tall * shape)), height: Math.round(tall) };
  });
  const paper = computed<Paper>(() => ({ ...size(), eye: single() ? size().width / 2 : 0, high: size().width * 8 }));
  const EDGE = 58;
  /** The view the book lies in, and the top of its spine in there. */
  const box = () => ({ width: single() ? props.stage.width : size().width * 2 + EDGE * 2, height: size().height + EDGE * 2 });
  const spine = () => ({ x: single() ? Math.round((props.stage.width - size().width) / 2) : size().width + EDGE, y: EDGE });
  const top = () => Math.round(safeArea().top + (props.stage.height - foot() - safeArea().top - size().height) / 2 + 8 - EDGE);

  // It lies open at the photograph across both pages.
  const book = createBook(count, single, paper, single() ? 3 : 2);
  // The other way of showing pages starts at the same page.
  let was = single();
  effect(() => {
    const now = single();
    untracked(() => {
      if (now === was) return;
      was = now;
      book.settle();
      const here = book.at();
      book.at.set(now ? clamp(here * 2 - 1, 0, count() - 1) : Math.floor((here + 1) / 2));
    });
  });

  const rightOf = (opening: number) => (single() ? opening + 1 : opening * 2 + 1);
  const leftOf = (opening: number) => (single() ? -1 : opening * 2);
  /** What lies flat: on the left what the lowest leaf in the air uncovers there, on the right what the highest does. */
  const flat = computed(() => ({
    left: leftOf(Math.min(book.at(), ...book.air().map((it) => it.low))),
    right: rightOf(Math.max(book.at(), ...book.air().map((it) => it.high))),
  }));

  /** The pages up to two turns on and one back have their photographs ready; the others wait. */
  const near = (page: number) => {
    const turns = (single() ? page - 1 : page >> 1) - book.at();
    return turns >= -1 && turns <= 2;
  };

  const next = () => book.go(book.at() + 1);
  const previous = () => book.go(book.at() - 1);
  keymap.bind("right", next);
  keymap.bind("left", previous);
  keymap.bind("home", () => book.go(0));
  keymap.bind("end", () => book.go(count() - 1));

  let touch: { x: number; y: number; px: number; py: number } | undefined;
  let down = { x: 0, y: 0 };
  const held = signal(false);
  const pageIn = (x: number, y: number, way: 1 | -1) => {
    held.set(true);
    void book.take(x, clamp(y / size().height, 0, 1), way);
  };

  /** What takes the pages, as a view `left` and `top` in the book's box. */
  const hold = (left: number, top: number) => ({
    accessibilityElementsHidden: true,
    importantForAccessibility: "no-hide-descendants" as const,
    pan: book.pan,
    onTouchStart(e: GestureResponderEvent) {
      touch = { x: e.locationX + left - spine().x, y: e.locationY + top - EDGE, px: e.pageX, py: e.pageY };
      down = touch;
    },
    onTouchMove(e: GestureResponderEvent) {
      if (!touch) return;
      const dx = e.pageX - touch.px;
      if (Math.abs(dx) < 1) return;
      if (!book.holding()) {
        // More up or down than across: it may be the page around that is meant.
        if (Math.abs(dx) < Math.abs(e.pageY - touch.py)) return;
        pageIn(touch.x, touch.y, single() ? (dx < 0 ? 1 : -1) : touch.x > 0 ? 1 : -1);
      }
      book.nudge(dx);
    },
    onTouchEnd: letGo,
    onTouchCancel: letGo,
    onPanStart() {
      if (touch && !book.holding()) pageIn(touch.x, touch.y, single() ? 1 : touch.x > 0 ? 1 : -1);
      touch = undefined;
      book.start();
    },
    onPanEnd(e: PanEvent) {
      held.set(false);
      book.release({ x: e.value?.x ?? 0, y: e.value?.y ?? 0 }, e.cancelled ? { x: 0 } : e.velocity);
    },
    onPress() {
      const height = clamp(down.y / size().height, 0, 1);
      book.go(book.at() + (down.x > (single() ? size().width * 0.3 : 0) ? 1 : -1), height);
    },
  });
  /** Let go before it became a drag. */
  function letGo() {
    if (touch && book.holding()) book.release({ x: 0, y: 0 }, { x: 0 });
    touch = undefined;
    held.set(false);
  }
  /** The free corners of the pages that lie open. */
  const corners = () => {
    const { x } = spine();
    const sides = single() ? [x + size().width - CORNER + 10] : [x - size().width - 10, x + size().width - CORNER + 10];
    return sides.flatMap((left) => [EDGE - 10, EDGE + size().height - CORNER + 10].map((top) => ({ left, top })));
  };

  const label = () => {
    const pages = single() ? [rightOf(book.at())] : [leftOf(book.at()), rightOf(book.at())];
    return namesOf(pages, single());
  };
  const turned = () => (count() > 1 ? book.at() / (count() - 1) : 0);

  /** The small pages below, as buttons. */
  const marks: (ViewRef | undefined)[] = [];

  const Arrow = (arrow: { id: string; label: string; icon: "back" | "chevron"; off: boolean; onPress: () => void }) => (
    <Button
      testID={arrow.id}
      accessibilityLabel={arrow.label}
      disabled={arrow.off}
      onPress={() => {
        arrow.onPress();
        // At either end it goes off, and hands the keyboard to the pages that lie open.
        if (arrow.off) setTimeout(() => marks[book.at()]?.focus(), 0);
      }}
      activeStyle={{ scale: 0.97 }}
      hoverStyle={{ backgroundColor: "#2a2f3a" }}
      focusVisibleStyle={FOCUS}
      style={{
        width: 44,
        height: 44,
        borderRadius: 22,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: "#20242d",
        opacity: arrow.off ? 0.4 : 1,
        transitionProperty: "background-color, scale, opacity",
        transitionDuration: 120,
      }}
    >
      <Icon name={arrow.icon} size={18} tint={INK} />
    </Button>
  );

  return (
    <View style={{ flex: 1, backgroundColor: "#0e1016" }}>
      <View
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: 0,
          bottom: 0,
          pointerEvents: "none",
          backgroundImage: "radial-gradient(circle at 38% 34%, #23262e 0%, #171a21 48%, #0e1016 100%)",
        }}
      />

      <View
        style={{ position: "absolute", left: (props.stage.width - box().width) / 2, top: top(), width: box().width, height: box().height }}
      >
        {/* The cover's boards, and the pages under those that are open. */}
        <View
          style={{
            position: "absolute",
            left: single() ? -40 : EDGE - 16,
            width: single() ? spine().x + size().width + 40 + 13 : size().width * 2 + 32,
            top: EDGE - 7,
            height: size().height + 14,
            borderRadius: 5,
            backgroundColor: CLOTH,
            boxShadow: "0 18px 44px rgba(0,0,0,0.55), 0 3px 8px rgba(0,0,0,0.5)",
          }}
        />
        <Edges paper={size()} left={spine().x} top={EDGE} leaves={1 + Math.round((1 - turned()) * 4)} />
        {single() ? (
          <View
            style={{
              position: "absolute",
              left: spine().x - size().width,
              top: EDGE,
              width: size().width,
              height: size().height,
              backgroundColor: PAPER,
            }}
          />
        ) : (
          <Edges flip paper={size()} left={spine().x - size().width} top={EDGE} leaves={1 + Math.round(turned() * 4)} />
        )}

        {PAGES.map((page, i) => {
          const onRight = () => single() || i % 2 === 1;
          const shown = () => flat().left === i || flat().right === i;
          return (
            <View
              accessible={shown()}
              role="image"
              accessibilityLabel={
                page.kind === "end"
                  ? "Endpaper"
                  : [
                      `Page ${i}`,
                      ...("day" in page && page.day ? [page.day] : page.kind === "title" ? [page.title, page.line] : []),
                      ...photosOf(page).map((name) => `Photograph: ${PHOTOS[name].alt}`),
                      ...("text" in page ? [page.text] : []),
                    ].join(". ")
              }
              accessibilityElementsHidden={!shown()}
              importantForAccessibility={shown() ? "auto" : "no-hide-descendants"}
              style={{
                position: "absolute",
                left: spine().x - (onRight() ? 0 : size().width),
                top: EDGE,
                width: size().width,
                height: size().height,
                opacity: shown() ? 1 : 0,
                transitionProperty: "opacity",
                transitionDuration: reduceMotion() ? 140 : 0,
              }}
            >
              <Printed index={i} width={size().width} height={size().height} single={single()} load={shown() || near(i)} />
            </View>
          );
        })}

        {[1, 0].map((left) => {
          // No wider than it shows: past this the shade is less than a step of colour, and a phone sees little of the left page.
          const wide = () => (left && single() ? spine().x : Math.round(size().width * 0.8));
          return (
            <Shader
              source={SHADE}
              uniforms={{ left, page: size().width }}
              style={{
                position: "absolute",
                left: spine().x - left * wide(),
                top: EDGE,
                width: wide(),
                height: size().height,
                pointerEvents: "none",
              }}
            />
          );
        })}

        <Each of={book.mounted()} key={(it: Leaf) => it.key}>
          {(item) => (
            <LeafView
              book={book}
              it={item()}
              paper={paper()}
              single={single()}
              spine={spine()}
              box={box()}
              front={rightOf(item().low)}
              back={single() ? undefined : leftOf(item().high)}
            />
          )}
        </Each>

        <View
          testID="hand"
          {...hold(0, EDGE - 10)}
          // A finger that moves up or down here scrolls the page around; at a corner it takes the paper any way.
          panActivation={{ activeOffsetX: 10 }}
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            top: EDGE - 10,
            bottom: EDGE - 10,
            zIndex: 40,
            cursor: held() ? "grabbing" : "grab",
          }}
        />
        {corners().map((at) => (
          <View
            {...hold(at.left, at.top)}
            style={{ position: "absolute", ...at, width: CORNER, height: CORNER, zIndex: 41, cursor: held() ? "grabbing" : "grab" }}
          />
        ))}
      </View>

      <View style={{ position: "absolute", left: 0, right: 0, bottom: 18 + safeArea().bottom, alignItems: "center", gap: 6 }}>
        <Text accessibilityLiveRegion="polite" style={{ fontSize: 14, lineHeight: 20, color: QUIET }}>
          {label()}
        </Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
          {!single() && <Arrow id="previous" label="Previous pages" icon="back" off={book.at() === 0} onPress={previous} />}
          <View role="toolbar" accessibilityLabel="Pages" style={{ flexDirection: "row", alignItems: "center" }}>
            {Array.from({ length: count() }, (_, opening) => {
              const here = () => book.at() === opening;
              const pages = single() ? [rightOf(opening)] : [leftOf(opening), rightOf(opening)];
              return (
                <Button
                  ref={(r) => (marks[opening] = r)}
                  accessibilityLabel={`Go to ${namesOf(pages, single()).replace(" · ", ", ")}`}
                  accessibilityState={{ selected: here() }}
                  onPress={() => book.go(opening)}
                  activeStyle={{ scale: 0.97 }}
                  hoverStyle={{ opacity: 1 }}
                  focusVisibleStyle={{ ...FOCUS, outlineOffset: -2, borderRadius: 8, opacity: 1 }}
                  style={{
                    height: 48,
                    paddingHorizontal: single() ? 2 : 6,
                    justifyContent: "center",
                    opacity: here() ? 1 : 0.78,
                    transitionProperty: "opacity, scale",
                    transitionDuration: 160,
                  }}
                >
                  <View
                    style={{
                      flexDirection: "row",
                      gap: 1,
                      padding: 2,
                      borderRadius: 4,
                      borderWidth: 1.5,
                      borderColor: here() ? INK : "#ffffff00",
                    }}
                  >
                    {pages.map((i) => (
                      <Thumb page={PAGES[i]} single={single()} width={single() ? Math.min(17, Math.floor((props.stage.width - 12) / count()) - 11) : 20} />
                    ))}
                  </View>
                </Button>
              );
            })}
          </View>
          {!single() && <Arrow id="next" label="Next pages" icon="chevron" off={book.at() === count() - 1} onPress={next} />}
        </View>
      </View>
    </View>
  );
}

/** A page as small as a stamp: its photograph, or lines for its words. */
function Thumb(props: { page: Sheet; single: boolean; width: number }) {
  const { page } = props;
  const k = () => props.width / 20;
  const full = () => page.kind === "full" || (page.kind === "half" && !isWhole(page, props.single));
  const [photo] = photosOf(page);
  const line = (top: number, width: number, height: number) => (
    <View style={{ position: "absolute", left: 3 * k(), top: top * k(), width: width * k(), height: height * k(), backgroundColor: "#6d6f74" }} />
  );
  const from = photo ? 18 : 10;
  const lined = page.kind !== "end" && page.kind !== "full" && page.kind !== "half";
  return (
    <View style={{ width: props.width, height: 26 * k(), overflow: "hidden", pointerEvents: "none", backgroundColor: page.kind === "end" ? LINING : PAPER }}>
      {photo && (
        <View style={{ position: "absolute", left: full() ? 0 : 2.5 * k(), top: full() ? 0 : (page.kind === "half" ? 8 : 4) * k() }}>
          <Photo
            name={photo}
            small
            load
            half={page.kind === "half" && !props.single ? page.half : undefined}
            width={(full() ? 20 : 15) * k()}
            height={(full() ? 26 : 10) * k()}
          />
        </View>
      )}
      {lined && line(from, page.kind === "title" ? 12 : 9, 1.6)}
      {lined && line(from + 3, 13, 0.8)}
      {page.kind === "words" && line(from + 5, 11, 0.8)}
    </View>
  );
}

function App() {
  setColorScheme("dark");
  const stage = signal<Stage>({ width: 0, height: 0 });
  // Changes once, so the book stays open at its page when the window changes size.
  const ready = computed(() => stage().width > 0 && stage().height > 0);
  return (
    <View
      style={{ flex: 1, overflow: "hidden", backgroundColor: "#0e1016" }}
      onLayout={({ bounds }) => stage.set({ width: bounds.size.width, height: bounds.size.height })}
    >
      {ready() && <Screen stage={stage()} />}
    </View>
  );
}

mount(() => <App />);
