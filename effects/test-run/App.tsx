// A run of tests, watched: every test is a segment that fills when it is done, and the line is how many are done each
// second. Three fail, an agent mends them beside the line, only those run again, and all is green.
//
// What to take: `RUN`, one shader that draws the whole panel for one moment, the native value `at`. A single timing plays
// it from the first moment to the last; stopped or set anywhere it shows that moment. Its words and digits are cut from
// a sheet of letters that a canvas draws once (`createSheet`), so they can blur into each other one by one.
// `Details` lies over it and tells of the test, or the moment, under a pointer, a finger or the arrow keys.
//
// Inspired by Tests visualised by shawn: https://x.com/zzzzshawn/status/2119398278337073555
import { announce, Canvas, cleanup, colorScheme, createAnimatedValue, mount, OffscreenCanvas, reduceMotion, ShaderEffect, signal, Text, View, windowSize } from "nsh";
import type { JSX, KeyEvent, ViewStyle } from "nsh";
import { Button } from "nsh/base";

// ---------------------------------------------------------------------------------
// The run, in seconds from its start. Its own clock is faster: `PACE` of its seconds go by in one

const PACE = 2.223;
/** Before it: the tests are collected. */
const LEAD = 1.2;
/** The first run ends and the mending begins; the file is found; the three run again; all have passed; nothing moves. */
const FIX = 5.58;
const FOUND = 6.9;
const AGAIN = 8.55;
const PASSED = 10.16;
const END = 10.9;

/** The files: when each begins and when each of its tests is done, in thirtieths of a second. */
const FILES = [
  { name: "cart.test.tsx", from: 66, done: [67, 67.5, 68, 72, 73, 74, 75, 78, 81, 85, 87, 90, 91, 91.5, 92, 92.5, 93, 94, 99, 100, 107] },
  { name: "product.test.tsx", from: 12, done: [15, 16, 17.5, 18, 20, 22, 24, 25, 30, 32, 34, 36, 37, 40, 47, 55, 57, 58, 59, 60, 64, 67, 69, 70, 73, 73.5, 76, 79, 79.4, 79.7, 80, 81.5, 82, 82.4] },
  { name: "prices.test.ts", from: 17, done: [18, 21, 24, 27, 30, 30.5, 31, 32, 34, 34.5, 36, 36.6, 37, 38, 39, 44, 45, 45.5, 46, 47, 47.5, 51, 52, 52.5] },
  { name: "shipping.test.ts", from: 11, done: [15, 16, 16.5, 20, 25, 27, 27.5, 31, 31.5, 35.5, 36, 36.3, 36.7, 37, 37.3, 37.6, 40, 43, 45, 47, 52, 52.4, 53, 55, 57, 58, 58.5, 61] },
  { name: "receipt.test.tsx", from: 97, done: [102, 105, 105.5, 107, 108, 108.5, 111, 111.5, 114, 114.3, 114.6, 117, 120, 121, 122, 123, 123.5, 125] },
  { name: "search.test.tsx", from: 79, done: [88, 92, 93, 93.5, 102, 103, 106, 107, 117, 120, 126, 129, 141, 144, 146, 147, 158, 158.5, 161, 164] },
];
/** What the tests are called: each thing that is tried, in each of the cases, in the files' order. */
const TRIED = [
  [["adds an item", "removes an item", "changes a quantity", "applies a coupon", "shows the subtotal", "counts the items", "saves for later"], ["as a guest", "when signed in", "after a reload"]],
  [["shows the price", "shows the photos", "picks a size", "picks a color", "adds to the cart", "lists the reviews", "warns of low stock"], ["on a phone", "on a wide screen", "in the dark theme", "right to left", "on a slow network"]],
  [["formats", "rounds", "adds up", "converts", "compares", "discounts"], ["whole euros", "cents", "yen", "large amounts"]],
  [["finds the rates", "picks the cheapest", "estimates the day", "counts the parcels", "checks the address", "splits a large order", "makes a label"], ["for a home address", "for another country", "for an island", "for a pickup point"]],
  [["lists the items", "shows the tax", "shows the discount", "adds up the total", "prints a copy", "emails a copy"], ["for one item", "for a split payment", "after a refund"]],
  [["finds a product", "forgives a typo", "sorts by price", "filters by color", "suggests a word"], ["in English", "in German", "in Japanese", "in Arabic"]],
];
const nameOf = (r: number, k: number) => {
  const [things, cases] = TRIED[r];
  return `${things[Math.floor(k / cases.length)]} ${cases[k % cases.length]}`;
};

/** The tests of the first file that fail, and when each has passed in the end. */
const BROKEN = [1, 7, 12];
const MENDED = [9.58, 9.65, 9.72];

const second = (frame: number) => frame / 30 + 0.013;
const DONE = FILES.map((file) => file.done.map(second));
const FAILS = BROKEN.map((k) => DONE[0][k]);
const FIRST = FILES.map((_, r) => FILES.slice(0, r).reduce((sum, file) => sum + file.done.length, 0));
const ALL = DONE.flat();
const SORTED = [...ALL].sort((a, b) => a - b);

/** How many are done each second at a moment: each test counts for a short while, most just after it is done. */
const rate = (times: number[], at: number, weight = 1) =>
  times.reduce((sum, done) => {
    const since = (at - done) * 30 + 1;
    return since <= 0 ? sum : sum + 2.92 * weight * (since / 2.2) ** 2 * Math.exp(2 - since / 1.1);
  }, 0);
const STEPS = 280;
const CURVE = Array.from({ length: STEPS }, (_, i) => rate(SORTED, (i / (STEPS - 1)) * FIX));
const TAIL = Array.from({ length: 64 }, (_, i) => rate(MENDED, AGAIN + (i / 63) * (PASSED - AGAIN), 2.9));
const PEAK = Math.round(Math.max(...CURVE));
/** The highest so far, which the plot is as high as: where it grows, and to what. */
const HIGHEST = (() => {
  const tops = CURVE.map((_, i) => Math.max(4, ...CURVE.slice(0, i + 1)));
  const turns = tops.map((_, i) => i).filter((i) => i === 0 || i === STEPS - 1 || tops[i] > tops[i - 1] || tops[i + 1] > tops[i]);
  return { inputRange: turns.map((i) => (i / (STEPS - 1)) * FIX), outputRange: turns.map((i) => tops[i]) };
})();

type Four = [number, number, number, number];
/** Numbers as a shader's list takes them: by fours. */
const fours = (list: number[]): Four[] => Array.from({ length: Math.ceil(list.length / 4) }, (_, i) => [0, 1, 2, 3].map((k) => list[i * 4 + k] ?? 0) as Four);

// ---------------------------------------------------------------------------------
// Where everything stands, in points of the drawing; `unit` makes it larger or smaller

/** The button under the panel, and what is between them. */
const BUTTON = 40;
const GAP = 12;
const PLOT = 76;
const ROW = 32;

interface Place {
  unit: number;
  /** The width and height of the panel's inside, and its margins. */
  width: number;
  height: number;
  margin: [number, number];
  /** The head and the plot: how wide, and how far down the plot begins. */
  main: number;
  plot: number;
  /** The command stands on a line of its own. */
  stacked: boolean;
  /** The rows: the first one's middle, left and right, where the segments begin, and from one to the next. */
  rows: { x: number; y: number; right: number; bars: number; pitch: number };
  /** The card in the plot, and what the second run gets beside it. */
  card: number;
  tail: number;
}

function placeIn(stage: { width: number; height: number }): Place {
  const { width: w, height: h } = stage;
  const below = GAP + BUTTON;
  if (h < 430 && w > 640) {
    // Low and wide: the files stand beside the plot.
    const unit = Math.min((h - below - 12) / 234, 1.2);
    const inside = Math.min((w - 24) / unit - 48, 1000);
    const main = Math.round(inside * 0.5 - 20);
    const x = main + 40;
    const pitch = Math.min(8, (inside - x - 122 - 60) / 34);
    return { unit, width: inside, height: 200, margin: [24, 17], main, plot: 104, stacked: true, rows: { x, y: 14, right: inside, bars: x + 122, pitch }, card: 190, tail: 44 };
  }
  if (w >= 580) {
    const unit = Math.min((w - 32) / 660, (h * 0.88) / 468, (h - below - 12) / 468, 1.8);
    return { unit, width: 590, height: 396, margin: [35, 36], main: 590, plot: 84, stacked: false, rows: { x: 0, y: 221.5, right: 590, bars: 169.5, pitch: 8 }, card: 213, tail: 49 };
  }
  const unit = Math.min(1, (h - below - 16) / 460);
  const inside = Math.min((w - 16) / unit - 36, 560);
  return { unit, width: inside, height: 416, margin: [18, 22], main: inside, plot: 104, stacked: true, rows: { x: 0, y: 241.5, right: inside, bars: 122, pitch: Math.min(8, (inside - 122 - 58) / 34) }, card: Math.min(213, Math.max(144, inside * 0.5)), tail: 40 };
}

