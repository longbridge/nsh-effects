// A mesh of fine lines that is a cloth: it is drawn in toward the pointer, lags behind a fast hand and swings back,
// and a press sends a wave through it.
//
// Inspired by Kinetic grid that bends around the cursor by Tinkerdom: https://kitesmotion.com/?prompt=kinetic-grid-that-bends-around-the-cursor-496132
//
// One shader draws all of it. For each point it works out which point of the flat mesh has come to lie there, and how
// much the mesh is stretched, so a line is as thin and as smooth bent as straight. Springs move the cloth, one
// clock ages the trail and the waves; the app's code only runs when the pointer does something.
//
// What to take: MESH is the picture; `createCloth` is how it is moved.
import {
  type AnimatedValue,
  cleanup,
  colorScheme,
  createAnimatedValue,
  type GestureResponderEvent,
  mount,
  pixelRatio,
  reduceMotion,
  Shader,
  signal,
  Text,
  View,
  type ViewRef,
} from "nsh";
import { Button } from "nsh/base";

const TRAIL = 0.25; // seconds of the pointer's way that are drawn
const WAVE = 0.9; // seconds a wave runs
const POINTS = 28; // of the trail
const WAVES = 8; // at once

const MESH = /* wgsl */ `
struct Uniforms {
  cell: f32, thick: f32, origin: vec2f,
  pointer: vec2f, cloth: vec2f, hold: f32, give: f32,
  clock: f32, count: f32,
  words: vec4f, box: vec4f, trail: array<vec4f, ${POINTS}>, waves: array<vec4f, ${WAVES}>,
  faint: vec4f, near: vec4f, lit: vec4f,
}

/// How much of a pixel a line covers whose middle is d pixels away.
fn cover(d: f32, wide: f32) -> f32 { return clamp(wide * 0.5 + 0.5 - d, 0.0, min(wide, 1.0)); }

fn shade(uv: vec2f) -> vec4f {
  let at = uv * nsh.size;
  let cell = uniforms.cell;
  // The point of the flat mesh that lies here, and how it changes from here on: a symmetric matrix (xx, xy, yy).
  var flat = at;
  var turn = vec3f(1.0, 0.0, 1.0);

  // Drawn in toward where the cloth is held; far behind the pointer it has let go.
  let q = at - uniforms.cloth;
  let reach = cell * 1.15;
  let behind = distance(uniforms.pointer, uniforms.cloth) / (cell * 1.7);
  let pull = uniforms.give * uniforms.hold / (1.0 + behind * behind) * exp(-dot(q, q) / (2.0 * reach * reach));
  flat += q * pull;
  turn += pull * (vec3f(1.0, 0.0, 1.0) - vec3f(q.x * q.x, q.x * q.y, q.y * q.y) / (reach * reach));

  // The waves: a ring that runs across the whole mesh, pushes it out and lets it swing back, once.
  var light = 0.0;
  for (var i = 0; i < ${WAVES}; i++) {
    let wave = uniforms.waves[i]; // from where, when, and how far it runs
    let age = (uniforms.clock - wave.z) / ${WAVE};
    if (wave.w <= 0.0 || age <= 0.0 || age >= 1.0) { continue; }
    let away = at - wave.xy;
    let r = max(length(away), 0.01);
    let wide = cell * 1.05;
    var s = (r - wave.w * (1.0 - pow(1.0 - age, 1.5))) / wide;
    // Without motion it is a light that goes out where it is.
    if (uniforms.give == 0.0) { s = r / (cell * 1.6); }
    if (abs(s) > 3.0) { continue; }
    let left = smoothstep(0.0, 0.5, 1.0 - age);
    let bell = exp(-s * s);
    light += bell * left;
    let high = min(uniforms.give, 1.3) * 0.62 * cell * left * smoothstep(0.0, cell, r);
    let push = -high * s * bell;
    let slope = -high * bell * (1.0 - 2.0 * s * s) / wide;
    let n = away / r;
    let nn = vec3f(n.x * n.x, n.x * n.y, n.y * n.y);
    flat -= n * push;
    turn -= nn * slope + (vec3f(1.0, 0.0, 1.0) - nn) * push / r;
  }

  // How far the nearest line of each direction is, in pixels.
  let place = (flat - uniforms.origin) / cell;
  let off = (place - round(place)) * cell;
  let across = vec2f(length(turn.xy), length(turn.yz));
  let d = abs(off) / across * nsh.scale;
  // And the crossing: the same way back from the flat mesh.
  let area = turn.x * turn.z - turn.y * turn.y;
  let cross = vec2f(turn.z * off.x - turn.y * off.y, turn.x * off.y - turn.y * off.x) / max(area, 0.05);

  // Most points are between the lines: there is nothing to color.
  let line = max(cover(d.x, uniforms.thick), cover(d.y, uniforms.thick));
  let apart = length(cross) * nsh.scale;
  var ink = vec4f(0.0);
  if (line > 0.0 || apart < 2.0 * nsh.scale) {
    let far = distance(at, uniforms.pointer) / cell;
    let on = clamp(uniforms.hold, 0.0, 1.0);
    let around = clamp(on * exp(-far * far / 5.0) + light * 1.2, 0.0, 1.0);
    let close = clamp(on * 1.15 * exp(-far * far / 1.9) + light, 0.0, 1.0);
    ink = mix(mix(uniforms.faint, uniforms.near, around), uniforms.lit, close);
    ink.a *= line;
    let spot = mix(mix(uniforms.faint, uniforms.near, 0.35 + 0.65 * around), uniforms.lit, close);
    ink = mix(ink, spot, cover(apart, 2.0 * nsh.scale * (1.0 + 0.35 * around)));
    // Behind the words it is quieter.
    let beside = abs(at - uniforms.words.xy) - uniforms.words.zw;
    ink.a *= mix(0.3, 1.0, smoothstep(0.0, 36.0, length(max(beside, vec2f(0.0)))));
  }

  // The pointer's last way, thinner the longer ago.
  if (all(at >= uniforms.box.xy) && all(at <= uniforms.box.zw)) {
    var most = 0.0;
    for (var i = 1; i < i32(uniforms.count); i++) {
      let a = uniforms.trail[i - 1];
      let b = uniforms.trail[i];
      let old = uniforms.clock - ${TRAIL};
      if (b.z <= old || a.z >= uniforms.clock) { continue; }
      let long = b.xy - a.xy;
      let took = max(b.z - a.z, 0.0001);
      let h = clamp(dot2(at - a.xy, long), max((old - a.z) / took, 0.0), min((uniforms.clock - a.z) / took, 1.0));
      let young = 1.0 - (uniforms.clock - mix(a.z, b.z, h)) / ${TRAIL};
      let wide = nsh.scale * 1.9 * pow(clamp(young, 0.0, 1.0), 0.4);
      most = max(most, cover(distance(at, a.xy + long * h) * nsh.scale, wide));
    }
    let a = most * uniforms.lit.a;
    ink = vec4f(mix(ink.rgb, uniforms.lit.rgb, a), a + ink.a * (1.0 - a));
  }
  return ink;
}
fn dot2(p: vec2f, along: vec2f) -> f32 { return dot(p, along) / max(dot(along, along), 0.0001); }
`;

