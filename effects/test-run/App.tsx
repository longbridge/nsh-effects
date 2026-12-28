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

/** The rate is read this often while it runs, in seconds. */
const EVERY = 0.075;
/** A value that stays until the next of the times: what the moment is worked into, once for all pixels. */
const steps = (first: number, turns: [when: number, value: number][]) => ({
  inputRange: [-2, ...turns.flatMap(([when]) => [when, when]), END + 1],
  outputRange: [first, first, ...turns.flatMap(([, value], i) => (i < turns.length - 1 ? [value, value] : [value])), turns[turns.length - 1][1]],
});
const NEVER = -99;
const FAILING: [number, number][] = [...FAILS.map((when, i): [number, number] => [when, i + 1]), ...MENDED.map((when, i): [number, number] => [when, 2 - i])];
const READINGS = Array.from({ length: Math.ceil(PASSED / EVERY) + 3 }, (_, i): [number, number, number] => {
  const read = (slot: number) => {
    const [curve, way] = i * EVERY < FIX ? [CURVE, (slot * EVERY) / FIX] : [TAIL, (slot * EVERY - AGAIN) / (PASSED - AGAIN)];
    const x = Math.min(1, Math.max(0, way)) * (curve.length - 1);
    const k = Math.min(curve.length - 2, Math.floor(x));
    return Math.floor(curve[k] + (curve[k + 1] - curve[k]) * (x - k) + 0.5);
  };
  return [i * EVERY, read(i), read(i - 1)];
});
// The second run has a line of its own, which the rate is read from as soon as the first ends.
READINGS.splice(Math.ceil(FIX / EVERY), 0, [FIX, 0, 0]);
/** How many are done and when the last was; how many are failing, how many were before, and when that changed; the rate, now and before. */
const NOW = {
  done: steps(0, SORTED.map((when, i) => [when, i + 1])),
  last: steps(NEVER, SORTED.map((when) => [when, when])),
  failing: steps(0, FAILING),
  before: steps(0, FAILING.map(([when], i) => [when, i ? FAILING[i - 1][1] : 0])),
  turned: steps(NEVER, FAILING.map(([when]) => [when, when])),
  rate: steps(0, READINGS.map(([when, now]) => [when, now])),
  rateBefore: steps(0, READINGS.map(([when, , before]) => [when, before])),
};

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
/** The lines that become the next one: when, up or down, and how many letters stay at their beginning and their end. */
const LINES = ["title0", "title1", "title2", "title3", "title4", "fixing", "fixed", "reading", "file"];
const TURNS: Four[] = [[0, 1, 0, 9], [FIX, 1, 0, 9], [AGAIN, -1, 0, 6], [PASSED, 1, 0, 0], [0, 0, 0, 0], [PASSED, 1, 3, 14], [0, 0, 0, 0], [FOUND, 1, 0, 0]];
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
      ...Object.fromEntries(Object.entries(strips).filter(([id]) => !LINES.includes(id)).map(([id, strip]) => [id, strip.box])),
      lines: LINES.map((id) => strips[id].box),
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
// Without a graphics card a processor draws this: it takes every branch for every pixel, and first compiles each call
// where it stands. So one loop writes all the words, what is one number for the whole panel comes in worked out, and
// no function takes a copy of the uniforms (\`let u = uniforms\` copies every list in them).
struct Uniforms {
  /** The moment, in seconds from the start of the run. */
  at: f32,
  /** 1 for less motion: things change without a way between. */
  calm: f32,
  /** The most tests a second so far. */
  top: f32,
  /** When the count of failing tests last changed. */
  turned: f32,
  /** How many tests are done, and when the last one was; how many are failing, and were before. */
  tally: vec4f,
  /** Tests a second as they are read, now and before. */
  pace: vec2f,
  unit: f32,
  main: f32, plot: f32, card: f32, tail: f32, stacked: f32,
  /** The rows: left, the first one's middle, right; the segments' left and pitch. */
  row: vec3f, bar: vec2f,
  typed: vec2f,
  cells: vec4f,
  clock: vec4f, count: vec4f, little: vec4f, mono: vec4f,
  passed: vec4f, failed: vec4f, tests: vec4f, run: vec4f, rerun: vec4f, peak: vec4f, broken: vec4f,
  more: vec4f, less: vec4f,
  /** The lines that become the next one, how many letters each has, where those begin, and how each turns into the next. */
  lines: array<vec4f, 9>,
  letters: array<vec4f, 3>,
  edges: array<vec4f, 54>,
  turns: array<vec4f, 8>,
  /** The files: their first test, how many, when they begin and end. When each test is done. */
  files: array<vec4f, 6>,
  done: array<vec4f, 37>,
  /** Both runs' lines, one after the other. */
  curve: array<vec4f, ${(STEPS + 64) / 4}>,
  uprights: array<vec4f, 6>,
}