// ---------------------------------------------------------------------------------
// The sheet of letters

const SANS = "-apple-system, 'SF Pro Text', system-ui, 'Segoe UI', Roboto, sans-serif";
const MONO = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace";
const fonts = { title: `400 16px ${SANS}`, clock: `400 16px ${SANS}`, text: `400 14px ${SANS}`, small: `400 12px ${SANS}`, name: `400 12px ${SANS}`, mono: `400 12px ${MONO}`, code: `400 11px ${MONO}` };
type FontName = keyof typeof fonts;
const sizeOf = (font: FontName) => ({ title: 16, clock: 16, text: 14, small: 12, name: 12, mono: 12, code: 11 })[font];

const pen = new OffscreenCanvas(1, 1).getContext("2d")!;
const wide = (words: string, font: FontName) => ((pen.font = fonts[font]), pen.measureText(words).width);

const TITLES = ["Collecting tests", "Running tests", "Fixing 3 failing tests", "Rerunning 3 tests", "All tests passed"];
const FIGURES = "0123456789.s/";
const LETTERS = 24;

interface Strip {
  words: string;
  font: FontName;
  /** A figure's own width, when the strip is a row of them. */
  cell?: number;
  box: Four;
}

/**
 * Every word and digit that changes, laid out once where the plot, its last line and the segments are: the shader draws those itself
 * and never shows what the canvas has there. What stays where it is, the canvas draws in its own place.
 */
function createSheet(place: Place) {
  const strips: Record<string, Strip> = {};
  const add = (id: string, words: string, font: FontName) => (strips[id] = { words, font, box: [0, 0, Math.ceil(wide(words, font)) + 1, sizeOf(font) * 1.5] });
  const digits = (id: string, font: FontName) => {
    const cell = Math.ceil(wide("0", font) * 2) / 2;
    strips[id] = { words: FIGURES, font, cell, box: [0, 0, cell * FIGURES.length, sizeOf(font) * 1.5] };
  };
  TITLES.forEach((words, i) => add(`title${i}`, words, "title"));
  digits("clock", "clock");
  digits("count", "text");
  digits("little", "small");
  digits("mono", "mono");
  add("passed", "passed  ·", "text");
  add("failed", "failed", "text");
  add("tests", "tests ·", "small");
  add("run", "Run 1 ·", "small");
  add("rerun", "Rerun ·", "small");
  add("peak", "peak", "mono");
  add("broken", "failed", "mono");
  add("fixing", "Fixing cart.test.tsx", "name");
  add("fixed", "Fixed cart.test.tsx", "name");
  add("reading", place.card > 200 ? "reading the failures…" : "reading…", "code");
  add("file", place.card > 200 ? "components/cart.tsx" : "cart.tsx", "code");
  add("more", "+6", "code");
  add("less", "−2", "code");

  // Shelves, the widest strips first.
  const { rows } = place;
  const areas = [
    { x: 3, y: place.plot + 2, right: place.main - 3, bottom: place.plot + PLOT - 2 },
    { x: rows.bars, y: rows.y - 14, right: rows.right, bottom: rows.y + ROW * 5 + 14 },
    { x: 0, y: place.plot + PLOT, right: place.main, bottom: place.plot + PLOT + 27 },
  ];
  const shelves: { at: number; right: number; y: number; high: number }[] = [];
  const whole = (v: number) => Math.ceil(v * place.unit) / place.unit;
  for (const strip of Object.values(strips).sort((a, b) => b.box[3] - a.box[3] || b.box[2] - a.box[2])) {
    const [, , w, h] = strip.box;
    let shelf = shelves.find((s) => s.high >= h && s.at + w <= s.right);
    if (!shelf) {
      const area = areas.find((a) => a.x + w <= a.right && a.y + h <= a.bottom);
      if (!area) {
        console.error(`No room for "${strip.words}"`);
        continue;
      }
      shelf = { at: whole(area.x), right: area.right, y: whole(area.y), high: h };
      area.y = shelf.y + h + 1;
      shelves.push(shelf);
    }
    strip.box[0] = shelf.at;
    strip.box[1] = shelf.y;
    shelf.at = whole(shelf.at + w + 4);
  }

  const command = "./test";
  const [agent, request] = ["Checkout agent", "PR #482"];
  const base = (font: FontName) => sizeOf(font) * 1.1;
  const said = { x: 49, y: 34.5 };
  // A narrow panel has no room for the agent beside the counts.
  const brief = place.stacked && place.main < 330;
  const typed = brief ? { x: 49, y: 54 } : place.stacked ? { x: 49 + wide(`${request}  ·  `, "text"), y: 54 } : { x: said.x + wide(`${agent} · ${request}  ·  `, "text"), y: 34.5 };
  /** Where the letters of a line that changes begin. */
  const edges = (words: string, font: FontName) => Array.from({ length: LETTERS }, (_, i) => wide(words.slice(0, i), font));

  return {
    uniforms: {
      ...Object.fromEntries(Object.entries(strips).map(([id, strip]) => [id, strip.box])),
      cells: ["clock", "count", "little", "mono"].map((id) => strips[id].cell!) as Four,
      edges: fours([...TITLES.flatMap((words) => edges(words, "title")), ...edges("Fixing cart.test.tsx", "name"), ...edges("Fixed cart.test.tsx", "name"), ...edges(strips.reading.words, "code"), ...edges(strips.file.words, "code")]),
      letters: fours([...TITLES.map((words) => words.length), 20, 19, strips.reading.words.length, strips.file.words.length]),
      typed: [typed.x + wide(`${command} `, "mono"), typed.y] as [number, number],
    },
    draw(cx: any) {
      cx.scale(place.unit, place.unit);
      cx.fillStyle = "#ffffff";
      cx.textBaseline = "alphabetic";
      const write = (words: string, font: FontName, x: number, y: number) => ((cx.font = fonts[font]), cx.fillText(words, x, y));
      for (const { words, font, cell, box } of Object.values(strips)) {
        if (cell) [...words].forEach((figure, i) => write(figure, font, box[0] + cell * (i + 0.5) - wide(figure, font) / 2, box[1] + base(font)));
        else write(words, font, box[0], box[1] + base(font));
      }
      write(brief ? request : place.stacked ? agent : `${agent} · ${request}  ·`, "text", said.x, said.y);
      if (place.stacked && !brief) write(`${request}  ·`, "text", said.x, typed.y);
      write(`${command} cart.test.tsx`, "mono", typed.x, typed.y);
      write("Tests finished per second", "small", 0, place.plot - 12);
      FILES.forEach((file, r) => write(file.name, "mono", rows.x, rows.y + ROW * r + 1.5));
    },
  };
}

// ---------------------------------------------------------------------------------
// The panel, for one moment

