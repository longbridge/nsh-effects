// Inspired by Liquid glass voice recorder by kaolti: https://kitesmotion.com/a/liquid-glass-voice-recorder-513751
//
// A voice recorder in one piece of clear glass. Press the round button and speak: the time runs, and light rises in
// the glass as loud as the voice. Press again and the note stays in the glass, to be played, moved through or deleted.
//
// The voice is a recorded sample: a level every 60 milliseconds and the times of its words. In an app, feed `level`
// from the microphone.
//
// The glass is soft: it leans to the pointer, bulges where it is pressed and wobbles when the button is let go. All of
// that is springs on uniforms.
//
// What to take: GLASS with `Recorder`. The shader reads what is behind it (`sample_backdrop`); the controls over it
// are real buttons.
import {
  announce,
  cleanup,
  createAnimatedValue,
  Image,
  mount,
  reduceMotion,
  Shader,
  signal,
  Text,
  View,
  windowSize,
} from "nsh";
import type { JSX, ViewRef } from "nsh";
import { Button, Slider } from "nsh/base";

// The glass in its own units; `scale` makes points of them.
const WIDTH = 358;
const HEIGHT = 108;
const PAD = 40; // around it: its shadow, and the light that falls through
const KNOB = 37; // the round button's radius
const LEAN = 4; // how far the pointer pulls the glass
const BARS = 36; // a note's sound, between these two places
const LEFT = -98;
const RIGHT = 74;