const FIX = ${FIX};
const FOUND = ${FOUND};
const AGAIN = ${AGAIN};
const PASSED = ${PASSED};
const PACE = ${PACE};
const TAU = 6.2831853;
const FAILED = ${FAILS[0].toFixed(4)};
const MENDED = vec3f(${MENDED.join(", ")});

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
/** The nearest whole pixel. */
fn sharp(v: f32) -> f32 { let k = uniforms.unit * nsh.scale; return round(v * k) / k; }

// ---- writing: a line says what stands where, and \`written\` is the only place that reads the sheet

/** A strip of the sheet or a part of it, coming into focus. */
const PART = 1;
/** A whole number that ends at x. */
const NUMBER = 2;
/** Seconds with their tenths, that end at x. */
const SECONDS = 3;
/** One of \`lines\` that becomes the next. */
const TURN = 4;

struct Line {
  kind: i32,
  strip: vec4f,
  x: f32,
  base: f32,
  /** The part of the strip. */
  a: f32, b: f32,
  /** How far it has come, which it is also as strong as; for seconds how fast they go, 0 when they stand. */
  v: f32,
  /** The number and the one before it, the seconds, or which of \`lines\`. */
  n: f32, was: f32,
  /** A figure's width, and the point's as a share of it. */
  cell: f32, narrow: f32,
  ink: vec3f,
  much: f32,
}

fn strip(at: vec4f, x: f32, base: f32, ink: vec3f, v: f32) -> Line { return Line(PART, at, x, base, 0.0, at.z, v, 0.0, 0.0, 0.0, 0.0, ink, 1.0); }
/** One figure, which stands. */
fn sign(at: vec4f, x: f32, base: f32, ink: vec3f, cell: f32, which: f32) -> Line { return Line(PART, at, x, base, which * cell, which * cell + cell, 1.0, 0.0, 0.0, 0.0, 0.0, ink, 1.0); }
/** What the canvas has drawn in its own place. */
fn drawn(ink: f32, much: f32) -> Line {
  let size = nsh.size / uniforms.unit;
  return Line(PART, vec4f(0.0, 0.0, size), 0.0, size.y * 0.7333, 0.0, size.x, 1.0, 0.0, 0.0, 0.0, 0.0, gray(ink), much);
}
fn number(at: vec4f, right: f32, base: f32, ink: vec3f, cell: f32, n: f32, was: f32, v: f32) -> Line {
  return Line(NUMBER, at, right, base, 0.0, 0.0, select(v, 1.0, uniforms.calm > 0.5), n, was, cell, 1.0, ink, 1.0);
}
fn seconds(at: vec4f, right: f32, base: f32, ink: vec3f, cell: f32, time: f32, speed: f32, narrow: f32) -> Line {
  return Line(SECONDS, at, right, base, 0.0, 0.0, speed, time, 0.0, cell, narrow, ink, 1.0);
}
fn turn(which: f32, x: f32, base: f32, ink: vec3f) -> Line { return Line(TURN, vec4f(0.0), x, base, 0.0, 0.0, 1.0, which, 0.0, 0.0, 0.0, ink, 1.0); }

fn lettersOf(line: i32) -> i32 { return i32(uniforms.letters[line / 4][line % 4]); }
fn edge(i: i32) -> f32 { return uniforms.edges[i / 4][i % 4]; }

/** The figure for the ones, tens or hundreds; none before the first. */
fn figure(n: i32, ten: i32) -> i32 { return select(-1, (n / ten) % 10, n >= ten || ten == 1); }