const RUN = /* wgsl */ `
struct Uniforms {
  /** The moment, in seconds from the start of the run. */
  at: f32,
  /** 1 for less motion: things change without a way between. */
  calm: f32,
  /** The most tests a second so far. */
  top: f32,
  unit: f32,
  main: f32, plot: f32, card: f32, tail: f32, stacked: f32,
  /** The rows: left, the first one's middle, right; the segments' left and pitch. */
  row: vec3f, bar: vec2f,
  typed: vec2f,
  cells: vec4f,
  title0: vec4f, title1: vec4f, title2: vec4f, title3: vec4f, title4: vec4f,
  clock: vec4f, count: vec4f, little: vec4f, mono: vec4f,
  passed: vec4f, failed: vec4f, tests: vec4f, run: vec4f, rerun: vec4f, peak: vec4f, broken: vec4f,
  fixing: vec4f, fixed: vec4f, reading: vec4f, file: vec4f, more: vec4f, less: vec4f,
  letters: array<vec4f, 3>,
  edges: array<vec4f, 54>,
  /** When each test is done, file by file, and in order. */
  done: array<vec4f, 37>,
  sorted: array<vec4f, 37>,
  curve: array<vec4f, ${STEPS / 4}>,
  again: array<vec4f, 16>,
}

const FIX = ${FIX};
const FOUND = ${FOUND};
const AGAIN = ${AGAIN};
const PASSED = ${PASSED};
const PACE = ${PACE};
const TAU = 6.2831853;
const FAILS = vec3f(${FAILS.map((v) => v.toFixed(4)).join(", ")});
const MENDED = vec3f(${MENDED.join(", ")});
const COUNTS = array<i32, 6>(${FILES.map((f) => f.done.length).join(", ")});
const FIRST = array<i32, 6>(${FIRST.join(", ")});
const FROM = array<f32, 6>(${FILES.map((f) => second(f.from).toFixed(4)).join(", ")});

const GROUND = vec3f(${(31 / 255).toFixed(4)});
const GREEN = vec3f(0.161, 0.894, 0.388);
const DEEP = vec3f(0.161, 0.333, 0.204);
const RED = vec3f(1.0, 0.263, 0.224);

fn gray(v: f32) -> vec3f { return vec3f(v / 255.0); }
fn unlerp(a: f32, b: f32, v: f32) -> f32 { return clamp((v - a) / (b - a), 0.0, 1.0); }
/** How far a change that begins then has come. */
fn since(when: f32, long: f32) -> f32 { return unlerp(when, when + select(long, 0.001, uniforms.calm > 0.5), uniforms.at); }
fn out(v: f32) -> f32 { let r = 1.0 - v; return 1.0 - r * r * r * r; }
fn soft(v: f32) -> f32 { return v * v * (3.0 - 2.0 * v); }
/** A slow pulse, brightest at zero. */
fn pulse(v: f32) -> f32 { return select(0.5 + 0.5 * cos(v * TAU / 2.0), 1.0, uniforms.calm > 0.5); }
fn pixel() -> f32 { return 1.0 / (uniforms.unit * nsh.scale); }
fn cover(d: f32, blur: f32) -> f32 { let e = max(pixel() * 0.5, blur); return 1.0 - smoothstep(-e, e, d); }
fn box(p: vec2f, half: vec2f, r: f32) -> f32 { let q = abs(p) - half + r; return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - r; }
fn stick(p: vec2f, a: vec2f, b: vec2f) -> f32 { let d = b - a; return distance(p, a + d * clamp(dot(p - a, d) / max(dot(d, d), 1e-6), 0.0, 1.0)); }

// ---- letters

fn sheet(p: vec2f) -> f32 { return sample_content(p * uniforms.unit / nsh.size).a; }
fn sharp(p: vec2f) -> vec2f { let k = uniforms.unit * nsh.scale; return round(p * k) / k; }

/** The part of a strip between two of its points, seen at q from its corner, out of focus by blur points. */
fn cut(strip: vec4f, a: f32, b: f32, q: vec2f, blur: f32) -> f32 {
  if (q.x < a - blur * 2.0 || q.x > b + blur * 2.0 || q.y < -blur * 2.0 || q.y > strip.w + blur * 2.0) { return 0.0; }
  if (blur < 0.08) {
    if (q.x < a || q.x >= b || q.y < 0.0 || q.y > strip.w) { return 0.0; }
    return sheet(strip.xy + q);
  }
  var ink = 0.0;
  for (var i = 0; i < 12; i++) {
    let r = sqrt((f32(i) + 0.5) / 12.0) * blur * 1.7;
    let o = q + vec2f(cos(f32(i) * 2.4), sin(f32(i) * 2.4)) * r;
    if (o.x >= a && o.x < b && o.y >= 0.0 && o.y <= strip.w) { ink += sheet(strip.xy + o); }
  }
  return ink / 12.0;
}

/** Words on a line that begin at x. */
fn words(p: vec2f, x: f32, base: f32, strip: vec4f) -> f32 {
  return cut(strip, 0.0, strip.z, p - sharp(vec2f(x, base - strip.w * 0.7333)), 0.0);
}
/** The same, coming into focus. */
fn come(p: vec2f, x: f32, base: f32, strip: vec4f, v: f32) -> f32 {
  if (v <= 0.0) { return 0.0; }
  return cut(strip, 0.0, strip.z, p - sharp(vec2f(x, base - strip.w * 0.7333)) - vec2f(0.0, 4.0 * (1.0 - v)), 2.0 * (1.0 - v)) * v;
}

/** One figure that gives way to another: up and out of focus for a larger one, down for a smaller. */
fn figure(q: vec2f, strip: vec4f, cell: f32, old: i32, new_: i32, v: f32, way: f32) -> f32 {
  if (q.x < -3.0 || q.x > cell + 3.0) { return 0.0; }
  var ink = 0.0;
  if (old == new_ || v >= 1.0) {
    if (new_ >= 0) { let a = f32(new_) * cell; ink = cut(strip, a, a + cell, q + vec2f(a, 0.0), 0.0); }
    return ink;
  }
  let far = strip.w * 0.3 * way;
  if (old >= 0) { let a = f32(old) * cell; ink += cut(strip, a, a + cell, q + vec2f(a, far * v), 1.6 * v) * (1.0 - v); }
  if (new_ >= 0) { let a = f32(new_) * cell; ink += cut(strip, a, a + cell, q + vec2f(a, -far * (1.0 - v)), 1.6 * (1.0 - v)) * v; }
  return ink;
}

fn digitsOf(n: i32) -> i32 { return select(select(1, 2, n > 9), 3, n > 99); }

/** A whole number that ends at \`right\`. */
fn number(p: vec2f, right: f32, base: f32, strip: vec4f, cell: f32, n: i32, was: i32, v: f32) -> f32 {
  let from_ = sharp(vec2f(right, base - strip.w * 0.7333));
  let q = p - from_;
  if (q.x > 3.0 || q.x < -cell * 3.0 - 3.0 || q.y < -6.0 || q.y > strip.w + 6.0) { return 0.0; }
  var ink = 0.0;
  var ten = 1;
  for (var j = 0; j < 3; j++) {
    let new_ = select(-1, (n / ten) % 10, n >= ten || j == 0);
    let old = select(-1, (was / ten) % 10, was >= ten || j == 0);
    ink += figure(q + vec2f(cell * f32(j + 1), 0.0), strip, cell, old, new_, v, select(-1.0, 1.0, n >= was));
    ten *= 10;
  }
  return min(ink, 1.0);
}

fn mark(p: vec2f, x: f32, base: f32, strip: vec4f, cell: f32, which: i32) -> f32 {
  let q = p - sharp(vec2f(x, base - strip.w * 0.7333));
  let a = f32(which) * cell;
  return cut(strip, a, a + cell, q + vec2f(a, 0.0), 0.0);
}

/** Seconds with their tenths, ending at \`right\`; \`speed\` is how fast they go, 0 when they stand. */
fn seconds(p: vec2f, right: f32, base: f32, strip: vec4f, cell: f32, time: f32, speed: f32, narrow: f32) -> f32 {
  if (p.x > right + 2.0 || p.x < right - cell * 6.0 || abs(p.y - base + 5.0) > 18.0) { return 0.0; }
  let n = i32(floor(time * 10.0 + 0.001));
  let v = select(clamp(fract(time * 10.0 + 0.001) / (speed * 10.0) / 0.036, 0.0, 1.0), 1.0, speed <= 0.0 || n == 0 || uniforms.calm > 0.5);
  let was = max(n - 1, 0);
  let point = cell * narrow;
  var ink = mark(p, right - cell, base, strip, cell, 11);
  ink += number(p, right - cell, base, strip, cell, n % 10, was % 10, v) * step(right - cell * 2.0 - 2.0, p.x);
  ink += mark(p, right - cell * 2.0 - (cell + point) * 0.5, base, strip, cell, 10);
  if (p.x < right - cell * 2.0 - point + 1.0) { ink += number(p, right - cell * 2.0 - point, base, strip, cell, n / 10, was / 10, v); }
  return min(ink, 1.0);
}

fn edge(line: i32, k: i32) -> f32 { let i = line * ${LETTERS} + k; return uniforms.edges[i / 4][i % 4]; }
fn lettersOf(line: i32) -> i32 { return i32(uniforms.letters[line / 4][line % 4]); }

/** A line that becomes another. The letters both begin or end with stay, or slide to their new place; the others go one by one. */
fn morph(q: vec2f, a: i32, from_: vec4f, b: i32, to_: vec4f, keepFirst: i32, keepLast: i32, when: f32, way: f32, step_: f32) -> f32 {
  let s = uniforms.at - when;
  if (s <= 0.0) { return cut(from_, 0.0, from_.z, q, 0.0); }
  if (s >= 0.7 || uniforms.calm > 0.5) { return cut(to_, 0.0, to_.z, q, 0.0); }
  let na = lettersOf(a); let nb = lettersOf(b);
  var ink = 0.0;
  if (keepFirst > 0) { ink += cut(to_, 0.0, edge(b, keepFirst), q, 0.0); }
  if (keepLast > 0) {
    let ea = edge(a, na - keepLast); let eb = edge(b, nb - keepLast);
    let x = mix(ea, eb, out(clamp(s / 0.26, 0.0, 1.0)));
    ink += cut(to_, eb, to_.z, q + vec2f(eb - x, 0.0), 0.0);
  }
  let far = 7.0 * way;
  for (var i = keepFirst; i < max(na, nb) - keepLast; i++) {
    let turn = f32(i - keepFirst) * step_;
    if (i < na - keepLast) {
      let v = clamp((s - 0.03 - turn) / 0.1, 0.0, 1.0);
      if (v < 1.0) { ink += cut(from_, edge(a, i), select(edge(a, i + 1), from_.z, i == na - 1), q + vec2f(0.0, far * v), 2.2 * v) * (1.0 - v); }
    }
    if (i < nb - keepLast) {
      let v = clamp((s - 0.03 - turn) / 0.1, 0.0, 1.0);
      if (v > 0.0) { ink += cut(to_, edge(b, i), select(edge(b, i + 1), to_.z, i == nb - 1), q - vec2f(0.0, far * (1.0 - v)), 2.2 * (1.0 - v)) * v; }
    }
  }
  return min(ink, 1.0);
}

// ---- what has happened

fn doneAt(i: i32) -> f32 { return uniforms.done[i / 4][i % 4]; }
fn sortedAt(i: i32) -> f32 { return uniforms.sorted[i / 4][i % 4]; }
/** How many tests are done. */
fn finished() -> i32 {
  var low = 0; var high = 145;
  for (var i = 0; i < 8; i++) {
    if (low >= high) { break; }
    let mid = (low + high) / 2;
    if (sortedAt(mid) <= uniforms.at) { low = mid + 1; } else { high = mid; }
  }
  return low;
}
fn past(times: vec3f) -> i32 { let v = step(times, vec3f(uniforms.at)); return i32(v.x + v.y + v.z + 0.5); }
/** Seconds since the last of them that has come. */
fn last(times: vec3f) -> f32 {
  let d = uniforms.at - times;
  return min(select(99.0, d.x, d.x >= 0.0), min(select(99.0, d.y, d.y >= 0.0), select(99.0, d.z, d.z >= 0.0)));
}
/** Tests a second, and in the second run. */
fn rate(when: f32) -> f32 {
  let x = clamp(when / FIX, 0.0, 1.0) * ${(STEPS - 1).toFixed(1)};
  let i = min(i32(x), ${STEPS - 2});
  return mix(uniforms.curve[i / 4][i % 4], uniforms.curve[(i + 1) / 4][(i + 1) % 4], x - f32(i));
}
fn rateAgain(when: f32) -> f32 {
  let x = clamp((when - AGAIN) / (PASSED - AGAIN), 0.0, 1.0) * 63.0;
  let i = min(i32(x), 62);
  return mix(uniforms.again[i / 4][i % 4], uniforms.again[(i + 1) / 4][(i + 1) % 4], x - f32(i));
}
fn clockNow() -> f32 {
  return clamp(uniforms.at, 0.0, FIX) * PACE + clamp(uniforms.at - AGAIN, 0.0, PASSED - AGAIN) * 0.57;
}
fn speed() -> f32 {
  let t = uniforms.at;
  return select(select(0.0, 0.57, t > AGAIN && t < PASSED), PACE, t > 0.0 && t < FIX);
}

// ---- the icon

fn dots(p: vec2f, blur: f32) -> vec4f {
  let glow = pulse(uniforms.at - 0.7);
  let d = min(length(p), min(length(p - vec2f(3.7, 0.0)), length(p + vec2f(3.7, 0.0)))) - 1.35;
  let c = mix(gray(mix(57.0, 72.0, glow)), gray(mix(98.0, 148.0, glow)), cover(d, blur));
  return vec4f(c, cover(length(p) - 8.2, blur));
}
fn pencil(p: vec2f, blur: f32, size: f32, body: f32, tip: f32) -> vec4f {
  // Along the pencil: from its tip, low at the left, to its end.
  let q = vec2f(p.x - p.y, p.x + p.y) * 0.70711 / size;
  let shaft = cover(box(q, vec2f(9.6, 2.9), 1.0) * size, blur);
  let end_ = abs(box(q - vec2f(4.0, 0.0), vec2f(6.0, 2.9), 2.6)) - 0.75;
  let nib = min(stick(q, vec2f(-10.4, 0.0), vec2f(-8.2, 2.2)), stick(q, vec2f(-10.4, 0.0), vec2f(-8.2, -2.2))) - 0.75;
  let bright = max(cover(end_ * size, blur) * step(8.0, q.x), cover(nib * size, blur));
  return vec4f(mix(gray(body), gray(tip), bright), max(shaft, bright));
}
fn check(p: vec2f, blur: f32) -> vec4f {
  let d = min(stick(p, vec2f(-3.2, 0.4), vec2f(-1.1, 2.6)), stick(p, vec2f(-1.1, 2.6), vec2f(3.5, -2.2))) - 0.85;
  return vec4f(mix(vec3f(0.212, 0.369, 0.247), GREEN, cover(d, blur)), cover(length(p) - 8.2, blur));
}
fn icon(p: vec2f) -> vec3f {
  var c = mix(GROUND, gray(47.0), cover(box(p, vec2f(18.0), 6.5), 0.0));
  if (max(abs(p.x), abs(p.y)) > 14.0) { return c; }
  let fix = since(FIX, 0.17); let again = since(AGAIN, 0.17); let ok = since(PASSED, 0.17);
  // Each goes out of focus while the next comes into it.
  let running = (1.0 - fix) + again * (1.0 - ok);
  if (running > 0.0) { let i = dots(p, 2.5 * (1.0 - running)); c = mix(c, i.rgb, i.a * running); }
  let mending = fix * (1.0 - again);
  if (mending > 0.0) { let i = pencil(p, 2.5 * (1.0 - mending), 1.0, 74.0, 153.0); c = mix(c, i.rgb, i.a * mending); }
  if (ok > 0.0) { let i = check(p, 2.5 * (1.0 - ok)); c = mix(c, i.rgb, i.a * ok); }
  return c;
}

// ---- the plot

struct Axis {
  /** Where the first run ends and the mending ends. */
  run: f32, card: f32,
  /** Where the line has come to. */
  head: f32,
}
fn axis() -> Axis {
  let u = uniforms;
  let fix = out(since(FIX + 0.03, 0.4)); let again = out(since(AGAIN + 0.05, 0.4));
  let run = u.main - u.card * fix - u.tail * again;
  let card = min(run + u.card, u.main);
  var head = clamp(u.at / FIX, 0.0, 1.0) * run;
  if (u.at > FIX) { head = u.main; }
  if (u.at > AGAIN) { head = mix(card, u.main, unlerp(AGAIN, PASSED, u.at)); }
  return Axis(run, card, head);
}
/** How high the line is, in points. */
fn high(x: f32, a: Axis) -> f32 {
  if (x <= a.run) { return rate(x / a.run * FIX) * 47.0 / uniforms.top; }
  if (x <= a.card || a.card >= uniforms.main - 0.5) { return 0.0; }
  return rateAgain(mix(AGAIN, PASSED, (x - a.card) / (uniforms.main - a.card))) * 47.0 / uniforms.top;
}
/** An order in which the squares of four by four fill up. */
fn order(at: vec2i) -> f32 {
  let o = array<f32, 16>(0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
  return (o[(at.y & 3) * 4 + (at.x & 3)] + 0.5) / 16.0;
}
fn grain(q: vec2f, level: f32) -> f32 {
  let n = floor(q * 0.5);
  let f = q * 0.5 - n;
  return select(0.0, 1.0, order(vec2i(n)) < level && f.x < 0.5 && f.y < 0.5);
}
/** An upright with a head: a test that failed, or passed in the end. */
fn upright(c: vec3f, q: vec2f, x: f32, tint: vec3f, v: f32) -> vec3f {
  let at = sharp(vec2f(x, 0.0)).x;
  let d = abs(q.x - at);
  if (v <= 0.0 || d > 12.0) { return c; }
  var r = c;
  let low = 10.0 + (${PLOT}.0 - 10.0) * out(v);
  let inside = step(9.8, q.y) * step(q.y, low);
  r += tint * 0.05 * exp(-d * d / 7.0) * inside * v;
  let head = max(d, abs(q.y - 7.5));
  r += tint * 0.17 * exp(-dot(vec2f(d, q.y - 7.5), vec2f(d, q.y - 7.5)) / 12.0) * v;
  r = mix(r, tint, 0.52 * cover(d - 0.5, 0.0) * inside);
  return mix(r, tint, cover(head - 1.5, 0.0) * v);
}

fn plot(p: vec2f) -> vec3f {
  let u = uniforms;
  let q = p - vec2f(0.0, u.plot);
  let high_ = ${PLOT}.0;
  let shape = cover(box(q - vec2f(u.main, high_) * 0.5, vec2f(u.main, high_) * 0.5, 8.0), 0.0);
  let a = axis();
  var c = gray(40.0);
  let base = high_ - 0.75;
  let line = base - high(q.x, a);
  let drawn = q.x <= a.head;
  c = mix(c, gray(65.0), step(high_ - 1.0, q.y));

  // The mending, a stretch of the same time.
  let mending = u.at > FIX && q.x > a.run && q.x < a.card;
  if (mending) {
    let beat = select(0.0, 1.0 - pulse(u.at - FOUND), u.at < AGAIN);
    c = gray(49.0 + 7.0 * beat);
    c = mix(c, gray(76.0), grain(q - vec2f(a.run + 2.0, 0.0), 0.02 + 0.6 * smoothstep(0.05, 0.95, q.y / high_)));
  } else if (drawn && q.y > line) {
    let depth = (q.y - line) / max(base - line, 1.0);
    c = mix(c, gray(121.0), grain(q, mix(0.52, 0.1, depth)) * step(line + 2.0, q.y) * step(q.y, base - 2.0));
  }
  if (u.at > FIX) {
    let sides = min(abs(q.x - a.run - 0.5), select(99.0, abs(q.x - a.card + 0.5), a.card < u.main - 1.0));
    c = mix(c, gray(96.0), cover(sides - 0.5, 0.0) * step(fract(q.y / 3.5), 0.5));
  }

  // The line, over the points near this one.
  if (q.x < a.head + 14.0) {
    var d = 99.0;
    let x0 = min(q.x - 3.0, a.head);
    var before = vec2f(x0, base - high(x0, a));
    for (var i = 1; i <= 8; i++) {
      let x = min(q.x - 3.0 + f32(i) * 0.75, a.head);
      let here = vec2f(x, base - high(x, a));
      d = min(d, stick(q, before, here));
      before = here;
    }
    let glow = min(d, abs(q.y - base + high(min(q.x, a.head), a)));
    if (drawn) { c += vec3f(0.15) * exp(-glow * glow / 14.0); }
    let dot_ = distance(q, vec2f(a.head, base - high(a.head, a)));
    let live = (1.0 - since(FIX - 0.02, 0.04)) + since(AGAIN, 0.05) * (1.0 - since(PASSED - 0.03, 0.05));
    let on = live * step(0.0, u.at);
    c += vec3f(0.24) * exp(-dot_ * dot_ / 48.0) * on;
    if (u.at > 0.0) { c = mix(c, vec3f(1.0), cover(d - 0.85, 0.0)); }
    c = mix(c, vec3f(1.0), cover(dot_ - 2.6, 0.0) * on);
  }
  for (var i = 0; i < 3; i++) {
    c = upright(c, q, FAILS[i] / FIX * a.run, RED, unlerp(FAILS[i], FAILS[i] + 0.12, u.at));
    if (u.at > MENDED[i]) { c = upright(c, q, mix(a.card, u.main, unlerp(AGAIN, PASSED, MENDED[i])), vec3f(0.22, 1.0, 0.5), unlerp(MENDED[i], MENDED[i] + 0.1, u.at)); }
  }

  // What is being mended.
  if (mending) {
    let shown = since(FIX + 0.16, 0.2);
    let left = a.run + 27.0;
    let i = pencil(q - vec2f(a.run + 15.5, 16.5), 1.5 * (1.0 - shown), 0.58, 104.0, 190.0);
    c = mix(c, i.rgb, i.a * shown);
    let corner = vec2f(left, 20.0 - 13.2);
    if (u.at < PASSED) { c = mix(c, gray(232.0), come(q, left, 20.0, u.fixing, shown)); }
    else { c = mix(c, gray(232.0), morph(q - sharp(corner), 5, u.fixing, 6, u.fixed, 3, 14, PASSED, 1.0, 0.01)); }
    let low = vec2f(left, 38.0 - 12.1);
    if (u.at < FOUND) { c = mix(c, gray(112.0), come(q, left, 38.0, u.reading, since(FIX + 0.2, 0.2))); }
    else { c = mix(c, gray(mix(112.0, 150.0, since(FOUND, 0.2))), morph(q - sharp(low), 7, u.reading, 8, u.file, 0, 0, FOUND, 1.0, 0.006)); }
    let x = left + u.file.z + 6.0;
    let found = since(FOUND + 0.03, 0.14);
    c = mix(c, vec3f(0.22, 0.86, 0.42), come(q, x, 38.0, u.more, found));
    c = mix(c, vec3f(0.94, 0.3, 0.26), come(q, x + u.more.z + 6.0, 38.0, u.less, found));
  }
  return mix(GROUND, c, shape);
}

// ---- the files

/** A segment as it is at this moment. */
fn segment(r: i32, k: i32) -> vec3f {
  let t = uniforms.at;
  let i = FIRST[r] + k;
  let end_ = doneAt(i);
  var begin_ = FROM[r];
  if (k > 0) { begin_ = doneAt(i - 1); }
  let which = select(select(select(-1, 2, k == ${BROKEN[2]}), 1, k == ${BROKEN[1]}), 0, k == ${BROKEN[0]});
  let failed = r == 0 && which >= 0;
  if (t < begin_) {
    // Waiting, under a band of light.
    if (uniforms.calm > 0.5) { return gray(58.0); }
    let d = (fract((f32(k) - 16.0 - t * 20.0) / 28.0 + 0.5) - 0.5) * 28.0;
    return gray(48.0 + 39.0 * (0.5 + 0.5 * cos(d / 14.0 * TAU * 0.5)));
  }
  if (t < end_) { return gray(140.0); }
  let v = soft(unlerp(end_ - 0.02, end_ + 0.2, t));
  if (!failed) {
    var c = mix(gray(52.0), GREEN, v);
    c = mix(c, DEEP, soft(since(FIX - 0.03, 0.3)));
    return mix(c, GREEN, soft(since(PASSED, 0.3)));
  }
  var c = RED;
  if (t > FIX) { c = mix(RED, vec3f(0.569, 0.18, 0.165), 1.0 - pulse(t - FIX - 0.05)); }
  c = mix(c, vec3f(0.365, 0.165, 0.157), since(AGAIN, 0.25));
  let mended = MENDED[which];
  c = mix(c, vec3f(0.38, 0.38, 0.31), since(mended - 0.1, 0.07));
  return mix(c, GREEN, soft(unlerp(mended - 0.02, mended + 0.2, t)));
}

fn files(p: vec2f) -> vec3f {
  let u = uniforms;
  var c = GROUND;
  let r = i32(floor((p.y - u.row.y) / ${ROW}.0 + 0.5));
  if (r < 0 || r > 5) { return c; }
  let y = p.y - u.row.y - f32(r) * ${ROW}.0;
  let first = FROM[r];
  let end_ = doneAt(FIRST[r] + COUNTS[r] - 1);
  let quiet = since(FIX, 0.3) * (1.0 - since(PASSED + 0.04, 0.2));
  let second = since(MENDED.x - 0.14, 0.08) * (1.0 - since(MENDED.z + 0.03, 0.1));
  let going = select(0.0, 1.0, u.at >= first && u.at < end_);

  if (p.x < u.bar.x - 4.0) {
    var ink = mix(150.0, 234.0, going);
    if (r > 0) { ink = mix(ink, 83.0, quiet); }
    else { ink = mix(mix(ink, 88.0, since(AGAIN, 0.2) * (1.0 - since(PASSED, 0.2)) * (1.0 - since(MENDED.x - 0.14, 0.05))), 234.0, second); }
    return mix(c, gray(ink), sheet(p));
  }

  let k = i32(floor((p.x - u.bar.x) / u.bar.y));
  if (k >= 0 && k < COUNTS[r]) {
    let half = u.bar.y * 0.34375;
    let x = p.x - u.bar.x - f32(k) * u.bar.y - half;
    let d = box(vec2f(x, y), vec2f(half, 9.0), min(half, 1.6));
    c = mix(c, segment(r, k), cover(d, 0.0));
    if (r == 0 && (k == ${BROKEN.join(" || k == ")})) {
      // It had failed once.
      let which = select(select(2, 1, k == ${BROKEN[1]}), 0, k == ${BROKEN[0]});
      c = mix(c, vec3f(0.9, 0.28, 0.23), cover(box(vec2f(x, y - 11.6), vec2f(half, 0.6), 0.3), 0.0) * unlerp(MENDED[which], MENDED[which] + 0.15, u.at));
    }
    return c;
  }

  // At the end how long it took, or how many failed.
  if (p.x < u.row.z - 62.0 || u.at < first + 0.03) { return c; }
  let base = u.row.y + f32(r) * ${ROW}.0 + 1.5;
  let cell = u.cells.w;
  var shade_ = mix(148.0, 105.0, since(end_, 0.15));
  shade_ = mix(shade_, 69.0, since(FIX - 0.05, 0.06) * (1.0 - since(PASSED - 0.05, 0.12)));
  let time = (min(u.at, end_) - first) * PACE;
  let speed_ = select(0.0, PACE, u.at < end_);
  let appear = since(first + 0.03, 0.08);
  if (r > 0) { return mix(c, gray(shade_), seconds(p, u.row.z, base, u.mono, cell, time, speed_, 1.0) * appear); }
  let bad = past(FAILS);
  let good = past(MENDED);
  let back = since(MENDED.z + 0.03, 0.12);
  if (bad == 0) { return mix(c, gray(shade_), seconds(p, u.row.z, base, u.mono, cell, time, speed_, 1.0) * appear); }
  let dim = since(AGAIN, 0.12) * (1.0 - since(MENDED.x - 0.17, 0.05));
  var ink = mix(vec3f(0.953, 0.29, 0.25), vec3f(0.47, 0.19, 0.18), dim);
  let v = select(clamp(min(last(FAILS), last(MENDED)) / 0.1, 0.0, 1.0), 1.0, uniforms.calm > 0.5);
  let was = select(bad - 1, 4 - good, good > 0);
  let words_ = words(p, u.row.z - u.broken.z, base, u.broken);
  let n = number(p, u.row.z - u.broken.z - cell + 1.0, base, u.mono, cell, bad - good, was, v);
  c = mix(c, ink, max(words_, n) * clamp(1.0 - back * 2.0, 0.0, 1.0));
  return mix(c, gray(mix(150.0, 105.0, since(PASSED - 0.1, 0.2))), seconds(p, u.row.z, base, u.mono, cell, time, 0.0, 1.0) * clamp(back * 2.0 - 1.0, 0.0, 1.0));
}

// ---- the head

fn titles(p: vec2f) -> f32 {
  let u = uniforms;
  let q = p - sharp(vec2f(49.0, 13.5 - 17.6));
  if (q.x < -4.0 || q.x > 190.0) { return 0.0; }
  var ink = 0.0;
  if (u.at < FIX) {
    ink = morph(q, 0, u.title0, 1, u.title1, 0, 9, 0.0, 1.0, 0.01);
    // It is still looking.
    let gone = since(0.0, 0.06);
    if (gone < 1.0) {
      let n = i32(floor((u.at + ${LEAD}) * 2.6)) % 3 + 1;
      for (var i = 0; i < 3; i++) {
        if (i < n || u.calm > 0.5) { ink = max(ink, cover(distance(q, vec2f(u.title0.z + 4.0 + f32(i) * 5.0, 16.7)) - 0.95, 0.0) * (1.0 - gone)); }
      }
    }
  } else if (u.at < AGAIN) { ink = morph(q, 1, u.title1, 2, u.title2, 0, 9, FIX, 1.0, 0.01); }
  else if (u.at < PASSED) { ink = morph(q, 2, u.title2, 3, u.title3, 0, 6, AGAIN, -1.0, 0.01); }
  else { ink = morph(q, 3, u.title3, 4, u.title4, 0, 0, PASSED, 1.0, 0.01); }
  return ink;
}

fn head(p: vec2f, n: i32) -> vec3f {
  let u = uniforms;
  var c = GROUND;
  if (p.x < 40.0) { return icon(p - 18.0); }
  let right = u.main;
  let bad = past(FAILS); let good = past(MENDED);
  // The clock and the first line.
  if (p.y < 20.0) {
    c = mix(c, gray(234.0), titles(p));
    return mix(c, gray(232.0), seconds(p, right, 13.5, u.clock, u.cells.x, clockNow(), speed(), 0.5));
  }
  // What the canvas has drawn; the file comes with the mending.
  let late = p.x > u.typed.x - 2.0 && (u.stacked < 0.5 || p.y > 42.0);
  if (p.x < right - 146.0 || p.y > 42.0) {
    let v = select(1.0, since(FIX - 0.03, 0.1), late);
    c = mix(c, gray(150.0), sheet(p) * v);
  }
  if (p.y > 42.0) { return c; }
  let cell = u.cells.y;
  let red = mix(gray(150.0), vec3f(0.95, 0.27, 0.23), clamp(since(FAILS.x, 0.1) - since(MENDED.z, 0.16), 0.0, 1.0));
  let x = right - u.failed.z;
  c = mix(c, red, words(p, x, 34.5, u.failed));
  let v = clamp(min(last(FAILS), last(MENDED)) / 0.1, 0.0, 1.0);
  let count = select(v, 1.0, u.calm > 0.5);
  c = mix(c, red, number(p, x - 3.5, 34.5, u.count, cell, bad - good, select(max(bad - 1, 0), 4 - good, good > 0), count));
  let y = x - 3.5 - cell - 6.0 - u.passed.z;
  c = mix(c, gray(150.0), words(p, y, 34.5, u.passed));
  let ok = n - bad + good;
  var ago = 99.0;
  if (n > 0) { ago = min(u.at - sortedAt(n - 1), last(MENDED)); }
  c = mix(c, gray(150.0), number(p, y - 3.5, 34.5, u.count, cell, ok, max(ok - 1, 0), select(clamp(ago / 0.07, 0.0, 1.0), 1.0, u.calm > 0.5)));
  return c;
}

/** Over the plot: how fast it goes, and how fast it went. */
fn above(p: vec2f) -> vec3f {
  let u = uniforms;
  let base = u.plot - 12.0;
  var c = GROUND;
  if (p.x < u.main - 90.0) { return mix(c, gray(105.0), sheet(p)); }
  if (u.at < 0.0) { return c; }
  let cell = u.cells.w;
  let ink = gray(101.0);
  c = mix(c, ink, mark(p, u.main - cell, base, u.mono, cell, 11) + mark(p, u.main - cell * 2.0, base, u.mono, cell, 12));
  // Live, it is read a few times a second.
  let every = 0.075;
  let slot = floor(u.at / every);
  var now = 0.0; var before = 0.0;
  if (u.at < FIX) { now = rate(slot * every); before = rate((slot - 1.0) * every); }
  else { now = rateAgain(slot * every); before = rateAgain((slot - 1.0) * every); }
  let peak = since(FIX, 0.14) * (1.0 - since(AGAIN, 0.14)) + since(PASSED, 0.14);
  let x = u.main - cell * 2.0;
  if (peak < 1.0) { c = mix(c, ink, number(p, x, base, u.mono, cell, i32(now + 0.5), i32(before + 0.5), select(fract(u.at / every) * 1.8, 1.0, u.calm > 0.5)) * (1.0 - peak)); }
  if (peak > 0.0) { c = mix(c, ink, max(number(p, x, base, u.mono, cell, ${PEAK}, ${PEAK}, 1.0), come(p, x - cell * 3.0 - u.peak.z, base, u.peak, peak)) * peak); }
  return c;
}

fn below(p: vec2f, n: i32) -> vec3f {
  let u = uniforms;
  let base = u.plot + ${PLOT}.0 + 19.5;
  var c = GROUND;
  let ink = gray(104.0);
  let cell = u.cells.z;
  // "Run 1" comes before it when there will be a second.
  let named = since(FIX, 0.2);
  var x = (u.run.z + 3.0) * out(named);
  c = mix(c, ink, come(p, 0.0, base, u.run, clamp(named * 1.6 - 0.6, 0.0, 1.0)));
  let wide = f32(digitsOf(n)) * cell;
  var ago = 1.0;
  if (n > 0 && u.calm < 0.5) { ago = clamp((u.at - sortedAt(n - 1)) / 0.07, 0.0, 1.0); }
  c = mix(c, ink, number(p, x + wide, base, u.little, cell, n, max(n - 1, 0), ago));
  x += wide + 3.0;
  c = mix(c, ink, words(p, x, base, u.tests));
  let time = clamp(u.at, 0.0, FIX) * PACE;
  x += u.tests.z + 2.5 + cell * select(3.5, 4.5, time >= 10.0);
  c = mix(c, ink, seconds(p, x, base, u.little, cell, time, select(0.0, PACE, u.at > 0.0 && u.at < FIX), 0.5));
  let again = since(AGAIN, 0.14);
  if (again > 0.0) {
    let spent = clamp(u.at - AGAIN, 0.0, PASSED - AGAIN) * 0.57;
    c = mix(c, ink, seconds(p, u.main, base, u.little, cell, spent, select(0.0, 0.57, u.at < PASSED), 0.5) * again);
    c = mix(c, ink, come(p, u.main - cell * 3.5 - 3.0 - u.rerun.z, base, u.rerun, again));
  }
  return c;
}

fn shade(uv: vec2f) -> vec4f {
  let u = uniforms;
  let p = uv * nsh.size / u.unit;
  // The files stand under the plot or beside it.
  if (p.y > u.row.y - 16.0 && p.x > u.row.x - 1.0) { return vec4f(files(p), 1.0); }
  if (p.x > u.main + 1.0) { return vec4f(GROUND, 1.0); }
  if (p.y < u.plot - 26.0) { return vec4f(head(p, finished()), 1.0); }
  if (p.y < u.plot) { return vec4f(above(p), 1.0); }
  if (p.y < u.plot + ${PLOT}.0) { return vec4f(plot(p), 1.0); }
  return vec4f(below(p, finished()), 1.0);
}
`;

