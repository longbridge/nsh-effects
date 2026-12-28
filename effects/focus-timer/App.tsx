// A focus timer. Sixty dots are an hour: the dark ones are the minutes left, and the orange one stands at the present.
// Each second one digit rolls over and a wave swells along the ring. A finger on the ring sets the time, the dots
// rising under it; a minute more, a pause and a cancel that can be taken back are buttons.
//
// What to take: `DIAL` draws disc, dots and dot-matrix digits in one shader, moved by native values alone, so that
// nothing is drawn between two seconds; `createTimer` counts to a moment and not in steps, so it is right after sleep.
//
// Inspired by Focus timer with dotted ring countdown by Alamin Hossen: https://kitesmotion.com/?prompt=focus-timer-with-dotted-ring-countdown-746523
import {
  Animated,
  type AnimatedValue,
  announce,
  Canvas,
  cleanup,
  createAnimatedValue,
  createMotion,
  Easing,
  effect,
  type GestureResponderEvent,
  Image,
  type JSX,
  LayoutAnimation,
  lifecycle,
  mount,
  Path2D,
  reduceMotion,
  safeArea,
  Scroll,
  setColorScheme,
  Shader,
  signal,
  Text,
  type TextStyle,
  untracked,
  View,
  type ViewStyle,
} from "nsh";
import { Button, Menu, MenuItem, Switch } from "nsh/base";

// ---------------------------------------------------------------------------------
// Dot-matrix digits: 5 dots wide, 7 high, a row a string

const FONT = [
  ".###.#...##...##...##...##...#.###.",
  "..#...##....#....#....#....#...###.",
  ".###.#...#....#...#...#...#...#####",
  "#####....#...#...##.....##...#.###.",
  "...#...##..#.#.#..#.#####...#....#.",
  "######....####.....#....##...#.###.",
  ".###.#....#....####.#...##...#.###.",
  "#####....#...#....#...#....#....#..",
  ".###.#...##...#.###.#...##...#.###.",
  ".###.#...##...#.####....#....#.###.",
];
/** Rows `from` to `to` of each digit as bits, the first dot the lowest. */
const bits = (from: number, to: number) =>
  FONT.map((rows) => `${[...rows.slice(from * 5, to * 5)].reduce((sum, dot, i) => sum + (dot === "#" ? 2 ** i : 0), 0)}u`).join(", ");

/** The disc's radius in half widths of the picture: the rest is for its shadow. */
const REACH = 0.8;
/** In radii of the disc: where the dots stand, and from one dot of a digit to the next. */
const RING = 0.893;
const PITCH = 0.046;

const DIAL = /* wgsl */ `
struct Uniforms {
  /** Each digit's old and new figure, and how far it has rolled from one to the other. */
  old0: f32, old1: f32, old2: f32, old3: f32,
  new0: f32, new1: f32, new2: f32, new3: f32,
  roll0: f32, roll1: f32, roll2: f32, roll3: f32,
  /** Where the present is, in dots from the top, and what the hand last made it. */
  at: f32, last: f32,
  /** The finger, in points, and how firmly it holds the ring. */
  x: f32, y: f32, held: f32,
  /** A swelling that runs from one dot to the top: its head, 0 to 1, and where it began. */
  wave: f32, origin: f32,
  /** Opening: the disc, the pale dots, the dark ones, the present, the digits. */
  disc: f32, pale: f32, dark: f32, present: f32, digits: f32,
  /** 1 while it does not run. */
  rest: f32,
  /** 1 for a dial that counts up: the dark dots are behind the present. */
  up: f32,
  accent: vec3f,
}

const TAU = 6.2831853;

/** Where a point is round the dial, in turns from the top. Straight to the side \`atan2\` divides by zero: a hair beside it. */
fn turnOf(p: vec2f) -> f32 {
  return atan2(p.x, select(-p.y, 1e-5, abs(p.y) < 1e-5)) / TAU;
}

fn dotOf(n: i32, column: i32, row: i32) -> f32 {
  if (column < 0 || column > 4 || row < 0 || row > 6) { return 0.0; }
  let high = array<u32, 10>(${bits(0, 4)});
  let low = array<u32, 10>(${bits(4, 7)});
  if (row < 4) { return f32((high[n] >> u32(row * 5 + column)) & 1u); }
  return f32((low[n] >> u32((row - 4) * 5 + column)) & 1u);
}

/** A digit's ink at p, in dots from its top left corner, out of focus by blur dots. */
fn digit(n: f32, p: vec2f, blur: f32, pixel: f32) -> f32 {
  let near = vec2i(floor(p));
  if (blur <= 0.0) {
    // In focus a dot stays within its own square.
    let half = pixel * 0.5;
    return dotOf(i32(n + 0.5), near.x, near.y) * (1.0 - smoothstep(0.385 - half, 0.385 + half, distance(p, vec2f(near) + 0.5)));
  }
  let edge = max(pixel * 0.5, blur * 1.5);
  let faint = 0.148 / (0.148 + blur * blur * 0.55);
  var ink = 0.0;
  for (var j = -2; j <= 2; j++) {
    for (var i = -2; i <= 2; i++) {
      let c = near + vec2i(i, j);
      let d = distance(p, vec2f(c) + 0.5);
      if (d < 0.385 + edge) { ink += dotOf(i32(n + 0.5), c.x, c.y) * (1.0 - smoothstep(0.385 - edge, 0.385 + edge, d)) * faint; }
    }
  }
  return min(ink, 1.0);
}

/** One place: the old figure rises out of focus, the new one comes into it from below. */
fn place(old: f32, new_: f32, roll: f32, p: vec2f, pixel: f32) -> f32 {
  let unfocused = (1.0 - uniforms.digits) * 0.9;
  if (roll >= 1.0) { return digit(new_, p, unfocused, pixel); }
  let gone = digit(old, p + vec2f(0.0, 3.2 * roll), 0.9 * roll + unfocused, pixel) * (1.0 - smoothstep(0.1, 0.95, roll));
  let left = 1.0 - roll;
  let come = digit(new_, p - vec2f(0.0, 2.8 * left), 0.9 * left + unfocused, pixel) * smoothstep(0.05, 0.8, roll);
  return min(gone + come, 1.0);
}

fn shade(uv: vec2f) -> vec4f {
  let u = uniforms;
  let R = nsh.size.x * 0.5 * ${REACH};
  let q = (uv - 0.5) * nsh.size;
  let p = q / R;
  let pixel = 1.0 / (R * nsh.scale);
  let r = length(p);

  // The shadow the disc casts: near and tight, far and soft.
  let far = length(p - vec2f(0.0, 0.085)) - 0.97;
  let close = length(p - vec2f(0.0, 0.015)) - 1.0;
  let shadow = 0.13 * pow(1.0 - smoothstep(-0.13, 0.2, far), 1.7) + 0.05 * (1.0 - smoothstep(-0.02, 0.035, close));
  if (r > 1.02) { return vec4f(0.10, 0.10, 0.12, shadow * u.disc); }

  let body = clamp(0.5 + (1.0 - r) / pixel, 0.0, 1.0);
  var c = vec3f(mix(0.985, 0.962, uv.y));
  c = mix(c, vec3f(1.0), smoothstep(0.985, 0.998, r) * smoothstep(0.35, -0.9, p.y));
  // The inner disc lies a little deeper: its upper edge shades it, its lower one catches the light.
  let deep = clamp(0.5 + (0.69 - r) / pixel, 0.0, 1.0);
  let lip = exp(-(0.69 - r) * 26.0);
  let well = vec3f(0.945) - 0.035 * lip * smoothstep(0.2, -0.8, p.y);
  c = mix(c, well, deep);
  c = mix(c, vec3f(1.0), 0.9 * exp(-abs(r - 0.694) * 220.0) * smoothstep(-0.1, 0.7, p.y));

  // The present: where it stands, or under the finger, on the turn nearest to where the hand last was.
  let finger = vec2f(u.x, u.y) - nsh.size * 0.5;
  var hand = turnOf(finger) * 60.0;
  hand = clamp(hand + 60.0 * round((u.last - hand) / 60.0), 0.0, 59.0);
  let at = mix(u.at, hand, u.held);

  let ink = mix(vec3f(0.066), vec3f(0.60), u.rest);
  if (r > 0.76) {
    let along = fract(turnOf(p) + 1.0) * 60.0;
    let k = round(along) % 60.0;
    let a = k / 60.0 * TAU;
    // A swelling: steep before its head, long behind it. And under the finger, to both sides.
    let head = mix(u.origin - 1.0, 68.0, u.wave);
    let behind = head - k;
    var swell = 0.0;
    if (u.wave > 0.0 && u.wave < 1.0 && k >= u.origin) { swell = smoothstep(-1.0, 0.0, behind) * exp(-max(behind, 0.0) * 0.42); }
    let away = abs(k - at); let turn = min(away, 60.0 - away);
    swell = max(swell, u.held * exp(-turn * turn * 0.07));
    let fifth = select(0.0, 1.0, k % 5.0 < 0.5);
    let size = (mix(0.0118, 0.0205, fifth) + 0.0135 * swell) * smoothstep(0.35, 1.15, turn);
    let center = vec2f(sin(a), -cos(a)) * (${RING} + 0.022 * swell);
    let d = distance(p, center) - size;
    let shown = clamp(u.pale * 66.0 - k, 0.0, 1.0);
    let ahead = clamp(k - at + 0.5, 0.0, 1.0) * clamp(u.dark * (66.0 - at) - (k - at), 0.0, 1.0);
    let left = mix(ahead, clamp(at - k + 0.5, 0.0, 1.0), u.up);
    let paint = mix(vec3f(0.80, 0.80, 0.815), ink, left);
    c = mix(c, paint, clamp(0.5 - d / pixel, 0.0, 1.0) * max(shown, left));

    let now = at / 60.0 * TAU;
    let o = distance(p, vec2f(sin(now), -cos(now)) * (${RING} + 0.022 * u.held));
    let big = 0.044 * u.present * (1.0 + 0.3 * u.held);
    let glow = exp(-max(o - big, 0.0) * 34.0) * 0.42 * min(u.present, 1.0) * (1.0 - 0.45 * u.rest);
    c = mix(c, u.accent, max(glow, clamp(0.5 - (o - big) / pixel, 0.0, 1.0)));
  } else if (abs(p.y) < 0.36 && abs(p.x) < 0.68) {
    let g = p / ${PITCH};
    let fine = pixel / ${PITCH};
    let y = g.y + 3.5;
    var lit = 0.0;
    if (g.x < -7.5) { lit = place(u.old0, u.new0, u.roll0, vec2f(g.x + 13.0, y), fine); }
    else if (g.x < -1.3) { lit = place(u.old1, u.new1, u.roll1, vec2f(g.x + 7.0, y), fine); }
    else if (g.x > 7.5) { lit = place(u.old3, u.new3, u.roll3, vec2f(g.x - 8.0, y), fine); }
    else if (g.x > 1.3) { lit = place(u.old2, u.new2, u.roll2, vec2f(g.x - 2.0, y), fine); }
    else {
      let soft = max(fine * 0.5, 1.3 * (1.0 - u.digits));
      let d = min(distance(g, vec2f(0.0, -1.5)), distance(g, vec2f(0.0, 1.5)));
      lit = 1.0 - smoothstep(0.55 - soft, 0.55 + soft, d);
    }
    c = mix(c, ink, lit * u.digits);
  }
  let over = body * u.disc;
  let under = shadow * u.disc * (1.0 - body);
  let alpha = over + under;
  return vec4f((c * over + vec3f(0.10, 0.10, 0.12) * under) / max(alpha, 0.001), alpha);
}
`;