const GLASS = /* wgsl */ `
struct Uniforms {
  scale: f32, horizon: f32, live: f32, level: f32, swell: f32, press: f32,
  touch: vec2f, bulge: f32, lean: vec2f, pop: f32,
  note: f32, played: f32, bars: array<vec4f, 9>,
}
const HALF = vec2f(${WIDTH / 2}.0, ${HEIGHT / 2}.0);
const KNOB = ${KNOB}.0;
const LUMA = vec3f(0.2126, 0.7152, 0.0722);
const LIGHT = vec2f(-0.5, -0.866);
// The rim is round over BEZEL units and throws a ray up to BEND units inwards.
const BEZEL = 38.0;
const BEND = 80.0;

/** How close p is to where the glass is touched, 1 there. */
fn near(p: vec2f) -> f32 {
  let k = p - uniforms.touch;
  return uniforms.bulge * exp(-dot(k, k) / 3400.0);
}

/** Below 0 inside. The voice swells the glass; the pointer pulls it over and makes it bulge. */
fn pill(at: vec2f) -> f32 {
  let p = at - uniforms.lean * ${LEAN}.0;
  let wave = uniforms.swell * (1.6 + 1.6 * sin(p.x * 0.017 + nsh.time * 2.1)) - uniforms.pop * 2.0 * cos(p.x * 0.022);
  let y = p.y - uniforms.swell * 1.6 * sin(p.x * 0.011 - nsh.time * 1.3);
  let round = HALF.y + wave + near(at) * 13.0 + uniforms.lean.x * p.x / HALF.x * 2.5;
  return length(vec2f(max(abs(p.x) - HALF.x + HALF.y - uniforms.pop * 5.0, 0.0), y)) - round;
}

fn behind(p: vec2f) -> vec3f {
  return sample_backdrop(p * uniforms.scale / nsh.size + 0.5).rgb;
}

fn luminance(c: vec3f) -> f32 { return dot(pow(max(c, vec3f(0.0)), vec3f(2.2)), LUMA); }

/** The color, no lighter than white text needs. */
fn calm(c: vec3f, most: f32) -> vec3f {
  return c * min(1.0, pow(most / max(luminance(c), 0.0005), 1.0 / 2.2));
}

/** How far a round rim throws a ray: 1 at the outline, 0 from its inner edge on. */
fn thrown(depth: f32, bezel: f32) -> f32 {
  let x = 1.0 - clamp(depth / bezel, 0.0, 1.0);
  return mix(x * x * x, 1.0 - sqrt(max(1.0 - x * x, 0.0)), 0.6);
}

/** What shows at p through glass that bends by bend: red a little less, blue a little more. */
fn through(p: vec2f, bend: vec2f, blur: f32, turn: f32) -> vec3f {
  var sum = vec3f(0.0);
  var all = vec3f(0.0);
  for (var i = 0; i < 14; i++) {
    let t = (f32(i) + 0.5) / 14.0;
    let a = f32(i) * 2.39996 + turn;
    let w = max(vec3f(1.0) - abs(vec3f(t) - vec3f(0.15, 0.5, 0.85)) * 2.4, vec3f(0.0));
    let at = p + bend * (0.955 + 0.09 * t) + vec2f(cos(a), sin(a)) * sqrt(fract(t * 5.0 + 0.1)) * blur;
    sum += behind(at) * w;
    all += w;
  }
  return sum / all;
}

/** The voice's light along the glass: warm, rose, violet, cyan. */
fn hue(x: f32) -> vec3f {
  let t = clamp(x / HALF.x * 0.5 + 0.5, 0.0, 1.0);
  var c = mix(vec3f(1.0, 0.60, 0.20), vec3f(1.0, 0.36, 0.46), smoothstep(0.10, 0.34, t));
  c = mix(c, vec3f(0.93, 0.27, 0.86), smoothstep(0.32, 0.52, t));
  c = mix(c, vec3f(0.50, 0.42, 1.0), smoothstep(0.52, 0.72, t));
  return mix(c, vec3f(0.12, 0.78, 1.0), smoothstep(0.70, 0.90, t));
}

/** How strong that light is at p, 0 to 1: high where the voice is, thin at the ends. */
fn risen(p: vec2f) -> f32 {
  let t = nsh.time;
  let ends = 1.0 - smoothstep(0.7, 1.0, abs(p.x) / HALF.x);
  let hills = 0.72 + 0.28 * sin(p.x * 0.021 + t * 1.7) * sin(p.x * 0.013 - t * 1.1 + 1.0);
  let high = (10.0 + 50.0 * uniforms.level * hills) * mix(0.35, 1.0, ends);
  let up = max(HALF.y - p.y, 0.0) / high;
  return uniforms.live * exp(-1.5 * up * up) * mix(0.55, 1.0, ends);
}

/** The body of the glass at p, without its edge. */
fn body(p: vec2f, turn: f32) -> vec3f {
  let e = 0.5;
  let d = pill(p);
  var n = vec2f(pill(p + vec2f(e, 0.0)) - pill(p - vec2f(e, 0.0)), pill(p + vec2f(0.0, e)) - pill(p - vec2f(0.0, e)));
  n /= max(length(n), 0.001);
  let depth = max(-d, 0.0);
  let far = thrown(depth, BEZEL);
  let bend = -n * far * BEND;
  // Where it bulges it is thicker, and enlarges.
  let bump = near(p);
  var c = through(p - (p - uniforms.touch) * 0.34 * bump, bend, 0.4 + 1.7 * smoothstep(0.0, 0.12, far) * smoothstep(1.0, 0.5, far), turn);
  // Text stands in the middle: there the glass holds back what is too bright.
  let middle = smoothstep(8.0, 26.0, depth);
  let held = calm(c, 0.14);
  c = mix(c, held + (held - vec3f(dot(held, LUMA))) * 0.16, middle) + vec3f(0.07) * bump * smoothstep(20.0, -30.0, p.y - uniforms.touch.y);
  // Soft light from above lies on the shoulder.
  c = mix(c, vec3f(1.0), 0.10 * smoothstep(20.0, 0.0, depth) * smoothstep(-0.2, 1.0, dot(n, LIGHT)));

  let a = risen(p + bend * 0.12);
  let ray = mix(hue(p.x), vec3f(1.0, 0.93, 0.97), 0.42 * a * a * smoothstep(20.0, 54.0, p.y));
  let lit = mix(c, ray, a) + ray * a * 0.10;
  // The note has its times lower down, in the light.
  return mix(lit, calm(lit, 0.165), max(smoothstep(28.0, 18.0, p.y) * middle, clamp(uniforms.note, 0.0, 1.0) * smoothstep(5.0, 14.0, depth)));
}

/** The note's sound: a bar for each moment, white as far as it is played. */
fn sound(p: vec2f, pixel: f32) -> f32 {
  let x = (p.x - (${LEFT}.0)) / ${RIGHT - LEFT}.0 * ${BARS}.0;
  if (uniforms.note <= 0.0 || x < 0.0 || x >= ${BARS}.0) { return 0.0; }
  let i = i32(floor(x));
  let loud = uniforms.bars[i / 4][i % 4];
  // They stand up one after the other.
  let up = clamp(uniforms.note * 1.6 - floor(x) / ${BARS}.0 * 0.6, 0.0, 1.1);
  let half = vec2f(1.25, 1.25 + 19.0 * loud) * vec2f(1.0, up);
  let q = abs(vec2f((fract(x) - 0.5) * ${RIGHT - LEFT}.0 / ${BARS}.0, p.y + 7.0));
  let d = length(vec2f(q.x, max(q.y - half.y + 1.25, 0.0))) - half.x;
  let played = smoothstep(-0.5, 0.5, uniforms.played * ${BARS}.0 - x);
  return (1.0 - smoothstep(-0.75 * pixel, 0.75 * pixel, d)) * mix(0.45, 1.0, played) * smoothstep(0.0, 0.3, up);
}

fn shade(uv: vec2f) -> vec4f {
  let p = (uv - 0.5) * nsh.size / uniforms.scale;
  let pixel = 1.0 / (nsh.scale * uniforms.scale);
  let e = 0.5;
  let d = pill(p);
  let inside = 1.0 - smoothstep(-0.75 * pixel, 0.75 * pixel, d);

  // Around the glass: a short soft shadow, and the light that falls through it.
  let fade = 1.0 - smoothstep(18.0, ${PAD}.0, d);
  let shadow = (0.20 * exp(-max(pill(p - vec2f(0.0, 7.0)), 0.0) / 9.0) + 0.10 * exp(-max(d, 0.0) / 1.6)) * fade;
  let fall = uniforms.live * (0.25 + 0.75 * uniforms.level) * exp(-max(d, 0.0) / 13.0) * smoothstep(20.0, 54.0, p.y) * (1.0 - smoothstep(0.6, 1.0, abs(p.x) / HALF.x)) * fade;
  let glow = min(fall * 0.62, 0.6);
  let cover = 1.0 - (1.0 - shadow) * (1.0 - glow);
  let out = hue(p.x) * glow; // times its cover, as the end of this function wants it
  if (inside <= 0.0) { return vec4f(out / max(cover, 0.001), cover); }

  let at = p / pixel;
  let turn = 6.2832 * fract(52.9829189 * fract(dot(at, vec2f(0.06711056, 0.00583715))));
  var n = vec2f(pill(p + vec2f(e, 0.0)) - pill(p - vec2f(e, 0.0)), pill(p + vec2f(0.0, e)) - pill(p - vec2f(0.0, e)));
  n /= max(length(n), 0.001);
  let depth = max(-d, 0.0);
  var c = vec3f(0.0);

  // The button is a drop of its own in the glass: it bends the glass behind it, and holds the horizon in its middle.
  let q = p - vec2f(HALF.x - HALF.y + uniforms.pop * 4.0, 0.0) - uniforms.lean * ${LEAN}.0;
  let r = KNOB * (1.0 - 0.04 * uniforms.press);
  let k = length(q) - r;
  let knob = 1.0 - smoothstep(-0.75 * pixel, 0.75 * pixel, k);
  if (knob < 1.0) {
    c = mix(body(p, turn), vec3f(1.0), sound(p - uniforms.lean * ${LEAN}.0, pixel));
    c *= 1.0 - 0.16 * exp(-max(length(q - vec2f(0.0, 2.5)) - r, 0.0) / 3.5);
  }
  if (knob > 0.0) {
    let m = q / max(length(q), 0.001);
    let deep = max(-k, 0.0);
    let far = thrown(deep, r);
    var drop = body(p - q * 0.1 - m * far * 62.0 - vec2f(0.0, 6.0 - 0.65 * uniforms.horizon), turn);
    drop = mix(calm(drop, 0.09), drop, smoothstep(7.0, 0.0, deep));
    drop = mix(drop, vec3f(1.0), 0.20 * smoothstep(-0.1, 1.0, q.y / r));
    let edge = smoothstep(1.3, 0.2, deep);
    let facing = dot(m, LIGHT);
    drop = mix(drop, vec3f(1.0), edge * (0.22 + 0.62 * smoothstep(0.1, 1.0, facing) + 0.4 * smoothstep(0.4, 1.0, -facing)));
    c = mix(c, drop, knob);
  }

  // The edge: a hair of light, brightest where the glass faces it and where it leaves again.
  let facing = dot(n, LIGHT);
  let line = smoothstep(1.25, 0.25, depth);
  let shine = 0.20 + 0.70 * smoothstep(0.0, 1.0, facing) + 0.45 * smoothstep(0.3, 1.0, -facing);
  c = mix(c, vec3f(1.0), line * shine);
  // Just inside it the colors part.
  let ring = smoothstep(1.0, 2.0, depth) * smoothstep(4.2, 2.0, depth);
  c += ring * vec3f(-0.03, 0.0, 0.07) + smoothstep(3.0, 4.2, depth) * smoothstep(7.0, 4.2, depth) * vec3f(0.04, 0.01, -0.02);
  let alpha = mix(cover, 1.0, inside);
  return vec4f(mix(out, clamp(c, vec3f(0.0), vec3f(1.0)), inside) / alpha, alpha);
}`;

