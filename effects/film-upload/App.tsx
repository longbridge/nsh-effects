// Inspired by Film Develop Upload by Yanis Lebzar: https://memorabl.es/work/film-develop-upload
//
// A contact sheet for a shared album. Pictures come up on their strips of film
// while they upload, several at a time, and the ones to keep are marked right
// away, without waiting: a frame closes round them. Hold to look closer: a loupe
// follows the pointer. The upload is simulated, and a picture of the visitor's
// own never leaves the page.
//
// What to take: `createUploads` is the queue (progress, failure, retry) and
// `createRoll` the choice; neither knows the screen. `Picture` shows progress
// in the picture itself. `createLoupe` and `Loupe` look closer at anything that
// can be drawn larger.
import {
  type AnimatedValue,
  announce,
  cleanup,
  createAnimatedValue,
  Easing,
  effect,
  Image,
  mount,
  Picker,
  platform,
  reduceMotion,
  Scroll,
  setColorScheme,
  Shader,
  ShaderEffect,
  signal,
  type Signal,
  Text,
  View,
  type ViewRef,
  windowSize,
} from "nsh";
import { Button, Toggle } from "nsh/base";

// ---- Pictures --------------------------------------------------------------

/** Uneven, as chemistry is. */
const NOISE = /* wgsl */ `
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

fn fbm(p: vec2f) -> f32 {
  var q = p;
  var a = 0.5;
  var s = 0.0;
  for (var i = 0; i < 5; i++) {
    s += a * noise(q);
    q = vec2f(q.x * 1.6 + q.y * 1.2, q.y * 1.6 - q.x * 1.2) + vec2f(7.3, 2.9);
    a *= 0.5;
  }
  return s;
}
`;

/** How far the mark reaches past the picture. */
const AROUND = 4;

/** One frame: paper on which the picture comes up as `load` goes from 0 to 1. */
const PICTURE = /* wgsl */ `
struct Uniforms { load: f32, seed: f32 }
${NOISE}
fn shade(uv: vec2f) -> vec4f {
  let half = vec2f(0.5) / (nsh.size * nsh.scale);
  let picture = sample_content(clamp(uv, half, vec2f(1.0) - half));
  // Blank paper as long as the picture is not there to read.
  let blank = vec3f(0.80, 0.775, 0.735);
  let color = picture.rgb + blank * (1.0 - picture.a);
  if (uniforms.load >= 1.0) { return vec4f(color, 1.0); }
  // The dense parts come first, and not everywhere at the same pace.
  let tone = dot(color, vec3f(0.30, 0.56, 0.14));
  let bath = fbm(uv * vec2f(3.0, 2.0) + vec2f(uniforms.seed * 9.0, uniforms.seed * 5.0)) - 0.5;
  let shown = smoothstep(0.0, 1.0, uniforms.load * 1.75 - 0.62 * tone - 0.10 + bath * 0.30 * (1.0 - uniforms.load));
  let paper = blank - vec3f(0.035) * (bath + 0.5);
  return vec4f(mix(paper, color * mix(vec3f(1.10, 0.98, 0.90), vec3f(1.0), uniforms.load), shown), 1.0);
}`;

/**
 * The mark on a picture to keep. As `drawn` goes to 1, a thin frame closes round it
 * from the upper left, both ways at once; where the ends meet, a small tick comes up.
 */
const MARK = /* wgsl */ `
struct Uniforms { drawn: f32, zoom: f32 }
// Where the picture ends, inside the shader's own edge.
const AROUND = ${AROUND}.0;
const WIDE = 2.5;

fn segment(p: vec2f, a: vec2f, b: vec2f) -> f32 {
  let ab = b - a;
  return distance(p, a + ab * clamp(dot(p - a, ab) / dot(ab, ab), 0.0, 1.0));
}

fn shade(uv: vec2f) -> vec4f {
  let size = nsh.size / uniforms.zoom;
  let half = size * 0.5 - vec2f(AROUND);
  let p = (uv - vec2f(0.5)) * size;
  let aa = 0.6 / (nsh.scale * uniforms.zoom);

  // The frame lies round the picture, on the film.
  let q = abs(p) - half;
  let d = length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0);
  let line = abs(d - WIDE * 0.5) - WIDE * 0.5;
  // Either way round, a point is as far from the upper left as its two sides together.
  let along = (p.x + half.x + p.y + half.y) / (2.0 * (half.x + half.y));
  let closed = clamp(uniforms.drawn / 0.72, 0.0, 1.0);
  let frame = smoothstep(aa, -aa, line) * select(step(along, closed), 1.0, closed >= 1.0) * step(0.001, closed);

  let grown = smoothstep(0.66, 1.0, uniforms.drawn);
  let t = (p - half + vec2f(15.0)) / max(grown, 0.001);
  let disc = smoothstep(aa, -aa, length(t) - 9.0) * step(0.001, grown);
  let tick = min(segment(t, vec2f(-3.9, 0.2), vec2f(-1.2, 2.9)), segment(t, vec2f(-1.2, 2.9), vec2f(4.0, -2.7))) - 0.95;
  let color = mix(vec3f(1.0), vec3f(0.10, 0.09, 0.08), smoothstep(aa, -aa, tick) * disc);
  return vec4f(color, max(frame, disc));
}`;