// ---- The cloth -------------------------------------------------------------------------

type Point = { x: number; y: number };
type Four = [number, number, number, number];
const TIGHT = { stiffness: 340, damping: 21 };
const LOOSE = { stiffness: 130, damping: 8.5 };
const GIVE = { tight: 1.2, loose: 1.7 };

/** Where the pointer holds the mesh, what follows it, and the waves. */
function createCloth(stage: () => { width: number; height: number }) {
  const pointer = { x: createAnimatedValue(-999), y: createAnimatedValue(-999) };
  const cloth = { x: createAnimatedValue(-999), y: createAnimatedValue(-999) };
  const hold = createAnimatedValue(0);
  const clock = createAnimatedValue(0);
  const loose = signal(false);
  const trail = signal<Four[]>([]);
  const box = signal<Four>([0, 0, 0, 0]);
  const waves = signal<Four[]>([]);
  const born = Date.now();
  const now = () => (Date.now() - born) / 1000;
  const spring = () => (loose() ? LOOSE : TIGHT);
  const give = createAnimatedValue(reduceMotion() ? 0 : GIVE.tight); // how far the mesh is drawn in; 0 without motion
  let until = 0;
  let held = false;
  let free = 0; // when the mesh hangs still again after it was let go
  let way: { x: number; y: number; t: number }[] = [];

  /** Lets the clock run for so many seconds, natively; then nothing is drawn any more. */
  const run = (seconds: number) => {
    const t = now();
    if (t > until) clock.set(t);
    until = Math.max(until, t + seconds);
    clock.timing(until, { duration: (until - t) * 1000, easing: "linear" });
  };
  /** A smooth curve through where the pointer was. */
  const draw = () => {
    const all: Four[] = [];
    for (let i = 0; i < way.length; i++) {
      const [a, b, c, d] = [way[Math.max(i - 1, 0)], way[i], way[i + 1], way[Math.min(i + 2, way.length - 1)]];
      all.push([b.x, b.y, b.t, 0]);
      if (c) all.push([(9 * (b.x + c.x) - a.x - d.x) / 16, (9 * (b.y + c.y) - a.y - d.y) / 16, (b.t + c.t) / 2, 0]);
    }
    const [xs, ys] = [all.map((p) => p[0]), all.map((p) => p[1])];
    // A pointer that only trembled leaves no dot.
    const still = Math.max(...xs) - Math.min(...xs) + Math.max(...ys) - Math.min(...ys) < 4;
    trail.set(still ? [] : all.slice(-POINTS));
    box.set([Math.min(...xs) - 3, Math.min(...ys) - 3, Math.max(...xs) + 3, Math.max(...ys) + 3]);
  };
  /** It runs to the farthest corner. */
  const wave = (p: Point, at = now()) => {
    const far = Math.hypot(Math.max(p.x, stage().width - p.x), Math.max(p.y, stage().height - p.y));
    waves.set([...waves(), [p.x, p.y, at, far] as Four].slice(-WAVES));
  };

  return {
    /** Looser, it gives more and swings longer. */
    loosen(on: boolean) {
      loose.set(on);
      if (!reduceMotion()) give.spring(on ? GIVE.loose : GIVE.tight, spring());
    },
    pointer, cloth, hold, give, clock, loose, trail, box, waves,
    /** The pointer is here. */
    move(p: Point) {
      pointer.x.set(p.x);
      pointer.y.set(p.y);
      if ((held || now() < free) && !reduceMotion()) {
        cloth.x.spring(p.x, spring());
        cloth.y.spring(p.y, spring());
      } else {
        cloth.x.set(p.x);
        cloth.y.set(p.y);
      }
      if (!held) {
        held = true;
        way = [];
        if (reduceMotion()) hold.timing(1, { duration: 150 });
        else hold.spring(1, spring());
      }
      if (reduceMotion()) return;
      const t = now();
      // A wave of the opening that has not begun does not come any more.
      if (waves().some((w) => w[2] > t)) waves.set(waves().filter((w) => w[2] <= t));
      if (way.length > 1 && t - way[way.length - 2].t < 0.012) way.pop();
      way = [...way, { ...p, t }].filter((q) => q.t > t - TRAIL - 0.05).slice(-POINTS / 2);
      draw();
      run(TRAIL);
    },
    leave() {
      if (!held) return;
      held = false;
      free = now() + 0.6;
      if (reduceMotion()) hold.timing(0, { duration: 200 });
      else hold.spring(0, spring());
    },
    wave(p: Point) {
      wave(p);
      run(WAVE);
    },
    /** One slow curve and one wave, by themselves, worked out beforehand and then played natively. */
    show(path: (t: number) => Point, seconds: number, waveAt: number) {
      const steps = Math.round(seconds * 60);
      const t0 = now();
      const track: { p: Point; c: Point }[] = [];
      let c = path(0);
      let v = { x: 0, y: 0 };
      for (let i = 0; i <= steps; i++) {
        const p = path(i / steps);
        for (let k = 0; k < 4; k++) {
          const each = (at: number, to: number, speed: number) => speed + (TIGHT.stiffness * (to - at) - TIGHT.damping * speed) / 240;
          v = { x: each(c.x, p.x, v.x), y: each(c.y, p.y, v.y) };
          c = { x: c.x + v.x / 240, y: c.y + v.y / 240 };
        }
        track.push({ p, c });
      }
      const play = (value: AnimatedValue, of: (s: (typeof track)[number]) => number) =>
        value.keyframes(track.map(of), { duration: seconds * 1000, easing: "linear" });
      play(pointer.x, (s) => s.p.x);
      play(pointer.y, (s) => s.p.y);
      play(cloth.x, (s) => s.c.x);
      play(cloth.y, (s) => s.c.y);
      hold.keyframes([0, { offset: 0.16, value: 1 }, { offset: 0.88, value: 1 }, 0], { duration: (seconds + 0.3) * 1000, easing: "easeInOut" });
      way = Array.from({ length: POINTS / 2 }, (_, i) => ({ ...path(i / (POINTS / 2 - 1)), t: t0 + (seconds * i) / (POINTS / 2 - 1) }));
      draw();
      way = [];
      free = t0 + seconds + 0.3;
      wave(path(waveAt), t0 + seconds * waveAt);
      run(seconds + WAVE);
    },
  };
}