// ---------------------------------------------------------------- the recorded voice

const SAID = ["The wind has gone round to the west.", "The ridge has moved again, about a hand since Monday.", "Quiet up here."];
const STEP = 60;

/** When each word is said, and how loud the voice is every `STEP` milliseconds. */
function voice(lines: string[]) {
  const words: { text: string; line: number; at: number }[] = [];
  const beats: { at: number; until: number; loud: number }[] = [];
  let at = 420;
  lines.forEach((text, line) => {
    for (const word of text.split(" ")) {
      const syllables = Math.max(1, Math.round(word.length / 3.2));
      for (let i = 0; i < syllables; i++)
        beats.push({ at: at + i * 135, until: at + (i + 1.4) * 135, loud: 0.3 + 0.7 * Math.abs(Math.sin(at * 0.013 + i * 2.1)) });
      words.push({ text: word, line, at });
      at += syllables * 135 + 80;
    }
    at += 720;
  });
  const track: number[] = [];
  let level = 0;
  for (let t = 0; t <= at; t += STEP) {
    const target = beats.reduce((loudest, b) => (t >= b.at && t < b.until ? Math.max(loudest, b.loud) : loudest), 0);
    level += (target - level) * (target > level ? 0.4 : 0.16);
    track.push(level);
  }
  return { words, track, duration: (track.length - 1) * STEP };
}
const VOICE = voice(SAID);