fn written(p: vec2f, l: Line) -> f32 {
  var kind = l.kind;
  var at = l.strip;
  var a = l.a; var b = l.b;
  var focus = l.v;

  // Letter by letter: those both lines begin or end with stay, or slide to their new place; the others go one by one.
  let line = i32(l.n);
  let how = uniforms.turns[clamp(line, 0, 7)];
  let gone = uniforms.at - how.x;
  let keep = i32(how.z);
  var old = 0; var new_ = 0;
  if (kind == TURN) {
    if (gone > 0.0 && gone < 0.7 && uniforms.calm < 0.5) {
      old = lettersOf(line); new_ = lettersOf(line + 1);
      at = uniforms.lines[line];
    } else {
      kind = PART;
      at = uniforms.lines[line + select(0, 1, gone > 0.0)];
      b = at.z;
      focus = 1.0;
    }
  }
  let left_ = old - i32(how.w); let right_ = new_ - i32(how.w);

  // Figure by figure: \`s\`, the tenth, the point, and the whole number from its end.
  let n10 = floor(l.n * 10.0 + 0.001);
  var n = i32(l.n); var was = i32(l.was);
  var tenth = 0; var tenthWas = 0;
  var stops = vec3f(0.0, 0.0, l.x);
  if (kind == SECONDS) {
    let m = i32(n10); let before = max(m - 1, 0);
    n = m / 10; was = before / 10; tenth = m % 10; tenthWas = before % 10;
    focus = select(clamp(fract(l.n * 10.0 + 0.001) / (l.v * 10.0) / 0.036, 0.0, 1.0), 1.0, l.v <= 0.0 || m == 0 || uniforms.calm > 0.5);
    stops = l.x - l.cell * vec3f(1.0, 2.0 + (1.0 + l.narrow) * 0.5, 2.0 + l.narrow);
  }
  stops = vec3f(sharp(stops.x), sharp(stops.y), sharp(stops.z));

  let q = p - vec2f(sharp(l.x), sharp(l.base - at.w * 0.7333));
  var i = 1; var end_ = 2;
  if (kind == NUMBER) { i = 6; end_ = 12; }
  if (kind == SECONDS) { i = 0; end_ = 12; }
  if (kind == TURN) { i = 0; end_ = 4 + 2 * (max(left_, right_) - keep); }

  var ink = 0.0;
  for (; i < end_; i++) {
    // What goes, and what comes in its place.
    let comes = (i & 1) == 1;
    var o = q;
    var blur = 0.0; var much = 1.0;
    // How far it is from where it stands: 1 is out of sight.
    var off = 0.0;
    var far = 0.0; var haze = 0.0;
    if (kind == PART) {
      o.x += a;
      off = 1.0 - focus; far = 4.0; haze = 2.0;
    } else if (kind == TURN) {
      let j = i / 2 - 2 + keep;
      let to_ = (line + 1) * ${LETTERS};
      let of_ = select(line * ${LETTERS}, to_, comes);
      var e = vec2i(of_ + j, of_ + j + 1);
      if (i == 1) { e = vec2i(to_, to_ + keep); }
      if (i == 3) { e = vec2i(to_ + right_, line * ${LETTERS} + left_); }
      a = edge(e.x); b = edge(e.y);
      at = select(uniforms.lines[line], uniforms.lines[line + 1], comes);
      if (i < 4) {
        much = select(0.0, 1.0, comes && select(i32(how.w), keep, i == 1) > 0);
        if (i == 3) { o.x += a - mix(b, a, out(clamp(gone / 0.26, 0.0, 1.0))); b = at.z; }
      } else {
        let v = clamp((gone - 0.03 - f32(j - keep) * select(0.01, 0.006, line == 7)) / 0.1, 0.0, 1.0);
        off = select(v, 1.0 - v, comes);
        far = select(-7.0, 7.0, comes) * how.y; haze = 2.2;
        if (j == select(old, new_, comes) - 1) { b = at.z; }
        if (j >= select(left_, right_, comes)) { much = 0.0; }
      }
    } else {
      let j = i / 2;
      let ten = select(select(1, 10, j == 4), 100, j == 5);
      var d = vec2i(figure(was, ten), figure(n, ten));
      let larger = select(tenth >= tenthWas, n >= was, j > 1);
      var left = stops.z - l.cell * f32(j - 2);
      if (j == 0) { d = vec2i(11); left = stops.x; }
      if (j == 1) { d = vec2i(tenthWas, tenth); left = stops.x - l.cell; }
      if (j == 2) { d = vec2i(10); left = stops.y; }
      let v = select(focus, 1.0, d.x == d.y || focus >= 1.0);
      let which = select(d.x, d.y, comes);
      let x = p.x - left;
      a = f32(which) * l.cell; b = a + l.cell;
      o.x = x + a;
      // Up and out of focus for a larger one, down for a smaller.
      off = select(v, 1.0 - v, comes);
      far = select(-0.3, 0.3, comes == larger) * at.w; haze = 1.6;
      if (which < 0 || x < -3.0 || x > l.cell + 3.0 || q.y < -6.0 || q.y > at.w + 6.0) { much = 0.0; }
    }
    o.y -= far * off;
    blur = haze * off;
    much *= 1.0 - off;
    let r = blur * 2.0;
    if (much <= 0.0 || o.x < a - r || o.x > b + r || o.y < -r || o.y > at.w + r) { continue; }
    let taps = select(12, 1, blur < 0.08);
    var got = 0.0;
    for (var t = 0; t < taps; t++) {
      var s = o;
      if (taps > 1) { s += vec2f(cos(f32(t) * 2.4), sin(f32(t) * 2.4)) * sqrt((f32(t) + 0.5) / 12.0) * blur * 1.7; }
      if (s.x >= a && s.x < b && s.y >= 0.0 && s.y <= at.w) { got += sample_content((at.xy + s) * uniforms.unit / nsh.size).a; }
    }
    ink += got / f32(taps) * much;
  }
  return min(ink, 1.0);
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
  let fix = out(since(FIX + 0.03, 0.4)); let again = out(since(AGAIN + 0.05, 0.4));
  let run = uniforms.main - uniforms.card * fix - uniforms.tail * again;
  let card = min(run + uniforms.card, uniforms.main);
  var head = clamp(uniforms.at / FIX, 0.0, 1.0) * run;
  if (uniforms.at > FIX) { head = uniforms.main; }
  if (uniforms.at > AGAIN) { head = mix(card, uniforms.main, unlerp(AGAIN, PASSED, uniforms.at)); }
  return Axis(run, card, head);
}
/** How high the line is, in points: tests a second, and those of the second run. */
fn high(x: f32, a: Axis) -> f32 {
  let first = x <= a.run;
  if (!first && (x <= a.card || a.card >= uniforms.main - 0.5)) { return 0.0; }
  let way = clamp(select((x - a.card) / (uniforms.main - a.card), x / a.run, first), 0.0, 1.0) * select(63.0, ${(STEPS - 1).toFixed(1)}, first);
  let k = min(i32(way), select(62, ${STEPS - 2}, first));
  let i = k + select(${STEPS}, 0, first);
  return mix(uniforms.curve[i / 4][i % 4], uniforms.curve[(i + 1) / 4][(i + 1) % 4], way - f32(k)) * 47.0 / uniforms.top;
}
/** Dots, which fill up squares of four by four in an order that spreads them. */
fn grain(q: vec2f, level: f32) -> f32 {
  let n = floor(q * 0.5);
  let f = q * 0.5 - n;
  let y = i32(n.y);
  let z = i32(n.x) ^ y;
  let order = (z & 1) * 8 + (y & 1) * 4 + (z & 2) + ((y & 2) >> 1);
  return select(0.0, 1.0, (f32(order) + 0.5) / 16.0 < level && f.x < 0.5 && f.y < 0.5);
}