// ---- The page --------------------------------------------------------------------------

const DARK = {
  page: "#101212", text: "#f2f5f3", quiet: "#a3aca7", button: "#272c2a", over: "#343a37",
  faint: "rgba(255,255,255,0.165)", near: "rgba(230,240,234,0.5)", lit: "#74ea40", accent: "#6be336",
};
const LIGHT: typeof DARK = {
  page: "#f6f8f7", text: "#14201a", quiet: "#59645f", button: "#e3e8e5", over: "#d6dcd8",
  faint: "rgba(20,40,30,0.15)", near: "rgba(28,52,40,0.46)", lit: "#2b8707", accent: "#2a8106",
};

/** The stages it is drawn for: the size of its title and of a cell of the mesh there, and how large its text is. */
const WIDE = { width: 1280, height: 764, title: 72, cell: 64, text: 1.14 };
/** A phone that lies on its side: all of it follows the height. */
const FLAT: typeof WIDE = { width: Infinity, height: 394, title: 72, cell: 64, text: 1.29 };
const SQUARE: typeof WIDE = { width: 772, height: 768, title: 56, cell: 48, text: 1 };
const TALL: typeof WIDE = { width: 358, height: 720, title: 44, cell: 39, text: 1 };

function App() {
  const stage = signal({ width: 0, height: 0 });
  const cloth = createCloth(stage);
  const words = signal<Four>([0, 0, 0, 0]); // the middle of the text and half its size
  let text: ViewRef | undefined;
  const measure = async () => {
    const at = await text?.measure();
    if (!at) return;
    const { width, height } = at.bounds.size;
    words.set([at.pagePosition.x + width / 2, at.pagePosition.y + height / 2, width / 2 - 12, height / 2 - 4]);
  };
  let focused: (() => Promise<Point>) | undefined; // the control the keyboard is on
  const fine = signal(false);
  const look = () => (colorScheme() === "dark" ? DARK : LIGHT);
  /** The stage's kind (wide, square, tall or flat), and how much larger or smaller than drawn everything is on it. */
  const kind = () => {
    const { width, height } = stage();
    if (height < 480 && width > height * 2.1) return FLAT;
    return width > height * 1.2 ? WIDE : width > height * 0.9 ? SQUARE : TALL;
  };
  const scale = () => Math.min(1.4, Math.max(0.5, stage().width / kind().width, stage().height / kind().height));
  /** What is read or pressed: it grows less than the rest. */
  const u = (n: number) => n * kind().text * Math.min(1.25, scale());

  // Every line lies on whole pixels while the mesh is flat, so all are alike.
  const whole = (n: number) => Math.round(n * pixelRatio()) / pixelRatio();
  const size = () => whole(kind().cell * scale() * (fine() ? 0.5 : 1));
  const thick = () => Math.max(1, Math.round(0.75 * pixelRatio()));
  const middle = (n: number) => whole(n / 2) + (thick() % 2 ? 0.5 / pixelRatio() : 0);
  const cell = createAnimatedValue(60);

  let touched = false;
  let opening: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(opening));
  const take = () => {
    touched = true;
    clearTimeout(opening);
  };
  const open = () => {
    if (touched || reduceMotion()) return;
    touched = true;
    const { width, height } = stage();
    const ease = (t: number) => t * t * (3 - 2 * t);
    cloth.show((t) => {
      const s = ease(t);
      return { x: width * (0.14 + 0.72 * s), y: height * (0.72 + 0.12 * Math.sin(s * Math.PI * 1.6)) };
    }, 2.4, 0.8);
  };

  let mouse = false;
  let pressed = 0; // when a finger or the mouse was last put on a control: the focus that follows is not the keyboard's
  let down: Point | undefined;
  const sideways = createAnimatedValue(0); // a pan across keeps the finger here; up and down it scrolls the page around
  const at = (e: GestureResponderEvent): Point => ({ x: e.pageX, y: e.pageY });

  /** A control: the mesh comes to it when the keyboard does, and a press on it is its own. */
  function Control(props: { label: string; main?: boolean; pressed?: boolean; onPress: (middle: Point) => void }) {
    let ref: ViewRef | undefined;
    const place = async (): Promise<Point> => {
      const box = await ref?.measure();
      return box ? { x: box.pagePosition.x + box.bounds.size.width / 2, y: box.pagePosition.y + box.bounds.size.height / 2 } : { x: stage().width / 2, y: stage().height / 2 };
    };
    return (
      <View onTouchStart={(e) => { take(); pressed = Date.now(); e.stopPropagation(); }} onTouchEnd={(e) => e.stopPropagation()}>
        <Button
          ref={(view) => (ref = view)}
          hitSlop={4}
          onPress={async () => props.onPress(await place())}
          onFocusIn={async () => {
            if (mouse || Date.now() - pressed < 700) return;
            take();
            focused = place;
            cloth.move(await place());
          }}
          onFocusOut={() => {
            if (focused === place) focused = undefined;
            if (!mouse) cloth.leave();
          }}
          accessibilityState={props.pressed === undefined ? undefined : { pressed: props.pressed }}
          hoverStyle={{ backgroundColor: props.main ? look().accent : look().over }}
          activeStyle={{ scale: 0.96 }}
          focusVisibleStyle={{ outlineWidth: 2, outlineColor: look().accent, outlineOffset: 3, outlineStyle: "solid" }}
          style={{
            height: u(44), paddingHorizontal: u(kind() === TALL ? 15 : 18), borderRadius: u(10), alignItems: "center", justifyContent: "center",
            backgroundColor: props.main ? look().text : look().button,
            borderWidth: 1.5, borderColor: props.pressed ? look().accent : "transparent",
            transitionProperty: "background-color, transform", transitionDuration: 140,
          }}
        >
          <Text style={{ fontSize: u(15), lineHeight: u(20), fontWeight: "600", color: props.main ? look().page : look().text }}>{props.label}</Text>
        </Button>
      </View>
    );
  }

  const title = () => kind().title * scale();
  const word = () => ({ fontSize: title(), lineHeight: title() * 1.16, fontWeight: "600", letterSpacing: title() * -0.035, color: look().text }) as const;
  return (
    <View
      testID="mesh"
      style={{ flex: 1, backgroundColor: look().page, overflow: "hidden" }}
      onLayout={({ bounds }) => {
        const first = stage().width === 0;
        stage.set({ width: bounds.size.width, height: bounds.size.height });
        cell.set(size());
        measure();
        focused?.().then(cloth.move);
        if (first) opening = setTimeout(open, 1000);
      }}
      pan={{ x: sideways }}
      onMouseEnter={() => (mouse = true)}
      onMouseMove={(e) => {
        mouse = true;
        take();
        cloth.move(e.pagePosition);
      }}
      onMouseLeave={() => {
        mouse = false;
        cloth.leave();
      }}
      onTouchStart={(e) => {
        take();
        down = at(e);
        if (mouse) cloth.wave(down);
        else cloth.move(down);
      }}
      onTouchMove={(e) => {
        if (mouse) return;
        const p = at(e);
        if (down && Math.hypot(p.x - down.x, p.y - down.y) > 10) down = undefined;
        cloth.move(p);
      }}
      onTouchEnd={() => {
        if (mouse) return;
        if (down) cloth.wave(down);
        down = undefined;
        cloth.leave();
      }}
      onTouchCancel={() => {
        down = undefined;
        if (!mouse) cloth.leave();
      }}
    >
      <Shader
        source={MESH}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        uniforms={{
          cell, thick: thick(), origin: [middle(stage().width), middle(stage().height)],
          pointer: [cloth.pointer.x, cloth.pointer.y], cloth: [cloth.cloth.x, cloth.cloth.y], hold: cloth.hold,
          give: reduceMotion() ? 0 : cloth.give,
          clock: cloth.clock, count: cloth.trail().length, words: words(), box: cloth.box(), trail: cloth.trail(), waves: cloth.waves(),
          faint: look().faint, near: look().near, lit: look().lit,
        }}
        style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0, pointerEvents: "none" }}
      />
      <View style={{ pointerEvents: "box-none", flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: u(20) }}>
        <View
          ref={(view) => (text = view)}
          onLayout={measure}
          style={{ alignItems: "center", pointerEvents: "none" }}
        >
          <Text style={{ fontSize: u(14), lineHeight: u(20), fontWeight: "500", color: look().quiet }}>An interactive mesh</Text>
          <View role="header" accessible accessibilityLabel="Loose Weave" style={{ flexDirection: "row", alignItems: "center", gap: title() * 0.2, marginTop: u(12) }}>
            <Text style={word()}>Loose</Text>
            <View style={{ borderWidth: 2, borderColor: look().accent, paddingHorizontal: title() * 0.12 }}>
              <Text style={word()}>Weave</Text>
            </View>
          </View>
          <Text style={{ marginTop: u(18), textAlign: "center", fontSize: u(16), lineHeight: u(24), color: look().quiet }}>
            {"Lines that behave like cloth.\nPull them along, or press to send a wave."}
          </Text>
        </View>
        <View style={{ flexDirection: "row", gap: u(8), marginTop: u(24) }}>
          <Control main label="Send a wave" onPress={(p) => cloth.wave(p)} />
          <Control
            label="Finer"
            pressed={fine()}
            onPress={() => {
              fine.set(!fine());
              if (reduceMotion()) cell.set(size());
              else cell.timing(size(), { duration: 420, easing: [0.3, 0, 0.1, 1] });
            }}
          />
          <Control label="Looser" pressed={cloth.loose()} onPress={() => cloth.loosen(!cloth.loose())} />
        </View>
      </View>
    </View>
  );
}

mount(() => <App />);