/**
 * The loupe: a thick round piece of clear glass. Its content is two pictures
 * side by side: the sheet enlarged, and the sheet as it lies there. The flat
 * middle shows the first; in the rim the enlarged sheet runs together into the
 * one outside, so the strips bend round it.
 */
const LOUPE = /* wgsl */ `
struct Uniforms { zoom: f32 }
const RIM = 0.27;
const LIGHT = vec2f(-0.55, -0.835);

fn enlarged(q: vec2f) -> vec3f { return sample_content(vec2f(0.25 + q.x * 0.249, 0.5 + q.y * 0.498)).rgb; }
fn plain(q: vec2f) -> vec3f { return sample_content(vec2f(0.75 + q.x * 0.249, 0.5 + q.y * 0.498)).rgb; }

// What lies at s, in radii of the glass on the sheet itself.
fn sheet(s: vec2f) -> vec3f {
  let near = s * uniforms.zoom;
  let sharp = 1.0 - smoothstep(0.80, 0.97, length(near));
  if (sharp <= 0.0) { return plain(s); }
  return mix(plain(s), enlarged(near), sharp);
}

fn shade(uv: vec2f) -> vec4f {
  let p = vec2f(uv.x * 4.0 - 1.0, uv.y * 2.0 - 1.0);
  let r = length(p);
  let edge = 1.0 / (nsh.size.y * 0.5 * nsh.scale);
  if (uv.x > 0.5 || r > 1.0 + edge) { return vec4f(0.0); }
  let n = p / max(r, 0.001);
  // The rim is rounded like a quarter of a circle: the light bends more and more towards the outline.
  let x = clamp((r - (1.0 - RIM)) / RIM, 0.0, 1.0);
  let lens = 1.0 - sqrt(max(1.0 - x * x, 0.0));
  let far = r / uniforms.zoom + lens * (1.0 - 1.0 / uniforms.zoom) * 0.985;
  // Colors part a little where it bends most.
  let part = 0.016 * lens;
  var color = vec3f(sheet(n * (far - part)).r, sheet(n * far).g, sheet(n * min(far + part, 0.995)).b);
  let toward = dot(n, LIGHT);
  // The far side of the rim is in its own shade, the near one takes the light.
  color *= 1.0 - 0.34 * smoothstep(0.25, 1.0, x) * smoothstep(-0.2, -1.0, toward);
  color *= 1.0 - 0.10 * smoothstep(0.0, 0.5, x) * (1.0 - x);
  color += vec3f(0.16) * smoothstep(0.35, 0.95, x) * smoothstep(0.1, 1.0, toward);
  let points = (1.0 - r) * nsh.size.y * 0.5;
  let line = smoothstep(1.7, 0.5, abs(points - 1.1));
  color = mix(color, vec3f(1.0), 0.92 * line * smoothstep(0.35, 0.95, toward));
  color = mix(color, vec3f(1.0), 0.34 * line * smoothstep(0.75, 1.0, -toward));
  color *= 1.0 - 0.45 * smoothstep(1.1, 0.0, points) * smoothstep(0.4, -0.4, toward);
  return vec4f(color, smoothstep(1.0 + edge, 1.0 - edge, r));
}`;

const MB = 1024 * 1024;
const LARGEST = 25 * MB;
const RATIO = 1.5;

type Status = "waiting" | "uploading" | "failed" | "unreadable" | "done";

interface Frame {
  name: string;
  bytes: number;
  src: string;
  /** What is on it. */
  alt?: string;
  status: Signal<Status>;
  /** 0 to 1. */
  sent: Signal<number>;
  marked: Signal<boolean>;
  kept: Signal<boolean>;
  /** Simulates a connection that drops once, this far in. */
  drops?: number;
  /** What is drawn: `sent`, without its steps, and how far the mark has closed. */
  load: AnimatedValue;
  drawn: AnimatedValue;
}