/** How loud it was `ms` into the note: the sample begins again when it is over. */
const loudness = (ms: number) => VOICE.track[Math.floor((ms % VOICE.duration) / STEP)];

/** A note's sound in `BARS` bars, from 0 to 1. */
function bars(length: number) {
  const all = Array.from({ length: BARS }, (_, i) => {
    let sum = 0;
    for (let k = 0; k < 6; k++) sum += loudness(((i + k / 6) / BARS) * length);
    return (sum / 6) ** 1.6;
  });
  const most = Math.max(0.01, ...all);
  return all.map((loud) => loud / most);
}

/** The words said by then, of the line that is being said. */
function said(ms: number) {
  const past = VOICE.words.filter((word) => word.at <= ms % VOICE.duration);
  return past.filter((word) => word.line === past.at(-1)?.line).map((word) => word.text).join(" ");
}

// ---------------------------------------------------------------- the recorder

type Phase = "ready" | "recording" | "note";
const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
/** Said as `clock` shows it: whole seconds that have passed. */
const seconds = (ms: number) => {
  const count = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
  const minutes = Math.floor(ms / 60000);
  const rest = Math.floor(ms / 1000) % 60;
  return !minutes ? count(rest, "second") : count(minutes, "minute") + (rest ? ` ${count(rest, "second")}` : "");
};