// ---------------------------------------------------------------------------------
// The scene

const STATES: [number, string][] = [
  [-LEAD, "Collecting tests"],
  [0, "Running 145 tests"],
  [FIX, "3 tests failed in cart.test.tsx. The agent is fixing them"],
  [AGAIN, "Running the 3 tests again"],
  [PASSED, "All 145 tests passed"],
];

function createRun() {
  const at = createAnimatedValue(-LEAD);
  const state = signal(STATES[0][1]);
  let began = Infinity;
  let timers: ReturnType<typeof setTimeout>[] = [];
  const stop = () => {
    timers.forEach(clearTimeout);
    timers = [];
  };
  cleanup(stop);
  return {
    at,
    state,
    /** The moment that is shown. */
    now: () => Math.max(-LEAD, Math.min(END, (Date.now() - began) / 1000 - LEAD)),
    /** From the first moment, also in the middle of a run. */
    start(aloud: boolean) {
      stop();
      at.set(-LEAD);
      began = Date.now();
      timers = STATES.map(([when, words], i) =>
        setTimeout(() => {
          state.set(words);
          // The first is what one hears on opening, unless one asked for it.
          if (i > 0 || aloud) announce(words);
        }, (when + LEAD) * 1000),
      );
      void at.timing(END, { duration: (END + LEAD) * 1000, easing: "linear" });
    },
  };
}
type Run = ReturnType<typeof createRun>;