const frame = (name: string, megabytes: number, src: string, more?: Partial<Frame>): Frame => ({
  name, bytes: megabytes * MB, src, status: signal<Status>("waiting"), sent: signal(0), marked: signal(false), kept: signal(false),
  load: createAnimatedValue(0), drawn: createAnimatedValue(0), ...more,
});

/** A morning at the market. Some things were taken twice, as on any roll: one of them has to be chosen. */
const sampleRoll = () => [
  frame("Mangoes.jpg", 4.2, "/effects/photos/roll-mangoes.webp", { alt: "Mangoes and pomegranates in the morning sun" }),
  frame("Mangoes, closer.jpg", 3.8, "/effects/photos/roll-mangoes-closer.webp", { alt: "A few mangoes, half in the shade" }),
  frame("Limes.jpg", 5.1, "/effects/photos/roll-limes-in-rows.webp", { alt: "Apples, limes and pomegranates in rows" }),
  frame("Limes, closer.jpg", 4.6, "/effects/photos/roll-limes.webp", { alt: "Limes between apples and pomegranates" }),
  frame("The stall.jpg", 3.4, "/effects/photos/roll-stall.webp", { alt: "Vegetables and mushrooms in crates" }),
  frame("Dates.jpg", 6.2, "/effects/photos/roll-dates.webp", { alt: "Boxes of dates, with tongs in one", drops: 0.55 }),
  frame("Papayas.jpg", 4.9, "/effects/photos/roll-papayas.webp", { alt: "Papayas, cut in half" }),
  frame("Plums.jpg", 3.1, "/effects/photos/roll-plums.webp", { alt: "Yellow and green plums" }),
];

// ---- Uploading -------------------------------------------------------------

/**
 * A few uploads at a time, the rest wait. Replace the timer by the progress
 * events of real requests; everything else stays.
 */
function createUploads(atOnce: number, onEnd: (frame: Frame) => void) {
  let queue: Frame[] = [];
  let active: Frame[] = [];
  let timer: ReturnType<typeof setInterval> | undefined;
  const PACE = 120;

  const progress = (f: Frame, to: number) => {
    f.sent.set(to);
    f.load.timing(to, { duration: reduceMotion() ? 0 : PACE * 1.4, easing: Easing.linear });
  };
  const step = () => {
    for (const f of [...active]) {
      const sent = Math.min(1, f.sent() + ((PACE / 1000) * 1.7 * MB * (0.5 + Math.random())) / f.bytes);
      const lost = f.drops !== undefined && sent >= f.drops;
      if (lost) f.drops = undefined;
      else progress(f, sent);
      if (!lost && sent < 1) continue;
      active = active.filter((other) => other !== f);
      f.status.set(lost ? "failed" : "done");
      onEnd(f);
    }
    next();
  };
  const next = () => {
    while (active.length < atOnce && queue.length) {
      const f = queue.shift()!;
      f.status.set("uploading");
      active.push(f);
    }
    if (active.length) timer ??= setInterval(step, PACE);
    else {
      clearInterval(timer);
      timer = undefined;
    }
  };
  const drop = (f: Frame) => {
    queue = queue.filter((other) => other !== f);
    active = active.filter((other) => other !== f);
  };
  cleanup(() => clearInterval(timer));

  return {
    /** Starts, or carries on where a failed or stopped one was. */
    add(frames: Frame[]) {
      for (const f of frames) {
        if (f.status() === "done" || f.status() === "unreadable" || queue.includes(f) || active.includes(f)) continue;
        f.status.set("waiting");
        queue.push(f);
      }
      next();
    },
    stop(frames: Frame[]) {
      frames.forEach(drop);
      next();
    },
    unreadable(f: Frame) {
      drop(f);
      f.status.set("unreadable");
      next();
    },
  };
}

// ---- The roll and what is kept of it ---------------------------------------

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