function createRecorder() {
  const phase = signal<Phase>("ready");
  const playing = signal(false);
  const time = signal(0); // recorded so far, or the position in the note
  const length = signal(0);
  const deleted = signal(0); // the length of the note one can still have back
  const live = createAnimatedValue(0);
  const level = createAnimatedValue(0);
  const swell = createAnimatedValue(0);
  const note = createAnimatedValue(0);
  const played = createAnimatedValue(0);
  let clockwork: ReturnType<typeof setInterval> | undefined;
  let round: ReturnType<typeof setTimeout> | undefined;
  let forget: ReturnType<typeof setTimeout> | undefined;
  const still = () => reduceMotion();

  /** Light and glass follow the voice from `from` milliseconds on. */
  const follow = (from: number, light: number) => {
    live.timing(light, { duration: still() ? 0 : 420, easing: "easeOut" });
    if (still()) return level.set(0.35);
    const track = VOICE.track.slice(Math.floor((from % VOICE.duration) / STEP));
    const duration = Math.max(1, (track.length - 1) * STEP);
    level.keyframes(track, { duration, easing: "linear" });
    swell.keyframes(track, { duration, easing: "linear" });
    round = setTimeout(() => follow(0, light), duration);
  };
  const run = (from: number, step: (ms: number) => void) => {
    const began = Date.now() - from;
    clockwork = setInterval(() => step(Date.now() - began), 50);
  };
  const quiet = () => {
    clearInterval(clockwork);
    clearTimeout(round);
    for (const value of [live, level, swell]) value.timing(0, { duration: still() ? 0 : 320, easing: "easeOut" });
  };
  cleanup(() => {
    clearInterval(clockwork);
    clearTimeout(round);
    clearTimeout(forget);
  });
  const show = (to: 0 | 1) => (still() ? note.set(to) : note.spring(to, { stiffness: 210, damping: 26 }));
  const pause = () => {
    if (!playing()) return;
    playing.set(false);
    quiet();
    played.set(time() / length());
  };
  const seek = (ms: number) => {
    time.set(ms);
    played.set(ms / length());
  };

  return {
    phase, playing, time, length, deleted, live, level, swell, note, played, pause, seek,
    record() {
      deleted.set(0);
      phase.set("recording");
      time.set(0);
      run(0, (ms) => time.set(ms));
      follow(0, 1);
      announce("Recording");
    },
    stop() {
      quiet();
      // A slip of the finger is no note.
      if (time() < 500) {
        time.set(0);
        phase.set("ready");
        return announce("Too short, nothing recorded");
      }
      length.set(time());
      seek(0);
      phase.set("note");
      show(1);
      announce(`Recorded ${seconds(length())}`);
    },
    play() {
      if (length() - time() < 60) seek(0);
      playing.set(true);
      const from = time();
      follow(from, 0.85);
      played.timing(1, { duration: length() - from, easing: "linear" });
      run(from, (ms) => {
        if (ms < length()) return time.set(ms);
        pause();
        seek(0);
      });
    },
    remove() {
      pause();
      const had = length();
      show(0);
      phase.set("ready");
      time.set(0);
      deleted.set(had);
      clearTimeout(forget);
      forget = setTimeout(() => deleted.set(0), 6000);
      announce("Note deleted");
    },
    restore() {
      length.set(deleted());
      deleted.set(0);
      seek(0);
      phase.set("note");
      show(1);
      announce("Note restored");
    },
  };
}
type RecorderState = ReturnType<typeof createRecorder>;

const WHITE = "#ffffff";
const FOCUS = { outlineStyle: "solid", outlineWidth: 2, outlineColor: WHITE, outlineOffset: 3 } as const;
const icon = (paths: string, fill = "none") =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="${fill}" stroke="#fff" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`,
  )}`;
const MIC = icon('<rect x="8.75" y="2.5" width="6.5" height="12" rx="3.25"/><path d="M5 11.2a7 7 0 0 0 14 0M12 18.2v3.3M8.8 21.5h6.4"/>');
const BIN = icon('<path d="M4.5 6.5h15M9.5 6.5V4.3h5v2.2M6.3 6.5l.9 13.2h9.6l.9-13.2M10.2 10.3v5.8M13.8 10.3v5.8"/>');
const PLAY = icon('<path d="M8 5.2v13.6L19 12z"/>', "#fff");
const PAUSE = icon('<path d="M8 5.5v13M16 5.5v13" stroke-width="4"/>');