// ---------------------------------------------------------------------------------
// What is under the pointer

/** A test, by its file and its place there, or a point of the plot. */
type Target = { r: number; k: number } | { x: number };

interface Detail {
  title: string;
  note: string;
  tint: string;
  /** What it points at, in points of the drawing: its middle and its top; for the plot also how far down the line is. */
  x: number;
  y: number;
  line?: number;
}

const PLAIN = "#a0a0a0";
const eased = (when: number, at: number) => (reduceMotion() ? Number(at >= when) : 1 - (1 - Math.min(1, Math.max(0, (at - when) / 0.4))) ** 4);

/** What there is to tell of it at a moment; nothing where the line has not come to, and beside the mending. */
function detail(target: Target, at: number, place: Place): Detail | undefined {
  if ("x" in target) {
    const { x } = target;
    // The same axis as the shader's.
    const run = place.main - place.card * eased(FIX + 0.03, at) - place.tail * eased(AGAIN + 0.05, at);
    const again = Math.min(run + place.card, place.main);
    const first = x <= run;
    if (!first && (x < again || at < AGAIN)) return;
    const when = first ? (x / run) * FIX : AGAIN + ((x - again) / (place.main - again)) * (PASSED - AGAIN);
    if (when > at) return;
    const tests = first ? rate(SORTED, when) : rate(MENDED, when, 2.9);
    const top = Math.max(4, ...CURVE.slice(0, Math.ceil((Math.max(0, Math.min(at, FIX)) / FIX) * (STEPS - 1)) + 1));
    const time = first ? when * PACE : (when - AGAIN) * 0.57;
    return { title: `${Math.round(tests)}/s`, note: `${first ? "at" : "rerun, at"} ${time.toFixed(1)}s`, tint: PLAIN, x, y: place.plot, line: PLOT - 0.75 - (tests * 47) / top };
  }
  const { r, k } = target;
  const from = k > 0 ? DONE[r][k - 1] : second(FILES[r].from);
  const done = DONE[r][k];
  const took = (seconds: number) => `${Math.max(0.01, seconds).toFixed(2)}s`;
  const which = r === 0 ? BROKEN.indexOf(k) : -1;
  const [note, tint] =
    at < from ? ["waiting", PLAIN]
    : at < done ? ["running", PLAIN]
    : which < 0 ? [`passed in ${took((done - from) * PACE)}`, "#35d56a"]
    : at < MENDED[which] ? [`failed after ${took((done - from) * PACE)}`, "#ff5a4f"]
    : [`failed first, then passed in ${took((MENDED[which] - (MENDED[which - 1] ?? AGAIN)) * 0.57)}`, "#35d56a"];
  const { rows } = place;
  return { title: nameOf(r, k), note, tint, x: rows.bars + rows.pitch * (k + 0.34375), y: rows.y + ROW * r - 9 };
}