function createRoll(album: string) {
  const frames = signal<Frame[]>([]);
  /** The last thing done, and how to take it back. */
  const said = signal<{ text: string; undo?: () => void; bad?: boolean } | undefined>(undefined);
  /** Lets go of what only an undo could still bring back. */
  let forget: (() => void) | undefined;
  const tell = (next?: { text: string; undo?: () => void; bad?: boolean }) => {
    forget?.();
    forget = undefined;
    said.set(next);
  };
  const say = (text: string, undo?: () => void, bad = false) => {
    tell({ text, undo, bad });
    announce(text);
  };
  const having = (...status: Status[]) => frames().filter((f) => status.includes(f.status())).length;
  const progress = () => {
    const all = frames().length;
    if (!all) return "No pictures yet";
    const left = having("waiting", "uploading");
    if (left) return `${count(left, "picture")} on the way`;
    const lost = having("failed");
    const not = having("unreadable");
    if (!lost && !not) return `${count(all, "picture")}, all uploaded`;
    const parts = [lost && `${count(lost, "picture")} lost on the way`, not && `${count(not, "picture")} not readable`];
    return [having("done") && `${having("done")} of ${count(all, "picture")} uploaded`, ...parts].filter(Boolean).join(", ");
  };
  /** Says so when nothing is on its way any more. */
  const ended = () => {
    if (!having("waiting", "uploading", "failed")) announce(having("unreadable") ? progress() : "All pictures are uploaded");
  };
  const uploads = createUploads(3, (f) => {
    if (f.status() === "failed") announce(`${f.name}: the connection was lost`);
    else ended();
  });
  const draw = (f: Frame) => {
    const marked = f.marked();
    f.drawn.timing(marked ? 1 : 0, { duration: reduceMotion() ? 0 : marked ? 360 : 140, easing: Easing.out(Easing.quad) });
  };
  const set = (f: Frame, marked: boolean, kept: boolean) => {
    f.marked.set(marked);
    f.kept.set(kept);
    draw(f);
  };
  const chosen = () => frames().filter((f) => f.marked() && !f.kept());
  const release = (gone: Frame[]) => {
    for (const f of gone) if (f.src.startsWith("blob:")) URL.revokeObjectURL(f.src);
  };
  cleanup(() => {
    forget?.();
    release(frames());
  });

  return {
    frames, said, say, chosen, progress,
    unreadable(f: Frame) {
      if (f.status() === "unreadable") return;
      uploads.unreadable(f);
      set(f, false, false);
      ended();
    },
    undo() {
      const undo = said()?.undo;
      forget = undefined;
      tell();
      undo?.();
    },
    retry: (f: Frame) => uploads.add([f]),
    add(more: Frame[]) {
      tell();
      frames.set([...frames(), ...more]);
      uploads.add(more);
    },
    toggle(f: Frame) {
      if (f.status() === "unreadable") return;
      const { marked, kept } = { marked: f.marked(), kept: f.kept() };
      set(f, !marked, false);
      if (kept) say(`${f.name} is out of ${album}`, () => set(f, true, true));
      else if (said() && !said()!.bad) tell();
    },
    /** What is still uploading joins the album as it arrives. */
    keep() {
      const kept = chosen();
      kept.forEach((f) => f.kept.set(true));
      say(`${count(kept.length, "picture")} added to ${album}`, () => kept.forEach((f) => f.kept.set(false)));
    },
    clear() {
      const old = frames();
      uploads.stop(old);
      frames.set([]);
      say("The roll is cleared", () => {
        frames.set([...old, ...frames()]);
        uploads.add(old);
      });
      forget = () => release(old);
    },
  };
}

type Roll = ReturnType<typeof createRoll>;

// ---- The sheet's measures --------------------------------------------------

/** The parts of a strip, from its top: holes, picture, caption, holes. */
const HOLES = 15;
const CAPTION = 24;
const BETWEEN = 12;

function sheetOf(width: number, frames: number) {
  const columns = width >= 720 ? 4 : width >= 520 ? 3 : 2;
  const gap = width >= 520 ? 14 : 10;
  const wide = (width - gap * (columns + 1)) / columns;
  const high = wide / RATIO;
  const strip = HOLES * 2 + CAPTION + high;
  const rows = Math.max(1, Math.ceil(frames / columns));
  return {
    width, columns, wide, high, strip, rows,
    height: rows * strip + (rows - 1) * BETWEEN,
    top: (row: number) => row * (strip + BETWEEN),
    at: (i: number) => ({ x: gap + (i % columns) * (wide + gap), y: Math.floor(i / columns) * (strip + BETWEEN) + HOLES }),
  };
}

type Sheet = ReturnType<typeof sheetOf>;

// ---- The loupe -------------------------------------------------------------