/** The springs of the glass, moved by the pointer. */
function createSurface(scale: () => number) {
  const x = createAnimatedValue(0);
  const y = createAnimatedValue(0);
  const bulge = createAnimatedValue(0);
  const leanX = createAnimatedValue(0);
  const leanY = createAnimatedValue(0);
  const pop = createAnimatedValue(0);
  const press = createAnimatedValue(0);
  let over = false;
  let down = false;
  const soft = { stiffness: 190, damping: 15 };
  const swell = () => bulge.spring(down ? 1.4 : over ? 0.95 : 0, soft);
  /** The pointer is at a place of the glass, in points from its corner. */
  const to = (left: number, top: number) => {
    if (reduceMotion()) return;
    const at = { x: left / scale() - WIDTH / 2, y: top / scale() - HEIGHT / 2 };
    if (over || down) {
      x.spring(at.x, { stiffness: 520, damping: 38 });
      y.spring(at.y, { stiffness: 520, damping: 38 });
    } else {
      x.set(at.x);
      y.set(at.y);
    }
    leanX.spring(Math.max(-1, Math.min(1, (at.x / WIDTH) * 2)), soft);
    leanY.spring(Math.max(-1, Math.min(1, (at.y / HEIGHT) * 2)), soft);
  };
  const leave = () => {
    if (over || down) return swell();
    swell();
    leanX.spring(0, soft);
    leanY.spring(0, soft);
  };
  return {
    x, y, bulge, leanX, leanY, pop, press,
    hover(left: number, top: number) {
      to(left, top);
      if (over || reduceMotion()) return;
      over = true;
      swell();
    },
    out() {
      over = false;
      leave();
    },
    push(left: number, top: number) {
      to(left, top);
      if (reduceMotion()) return;
      down = true;
      swell();
    },
    drag: to,
    lift() {
      down = false;
      leave();
    },
    /** One wobble through the whole glass. */
    wobble() {
      if (!reduceMotion()) pop.spring(0, { stiffness: 260, damping: 11, velocity: 22 });
    },
  };
}