fn plot(p: vec2f) -> vec3f {
  let q = p - vec2f(0.0, uniforms.plot);
  let high_ = ${PLOT}.0;
  let a = axis();
  let base = high_ - 0.75;

  // The line: how far away it is, over the points near this one; how high it is here, and at its end.
  var d = 99.0; var line = base; var tip = base;
  if (q.x < a.head + 14.0) {
    var before = vec2f(0.0);
    for (var i = 0; i < 10; i++) {
      let x = select(min(q.x - 3.0 + f32(i) * 0.75, a.head), a.head, i == 9);
      let here = vec2f(x, base - high(x, a));
      if (i == 9) { tip = here.y; }
      else if (i > 0) { d = min(d, stick(q, before, here)); }
      if (i == 4) { line = here.y; }
      before = here;
    }
  }

  let shown = q.x <= a.head;
  var c = mix(gray(40.0), gray(65.0), step(high_ - 1.0, q.y));
  // The mending, a stretch of the same time.
  let mending = uniforms.at > FIX && q.x > a.run && q.x < a.card;
  let depth = (q.y - line) / max(base - line, 1.0);
  var level = mix(0.52, 0.1, depth) * select(0.0, 1.0, shown && q.y > line && q.y >= line + 2.0 && q.y <= base - 2.0);
  if (mending) {
    c = gray(49.0 + 7.0 * select(0.0, 1.0 - pulse(uniforms.at - FOUND), uniforms.at < AGAIN));
    level = 0.02 + 0.6 * smoothstep(0.05, 0.95, q.y / high_);
  }
  c = mix(c, gray(select(121.0, 76.0, mending)), grain(q - vec2f(select(0.0, a.run + 2.0, mending), 0.0), level));
  if (uniforms.at > FIX) {
    let sides = min(abs(q.x - a.run - 0.5), select(99.0, abs(q.x - a.card + 0.5), a.card < uniforms.main - 1.0));
    c = mix(c, gray(96.0), cover(sides - 0.5, 0.0) * step(fract(q.y / 3.5), 0.5));
  }

  if (q.x < a.head + 14.0) {
    let glow = min(d, abs(q.y - line));
    if (shown) { c += vec3f(0.15) * exp(-glow * glow / 14.0); }
    let dot_ = distance(q, vec2f(a.head, tip));
    let live = (1.0 - since(FIX - 0.02, 0.04)) + since(AGAIN, 0.05) * (1.0 - since(PASSED - 0.03, 0.05));
    let on = live * step(0.0, uniforms.at);
    c += vec3f(0.24) * exp(-dot_ * dot_ / 48.0) * on;
    if (uniforms.at > 0.0) { c = mix(c, vec3f(1.0), cover(d - 0.85, 0.0)); }
    c = mix(c, vec3f(1.0), cover(dot_ - 2.6, 0.0) * on);
  }

  // An upright with a head for each test that failed, and for each that passed in the end.
  for (var i = 0; i < 6; i++) {
    let one = uniforms.uprights[i];
    let v = unlerp(one.x, one.x + one.y, uniforms.at);
    let across = abs(q.x - sharp(select(one.z * a.run, mix(a.card, uniforms.main, one.z), one.w > 0.5)));
    if (v <= 0.0 || across > 12.0) { continue; }
    let tint = mix(RED, vec3f(0.22, 1.0, 0.5), one.w);
    let inside = step(9.8, q.y) * step(q.y, 10.0 + (high_ - 10.0) * out(v));
    let up = q.y - 7.5;
    c += tint * (0.05 * exp(-across * across / 7.0) * inside + 0.17 * exp(-(across * across + up * up) / 12.0)) * v;
    c = mix(c, tint, 0.52 * cover(across - 0.5, 0.0) * inside);
    c = mix(c, tint, cover(max(across, abs(up)) - 1.5, 0.0) * v);
  }

  if (mending) {
    let come = since(FIX + 0.16, 0.2);
    let i = pencil(q - vec2f(a.run + 15.5, 16.5), 1.5 * (1.0 - come), 0.58, 104.0, 190.0);
    c = mix(c, i.rgb, i.a * come);
  }
  return mix(GROUND, c, cover(box(q - vec2f(uniforms.main, high_) * 0.5, vec2f(uniforms.main, high_) * 0.5, 8.0), 0.0));
}
/** While its words come or change they lie over each other. */
fn mendingFades() -> bool {
  let t = uniforms.at;
  return t < FIX + 0.4 || (t > FOUND && t < FOUND + 0.75) || (t > PASSED && t < PASSED + 0.75);
}
/** What is being mended, seen from the plot's corner: the file, what is done to it, and how much. */
fn mending(p: vec2f, turn_: i32) -> Line {
  let a = axis();
  let left = a.run + 27.0;
  let base = 20.0;
  let beside = left + uniforms.lines[8].z + 6.0;
  var l: Line;
  var pass_ = turn_;
  if (!mendingFades()) { pass_ = select(0, select(1, 2, uniforms.at > FOUND && p.x > beside - 3.0), p.y > 25.4); }
  if (uniforms.at <= FIX || p.x <= a.run || p.x >= a.card) { return l; }
  if (pass_ == 0) {
    l = turn(5.0, left, base, gray(232.0));
    if (uniforms.at < PASSED) { l = strip(uniforms.lines[5], left, base, gray(232.0), since(FIX + 0.16, 0.2)); }
  } else if (pass_ == 1) {
    l = turn(7.0, left, base + 18.0, gray(mix(112.0, 150.0, since(FOUND, 0.2))));
    if (uniforms.at < FOUND) { l = strip(uniforms.lines[7], left, base + 18.0, gray(112.0), since(FIX + 0.2, 0.2)); }
  } else {
    let x = beside;
    let next = p.x > x + uniforms.more.z + 3.0;
    l = strip(select(uniforms.more, uniforms.less, next), select(x, x + uniforms.more.z + 6.0, next), base + 18.0, select(vec3f(0.22, 0.86, 0.42), vec3f(0.94, 0.3, 0.26), next), since(FOUND + 0.03, 0.14));
  }
  return l;
}