// ---------------------------------------------------------------------------------
// The dial: what the shader reads, and what moves it

const ACCENT = "#ff5f1a";
/** Orange that can be read as small letters on the disc. */
const ACCENT_TEXT = "#c2410c";

function createDial(seconds: number, at: number, up = 0) {
  const value = (v = 0) => createAnimatedValue(v);
  const figures = (s: number) => [Math.floor(s / 600), Math.floor(s / 60) % 10, Math.floor((s % 60) / 10), s % 10];
  let shown = figures(seconds);
  let opened = 0;
  const old = shown.map((n) => value(n));
  const next = shown.map((n) => value(n));
  const roll = shown.map(() => value(1));
  const dial = {
    at: value(at),
    last: value(at),
    x: value(),
    y: value(),
    held: value(),
    wave: value(),
    origin: value(),
    disc: value(),
    pale: value(),
    dark: value(),
    present: value(),
    digits: value(),
    rest: value(),
  };
  const to = (v: AnimatedValue, target: number, duration: number) => {
    if (reduceMotion()) v.set(target);
    else void v.timing(target, { duration, easing: "easeOut" });
  };
  return {
    ...dial,
    uniforms: {
      ...dial,
      old0: old[0], old1: old[1], old2: old[2], old3: old[3],
      new0: next[0], new1: next[1], new2: next[2], new3: next[3],
      roll0: roll[0], roll1: roll[1], roll2: roll[2], roll3: roll[3],
      accent: ACCENT,
      up,
    },
    /** Only the figures that change roll. */
    show(s: number, duration = 240) {
      const now = figures(s);
      now.forEach((n, i) => {
        if (n === shown[i]) return;
        old[i].set(shown[i]);
        next[i].set(n);
        roll[i].set(reduceMotion() ? 1 : 0);
        if (!reduceMotion()) void roll[i].timing(1, { duration, easing: Easing.out(Easing.quad) });
      });
      shown = now;
    },
    /** A wave from a dot on to the top. */
    swell(from: number, duration = 640) {
      // Not while the ring is being built up.
      if (reduceMotion() || Date.now() - opened < 900) return;
      dial.origin.set(from);
      dial.wave.set(0);
      void dial.wave.timing(1, { duration, easing: Easing.in(Easing.poly(1.6)) });
    },
    move(to_: number) {
      if (reduceMotion()) dial.at.set(to_);
      else void dial.at.spring(to_, { stiffness: 260, damping: 21 });
    },
    quiet: (on: boolean) => to(dial.rest, on ? 1 : 0, 260),
    open(complete = false) {
      opened = Date.now();
      // A wave still on its way would run on over the empty ring.
      dial.wave.set(1);
      for (const v of [dial.disc, dial.pale, dial.dark, dial.present, dial.digits]) v.set(complete || reduceMotion() ? 1 : 0);
      if (complete || reduceMotion()) return;
      const run = (v: AnimatedValue, after: number, duration: number, easing: "easeOut" | "linear" = "easeOut") => Animated.sequence([Animated.delay(after), Animated.timing(v, { toValue: 1, duration, easing })]);
      Animated.parallel([
        run(dial.disc, 0, 260),
        run(dial.pale, 20, 360),
        run(dial.digits, 250, 340),
        run(dial.dark, 250, 460, "linear"),
        Animated.sequence([Animated.delay(660), Animated.spring(dial.present, { toValue: 1, stiffness: 420, damping: 17 })]),
      ]).start();
    },
    /** Begun anew: the dark dots go back to the present and are laid out again, while the digits are out of focus. */
    anew() {
      if (reduceMotion()) return;
      opened = Date.now();
      const again = (v: AnimatedValue, low: number, wait: number, then: ReturnType<typeof Animated.timing>) =>
        Animated.sequence([Animated.timing(v, { toValue: low, duration: 130, easing: "easeOut" }), Animated.delay(wait), then]);
      Animated.parallel([
        again(dial.digits, 0.3, 0, Animated.timing(dial.digits, { toValue: 1, duration: 340, easing: "easeOut" })),
        again(dial.dark, 0, 0, Animated.timing(dial.dark, { toValue: 1, duration: 460, easing: "linear" })),
        again(dial.present, 0, 410, Animated.spring(dial.present, { toValue: 1, stiffness: 420, damping: 17 })),
      ]).start();
    },
  };
}
type Dial = ReturnType<typeof createDial>;

// ---------------------------------------------------------------------------------
// The timer