function Recorder(props: { state: RecorderState; scale: number; horizon: number; main: () => ViewRef | undefined; onMain: (button: ViewRef) => void }) {
  const s = props.state;
  const surface = createSurface(() => props.scale);
  const on = () => s.phase() === "recording";
  const note = () => s.phase() === "note";
  const u = (n: number) => n * props.scale;
  const sound = () => {
    const all = bars(s.length() || 1);
    return Array.from({ length: BARS / 4 }, (_, i) => all.slice(i * 4, i * 4 + 4) as [number, number, number, number]);
  };
  const step = (): [string, () => void] =>
    on() ? ["Stop", s.stop] : !note() ? ["Record", s.record] : s.playing() ? ["Pause", s.pause] : ["Play", s.play];
  const small = () => ({ fontSize: u(13), lineHeight: u(17), fontWeight: "500" as const, fontVariant: "tabular-nums", color: WHITE });
  // What the recorder shows makes room before the note's things come, and the other way round.
  const away = s.note.interpolate({ inputRange: [0, 0.35], outputRange: [1, 0], extrapolate: "clamp" });
  const here = s.note.interpolate({ inputRange: [0.35, 0.9], outputRange: [0, 1], extrapolate: "clamp" });
  let resume = false;
  /** A finger's place on the glass, which stands in the middle of the window. */
  const place = (e: { pageX: number; pageY: number }) =>
    [e.pageX - (windowSize().width - u(WIDTH)) / 2, e.pageY - (windowSize().height - u(HEIGHT)) / 2] as const;
  return (
    <Shader
      testID="recorder"
      source={GLASS}
      paused={!(on() || s.playing()) || reduceMotion()}
      uniforms={{
        scale: props.scale, horizon: props.horizon, live: s.live, level: s.level, swell: s.swell, press: surface.press,
        touch: [surface.x, surface.y], bulge: surface.bulge, lean: [surface.leanX, surface.leanY], pop: surface.pop,
        note: s.note, played: s.played, bars: sound(),
      }}
      style={{ pointerEvents: "box-none", width: u(WIDTH + PAD * 2), height: u(HEIGHT + PAD * 2), padding: u(PAD) }}
    >
      <View
        testID="glass"
        onMouseMove={(e) => surface.hover(e.position.x, e.position.y)}
        onMouseLeave={surface.out}
        onTouchStart={(e) => surface.push(...place(e))}
        onTouchMove={(e) => surface.drag(...place(e))}
        onTouchEnd={surface.lift}
        onTouchCancel={surface.lift}
        style={{ width: u(WIDTH), height: u(HEIGHT), borderRadius: u(HEIGHT / 2) }}
      >
        <View
          style={{
            pointerEvents: "box-none",
            flex: 1,
            justifyContent: "center",
            transform: [{ translateX: surface.leanX.mul(u(LEAN)) }, { translateY: surface.leanY.mul(u(LEAN)) }],
          }}
        >
          <If when={!note()}>
            <Image src={MIC} style={{ opacity: away, position: "absolute", left: u(32), width: u(32), height: u(32), pointerEvents: "none" }} />
            <Text
              accessibilityLabel={`${seconds(s.time())} recorded`}
              style={{ opacity: away, textAlign: "center", paddingRight: u(24), fontSize: u(43), lineHeight: u(54), fontWeight: "400", letterSpacing: u(-0.8), fontVariant: ["tabular-nums"], color: WHITE, pointerEvents: "none" }}
            >
              {clock(s.time())}
            </Text>
          </If>
          <If when={note()}>
            <Button
              testID="delete"
              accessibilityLabel="Delete note"
              onPress={() => {
                surface.wobble();
                s.remove();
                props.main()?.focus(); // the bin is gone
              }}
              style={{ position: "absolute", left: u(20), width: u(48), height: u(48), borderRadius: u(24), alignItems: "center", justifyContent: "center" }}
              focusVisibleStyle={{ ...FOCUS, outlineOffset: -2 }}
            >
              <Image src={BIN} style={{ opacity: here, width: u(25), height: u(25), pointerEvents: "none" }} />
            </Button>
            <Slider
              testID="position"
              accessibilityLabel={`Position, ${seconds(s.time())} of ${seconds(s.length())}`}
              value={s.time() / 1000}
              min={0}
              max={s.length() / 1000}
              step={0.25}
              onChange={({ value }) => {
                resume ||= s.playing();
                s.pause();
                s.seek((value as number) * 1000);
              }}
              onChangeEnd={() => {
                if (resume) s.play();
                resume = false;
              }}
              style={{ position: "absolute", left: u(WIDTH / 2 + LEFT), width: u(RIGHT - LEFT), top: u(HEIGHT / 2 - 7 - 24), height: u(48) }}
              trackStyle={{ height: u(48) }}
              indicatorStyle={{ height: u(48) }}
              thumbStyle={{ width: 4, height: u(48), borderRadius: 2 }}
              thumbClass="focus-visible:outline-2 focus-visible:outline-white"
            />
            <View style={{ pointerEvents: "none", position: "absolute", left: u(WIDTH / 2 + LEFT), width: u(RIGHT - LEFT), top: u(HEIGHT / 2 + 21), opacity: here, flexDirection: "row", justifyContent: "space-between" }}>
              <Text style={small()}>{clock(s.time())}</Text>
              <Text style={small()}>{clock(s.length())}</Text>
            </View>
          </If>
          <View
            onTouchStart={() => surface.press.spring(1, { stiffness: 600, damping: 30 })}
            onTouchEnd={() => surface.press.spring(0, { stiffness: 300, damping: 16 })}
            onTouchCancel={() => surface.press.spring(0, { stiffness: 300, damping: 16 })}
            style={{ position: "absolute", right: u(HEIGHT / 2 - KNOB), transform: [{ translateX: surface.pop.mul(u(4)) }] }}
          >
            <Button
              testID="record"
              ref={props.onMain}
              accessibilityLabel={step()[0]}
              onPress={() => {
                surface.wobble();
                step()[1]();
              }}
              style={{ width: u(KNOB * 2), height: u(KNOB * 2), borderRadius: u(KNOB), alignItems: "center", justifyContent: "center" }}
              focusVisibleStyle={FOCUS}
            >
              <If when={note()} else={
                <View
                  style={{
                    width: u(26), height: u(26),
                    borderRadius: u(on() ? 6.5 : 13), backgroundColor: on() ? WHITE : "#ff4b3e",
                    transitionProperty: "border-radius, background-color", transitionDuration: 200, transitionTimingFunction: "ease-out",
                  }}
                />
              }>
                <Image src={s.playing() ? PAUSE : PLAY} style={{ width: u(32), height: u(32), pointerEvents: "none" }} />
              </If>
            </Button>
          </View>
        </View>
      </View>
    </Shader>
  );
}

// ---------------------------------------------------------------- the screen

function Heading(props: { state: RecorderState; size: number; main: () => ViewRef | undefined }): JSX.Element {
  const s = props.state;
  const type = () => ({ fontSize: props.size, lineHeight: props.size * 1.25, fontWeight: "600", letterSpacing: props.size * -0.02, color: WHITE, textAlign: "center" }) as const;
  return (
    <If
      when={s.deleted() > 0}
      else={
        <Text role="header" style={type()}>
          {s.phase() === "recording" || s.playing() ? said(s.time()) : "Day three on the ridge"}
        </Text>
      }
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: props.size * 0.6, height: props.size * 1.25 }}>
        <Text style={type()}>Note deleted</Text>
        <Button testID="undo" hitSlop={10} onPress={() => {
            s.restore();
            props.main()?.focus();
          }} style={{ borderRadius: props.size, paddingHorizontal: props.size * 0.55, backgroundColor: "rgba(16, 32, 64, 0.42)" }} focusVisibleStyle={FOCUS}>
          <Text style={type()}>Undo</Text>
        </Button>
      </View>
    </If>
  );
}