// ---- the files

/** A segment as it is at this moment. */
fn segment(r: i32, k: i32, file: vec4f) -> vec3f {
  let t = uniforms.at;
  let i = i32(file.x) + k;
  let end_ = uniforms.done[i / 4][i % 4];
  let begin_ = select(uniforms.done[max(i - 1, 0) / 4][max(i - 1, 0) % 4], file.z, k == 0);
  if (t < begin_) {
    // Waiting, under a band of light.
    if (uniforms.calm > 0.5) { return gray(58.0); }
    let d = (fract((f32(k) - 16.0 - t * 20.0) / 28.0 + 0.5) - 0.5) * 28.0;
    return gray(48.0 + 39.0 * (0.5 + 0.5 * cos(d / 14.0 * TAU * 0.5)));
  }
  if (t < end_) { return gray(140.0); }
  let mended = mendedAt(r, k);
  if (mended <= 0.0) {
    var c = mix(gray(52.0), GREEN, soft(unlerp(end_ - 0.02, end_ + 0.2, t)));
    c = mix(c, DEEP, soft(since(FIX - 0.03, 0.3)));
    return mix(c, GREEN, soft(since(PASSED, 0.3)));
  }
  var c = RED;
  if (t > FIX) { c = mix(RED, vec3f(0.569, 0.18, 0.165), 1.0 - pulse(t - FIX - 0.05)); }
  c = mix(c, vec3f(0.365, 0.165, 0.157), since(AGAIN, 0.25));
  c = mix(c, vec3f(0.38, 0.38, 0.31), since(mended - 0.1, 0.07));
  return mix(c, GREEN, soft(unlerp(mended - 0.02, mended + 0.2, t)));
}
/** When a test that failed has passed in the end, 0 for the others. */
fn mendedAt(r: i32, k: i32) -> f32 {
  if (r != 0) { return 0.0; }
  return select(0.0, MENDED.x, k == ${BROKEN[0]}) + select(0.0, MENDED.y, k == ${BROKEN[1]}) + select(0.0, MENDED.z, k == ${BROKEN[2]});
}
fn rowAt(p: vec2f) -> i32 { return i32(floor((p.y - uniforms.row.y) / ${ROW}.0 + 0.5)); }