const HOUR = 3600;
const dotAt = (seconds: number) => 60 - seconds / 60;
const words = (seconds: number) => {
  const [m, s] = [Math.floor(seconds / 60), seconds % 60];
  return [m > 0 && `${m} ${m === 1 ? "minute" : "minutes"}`, (s > 0 || m === 0) && `${s} ${s === 1 ? "second" : "seconds"}`].filter(Boolean).join(" ");
};
const clock = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

type Mode = "ready" | "running" | "paused" | "done";

const SESSIONS = [
  { name: "Deep work", minutes: 35 },
  { name: "Reading", minutes: 20 },
  { name: "Long haul", minutes: 50 },
  { name: "Short break", minutes: 5 },
];

/** What a cancel or another session took away. */
interface Before {
  ms: number;
  mode: Mode;
  set: number;
  session: number;
}

function createTimer(left: number) {
  const mode = signal<Mode>("running");
  /** Seconds left, as shown: one that has begun counts. */
  const rest = signal(left);
  const session = signal(0);
  const undo = signal<Before | undefined>(undefined);
  const holding = signal(false);
  const dial = createDial(left, dotAt(left));
  /** What it is set to, in seconds; while it runs the moment it ends, otherwise what is left, in milliseconds. */
  let set = SESSIONS[0].minutes * 60;
  let end = Date.now() + left * 1000;
  let ms = left * 1000;
  /** The end that is shown. */
  const ends = signal(end);
  let next: ReturnType<typeof setTimeout> | undefined;
  let forget: ReturnType<typeof setTimeout> | undefined;

  const now = () => (mode() === "running" ? Math.max(0, end - Date.now()) : ms);
  const put = (seconds: number, duration?: number) => {
    rest.set(seconds);
    dial.show(seconds, duration);
  };
  /** Looks at the clock, says what is left, and sleeps until that changes. */
  const look = () => {
    clearTimeout(next);
    if (holding() || mode() === "done") return;
    if (mode() !== "running") {
      // It would end later with every minute that it waits.
      ends.set(Date.now() + ms);
      next = setTimeout(look, 60_010 - (Date.now() % 60_000));
      return;
    }
    const seconds = Math.ceil(now() / 1000);
    if (seconds !== rest()) {
      if (rest() - seconds > 1) dial.move(dotAt(seconds));
      else dial.at.set(dotAt(seconds));
      put(seconds);
      if (seconds === 0) {
        mode.set("done");
        ms = 0;
        dial.swell(0, 1500);
        announce(`${SESSIONS[session()].name} is done`);
        return;
      }
      dial.swell(dotAt(seconds));
      if (seconds === 300 || seconds === 60) announce(`${words(seconds)} left`);
    }
    next = setTimeout(look, now() - (seconds - 1) * 1000 + 4);
  };
  /** Goes on, or stands, with so many milliseconds left. */
  const go = (to: Mode, left: number) => {
    ms = left;
    end = Date.now() + left;
    ends.set(end);
    mode.set(to);
    dial.quiet(to === "paused" || to === "ready");
    const seconds = Math.ceil(left / 1000);
    if (seconds !== rest()) put(seconds);
    dial.move(dotAt(seconds));
    look();
  };
  /** Another time, from the ring, the keys or a button. */
  const change = (left: number) => {
    const to = mode() === "done" ? "ready" : mode();
    if (to === "ready") set = Math.ceil(left / 1000);
    go(to, left);
  };
  const keep = (last?: Before) => {
    clearTimeout(forget);
    undo.set(last);
    if (last) forget = setTimeout(() => undo.set(undefined), 8000);
  };
  const before = (): Before | undefined => (mode() === "done" ? undefined : { ms: now(), mode: mode(), set, session: session() });
  // Back from the background, where timers sleep or limp.
  effect(() => {
    if (lifecycle() !== "background") untracked(look);
  });
  cleanup(() => (clearTimeout(next), clearTimeout(forget)));

  /** The ring in the hand: where the finger took it, what was left then, and the dot it is at now. */
  let began = { x: 0, y: 0, ms: 0, moved: false };
  let turned = 0;
  /** The dot a finger is at, on the turn nearest to where it was. */
  const dotUnder = (x: number, y: number, size: number) => {
    const raw = (Math.atan2(x - size / 2, size / 2 - y) / (2 * Math.PI)) * 60;
    return raw + 60 * Math.round((turned - raw) / 60);
  };
  const turn = (x: number, y: number, size: number) => {
    // Past the top it stops instead of beginning again.
    turned = Math.min(59, Math.max(0, dotUnder(x, y, size)));
    dial.last.set(turned);
    const seconds = 60 * (60 - Math.round(turned));
    if (seconds !== rest()) put(seconds, 130);
    ends.set(Date.now() + seconds * 1000);
  };

  return {
    mode, rest, ends, undo, holding, session, dial,
    toggle() {
      if (holding()) return;
      if (mode() === "running") {
        go("paused", now());
        announce(`Paused, ${words(rest())} left`);
        return;
      }
      keep();
      if (mode() !== "paused") dial.anew();
      go("running", mode() === "done" ? set * 1000 : ms);
      announce(`Running, ends at ${clock(end)}`);
    },
    more() {
      if (holding() || rest() >= HOUR) return;
      const left = Math.min(HOUR * 1000, now() + 60_000);
      if (mode() === "done") go("running", left);
      else change(left);
      dial.swell(dotAt(rest()), 380);
      announce(`${words(rest())} left`);
    },
    /** To the next whole minute and on; never below one. */
    step(minutes: number) {
      if (holding()) return;
      const to = (minutes > 0 ? Math.floor(rest() / 60) : Math.ceil(rest() / 60)) + minutes;
      if (to >= 1 || rest() > 60) change(Math.min(60, Math.max(1, to)) * 60_000);
    },
    to(minutes: number) {
      if (!holding()) change(minutes * 60_000);
    },
    choose(i: number) {
      if (holding()) return;
      keep(before());
      session.set(i);
      set = SESSIONS[i].minutes * 60;
      go("ready", set * 1000);
      announce(`${SESSIONS[i].name}, ${SESSIONS[i].minutes} minutes, ready`);
    },
    cancel() {
      if (holding() || mode() === "ready") return;
      keep(before());
      go("ready", set * 1000);
      announce(undo() ? "Cancelled. Undo is in the same place." : "Ready");
    },
    restore() {
      const last = undo();
      if (!last) return;
      keep();
      set = last.set;
      session.set(last.session);
      go(last.mode, last.ms);
      announce(`Back, ${words(rest())} left`);
    },
    take(x: number, y: number, size: number) {
      if (holding()) return;
      const away = Math.hypot(x - size / 2, y - size / 2) / ((size / 2) * REACH);
      if (away < 0.72 || away > 1.1) return;
      began = { x, y, ms: now(), moved: false };
      // Taken at the present it goes on from there, also just past the top; taken elsewhere it starts there.
      turned = dotAt(rest());
      const under = dotUnder(x, y, size);
      if (Math.abs(under - turned) > 6) turned = Math.min(59, (under + 60) % 60);
      dial.last.set(turned);
      dial.x.set(x);
      dial.y.set(y);
      holding.set(true);
      clearTimeout(next);
      if (reduceMotion()) dial.held.set(1);
      else void dial.held.spring(1, { stiffness: 420, damping: 36 });
    },
    drag(x: number, y: number, size: number) {
      if (!holding()) return;
      began.moved ||= Math.hypot(x - began.x, y - began.y) > 3;
      if (began.moved) turn(x, y, size);
    },
    let() {
      if (!holding()) return;
      holding.set(false);
      if (reduceMotion()) dial.held.set(0);
      else void dial.held.spring(0, { stiffness: 300, damping: 30 });
      if (began.moved) {
        dial.at.set(turned);
        keep();
        change(rest() * 1000);
        announce(words(rest()));
      } else {
        // Only touched: what is left is what it was, less the moment it was held.
        end = Date.now() + began.ms;
        look();
      }
    },
  };
}
type Timer = ReturnType<typeof createTimer>;

// ---------------------------------------------------------------------------------
// Look