/** What is at a point of the drawing. */
function under(x: number, y: number, { rows, main, plot }: Place): Target | undefined {
  if (y >= plot && y < plot + PLOT && x >= 0 && x <= main) return { x };
  const r = Math.floor((y - rows.y) / ROW + 0.5);
  const k = Math.floor((x - rows.bars) / rows.pitch);
  if (r < 0 || r >= FILES.length || k < -1 || k > FILES[r].done.length) return;
  return { r, k: Math.min(FILES[r].done.length - 1, Math.max(0, k)) };
}

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
/** How many places the arrow keys stop at along the plot. */
const STOPS = 48;

/** The panel's surface for pointers, fingers and keys. It never touches the run. */
function Details(props: { run: Run; place: Place; children?: JSX.Element }) {
  const { run, place } = props;
  const u = place.unit;
  const target = signal<Target | undefined>(undefined);
  const finger = signal(false);
  const at = signal(run.now());
  let ticking: number | undefined;
  let leaving: ReturnType<typeof setTimeout> | undefined;
  const rest = () => (clearInterval(ticking), (ticking = undefined));
  const tick = () => at.set(run.now());
  const show = (next: Target | undefined, touch = false) => {
    clearTimeout(leaving);
    tick();
    finger.set(touch);
    target.set(next);
    // While it is open, what it says keeps up with the run.
    if (!next) rest();
    else ticking ??= setInterval(tick, 100);
  };
  cleanup(() => (rest(), clearTimeout(leaving)));

  /** Where the arrow keys are: a row, the plot over the first, and the place in it. */
  let key: { row: number; column: number } | undefined;
  const targetOf = (row: number, column: number): Target => (row < 0 ? { x: ((column + 0.5) / STOPS) * place.main } : { r: row, k: column });
  const lengthOf = (row: number) => (row < 0 ? STOPS : FILES[row].done.length);
  const press = (e: KeyEvent) => {
    if (e.key === "Escape") return show((key = undefined));
    const step = ARROWS[e.key];
    if (!step && e.key !== "Home" && e.key !== "End") return;
    let { row, column } = key ?? { row: 0, column: 0 };
    if (e.key === "Home") column = 0;
    else if (e.key === "End") column = lengthOf(row) - 1;
    else if (key) {
      const was = row;
      row = Math.max(-1, Math.min(FILES.length - 1, row + step[1]));
      if (was !== row && (was < 0 || row < 0)) column = Math.floor((column / lengthOf(was)) * lengthOf(row));
      column += step[0];
    }
    column = Math.max(0, Math.min(lengthOf(row) - 1, column));
    // Over the mending there is nothing to tell: on to the other side of it, or no further.
    const now = run.now();
    const way = step?.[0] || (e.key === "Home" ? 1 : -1);
    while (row < 0 && column >= 0 && column < STOPS && !detail(targetOf(row, column), now, place)) column += way;
    if (column < 0 || column >= STOPS) return;
    key = { row, column };
    const next = targetOf(row, column);
    show(next);
    const told = detail(next, now, place);
    if (told) announce(row < 0 ? `${told.title.replace("/s", told.title === "1/s" ? " test a second" : " tests a second")}, ${told.note}` : `${told.title}, ${told.note}`);
  };

  const half = place.rows.pitch * 0.34375;
  const Tip = (tip: { of: Detail }) => {
    const { title, note, tint, x, y, line } = tip.of;
    // Of the plot it is one line, which leaves the head free.
    const [a, b] = [wide(title, "name"), wide(note, "code")];
    const flat = line !== undefined;
    const width = Math.ceil((flat ? a + b + 7 : Math.max(a, b)) * u + 22 * u);
    const height = (flat ? 24 : 44) * u;
    const edge = (place.margin[0] - 8) * u;
    const left = Math.max(-edge, Math.min(place.width * u + edge - width, x * u - width / 2));
    // Over what it is about, and clear of a finger.
    const top = Math.max(-place.margin[1] * u + 6, y * u - height - (finger() ? 30 : flat ? 3 : 7));
    return (
      <>
        {!flat ? (
          <View style={{ position: "absolute", left: (x - half - 1.75) * u, top: (y - 1.75) * u, width: (half * 2 + 3.5) * u, height: 21.5 * u, borderRadius: 3 * u, borderWidth: 1.25 * u, borderColor: "#f0f0f0" }} />
        ) : (
          <>
            <View style={{ position: "absolute", left: x * u - 0.5, top: y * u, width: 1, height: PLOT * u, backgroundColor: "rgba(255,255,255,0.4)" }} />
            <View style={{ position: "absolute", left: (x - 3.5) * u, top: (y + line! - 3.5) * u, width: 7 * u, height: 7 * u, borderRadius: 3.5 * u, borderWidth: 1.5 * u, borderColor: "#282828", backgroundColor: "#ffffff" }} />
          </>
        )}
        <View style={{ position: "absolute", left, top, width, height, flexDirection: flat ? "row" : "column", alignItems: flat ? "center" : "flex-start", justifyContent: "center", gap: flat ? 7 * u : 0, paddingHorizontal: 10 * u, borderRadius: 8 * u, borderWidth: 1, borderColor: "#4a4a4a", backgroundColor: "#2f2f2f", boxShadow: "0 6px 18px rgba(0,0,0,0.35)" }}>
          <Text style={{ fontSize: 12 * u, lineHeight: 16 * u, color: "#eaeaea" }}>{title}</Text>
          <Text style={{ fontSize: 11 * u, lineHeight: 15 * u, fontFamily: "monospace", color: tint }}>{note}</Text>
        </View>
      </>
    );
  };
  return (
    <View
      testID="run"
      accessible
      role="image"
      accessibilityLabel={run.state()}
      accessibilityHint="The arrow keys go through the tests, and over them through the rate"
      focusable
      captureKeys={[...Object.keys(ARROWS), "Home", "End"]}
      onKeyDown={press}
      onBlur={() => show((key = undefined))}
      onMouseMove={(e) => e.pointerType !== "touch" && show(under(e.position.x / u, e.position.y / u, place))}
      onMouseLeave={(e) => e.pointerType !== "touch" && show(undefined)}
      onTouchStart={(e) => show(under(e.locationX / u, e.locationY / u, place), true)}
      onTouchMove={(e) => show(under(e.locationX / u, e.locationY / u, place), true)}
      onTouchEnd={() => (leaving = setTimeout(() => finger() && show(undefined), 1600))}
      onTouchCancel={() => show(undefined)}
      focusVisibleStyle={{ outlineWidth: 2, outlineStyle: "solid", outlineColor: "#8f8f8f", outlineOffset: 8 * u }}
      style={{ width: place.width * u, height: place.height * u, borderRadius: 6 * u }}
    >
      {props.children}
      <View accessibilityElementsHidden style={{ pointerEvents: "none", position: "absolute", left: 0, top: 0, right: 0, bottom: 0 }}>
        {() => {
          const of = target();
          const told = of && detail(of, at(), place);
          return told && <Tip of={told} />;
        }}
      </View>
    </View>
  );
}