/** Where it looks, as native values. */
function createLoupe(radius: number, zoom: number) {
  const x = createAnimatedValue(0);
  const y = createAnimatedValue(0);
  /** How far above the finger it is, so that the finger hides nothing. */
  const above = createAnimatedValue(0);
  const shown = createAnimatedValue(0);
  const open = signal(false);
  const show = (to: number) => shown.timing(to, { duration: reduceMotion() ? 0 : to ? 130 : 110, easing: Easing.out(Easing.cubic) });
  return {
    x, y, above, shown, open, radius, zoom,
    look(to: { x: number; y: number }) {
      x.set(to.x);
      y.set(to.y);
    },
    show(overFinger: boolean) {
      above.set(overFinger ? radius + 34 : 0);
      open.set(true);
      show(1);
    },
    hide() {
      open.set(false);
      show(0);
    },
  };
}

type LoupeState = ReturnType<typeof createLoupe>;

// ---- Parts -----------------------------------------------------------------

const PAGE = "#f1f1ef";
const INK = "#1c1b1a";
const MUTED = "#5f5d5a";
const FILM = "#1a1715";
const AMBER = "#f3b765";
const DIM = "#b0a698";
/** The paper before a picture shows. */
const BLANK = "#ccc6bb";
const RED = "#a8281b";
const TOUCH = platform.desktop ? 36 : 44;
const FOCUS = { outlineWidth: 2, outlineColor: "#2b6fd6", outlineOffset: 2 } as const;

function Picture(props: { frame: Frame; width: number; onError?: () => void }) {
  const size = () => ({ width: props.width, height: props.width / RATIO });
  return (
    <ShaderEffect
      source={PICTURE}
      uniforms={{
        load: props.frame.load,
        seed: (props.frame.bytes % 997) / 997,
      }}
      style={size()}
    >
      <Image src={props.frame.src} onError={props.onError} style={{ ...size(), objectFit: "cover" }} />
    </ShaderEffect>
  );
}

/** Round the picture on every side. */
function Mark(props: { frame: Frame; width: number; zoom: number }) {
  const around = () => AROUND * props.zoom;
  return (
    <Shader
      source={MARK}
      uniforms={{ drawn: props.frame.drawn, zoom: props.zoom }}
      style={{
        position: "absolute",
        left: -around(),
        top: -around(),
        width: props.width + 2 * around(),
        height: props.width / RATIO + 2 * around(),
        pointerEvents: "none",
      }}
    />
  );
}

const state = (f: Frame) => {
  switch (f.status()) {
    case "waiting": return "Waiting";
    case "uploading": return `${Math.round(f.sent() * 100)}%`;
    case "failed": return "Lost";
    case "unreadable": return "Not readable";
    default: return f.kept() ? "In album" : f.bytes < 0.1 * MB ? `${Math.ceil(f.bytes / 1024)} KB` : `${(f.bytes / MB).toFixed(1)} MB`;
  }
};

/** The strips themselves, `zoom` times as large. */
function Strips(props: { sheet: Sheet; zoom: number }) {
  const holes = () => Math.floor((props.sheet.width - 8) / 17);
  const row = (top: number) => (
    <View style={{ position: "absolute", left: 0, right: 0, top: top * props.zoom, flexDirection: "row", justifyContent: "space-evenly" }}>
      <Each of={Array.from({ length: holes() }, (_, i) => i)}>
        {() => <View style={{ width: 8 * props.zoom, height: 6 * props.zoom, borderRadius: 1.5 * props.zoom, backgroundColor: PAGE }} />}
      </Each>
    </View>
  );
  return (
    <Each of={Array.from({ length: props.sheet.rows }, (_, i) => i)}>
      {(i) => (
        <View
          accessibilityElementsHidden
          style={{
            position: "absolute",
            left: 0,
            top: props.sheet.top(i()) * props.zoom,
            width: props.sheet.width * props.zoom,
            height: props.sheet.strip * props.zoom,
            borderRadius: 3 * props.zoom,
            backgroundColor: FILM,
            pointerEvents: "none",
          }}
        >
          {row(4.5)}
          {row(props.sheet.strip - 10.5)}
        </View>
      )}
    </Each>
  );
}