const PAPER = "#ececeb";
const INK = "#111111";
const GRAY = "#66666a";
const LIFT = "0 1px 2px rgba(20,20,25,0.05), 0 6px 16px rgba(20,20,25,0.08)";
const FOCUS: ViewStyle = { outlineWidth: 2, outlineStyle: "solid", outlineColor: INK, outlineOffset: 3 };

/** How large the phone is drawn: 1 on a phone, less where a low stage leaves it little room. */
const unit = signal(1);
const u = (points: number) => points * unit();
/** The room at the left and right of what stands in the drawing's width. */
const side = signal(20);
/** Small letters, a little larger than drawn elsewhere: they shrink with all the rest. */
const mono = (size = 13): TextStyle => {
  const at = u(size);
  return { fontFamily: "ui-monospace, Menlo, Consolas, monospace", fontSize: at, lineHeight: at * 1.34, color: GRAY };
};
const sans = (size: number, line: number, color = INK): TextStyle => ({ fontSize: u(size), lineHeight: u(line), color });
const calm = <T,>(motion: T, still: T) => (reduceMotion() ? still : motion);
/** The app opens complete, as its picture shows it. What comes later is built up. */
let complete = true;
const appear = (enter: NonNullable<Parameters<typeof createMotion>[0]>["enter"], delay = 0): { style: ViewStyle } => (complete ? { style: {} } : createMotion({ enter, delay }));
/**
 * The scale of what shrinks under a finger, while it is let alone. Not quite 1: a view that has no transform yet
 * costs a browser two or three frames when it gets its first, in the middle of the press.
 */
const REST = 0.9999;
const fade = (ms: number): ViewStyle => ({ transitionProperty: "opacity, transform", transitionDuration: calm(ms, 0) });

const ICONS = {
  close: "M7 7L17 17M17 7L7 17",
  undo: "M9 6L5 10L9 14M5 10H14.5A4 4 0 0 1 14.5 18H11",
  plus: "M12 6V18M6 12H18",
  down: "M7 10L12 15L17 10",
  check: "M6 12.5L10.2 16.5L18 8",
  bell: "M6 16.5H18L16.6 14.4V10.5A4.6 4.6 0 0 0 7.4 10.5V14.4ZM10.4 19.2H13.6",
  world: "M4 12A8 8 0 1 0 20 12A8 8 0 1 0 4 12M4.5 9.5H19.5M4.5 14.5H19.5M12 4C8.6 8 8.6 16 12 20C15.4 16 15.4 8 12 4",
  alarm: "M5.5 13A6.5 6.5 0 1 0 18.5 13A6.5 6.5 0 1 0 5.5 13M12 9.5V13L14.4 14.6M3.6 7.2L6.6 4.4M20.4 7.2L17.4 4.4",
  timer: "M7 4H17M7 20H17M8 4V7.5L12 12L16 7.5V4M8 20V16.5L12 12L16 16.5V20",
  watch: "M5.5 13.5A6.5 6.5 0 1 0 18.5 13.5A6.5 6.5 0 1 0 5.5 13.5M12 10V13.5M10 3.6H14M12 3.6V7M17.4 7.6L18.8 6.2",
};
type IconName = keyof typeof ICONS;
function Icon(props: { name: IconName; color: string; size: number }) {
  return (
    <Canvas
      accessibilityElementsHidden
      style={{ width: props.size, height: props.size }}
      draw={(cx, { width }) => {
        cx.scale(width / 24, width / 24);
        cx.lineWidth = 1.7;
        cx.lineCap = "round";
        cx.lineJoin = "round";
        cx.strokeStyle = props.color;
        cx.stroke(new Path2D(ICONS[props.name]));
      }}
    />
  );
}
/** Two icons in one place, the one that goes turning into the one that comes. */
function TwoIcons(props: { first: IconName; second: IconName; other: boolean; size: number }) {
  const layer = (on: boolean, turn: string): ViewStyle => ({ position: "absolute", opacity: on ? 1 : 0, scale: on ? 1 : 0.6, rotate: on ? "0deg" : turn, ...fade(200) });
  return (
    <View accessibilityElementsHidden style={{ width: props.size, height: props.size }}>
      <View style={layer(!props.other, "45deg")}><Icon name={props.first} color={INK} size={props.size} /></View>
      <View style={layer(props.other, "-45deg")}><Icon name={props.second} color={INK} size={props.size} /></View>
    </View>
  );
}

/** A time of day in small dots. */
function DotTime(props: { time: string; pitch: number; on: boolean }) {
  return (
    <Canvas
      accessibilityElementsHidden
      style={{ width: props.pitch * 25, height: props.pitch * 7, opacity: props.on ? 1 : 0.28, ...fade(220) }}
      draw={(cx) => {
        const pitch = props.pitch;
        cx.fillStyle = INK;
        cx.beginPath();
        const dot = (x: number, y: number, r: number) => {
          cx.moveTo((x + r) * pitch, y * pitch);
          cx.arc(x * pitch, y * pitch, r * pitch, 0, Math.PI * 2);
        };
        [...props.time.replace(":", "")].forEach((n, i) => {
          const left = [0, 6, 14, 20][i];
          [...FONT[+n]].forEach((d, k) => d === "#" && dot(left + (k % 5) + 0.5, Math.floor(k / 5) + 0.5, 0.42));
        });
        dot(12.5, 2.2, 0.5);
        dot(12.5, 4.8, 0.5);
        cx.fill();
      }}
    />
  );
}

/** Words that give way to others in the same place: the old ones are gone before the new ones are read. */
function Swap(props: { words: string[]; shown: string; accent?: string }) {
  return (
    <View accessibilityElementsHidden style={{ height: mono().lineHeight, alignSelf: "stretch" }}>
      {props.words.map((word) => {
        const on = () => props.shown === word;
        return (
          <Text
            style={{
              ...mono(),
              position: "absolute",
              left: 0,
              right: 0,
              textAlign: "center",
              letterSpacing: u(1.4),
              color: word === props.accent ? ACCENT_TEXT : GRAY,
              opacity: on() ? 1 : 0,
              scale: on() ? 1 : 0.92,
              ...fade(on() ? 170 : 90),
              transitionDelay: on() ? calm(70, 0) : 0,
            }}
          >
            {word}
          </Text>
        );
      })}
    </View>
  );
}

/** One letter that fades over into the next. */
function Letter(props: { value: string }) {
  const sides = [signal(props.value), signal("")];
  const front = signal(0);
  effect(() => {
    const value = props.value;
    untracked(() => {
      if (sides[front()]() === value) return;
      sides[1 - front()].set(value);
      front.set(1 - front());
    });
  });
  return (
    <View>
      <Text style={{ ...mono(), opacity: 0 }}>0</Text>
      {sides.map((side, i) => (
        <Text style={{ ...mono(), position: "absolute", left: 0, top: 0, opacity: front() === i ? 1 : 0, ...fade(180) }}>{side()}</Text>
      ))}
    </View>
  );
}

const LABELS: Record<Mode, string> = { ready: "READY", running: "REMAINING", paused: "PAUSED", done: "DONE" };
const SPOKEN: Record<Mode, string> = { ready: "Ready", running: "Running", paused: "Paused", done: "Done" };
const RING_KEYS: Record<string, number> = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 5, PageDown: -5 };