function App() {
  const run = createRun();
  const place = () => placeIn(windowSize());
  const dark = () => colorScheme() === "dark";
  const top = run.at.interpolate(HIGHEST);
  let started = false;
  const start = () => {
    if (started) return;
    started = true;
    // The panel's shader is compiled for its first frames, which can hold them up for half a second the first time
    // ever: the run waits until they come steadily, but not for long.
    let [last, steady, frames] = [0, 0, 0];
    const look = (time: number) => {
      steady = time - last < 40 ? steady + 1 : 0;
      last = time;
      if (steady >= 3 || ++frames > 90) run.start(false);
      else requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  };
  const lists = { done: fours(ALL), sorted: fours(SORTED), curve: fours(CURVE), again: fours(TAIL) };

  const Panel = () => {
    const at = place();
    const sheet = createSheet(at);
    const size: ViewStyle = { width: at.width * at.unit, height: at.height * at.unit };
    const [x, y] = at.margin.map((m) => m * at.unit);
    return (
      <View style={{ backgroundColor: "#1f1f1f", borderRadius: 18 * at.unit, paddingHorizontal: x, paddingVertical: y, boxShadow: dark() ? undefined : "0 1px 2px rgba(0,0,0,0.12), 0 18px 48px rgba(0,0,0,0.16)" }}>
        <Details run={run} place={at}>
          <ShaderEffect
            source={RUN}
            onLayout={start}
            uniforms={{
              ...sheet.uniforms,
              ...lists,
              at: run.at,
              top,
              calm: reduceMotion() ? 1 : 0,
              unit: at.unit,
              main: at.main,
              plot: at.plot,
              card: at.card,
              tail: at.tail,
              stacked: at.stacked ? 1 : 0,
              row: [at.rows.x, at.rows.y, at.rows.right],
              bar: [at.rows.bars, at.rows.pitch],
            }}
            style={size}
          >
            <Canvas accessibilityElementsHidden draw={sheet.draw} style={size} />
          </ShaderEffect>
        </Details>
      </View>
    );
  };

  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: dark() ? "#0f0f10" : "#eceBe9" }}>
      {() => <Panel />}
      <Button
        onPress={() => run.start(true)}
        hitSlop={4}
        hoverStyle={{ backgroundColor: dark() ? "#2a2a2c" : "#ffffff" }}
        activeStyle={{ opacity: 0.7 }}
        focusVisibleStyle={{ outlineWidth: 2, outlineStyle: "solid", outlineColor: "#8f8f8f", outlineOffset: 2 }}
        style={{ height: BUTTON, marginTop: GAP, paddingHorizontal: 20, borderRadius: BUTTON / 2, borderWidth: 1, borderColor: dark() ? "#343437" : "#d3d2cf", backgroundColor: dark() ? "#1c1c1e" : "#f7f6f4", alignItems: "center", justifyContent: "center" }}
      >
        <Text style={{ fontSize: 15, color: dark() ? "#d0d0d4" : "#38383b" }}>Run again</Text>
      </Button>
    </View>
  );
}

mount(() => <App />);