fn bars(p: vec2f) -> vec3f {
  let r = rowAt(p);
  let k = i32(floor((p.x - uniforms.bar.x) / uniforms.bar.y));
  if (r < 0 || r > 5) { return GROUND; }
  let file = uniforms.files[r];
  if (k < 0 || k >= i32(file.y)) { return GROUND; }
  let half = uniforms.bar.y * 0.34375;
  let q = vec2f(p.x - uniforms.bar.x - f32(k) * uniforms.bar.y - half, p.y - uniforms.row.y - f32(r) * ${ROW}.0);
  let c = mix(GROUND, segment(r, k, file), cover(box(q, vec2f(half, 9.0), min(half, 1.6)), 0.0));
  // It had failed once.
  let mended = mendedAt(r, k);
  if (mended <= 0.0) { return c; }
  return mix(c, vec3f(0.9, 0.28, 0.23), cover(box(q - vec2f(0.0, 11.6), vec2f(half, 0.6), 0.3), 0.0) * unlerp(mended, mended + 0.15, uniforms.at));
}
/** A file's name, and at the end how long it took, or how many failed. */
fn filed(p: vec2f) -> Line {
  let r = rowAt(p);
  var l: Line;
  if (r < 0 || r > 5) { return l; }
  let file = uniforms.files[r];
  let first = file.z; let end_ = file.w;
  if (p.x < uniforms.bar.x - 4.0) {
    var ink = select(150.0, 234.0, uniforms.at >= first && uniforms.at < end_);
    if (r > 0) { ink = mix(ink, 83.0, since(FIX, 0.3) * (1.0 - since(PASSED + 0.04, 0.2))); }
    else {
      let second = since(MENDED.x - 0.14, 0.08) * (1.0 - since(MENDED.z + 0.03, 0.1));
      ink = mix(mix(ink, 88.0, since(AGAIN, 0.2) * (1.0 - since(PASSED, 0.2)) * (1.0 - since(MENDED.x - 0.14, 0.05))), 234.0, second);
    }
    return drawn(ink, 1.0);
  }
  if (p.x < uniforms.bar.x + file.y * uniforms.bar.y || p.x < uniforms.row.z - 62.0 || uniforms.at < first + 0.03) { return l; }
  let base = uniforms.row.y + f32(r) * ${ROW}.0 + 1.5;
  let failed = r == 0 && uniforms.at >= FAILED;
  let back = since(MENDED.z + 0.03, 0.12);
  if (failed && back < 0.5) {
    let dim = since(AGAIN, 0.12) * (1.0 - since(MENDED.x - 0.17, 0.05));
    let ink = mix(vec3f(0.953, 0.29, 0.25), vec3f(0.47, 0.19, 0.18), dim);
    let x = uniforms.row.z - uniforms.broken.z;
    l = strip(uniforms.broken, x, base, ink, 1.0);
    if (p.x < x - 0.75) { l = number(uniforms.mono, x - uniforms.cells.w + 1.0, base, ink, uniforms.cells.w, uniforms.tally.z, uniforms.tally.w, clamp((uniforms.at - uniforms.turned) / 0.1, 0.0, 1.0)); }
    l.much = 1.0 - back * 2.0;
    return l;
  }
  var shade_ = mix(mix(148.0, 105.0, since(end_, 0.15)), 69.0, since(FIX - 0.05, 0.06) * (1.0 - since(PASSED - 0.05, 0.12)));
  if (failed) { shade_ = mix(150.0, 105.0, since(PASSED - 0.1, 0.2)); }
  l = seconds(uniforms.mono, uniforms.row.z, base, gray(shade_), uniforms.cells.w, (min(uniforms.at, end_) - first) * PACE, select(0.0, PACE, uniforms.at < end_), 1.0);
  l.much = select(since(first + 0.03, 0.08), back * 2.0 - 1.0, failed);
  return l;
}

// ---- the head

/** It is still looking: up to three dots after the first title. */
fn looking(p: vec2f) -> f32 {
  let gone = since(0.0, 0.06);
  let q = p - vec2f(sharp(49.0) + uniforms.lines[0].z + 4.0, sharp(13.5 - 17.6) + 16.7);
  if (gone >= 1.0 || abs(q.y) > 4.0 || q.x < -4.0 || q.x > 14.0) { return 0.0; }
  let i = clamp(round(q.x / 5.0), 0.0, 2.0);
  let n = floor((uniforms.at + ${LEAD}) * 2.6);
  let shown = i < n - 3.0 * floor(n / 3.0) + 1.0 || uniforms.calm > 0.5;
  return cover(length(q - vec2f(i * 5.0, 0.0)) - 0.95, 0.0) * (1.0 - gone) * select(0.0, 1.0, shown);
}