// The pictures: where the dunes meet the sky, how far the highest one stands over that, and the width, for a height of 1.
const TALL = { src: "/effects/photos/dunes-dusk-tall.webp", ridge: 0.47, peak: 0.045, aspect: 1400 / 2640 };
const WIDE = { src: "/effects/photos/dunes-dusk.webp", ridge: 0.47, peak: 0.08, aspect: 1.5 };

/** The width of the longest line of `SAID`, in sizes of its type. */
const LONGEST = 24.6;

function App() {
  const state = createRecorder();
  let main: ViewRef | undefined;
  const w = () => windowSize().width;
  const h = () => windowSize().height;
  const picture = () => (h() > w() * 1.2 ? TALL : WIDE);
  // In a very low window the glass is all there is.
  const low = () => h() < 250 && !flat();
  // On a phone that lies on its side everything follows the height instead.
  const flat = () => h() >= 230 && h() < 480 && w() > h() * 2.1;
  // Everything follows the width, so that a lower window shows the same scene, less of it above and below.
  const scale = () => {
    if (low()) return Math.min((w() - 28) / (WIDTH + 40), h() / 170);
    if (flat()) return h() * 0.0042;
    const least = Math.min((w() - 28) / (WIDTH + 12), picture() === TALL ? 1.05 : 0.95);
    return Math.min(1.75, h() / 200, Math.max(least, w() * 0.00137));
  };
  /** The height the scene is laid out for, and how far its top is from the window's. */
  const full = () => (low() ? h() : flat() ? h() * 1.82 : Math.max(h(), w() * (picture() === TALL ? 2.01 : 0.597)));
  const above = () => (h() - full()) / 2;
  // The highest dune ends in the upper half of the glass.
  const ridge = () => full() / 2 - 24 * scale() + picture().peak * full();
  const height = () => Math.max(w() / picture().aspect, ridge() / picture().ridge, (full() - ridge()) / (1 - picture().ridge));
  // As the glass does; larger for its width where that is small.
  const size = () => (flat() || low() ? h() * 0.08 : Math.min(34, w() * (h() > w() * 1.2 ? 0.0706 : h() > w() / 1.2 ? 0.0362 : 0.0264)));
  const room = () => Math.min(w() - 48, 900);
  /** Over the glass and clear of it, also when the longest line it shows takes two. */
  const heading = () => {
    if (flat()) return h() * 0.04;
    const lines = size() * LONGEST > room() ? 2 : 1;
    const clear = h() / 2 - (HEIGHT / 2) * scale() - 14 - lines * size() * 1.25;
    // No farther in a wide, high window, where the glass no longer grows.
    const far = picture() === TALL ? Math.min(w() * 0.587, 242 * scale()) : w() * 0.164;
    return Math.max(h() * 0.04, Math.min(clear, h() / 2 - far));
  };
  return (
    <View style={{ flex: 1, overflow: "hidden", backgroundColor: "#8a4a2c", alignItems: "center" }}>
      <Image
        src={picture().src}
        accessibilityLabel="Orange dunes with long shadows under a deep blue evening sky"
        style={{ position: "absolute", left: (w() - height() * picture().aspect) / 2, top: above() + ridge() - height() * picture().ridge, width: height() * picture().aspect, height: height() }}
      />
      <If when={!low()}>
        <View style={{ position: "absolute", top: heading(), left: 24, right: 24, alignItems: "center" }}>
          <View style={{ maxWidth: room() }}>
            <Heading state={state} main={() => main} size={size()} />
          </View>
        </View>
      </If>
      <View style={{ pointerEvents: "box-none", position: "absolute", left: 0, right: 0, top: h() / 2 - (HEIGHT / 2 + PAD) * scale(), alignItems: "center" }}>
        <Recorder state={state} main={() => main} onMain={(button) => (main = button)} scale={scale()} horizon={(ridge() - full() / 2) / scale()} />
      </View>
    </View>
  );
}

mount(App);