function Loupe(props: { loupe: LoupeState; sheet: Sheet; frames: Frame[] }) {
  const { x, y, above, shown, radius, zoom } = props.loupe;
  const place = (value: AnimatedValue) =>
    value.interpolate({ inputRange: [0, 1000], outputRange: [-radius, 1000 - radius], extrapolate: "extend" });
  /** The sheet, so many times as large, with the point looked at in the middle of its half. */
  const half = (left: number, times: number) => {
    const inside = (value: AnimatedValue) =>
      value.interpolate({ inputRange: [0, 1000], outputRange: [radius, radius - 1000 * times], extrapolate: "extend" });
    return (
      <View style={{ position: "absolute", left, top: 0, width: radius * 2, height: radius * 2, overflow: "hidden", backgroundColor: PAGE }}>
        <View
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            width: props.sheet.width * times,
            height: props.sheet.height * times,
            transform: [{ translateX: inside(x) }, { translateY: inside(y) }],
          }}
        >
          <Strips sheet={props.sheet} zoom={times} />
          {/* All of them, always: a picture first drawn under the moving glass would hold it up. */}
          <Each of={props.frames}>
            {(f, i) => (
              <View style={{ position: "absolute", left: props.sheet.at(i()).x * times, top: props.sheet.at(i()).y * times }}>
                {/* Plain: a shader's picture leaves out the shaders in it. */}
                <View style={{ backgroundColor: BLANK }}>
                  <Image
                    src={f().src}
                    style={{
                      width: props.sheet.wide * times,
                      height: (props.sheet.wide * times) / RATIO,
                      objectFit: "cover",
                      opacity: f().load,
                    }}
                  />
                </View>
                <Mark frame={f()} width={props.sheet.wide * times} zoom={times} />
              </View>
            )}
          </Each>
        </View>
      </View>
    );
  };
  return (
    <View
      accessibilityElementsHidden
      style={{
        position: "absolute",
        left: 0,
        top: 0,
        width: radius * 2,
        height: radius * 2,
        borderRadius: radius,
        zIndex: 3,
        pointerEvents: "none",
        opacity: shown,
        boxShadow: "0 12px 26px #00000073, 0 3px 7px #00000059",
        transform: [
          { translateX: place(x) },
          { translateY: place(y).add(above.interpolate({ inputRange: [0, 1000], outputRange: [0, -1000] })) },
          { scale: shown.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] }) },
        ],
      }}
    >
      <ShaderEffect source={LOUPE} uniforms={{ zoom }} style={{ width: radius * 4, height: radius * 2 }}>
        {half(0, zoom)}
        {half(radius * 2, 1)}
      </ShaderEffect>
    </View>
  );
}

/** A button that goes away hands the keyboard on. */
const handTo = (to: () => ViewRef | undefined) => setTimeout(() => to()?.focus(), 0);

function Cell(props: { frame: Frame; index: number; sheet: Sheet; roll: Roll; loupe: LoupeState; looked: () => boolean }) {
  const { loupe, roll } = props;
  let picture: ViewRef | undefined;
  const middle = () => ({
    x: props.sheet.at(props.index).x + props.sheet.wide / 2,
    y: props.sheet.at(props.index).y + props.sheet.high / 2,
  });
  return (
    <View
      onKeyDown={(e) => {
        if (e.key.toLowerCase() === "l" && !e.repeat) {
          loupe.look(middle());
          if (loupe.open()) loupe.hide();
          else loupe.show(false);
        }
        if (e.key === "Escape" || e.key === "Tab") loupe.hide();
      }}
      style={{ position: "absolute", left: props.sheet.at(props.index).x, top: props.sheet.at(props.index).y, width: props.sheet.wide }}
    >
      <Toggle
        ref={(r) => (picture = r)}
        onChange={() => {
          if (!props.looked()) roll.toggle(props.frame);
        }}
        pressed={props.frame.marked()}
        accessibilityLabel={[props.frame.name, props.frame.alt, state(props.frame)].filter(Boolean).join(", ")}
        accessibilityHint="Marks the picture to keep. L looks closer."
        focusVisibleStyle={FOCUS}
        style={{ width: props.sheet.wide, height: props.sheet.high, cursor: "pointer" }}
      >
        <Picture frame={props.frame} width={props.sheet.wide} onError={() => roll.unreadable(props.frame)} />
      </Toggle>
      <Mark frame={props.frame} width={props.sheet.wide} zoom={1} />
      <View style={{ height: CAPTION, flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Text
          style={{ fontSize: 12, lineHeight: 16, fontWeight: "600", color: AMBER, fontVariant: ["tabular-nums"] }}
        >{`${props.index + 1}`}</Text>
        <Text style={{ flex: 1, fontSize: 12, lineHeight: 16, color: DIM, numberOfLines: 1 }}>{props.frame.name}</Text>
        <If
          when={props.frame.status() === "failed"}
          else={
            <Text
              style={{
                fontSize: 12,
                lineHeight: 16,
                color: props.frame.status() === "done" && !props.frame.kept() ? DIM : AMBER,
                fontVariant: ["tabular-nums"],
              }}
            >
              {state(props.frame)}
            </Text>
          }
        >
          <Button
            onPress={() => {
              roll.retry(props.frame);
              handTo(() => picture); // the button is gone
            }}
            accessibilityLabel={`Retry ${props.frame.name}`}
            hitSlop={8}
            focusVisibleStyle={FOCUS}
            activeStyle={{ opacity: 0.7 }}
            style={{ paddingHorizontal: 7, height: 19, borderRadius: 4, justifyContent: "center", backgroundColor: AMBER }}
          >
            <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: "600", color: FILM }}>Retry</Text>
          </Button>
        </If>
      </View>
    </View>
  );
}