fn heading(p: vec2f) -> Line {
  let right = uniforms.main;
  let t = uniforms.at;
  var l: Line;
  // The first line and the clock.
  if (p.y < 20.0) {
    if (p.x > right - uniforms.cells.x * 6.0) {
      let time = clamp(t, 0.0, FIX) * PACE + clamp(t - AGAIN, 0.0, PASSED - AGAIN) * 0.57;
      let speed = select(select(0.0, 0.57, t > AGAIN && t < PASSED), PACE, t > 0.0 && t < FIX);
      return seconds(uniforms.clock, right, 13.5, gray(232.0), uniforms.cells.x, time, speed, 0.5);
    }
    return turn(step(FIX, t) + step(AGAIN, t) + step(PASSED, t), 49.0, 13.5, gray(234.0));
  }
  let cell = uniforms.cells.y;
  let x = right - uniforms.failed.z;
  let y = x - 9.5 - cell - uniforms.passed.z;
  // What the canvas has drawn; the file comes with the mending.
  if (p.x < min(right - 146.0, y - 6.5 - cell * 3.0) || p.y > 42.0) {
    let late = p.x > uniforms.typed.x - 2.0 && (uniforms.stacked < 0.5 || p.y > 42.0);
    return drawn(150.0, select(1.0, since(FIX - 0.03, 0.1), late));
  }
  let red = mix(gray(150.0), vec3f(0.95, 0.27, 0.23), clamp(since(FAILED, 0.1) - since(MENDED.z, 0.16), 0.0, 1.0));
  if (p.x > x - 0.75) { return strip(uniforms.failed, x, 34.5, red, 1.0); }
  if (p.x > x - cell - 6.75) { return number(uniforms.count, x - 3.5, 34.5, red, cell, uniforms.tally.z, uniforms.tally.w, clamp((t - uniforms.turned) / 0.1, 0.0, 1.0)); }
  if (p.x > y - 0.75) { return strip(uniforms.passed, y, 34.5, gray(150.0), 1.0); }
  let ok = uniforms.tally.x - uniforms.tally.z;
  return number(uniforms.count, y - 3.5, 34.5, gray(150.0), cell, ok, max(ok - 1.0, 0.0), clamp((t - max(uniforms.tally.y, uniforms.turned)) / 0.07, 0.0, 1.0));
}

/** How far the highest rate has taken the place of the present one. */
fn peaking() -> f32 { return since(FIX, 0.14) * (1.0 - since(AGAIN, 0.14)) + since(PASSED, 0.14); }
/** Over the plot: how fast it goes, and how fast it went. */
fn above(p: vec2f, turn_: i32) -> Line {
  let peak = peaking();
  let pass_ = select(turn_, 2, turn_ == 1 && peak >= 1.0);
  let base = uniforms.plot - 12.0;
  let cell = uniforms.cells.w;
  let ink = gray(101.0);
  let x = uniforms.main - cell * 2.0;
  var l: Line;
  if (p.x < uniforms.main - 90.0) {
    if (pass_ == 0) { l = drawn(105.0, 1.0); }
    return l;
  }
  if (uniforms.at < 0.0) { return l; }
  if (pass_ == 0) {
    let last = p.x > sharp(uniforms.main - cell);
    return sign(uniforms.mono, select(x, uniforms.main - cell, last), base, ink, cell, select(12.0, 11.0, last));
  }
  if (pass_ == 1) {
    // Live, it is read a few times a second.
    l = number(uniforms.mono, x, base, ink, cell, uniforms.pace.x, uniforms.pace.y, fract(uniforms.at / ${EVERY}) * 1.8);
    l.much = 1.0 - peak;
    return l;
  }
  if (p.x < x - cell * 3.0) {
    l = strip(uniforms.peak, x - cell * 3.0 - uniforms.peak.z, base, ink, peak);
    l.much = peak;
    return l;
  }
  l = number(uniforms.mono, x, base, ink, cell, ${PEAK}.0, ${PEAK}.0, 1.0);
  l.much = peak;
  return l;
}