function Face(props: { timer: Timer; radius: number }) {
  const { timer } = props;
  const size = () => (props.radius * 2) / REACH;
  // It is built up each time one comes to it, and let go of when one leaves.
  timer.dial.open(complete);
  cleanup(timer.let);
  const enter = appear({ duration: 260, easing: "easeOut", keyframes: { opacity: [0, 1] } });
  // The one thing no picture can know: it comes in by itself.
  const ends = createMotion({ enter: { duration: 260, easing: "easeOut", keyframes: { opacity: [0, 1] } }, delay: complete ? 250 : 0 });
  /** The finger that holds the ring, and the ring's corner on the page. */
  let hand: { id: number | string; x: number; y: number } | undefined;
  const move = (e: GestureResponderEvent, then: Timer["drag"]) => {
    if (hand?.id === e.identifier) then(e.pageX - hand.x, e.pageY - hand.y, size());
  };
  const lift = (e: GestureResponderEvent) => {
    if (hand?.id !== e.identifier) return;
    hand = undefined;
    timer.let();
  };
  const minutes = () => {
    const m = Math.ceil(timer.rest() / 60);
    return `${m} ${m === 1 ? "minute" : "minutes"}`;
  };
  return (
    <View style={{ width: props.radius * 2, height: props.radius * 2 }}>
      <Shader
        testID="ring"
        source={DIAL}
        uniforms={timer.dial.uniforms}
        role="adjustable"
        focusable
        accessibilityLabel="Time left"
        accessibilityValue={{ min: 0, max: 60, now: Math.ceil(timer.rest() / 60), text: minutes() }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={(e) => timer.step(e.actionName === "increment" ? 1 : -1)}
        captureKeys={[...Object.keys(RING_KEYS), "Home", "End", "Space"]}
        onKeyDown={(e) => {
          if (e.key in RING_KEYS) timer.step(RING_KEYS[e.key]);
          else if (e.key === "Home") timer.to(1);
          else if (e.key === "End") timer.to(60);
          else if (e.key === " " && !e.repeat) timer.toggle();
        }}
        pan={{ x: timer.dial.x, y: timer.dial.y }}
        onTouchStart={(e) => {
          if (hand) return;
          hand = { id: e.identifier, x: e.pageX - e.locationX, y: e.pageY - e.locationY };
          move(e, timer.take);
        }}
        onTouchMove={(e) => move(e, timer.drag)}
        onTouchEnd={lift}
        onTouchCancel={lift}
        focusVisibleStyle={{ outlineWidth: 2, outlineStyle: "solid", outlineColor: INK, outlineOffset: -size() * 0.088 }}
        style={{ position: "absolute", left: props.radius - size() / 2, top: props.radius - size() / 2, width: size(), height: size(), borderRadius: size() / 2, cursor: "grab" }}
      />
      <View style={{ pointerEvents: "none", position: "absolute", left: 0, right: 0, top: props.radius * 0.66 - u(8), ...enter.style }}>
        <Swap words={[...Object.values(LABELS), "SET"]} shown={timer.holding() ? "SET" : LABELS[timer.mode()]} accent="PAUSED" />
      </View>
      <View
        accessibilityElementsHidden
        style={{ pointerEvents: "none", position: "absolute", left: 0, right: 0, top: props.radius * 1.41 - u(8), flexDirection: "row", justifyContent: "center", alignItems: "center", ...ends.style }}
      >
        <Icon name="bell" color={GRAY} size={u(16)} />
        <Text style={{ ...mono(), marginLeft: u(6), marginRight: u(7) }}>{timer.mode() === "done" ? "Ended" : "Ends"}</Text>
        {[0, 1, 2, 3, 4].map((i) => (
          <Letter value={clock(timer.ends())[i]} />
        ))}
      </View>
      <View
        accessible
        role="timer"
        accessibilityLabel={timer.mode() === "done" ? `Done, ended at ${clock(timer.ends())}` : `${SPOKEN[timer.mode()]}, ${minutes()} left, ends at ${clock(timer.ends())}`}
        style={{ pointerEvents: "none", position: "absolute", left: props.radius * 0.35, top: props.radius * 0.7, width: props.radius * 1.3, height: props.radius * 0.6 }}
      />
    </View>
  );
}

/** A round button. A ring leaves it as it is pressed. */
function Round(props: { label: string; size: number; delay: number; main?: boolean; quiet?: boolean; disabled?: boolean; onPress: () => void; children: JSX.Element }) {
  const ping = createAnimatedValue(1);
  const enter = appear({ duration: 300, easing: "easeOut", keyframes: { opacity: [0, 1], scale: [0.88, 1] } }, props.delay);
  return (
    <View style={{ width: props.size, height: props.size, ...enter.style }}>
      <View
        style={{
          position: "absolute",
          width: props.size,
          height: props.size,
          borderRadius: props.size / 2,
          borderWidth: 2,
          borderColor: "#9b9b9f",
          pointerEvents: "none",
          opacity: ping.interpolate({ inputRange: [0, 0.6, 1], outputRange: [0.7, 0.4, 0] }),
          scale: ping.interpolate({ inputRange: [0, 1], outputRange: [0.86, 1.62] }),
        }}
      />
      <Button
        accessibilityLabel={props.label}
        disabled={props.disabled}
        hitSlop={Math.max(0, (44 - props.size) / 2)}
        onPress={() => {
          if (!reduceMotion() && !props.quiet) {
            ping.set(0);
            void ping.timing(1, { duration: 520, easing: "easeOut" });
          }
          props.onPress();
        }}
        style={{
          width: props.size,
          height: props.size,
          borderRadius: props.size / 2,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: props.main ? ACCENT : "#ffffff",
          boxShadow: props.main ? "0 8px 22px rgba(255,95,26,0.34)" : LIFT,
          scale: REST,
          transitionProperty: "transform, opacity, colors",
          transitionDuration: calm(260, 0),
          transitionTimingFunction: calm("spring(420, 24, 1)", "linear"),
        }}
        hoverStyle={{ backgroundColor: props.main ? "#f5540f" : "#f8f8f8" }}
        activeStyle={{ scale: calm(0.88, 1), backgroundColor: props.main ? "#ec4f0c" : "#f1f1f1" }}
        disabledStyle={{ opacity: 0.45 }}
        focusVisibleStyle={FOCUS}
      >
        {props.children}
      </Button>
    </View>
  );
}

/** Pause and play, one turning into the other. */
function PlayPause(props: { playing: boolean; size: number }) {
  const layer = (on: boolean, turn: string): ViewStyle => ({ position: "absolute", width: props.size, height: props.size, opacity: on ? 1 : 0, rotate: on ? "0deg" : turn, scale: on ? 1 : 0.5, ...fade(200) });
  return (
    <View accessibilityElementsHidden style={{ width: props.size, height: props.size }}>
      <Canvas
        style={layer(props.playing, "40deg")}
        draw={(cx, { width: w }) => {
          cx.fillStyle = "#ffffff";
          cx.beginPath();
          cx.roundRect(w * 0.27, w * 0.2, w * 0.15, w * 0.6, w * 0.045);
          cx.roundRect(w * 0.58, w * 0.2, w * 0.15, w * 0.6, w * 0.045);
          cx.fill();
        }}
      />
      <Canvas
        style={layer(!props.playing, "-40deg")}
        draw={(cx, { width: w }) => {
          cx.fillStyle = cx.strokeStyle = "#ffffff";
          cx.lineJoin = "round";
          cx.lineWidth = w * 0.08;
          cx.beginPath();
          cx.moveTo(w * 0.34, w * 0.24);
          cx.lineTo(w * 0.78, w * 0.5);
          cx.lineTo(w * 0.34, w * 0.76);
          cx.closePath();
          cx.fill();
          cx.stroke();
        }}
      />
    </View>
  );
}

/** The other sessions, behind the arrow beside the title. */
function Sessions(props: { timer: Timer }) {
  const { timer } = props;
  const away: ViewStyle = calm<ViewStyle>({ opacity: 0, scale: 0.94, translate: [0, -6] }, { opacity: 0 });
  return (
    <Menu
      align="end"
      offset={8}
      popupStyle={{ minWidth: 212, padding: 6, borderRadius: 20, backgroundColor: "#ffffff", boxShadow: "0 14px 40px rgba(20,20,25,0.18), 0 1px 3px rgba(20,20,25,0.08)", transformOrigin: "top right", ...fade(160) }}
      popupStartingStyle={away}
      popupEndingStyle={away}
      backdropStyle={{ backgroundColor: "rgba(17,17,17,0.28)" }}
      trigger={
        <View
          role="button"
          accessibilityLabel={`Session, ${SESSIONS[timer.session()].name}`}
          hitSlop={6}
          style={{ width: u(36), height: u(36), borderRadius: u(18), alignItems: "center", justifyContent: "center", backgroundColor: "#ffffff", boxShadow: LIFT, transitionProperty: "colors", transitionDuration: 140 }}
          hoverStyle={{ backgroundColor: "#f8f8f8" }}
          activeStyle={{ backgroundColor: "#f1f1f1" }}
          focusVisibleStyle={FOCUS}
        >
          <Icon name="down" color={INK} size={u(20)} />
        </View>
      }
    >
      {SESSIONS.map((session, i) => (
        <MenuItem
          role="menuitemradio"
          checked={timer.session() === i}
          accessibilityLabel={`${session.name}, ${session.minutes} minutes`}
          onSelect={() => timer.choose(i)}
          style={{ height: 46, borderRadius: 14, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", gap: 10 }}
          hoverStyle={{ backgroundColor: "#f2f2f2" }}
          focusStyle={{ backgroundColor: "#f2f2f2" }}
          activeStyle={{ backgroundColor: "#eaeaea" }}
        >
          <View style={{ opacity: timer.session() === i ? 1 : 0 }}><Icon name="check" color={ACCENT_TEXT} size={18} /></View>
          <Text style={{ flex: 1, fontSize: 16, lineHeight: 21, fontWeight: "500", color: INK }}>{session.name}</Text>
          <Text style={{ fontFamily: mono().fontFamily, fontSize: 13, lineHeight: 18, color: GRAY }}>{session.minutes} min</Text>
        </MenuItem>
      ))}
    </Menu>
  );
}

// ---------------------------------------------------------------------------------
// Alarms

interface Alarm {
  name: string;
  time: string;
  days: string;
  spoken: string;
}
const ALARMS: Alarm[] = [
  { name: "First light", time: "06:20", days: "M T W T F", spoken: "Monday to Friday" },
  { name: "Swim", time: "07:45", days: "T T S", spoken: "Tuesday, Thursday and Saturday" },
  { name: "Tea break", time: "15:30", days: "Every day", spoken: "every day" },
  { name: "Lights out", time: "22:40", days: "Every day", spoken: "every day" },
];
/** What the plus adds, one after another. */
const MORE: Alarm[] = [
  { name: "Lunch walk", time: "12:15", days: "M T W T F", spoken: "Monday to Friday" },
  { name: "Call home", time: "18:30", days: "S", spoken: "Sunday" },
];

function createAlarms() {
  const all = signal(ALARMS);
  const on = signal<Record<string, boolean>>({ "First light": true, Swim: true, "Tea break": false, "Lights out": false });
  /** The one just added, for as long as it can be taken back. */
  const added = signal<string | undefined>(undefined);
  let forget: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(forget));
  const move = () => !reduceMotion() && LayoutAnimation.configureNext({ duration: 240, update: { type: "easeInEaseOut" }, delete: { type: "easeOut", property: "opacity", duration: 140 } });
  return {
    all, on, added,
    count: () => all().filter((a) => on()[a.name]).length,
    full: () => all().length === ALARMS.length + MORE.length,
    set: (name: string, to: boolean) => on.set({ ...on(), [name]: to }),
    /** Adds the next one, or takes back the one just added. */
    plus() {
      clearTimeout(forget);
      const last = added();
      if (last) {
        move();
        added.set(undefined);
        all.set(all().filter((a) => a.name !== last));
        announce(`${last} removed`);
        return;
      }
      const next = MORE.find((a) => !all().includes(a));
      if (!next) return;
      all.set([...all(), next]);
      on.set({ ...on(), [next.name]: true });
      added.set(next.name);
      forget = setTimeout(() => added.set(undefined), 6000);
      announce(`${next.name}, ${next.time}, added`);
    },
  };
}
type Alarms = ReturnType<typeof createAlarms>;

function AlarmCard(props: { alarm: Alarm; alarms: Alarms; size: number; delay: number; onFocus?: () => void }) {
  const enter = appear({ duration: 420, easing: "easeOut", keyframes: { opacity: [0, 1], translateX: [34, 0] } }, props.delay);
  const on = () => props.alarms.on()[props.alarm.name];
  const pill = () => ({ width: u(44), height: u(26) });
  return (
    <View style={{ width: props.size, height: props.size * 0.98, borderRadius: u(22), padding: props.size * 0.092, backgroundColor: "#ffffff", boxShadow: "0 4px 14px rgba(20,20,25,0.045)", ...enter.style }}>
      <Switch
        checked={on()}
        onChange={({ checked }) => props.alarms.set(props.alarm.name, checked)}
        onFocusIn={() => props.onFocus?.()}
        accessibilityLabel={`${props.alarm.name}, ${props.alarm.time}, ${props.alarm.spoken}`}
        style={{ alignSelf: "flex-start", borderRadius: u(13), padding: u(9), margin: u(-9), scale: REST, transitionProperty: "transform", transitionDuration: calm(140, 0) }}
        activeStyle={{ scale: calm(0.92, 1) }}
        focusVisibleStyle={{ ...FOCUS, outlineOffset: -6 }}
        trackStyle={{ ...pill(), borderRadius: u(13), backgroundColor: on() ? INK : "#e9e9eb", transitionProperty: "colors", transitionDuration: 200 }}
        thumbStyle={{ width: 0, height: 0 }}
      >
        <View style={{ ...pill(), pointerEvents: "none", position: "absolute", left: u(9), top: u(9), justifyContent: "center" }}>
          {[true, false].map((side) => (
            <Text style={{ ...mono(12), position: "absolute", left: 0, right: 0, textAlign: "center", color: side ? "#ffffff" : "#5f5f63", opacity: on() === side ? 1 : 0, ...fade(160) }}>{side ? "ON" : "OFF"}</Text>
          ))}
        </View>
      </Switch>
      <View style={{ flex: 1 }} />
      <Text accessibilityElementsHidden style={sans(14, 19, GRAY)}>{props.alarm.name}</Text>
      <View style={{ height: u(5) }} />
      <DotTime time={props.alarm.time} pitch={props.size * 0.0275} on={on()} />
      <Text accessibilityElementsHidden style={{ ...mono(12), marginTop: u(6), color: on() ? INK : GRAY }}>{props.alarm.days}</Text>
    </View>
  );
}

function AlarmRow(props: { alarms: Alarms; width: number; card: number; delay: number }) {
  const { alarms } = props;
  const x = createAnimatedValue(0);
  const gap = () => u(10);
  const step = () => props.card + gap();
  const end = () => Math.min(0, props.width - side() * 2 - (step() * alarms.all().length - gap()));
  let target = 0;
  const go = (to: number, velocity = 0) => {
    // To a card's edge, or as far as there are cards.
    target = Math.min(0, Math.max(end(), Math.round(to / step()) * step()));
    if (reduceMotion()) x.set(target);
    else void x.spring(target, { stiffness: 260, damping: 31, velocity });
  };
  let first = true;
  setTimeout(() => (first = false), 1500);
  effect(() => {
    const last = alarms.added() ? -Infinity : undefined;
    untracked(() => !first && go(last === undefined ? target : end()));
  });
  // Another size: the same card stays at the edge.
  effect(() => {
    step();
    end();
    untracked(() => go(target));
  });
  let rest: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(rest));
  let rolled = 0;
  return (
    <View
      pan={{ x }}
      onPanEnd={(e) => go((e.value?.x ?? 0) + e.velocity.x * 0.18, e.velocity.x)}
      onWheel={(e) => {
        const by = e.delta.x || (e.modifiers.shift ? e.delta.y : 0);
        if (!by) return;
        rolled = Math.min(0, Math.max(end(), (rest ? rolled : target) - by * (e.deltaMode === "lines" ? 40 : 1)));
        x.set(rolled);
        clearTimeout(rest);
        rest = setTimeout(() => ((rest = undefined), go(rolled)), 120);
      }}
      style={{ paddingHorizontal: side(), cursor: "grab" }}
    >
      <View style={{ flexDirection: "row", gap: gap(), translate: [x.interpolate({ inputRange: [end() - 300, end(), 0.01, 300], outputRange: [end() - 90, end(), 0.01, 90] }), 0] }}>
        <Each of={alarms.all()} key={(alarm) => alarm.name}>
          {(alarm, i) => <AlarmCard alarm={alarm()} alarms={alarms} size={props.card} delay={untracked(() => (first ? props.delay + i() * 80 : 60))} onFocus={() => go(-Math.max(0, i() - 1) * step())} />}
        </Each>
      </View>
    </View>
  );
}

function AlarmHead(props: { alarms: Alarms; delay: number }) {
  const { alarms } = props;
  const enter = appear({ duration: 300, easing: "easeOut", keyframes: { opacity: [0, 1] } }, props.delay);
  return (
    <View style={{ height: u(32), marginBottom: u(8), flexDirection: "row", alignItems: "center", gap: u(10), paddingHorizontal: side(), ...enter.style }}>
      <Text role="header" style={{ ...sans(17, 22), fontWeight: "600", letterSpacing: u(-0.2) }}>Alarms</Text>
      <View accessible accessibilityLabel={`${alarms.count()} on`} style={{ flex: 1, flexDirection: "row" }}>
        <Letter value={String(alarms.count())} />
        <Text style={{ ...mono(), marginLeft: u(7) }}>ON</Text>
      </View>
      <Plus alarms={alarms} delay={props.delay + 60} />
    </View>
  );
}

function Plus(props: { alarms: Alarms; delay: number }) {
  const { alarms } = props;
  return (
    <Round quiet label={alarms.added() ? `Undo, remove ${alarms.added()}` : "Add an alarm"} size={u(32)} delay={props.delay} disabled={alarms.full() && !alarms.added()} onPress={alarms.plus}>
      <TwoIcons first="plus" second="undo" other={!!alarms.added()} size={u(18)} />
    </Round>
  );
}

// ---------------------------------------------------------------------------------
// The places, and the bar between them

const PLACES = [
  { name: "World", spoken: "World clock", icon: "world" },
  { name: "Alarms", spoken: "Alarms", icon: "alarm" },
  { name: "Timer", spoken: "Timer", icon: "timer" },
  { name: "Watch", spoken: "Stopwatch", icon: "watch" },
] as const;

function Bar(props: { place: number; delay: number; onGo: (place: number) => void }) {
  const enter = appear({ duration: 420, easing: "easeOut", keyframes: { opacity: [0, 1], translateY: [26, 0] } }, props.delay);
  const small = () => u(54);
  const wide = () => u(108);
  const high = () => u(48);
  const glide = (): ViewStyle => ({ transitionProperty: "transform", transitionDuration: calm(380, 0), transitionTimingFunction: calm("spring(320, 30, 1)", "linear") });
  return (
    <View role="navigation" style={{ alignSelf: "center", width: small() * 3 + wide() + u(12), height: high() + u(12), borderRadius: high() / 2 + u(6), backgroundColor: "#131313", boxShadow: "0 12px 28px rgba(20,20,25,0.22)", ...enter.style }}>
      <View style={{ position: "absolute", left: u(6), top: u(6), width: wide(), height: high(), borderRadius: high() / 2, backgroundColor: "#ffffff", translate: [props.place * small(), 0], ...glide() }} />
      {PLACES.map((place, i) => {
        const here = () => props.place === i;
        return (
          <Button
            accessibilityLabel={place.spoken}
            accessibilityState={{ current: here() ? "page" : undefined }}
            onPress={() => props.onGo(i)}
            style={{ position: "absolute", left: u(6), top: u(6), height: high(), width: here() ? wide() : small(), borderRadius: high() / 2, translate: [i * small() + (i > props.place ? wide() - small() : 0), 0], ...glide() }}
            focusVisibleStyle={{ outlineWidth: 2, outlineStyle: "solid", outlineColor: here() ? ACCENT : "#ffffff", outlineOffset: -4 }}
          >
            <View style={{ position: "absolute", left: u(16), top: u(13) }}>
              {[false, true].map((side) => (
                <View style={{ position: side ? "absolute" : "relative", opacity: here() === side ? 1 : 0, ...fade(180) }}><Icon name={place.icon} color={side ? INK : "#b4b4b8"} size={u(22)} /></View>
              ))}
            </View>
            <Text accessibilityElementsHidden style={{ ...sans(14, 20), position: "absolute", left: u(44), top: u(14), width: u(60), fontWeight: "600", opacity: here() ? 1 : 0, ...fade(here() ? 200 : 80) }}>{place.name}</Text>
          </Button>
        );
      })}
    </View>
  );
}

/** Places without summer time, so that an offset is all there is to know. */
const CITIES = [
  { name: "Reykjavík", hours: 0 },
  { name: "Nairobi", hours: 3 },
  { name: "Singapore", hours: 8 },
  { name: "Honolulu", hours: -10 },
];
function World() {
  const now = signal(Date.now());
  let next: ReturnType<typeof setTimeout>;
  const look = () => {
    clearTimeout(next);
    now.set(Date.now());
    next = setTimeout(look, 60_020 - (Date.now() % 60_000));
  };
  effect(() => {
    if (lifecycle() !== "background") untracked(look);
  });
  cleanup(() => clearTimeout(next));
  const time = (hours: number) => new Date(now() + hours * HOUR * 1000).toISOString().slice(11, 16);
  return (
    <View style={{ gap: u(10) }}>
      {CITIES.map((city, i) => {
        const enter = createMotion({ enter: "fadeInUp", delay: i * 45, duration: 320 });
        return (
          <View accessible accessibilityLabel={`${city.name}, ${time(city.hours)}`} style={{ height: u(88), borderRadius: u(22), paddingHorizontal: u(18), flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: "#ffffff", boxShadow: "0 4px 14px rgba(20,20,25,0.045)", ...enter.style }}>
            <View>
              <Text style={{ ...sans(17, 22), fontWeight: "600" }}>{city.name}</Text>
              <Text style={{ ...mono(), marginTop: 2 }}>{city.hours === 0 ? "UTC" : `UTC${city.hours < 0 ? "−" : "+"}${Math.abs(city.hours)}`}</Text>
            </View>
            <DotTime time={time(city.hours)} pitch={u(5)} on />
          </View>
        );
      })}
    </View>
  );
}

/** Counts up on the same dial: a turn is a minute. */
function createWatch() {
  const running = signal(false);
  const gone = signal(0);
  const dial = createDial(0, 0, 1);
  /** Milliseconds counted before it last started, and when that was. */
  let had = 0;
  let since = 0;
  let next: ReturnType<typeof setTimeout> | undefined;
  dial.rest.set(1);
  const look = () => {
    clearTimeout(next);
    if (!running()) return;
    const ms = had + Date.now() - since;
    const seconds = Math.floor(ms / 1000);
    if (seconds !== gone()) {
      gone.set(seconds);
      dial.show(seconds % HOUR);
      if (seconds % 60 === 0) dial.at.set(0);
      else dial.move(seconds % 60);
    }
    next = setTimeout(look, 1004 - (ms % 1000));
  };
  effect(() => {
    if (lifecycle() !== "background") untracked(look);
  });
  cleanup(() => clearTimeout(next));
  return {
    running, gone, dial,
    toggle() {
      if (running()) had += Date.now() - since;
      since = Date.now();
      running.set(!running());
      dial.quiet(!running());
      announce(running() ? "Stopwatch running" : `Stopped at ${words(gone())}`);
      look();
    },
    reset() {
      had = 0;
      since = Date.now();
      gone.set(0);
      dial.show(0);
      dial.move(0);
      announce("Back to zero");
      look();
    },
  };
}

function Stopwatch(props: { watch: ReturnType<typeof createWatch>; radius: number; button: number; aside: boolean }) {
  const { watch } = props;
  const size = () => (props.radius * 2) / REACH;
  watch.dial.open();
  const minutes = () => Math.floor(watch.gone() / 60);
  return (
    <View style={{ flex: 1, flexDirection: props.aside ? "row" : "column", alignItems: "center", justifyContent: props.aside ? "space-evenly" : "flex-start", gap: props.aside ? 0 : u(26), paddingTop: props.aside ? 0 : u(6) }}>
      <View accessible role="timer" accessibilityLabel={`Stopwatch, ${watch.running() ? "running" : "stopped"}, ${minutes()} ${minutes() === 1 ? "minute" : "minutes"}`} style={{ width: props.radius * 2, height: props.radius * 2 }}>
        <Shader source={DIAL} uniforms={watch.dial.uniforms} style={{ pointerEvents: "none", position: "absolute", left: props.radius - size() / 2, top: props.radius - size() / 2, width: size(), height: size() }} />
        <View style={{ position: "absolute", left: 0, right: 0, top: props.radius * 0.66 - u(8) }}>
          <Swap words={["READY", "ELAPSED", "STOPPED"]} shown={watch.running() ? "ELAPSED" : watch.gone() ? "STOPPED" : "READY"} accent="STOPPED" />
        </View>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: props.button * 0.62 }}>
        <Round label="Back to zero" size={props.button} delay={60} disabled={watch.gone() === 0} onPress={watch.reset}><Icon name="undo" color={INK} size={u(22)} /></Round>
        <Round main label={watch.running() ? "Stop" : "Start"} size={props.button * 1.36} delay={120} onPress={watch.toggle}><PlayPause playing={watch.running()} size={props.button * 0.5} /></Round>
        <View style={{ width: props.button }} />
      </View>
    </View>
  );
}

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
  const timer = createTimer(34 * 60 + 59);
  const watch = createWatch();
  const alarms = createAlarms();
  const bounds = signal({ width: 390, height: 844 });
  const place = signal(2);
  const opened = setTimeout(() => (complete = false), 300);
  cleanup(() => clearTimeout(opened));

  /**
   * A phone in the middle of a stage wider than high, and all of any other; on a phone that lies on its side the buttons
   * stand beside the dial. Each is one drawing that only grows and shrinks, with the height alone where the stage is
   * wider than it: a picture of one stage then fits every other.
   */
  const aside = () => bounds().height < 480 && bounds().width > bounds().height * 2.1;
  const framed = () => !aside() && bounds().width > bounds().height;
  const phone = () => {
    const { width, height } = bounds();
    if (framed()) return { width: SCREEN.width * scaleIn(height), height: SCREEN.height * scaleIn(height) };
    return aside() ? { width: height * 2.1, height } : bounds();
  };
  /** The drawing's height for a width of 390, and lying on its side. */
  const high = () => (aside() ? 270 : framed() ? SCREEN.height : 731);
  const free = () => phone().height - safeArea().top - safeArea().bottom;
  effect(() => unit.set(framed() ? scaleIn(bounds().height) : aside() ? free() / high() : Math.min(phone().width / 390, free() / high())));
  effect(() => side.set(u(20) + (framed() || aside() ? 0 : (phone().width - u(390)) / 2)));
  /** What a higher screen has over is left above and below. */
  const over = () => (framed() ? 0 : Math.max(0, free() - u(high())) / 2);
  /** What is kept free at the screen's ends: in the phone the status bar and the home bar are there. */
  const top = () => (framed() ? 63 : 12);
  const foot = () => (framed() ? 40 : 14);
  /** What the screen has between the system's bars, in points of the drawing. */
  const inside = () => ({ width: aside() ? phone().width / unit() : framed() ? SCREEN.width : 390, height: high() - (framed() ? 77 : 0) });
  const card = () => Math.min(150, Math.max(116, Math.min(inside().width * 0.385, inside().height * 0.186)));
  const radius = () => u(aside() ? 72 : Math.min(153, (inside().height - card() - 320) / 2));
  const button = () => radius() * (aside() ? 0.6 : 0.385);

  const title = (): [string, string] => [
    ["World clock", "Four cities"] as [string, string],
    ["Alarms", `${alarms.count()} on`] as [string, string],
    ["Timer", SESSIONS[timer.session()].name] as [string, string],
    ["Stopwatch", "One turn a minute"] as [string, string],
  ][place()];
  const gap = () => u(aside() ? 8 : 16);
  /** Lists run on under the bar, to the end of the screen. */
  const under = () => gap() + u(48 + 12 + foot()) + over() + (framed() ? 0 : safeArea().bottom);
  const page = (): ViewStyle => ({ paddingHorizontal: side(), paddingTop: u(10), paddingBottom: under() + u(16) });

  return (
    <View onLayout={(e) => bounds.set({ width: e.bounds.size.width, height: e.bounds.size.height })} style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: framed() ? "#d9dad6" : PAPER }}>
      <Phone framed={framed()} unit={unit()} width={phone().width} height={phone().height} color={PAPER}>
        <View style={{ height: u(top()) + over() + (framed() ? 0 : safeArea().top) }} />
        <View style={{ paddingHorizontal: side(), height: u(aside() ? 32 : 62), flexDirection: "row", justifyContent: "space-between" }}>
          <View style={{ flexDirection: aside() ? "row" : "column", gap: aside() ? u(10) : 0 }}>
            <Text role="header" style={{ ...sans(25, 30), fontWeight: "700", letterSpacing: u(-0.6) }}>{title()[0]}</Text>
            <Text style={{ ...sans(22, 28, "#737377"), fontWeight: "500", letterSpacing: u(-0.5) }}>{title()[1]}</Text>
          </View>
          <View style={{ marginTop: u(aside() ? 0 : 8) }}>
            <If when={place() === 2}><Sessions timer={timer} /></If>
            <If when={place() === 1}><Plus alarms={alarms} delay={0} /></If>
          </View>
        </View>

        <View style={{ flex: 1 }}>
          <If when={place() === 0}>
            <Scroll style={{ flex: 1, marginBottom: -under() }} scrollbar={false}><View style={page()}><World /></View></Scroll>
          </If>
          <If when={place() === 1}>
            <Scroll style={{ flex: 1, marginBottom: -under() }} scrollbar={false}>
              <View style={{ ...page(), flexDirection: "row", flexWrap: "wrap", gap: u(10) }}>
                <Each of={alarms.all()} key={(alarm) => alarm.name}>
                  {(alarm, i) => <AlarmCard alarm={alarm()} alarms={alarms} size={u((inside().width - 51) / (aside() ? 3 : 2) - (aside() ? 4 : 0))} delay={untracked(i) * 50} />}
                </Each>
              </View>
            </Scroll>
          </If>
          <If when={place() === 2}>
            <View style={{ flex: 1, flexDirection: aside() ? "row" : "column", alignItems: aside() ? "center" : "stretch", justifyContent: aside() ? "space-evenly" : "space-between" }}>
              <View style={{ alignItems: "center", marginTop: aside() ? 0 : u(6) }}><Face timer={timer} radius={radius()} /></View>
              <View style={{ flexDirection: "row", justifyContent: "center", alignItems: "center", gap: button() * 0.62 }}>
                <Round label={timer.undo() ? "Undo" : "Cancel"} size={button()} delay={350} disabled={timer.mode() === "ready" && !timer.undo()} onPress={() => (timer.undo() ? timer.restore() : timer.cancel())}>
                  <TwoIcons first="close" second="undo" other={!!timer.undo()} size={u(22)} />
                </Round>
                <Round main label={timer.mode() === "running" ? "Pause" : timer.mode() === "done" ? "Start again" : "Start"} size={button() * 1.36} delay={410} onPress={timer.toggle}>
                  <PlayPause playing={timer.mode() === "running"} size={button() * 0.5} />
                </Round>
                <Round label="One minute more" size={button()} delay={500} disabled={timer.rest() >= HOUR} onPress={timer.more}>
                  <Text style={{ ...mono(14), fontWeight: "600", color: INK }}>+1m</Text>
                </Round>
              </View>
              <If when={!aside()}>
                <View>
                  <AlarmHead alarms={alarms} delay={500} />
                  <AlarmRow alarms={alarms} width={phone().width} card={u(card())} delay={540} />
                </View>
              </If>
            </View>
          </If>
          <If when={place() === 3}><Stopwatch watch={watch} radius={radius()} button={button()} aside={aside()} /></If>
        </View>
        <View style={{ height: gap() }} />
        <Bar place={place()} delay={650} onGo={(to) => place.set(to)} />
        <View style={{ height: u(foot()) + over() + (framed() ? 0 : safeArea().bottom) }} />
      </Phone>
    </View>
  );
}

setColorScheme("light");
mount(() => <App />);