function Action(props: { ref?: (ref: ViewRef) => void; children: string; onPress: () => void; solid?: boolean; disabled?: boolean }) {
  return (
    <Button
      ref={(r) => props.ref?.(r)}
      onPress={props.onPress}
      disabled={props.disabled}
      hoverStyle={{ backgroundColor: props.solid ? "#3b3937" : "#d6d5d1" }}
      activeStyle={{ scale: 0.97 }}
      focusVisibleStyle={FOCUS}
      style={{
        height: TOUCH,
        paddingHorizontal: 14,
        borderRadius: 9,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: props.disabled ? "#e0dfdb" : props.solid ? INK : "#e3e2de",
        transitionProperty: "colors, transform",
        transitionDuration: 130,
      }}
    >
      <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: "500", color: props.disabled ? MUTED : props.solid ? "#ffffff" : INK }}>
        {props.children}
      </Text>
    </Button>
  );
}

// ---- The app ---------------------------------------------------------------

function App() {
  setColorScheme("light");
  const ALBUM = "Saturday market";
  const roll = createRoll(ALBUM);
  const { frames, said, chosen } = roll;
  const width = () => Math.min(880, windowSize().width - (windowSize().width < 520 ? 20 : 48));
  // A cleared roll leaves its film lying there, so that nothing jumps.
  let filled = 0;
  const sheet = () => sheetOf(width(), (filled = frames().length || filled));
  /** The strip that says what to do while there are no pictures. */
  const middle = () => Math.floor((sheet().rows - 1) / 2);
  const loupe = createLoupe(88, 2.6);

  // A roll that is on its way: two frames there, the rest coming.
  const start = () => {
    const sample = sampleRoll();
    for (const f of sample.slice(0, 2)) {
      f.status.set("done");
      f.sent.set(1);
      f.load.set(1);
    }
    roll.add(sample);
  };
  start();
  // A shorter sheet has other frames under the loupe.
  effect(() => {
    if (!frames().length) loupe.hide();
  });

  // Press marks; hold, or drag, looks closer.
  const HOLD = 200;
  let sheetRef: ViewRef | undefined;
  let origin = { x: 0, y: 0 };
  let last = { x: 0, y: 0 };
  let looked = false;
  let holding: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(holding));
  const dragX = createAnimatedValue(0);
  const dragY = createAnimatedValue(0);
  // Also before it shows, so that its pictures are drawn when it opens.
  const look = () => loupe.look({ x: last.x - origin.x, y: last.y - origin.y });
  const raise = () => {
    clearTimeout(holding);
    if (looked || !frames().length) return;
    looked = true;
    look();
    loupe.show(!platform.desktop);
  };
  const lower = () => {
    clearTimeout(holding);
    if (!looked) return;
    loupe.hide();
    // The press that ends here is not one that marks.
    setTimeout(() => (looked = false), 60);
  };

  const over = signal(false);
  const take = (files: { file: File | null; name: string; type: string }[]) => {
    const pictures = files.filter((f) => f.file && f.type.startsWith("image/"));
    const fine = pictures.filter((f) => f.file!.size <= LARGEST);
    if (fine.length) roll.add(fine.map((f) => frame(f.name, f.file!.size / MB, URL.createObjectURL(f.file!))));
    const no = files.length - fine.length;
    if (no)
      roll.say(
        pictures.length > fine.length
          ? `${count(no, "file")} left out: pictures up to 25 MB`
          : `${count(no, "file")} left out: only pictures`,
        undefined,
        true,
      );
  };
  const browse = async () =>
    take(await Picker.pickFiles({ multiple: true, filters: [{ name: "Images", extensions: ["jpg", "jpeg", "png", "webp"] }] }));

  let undoRef: ViewRef | undefined;
  let addRef: ViewRef | undefined;
  let clearRef: ViewRef | undefined;

  return (
    <Scroll style={{ flex: 1, backgroundColor: PAGE }}>
      <View style={{ minHeight: windowSize().height, alignItems: "center", justifyContent: "center", paddingVertical: 20 }}>
        <View style={{ width: width(), gap: 16 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Text role="header" accessibilityLevel={1} style={{ fontSize: 20, lineHeight: 26, fontWeight: "600", color: INK }}>
                {ALBUM}
              </Text>
              <Text style={{ fontSize: 13, lineHeight: 18, color: MUTED, fontVariant: ["tabular-nums"] }}>{roll.progress()}</Text>
            </View>
            <If when={frames().length}>
              <Action
                ref={(r) => (clearRef = r)}
                onPress={() => {
                  roll.clear();
                  handTo(() => undoRef);
                }}
              >
                New roll
              </Action>
              <Action onPress={browse}>Add pictures</Action>
            </If>
          </View>

          <View
            ref={(r) => (sheetRef = r)}
            onFileDragEnter={() => over.set(true)}
            onFileDragLeave={() => over.set(false)}
            onFileDrop={(e) => {
              over.set(false);
              take(e.files);
            }}
            pan={platform.desktop ? { x: dragX, y: dragY } : undefined}
            onTouchStart={(e) => {
              last = { x: e.pageX, y: e.pageY };
              sheetRef?.measure().then((m) => {
                if (!m) return;
                origin = m.pagePosition;
                look();
              });
              clearTimeout(holding);
              holding = setTimeout(raise, HOLD);
            }}
            onPanStart={platform.desktop ? raise : undefined}
            onTouchMove={(e) => {
              const moved = Math.abs(e.pageX - last.x) + Math.abs(e.pageY - last.y);
              if (!looked && !platform.desktop && moved > 6) clearTimeout(holding);
              last = { x: e.pageX, y: e.pageY };
              if (looked) look();
            }}
            onTouchEnd={lower}
            onTouchCancel={lower}
            onPanEnd={platform.desktop ? lower : undefined}
            style={{
              width: width(),
              height: sheet().height,
              borderRadius: 3,
              outlineWidth: over() ? 3 : 0,
              outlineColor: "#2b6fd6",
              outlineOffset: 6,
            }}
          >
            <Strips sheet={sheet()} zoom={1} />
            <Each of={frames()}>
              {(f, i) => <Cell frame={f()} index={i()} sheet={sheet()} roll={roll} loupe={loupe} looked={() => looked} />}
            </Each>
            <If when={!frames().length}>
              <View
                style={{
                  position: "absolute",
                  left: 0,
                  right: 0,
                  top: sheet().top(middle()),
                  height: sheet().strip,
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 12,
                }}
              >
                <Text style={{ fontSize: 15, lineHeight: 20, fontWeight: "500", color: "#ffffff" }}>Drop pictures here</Text>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <Action onPress={browse}>Choose files</Action>
                  <Action
                    onPress={() => {
                      start();
                      handTo(() => clearRef);
                    }}
                  >
                    Use a sample roll
                  </Action>
                </View>
              </View>
            </If>
            <Loupe loupe={loupe} sheet={sheet()} frames={frames()} />
          </View>

          <View style={{ minHeight: TOUCH, flexDirection: "row", alignItems: "center", gap: 12 }}>
            <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 10 }}>
              <Text style={{ flexShrink: 1, fontSize: 14, lineHeight: 20, color: said()?.bad ? RED : said() ? INK : MUTED }}>
                {said()?.text ?? (frames().length ? "Press the ones to keep. Hold to look closer." : "")}
              </Text>
              <If when={said()?.undo}>
                <Button
                  ref={(r) => (undoRef = r)}
                  onPress={() => {
                    const empty = !frames().length;
                    roll.undo();
                    handTo(() => (empty ? clearRef : addRef));
                  }}
                  hitSlop={10}
                  focusVisibleStyle={FOCUS}
                  activeStyle={{ opacity: 0.6 }}
                  style={{ borderRadius: 3 }}
                >
                  <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: "600", color: INK, textDecorationLine: "underline" }}>Undo</Text>
                </Button>
              </If>
            </View>
            <If when={frames().length}>
              <Action
                ref={(r) => (addRef = r)}
                onPress={() => {
                  roll.keep();
                  handTo(() => undoRef);
                }}
                solid
                disabled={!chosen().length}
              >
                {chosen().length ? `Add ${chosen().length} to album` : "Add to album"}
              </Action>
            </If>
          </View>
        </View>
      </View>
    </Scroll>
  );
}

mount(App);