fn belowFades() -> bool { return (uniforms.at > FIX && uniforms.at < FIX + 0.2) || (uniforms.at > AGAIN && uniforms.at < AGAIN + 0.14); }
/** Under it: how many are done and how long it takes, for both runs. */
fn below(p: vec2f, turn_: i32) -> Line {
  let base = uniforms.plot + ${PLOT}.0 + 19.5;
  let ink = gray(104.0);
  let cell = uniforms.cells.z;
  let again = since(AGAIN, 0.14);
  let left = uniforms.main - cell * 3.5 - 3.0;
  var l: Line;
  let right = again > 0.0 && p.x > left - uniforms.rerun.z - 4.0;
  var pass_ = turn_;
  if (!belowFades()) { pass_ = select(1, 0, select(p.x < uniforms.run.z + 0.5 && uniforms.at > FIX, p.x < left + 0.25, right)); }
  if (right) {
    if (pass_ == 0) {
      l = strip(uniforms.rerun, left - uniforms.rerun.z, base, ink, again);
    } else {
      l = seconds(uniforms.little, uniforms.main, base, ink, cell, clamp(uniforms.at - AGAIN, 0.0, PASSED - AGAIN) * 0.57, select(0.0, 0.57, uniforms.at < PASSED), 0.5);
      l.much = again;
    }
    return l;
  }
  // "Run 1" comes before it when there will be a second.
  let named = since(FIX, 0.2);
  if (pass_ == 0) { return strip(uniforms.run, 0.0, base, ink, clamp(named * 1.6 - 0.6, 0.0, 1.0)); }
  let n = uniforms.tally.x;
  let end_ = (uniforms.run.z + 3.0) * out(named) + (1.0 + step(9.5, n) + step(99.5, n)) * cell;
  if (p.x < end_ + 2.8) { return number(uniforms.little, end_, base, ink, cell, n, max(n - 1.0, 0.0), clamp((uniforms.at - uniforms.tally.y) / 0.07, 0.0, 1.0)); }
  if (p.x < end_ + 3.0 + uniforms.tests.z) { return strip(uniforms.tests, end_ + 3.0, base, ink, 1.0); }
  let time = clamp(uniforms.at, 0.0, FIX) * PACE;
  return seconds(uniforms.little, end_ + 5.5 + uniforms.tests.z + cell * select(3.5, 4.5, time >= 10.0), base, ink, cell, time, select(0.0, PACE, uniforms.at > 0.0 && uniforms.at < FIX), 0.5);
}

// ---- all of it

fn shade(uv: vec2f) -> vec4f {
  let p = uv * nsh.size / uniforms.unit;
  // The files stand under the plot or beside it.
  let files = p.y > uniforms.row.y - 16.0 && p.x > uniforms.row.x - 1.0;
  if (!files && p.x > uniforms.main + 1.0) { return vec4f(GROUND, 1.0); }
  let head = !files && p.y < uniforms.plot - 26.0;
  let over = !files && !head && p.y < uniforms.plot;
  let plotted = !files && !head && !over && p.y < uniforms.plot + ${PLOT}.0;
  var c = GROUND;
  if (files) { c = bars(p); }
  if (plotted) { c = plot(p); }
  if (head) {
    if (p.x < 40.0) { return vec4f(icon(p - 18.0), 1.0); }
    c = mix(c, gray(234.0), looking(p));
  }
  // Where one thing lies over another while they change there is more than one line to write.
  var passes = 1;
  if (over) { let peak = peaking(); passes = select(2, 3, peak > 0.0 && peak < 1.0); }
  else if (plotted) { passes = select(select(1, 3, mendingFades()), 0, uniforms.at <= FIX); }
  else if (!files && !head) { passes = select(1, 2, belowFades()); }
  let q = select(p, p - vec2f(0.0, uniforms.plot), plotted);
  for (var i = 0; i < passes; i++) {
    var l: Line;
    if (files) { l = filed(p); }
    else if (head) { l = heading(p); }
    else if (over) { l = above(p, i); }
    else if (plotted) { l = mending(q, i); }
    else { l = below(p, i); }
    if (l.kind == 0 || l.much <= 0.0) { continue; }
    c = mix(c, l.ink, written(q, l) * l.much);
  }
  return vec4f(c, 1.0);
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
    // ever: the run waits until they come steadily, but not for long where every frame is slow.
    let [first, last, steady] = [0, 0, 0];
    const look = (time: number) => {
      first ||= time;
      steady = time - last < 40 ? steady + 1 : 0;
      last = time;
      if (steady >= 3 || time - first > 1500) run.start(false);
      else requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  };
  const lists = {
    done: fours(ALL),
    curve: fours([...CURVE, ...TAIL]),
    turns: TURNS,
    files: FILES.map((file, r): Four => [FIRST[r], file.done.length, second(file.from), DONE[r][file.done.length - 1]]),
    uprights: BROKEN.flatMap((_, i): Four[] => [[FAILS[i], 0.12, FAILS[i] / FIX, 0], [MENDED[i], 0.1, (MENDED[i] - AGAIN) / (PASSED - AGAIN), 1]]),
  };
  const now = Object.fromEntries(Object.entries(NOW).map(([id, steps]) => [id, run.at.interpolate(steps)])) as Record<keyof typeof NOW, ReturnType<typeof run.at.interpolate>>;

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
              tally: [now.done, now.last, now.failing, now.before],
              turned: now.turned,
              pace: [now.rate, now.rateBefore],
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
