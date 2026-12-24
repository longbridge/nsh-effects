// Choosing paint for a wall by the light it will hang in. The room is a photograph:
// its wall takes the paint, and every shadow and fold of light on it stays. The
// hour, the lamp, the line between two paints and the roller are animated values
// one shader reads. The swatches are plain colours and never change.
//
// What to take: the shader `ROOM` with `PHOTO`, which says where the wall is in the
// picture; and from `Shop` the line between the paints (`edge`, `push`), the day
// (`sun`, `toHour`) and `roll`, which puts on a coat. The panel is ordinary views.

import {
  type AnimatedValue,
  colorScheme,
  createAnimatedValue,
  Image,
  mount,
  reduceMotion,
  Scroll,
  ShaderEffect,
  signal,
  Text,
  View,
  windowSize,
} from "nsh";
import { Button } from "nsh/base";

type Paint = { name: string; code: string; color: string };
const PAINTS: Paint[] = [
  { name: "Plain Milk", code: "104", color: "#f1ece0" },
  { name: "Oat Field", code: "118", color: "#d9c9a8" },
  { name: "Rose Dust", code: "231", color: "#d3a79d" },
  { name: "Quiet Clay", code: "247", color: "#c98f6b" },
  { name: "Old Brick", code: "262", color: "#a4553f" },
  { name: "Wild Plum", code: "318", color: "#6a3f50" },
  { name: "Grey Morning", code: "402", color: "#b4b5b1" },
  { name: "Sea Glass", code: "516", color: "#8fa39a" },
  { name: "Cold Harbour", code: "533", color: "#6d8ba0" },
  { name: "Deep Tide", code: "548", color: "#2f4858" },
  { name: "Moss Path", code: "609", color: "#6b7553" },
  { name: "Pine Shade", code: "634", color: "#2f4a3f" },
];

// Two coats, a litre covering twelve square metres once; tins come in three sizes.
const litresFor = (wide: number, high: number) => (wide * high * 2) / 12;
const tinsFor = (litres: number) => {
  const tin = [1, 2.5, 5].find((size) => litres <= size);
  return tin ? `${tin} l` : `${Math.ceil(litres / 5)} × 5 l`;
};

const FIRST = 7;
const LAST = 22;
const clock = (hour: number) => {
  const quarters = Math.round(hour * 4);
  return `${Math.floor(quarters / 4)}:${String((quarters % 4) * 15).padStart(2, "0")}`;
};
const lightAt = (hour: number, lamp: boolean) => {
  if (hour < 10) return "Cool morning light";
  if (hour < 14) return lamp ? "Daylight, and the lamp" : "Closest to the swatch";
  if (hour < 17) return "Afternoon light";
  if (hour < 20) return "Low, warm light";
  return lamp ? "Lamplight" : "Dusk, no lamp";
};

// The photograph. Its alpha says what is wall: 1 is not, 0.7 is, and an edge lies
// between. Places are parts of its width and height; the wall is `high` metres.
const PHOTO = {
  src: "/effects/photos/room-rose-wall.webp",
  width: 1560,
  height: 1600,
  // What stays in sight when the picture is cut to the scene.
  focus: { x: 0.56, y: 0.7 },
  wall: { left: 0, top: 0, right: 1, bottom: 0.788 },
  high: 1.9,
  // The lamp stands to the right, out of the picture.
  lamp: { x: 1.02, y: 0.14 },
  // The height of the handle between the paints: clear wall, above the sofa.
  handle: 0.4,
  // The bare wall where the light on it is even: there a paint looks like its swatch.
  bare: "#d5d3d1",
  alt: "A rose velvet sofa and a small round table before a wall",
};

/** Where the photograph and its wall lie in a scene it fills. */
const placeIn = (width: number, height: number) => {
  const k = Math.max(width / PHOTO.width, height / PHOTO.height);
  const [w, h] = [PHOTO.width * k, PHOTO.height * k];
  const left = Math.min(0, Math.max(width - w, width / 2 - PHOTO.focus.x * w));
  const top = Math.min(0, Math.max(height - h, height / 2 - PHOTO.focus.y * h));
  const metre = ((PHOTO.wall.bottom - PHOTO.wall.top) * h) / PHOTO.high;
  const wall = { left: left + PHOTO.wall.left * w, bottom: top + PHOTO.wall.bottom * h };
  return {
    picture: { left, top, width: w, height: h },
    metre,
    corner: [wall.left, wall.bottom] as [number, number],
    lamp: [left + PHOTO.lamp.x * w, top + PHOTO.lamp.y * h] as [number, number],
    handle: Math.max(28, top + PHOTO.handle * h),
    left: Math.max(0, wall.left),
    right: Math.min(width, left + PHOTO.wall.right * w),
    top: Math.max(0, top + PHOTO.wall.top * h),
    bottom: Math.min(height, wall.bottom),
    // The point of the wall under a finger, in metres from its lower left corner.
    at: (x: number, y: number): [number, number] => [(x - wall.left) / metre, (wall.bottom - y) / metre],
  };
};

const ROOM = /* wgsl */ `
struct Uniforms {
  // The paints of the left and the right side, the oldest first: each covers the
  // one before it as far as it is rolled on.
  paint: array<vec4f, 8>,
  // Where on the wall each was begun, in metres, and how many strokes there are to go.
  begun: array<vec4f, 8>,
  bare: vec4f,
  rolled_a: vec2f,
  rolled_b: vec2f,
  rolled_c: vec2f,
  rolled_d: vec2f,
  // The hour, and how far the lamp is up.
  light: vec2f,
  // The wall's lower left corner and the lamp, in points.
  corner: vec2f,
  lamp: vec2f,
  // Points to a metre, and the wall's height in metres.
  metre: f32,
  high: f32,
  // Where the two paints meet, in points from the left.
  edge: f32,
  // The middle of the glass on that line.
  knob: vec2f,
  // How far the photograph has come up.
  there: f32,
}

const ROLLER = 0.26;
const KNOB = 17.0;

fn hash(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453); }
fn noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2f(1.0, 0.0)), u.x), mix(hash(i + vec2f(0.0, 1.0)), hash(i + vec2f(1.0, 1.0)), u.x), u.y);
}
fn inside(d: f32, px: f32) -> f32 { return smoothstep(px, -px, d); }
fn linear(c: vec3f) -> vec3f { return select(pow((c + 0.055) / 1.055, vec3f(2.4)), c / 12.92, c <= vec3f(0.04045)); }
fn screen(c: vec3f) -> vec3f { return select(1.055 * pow(max(c, vec3f(0.0)), vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3f(0.0031308)); }

// The sky's light through the day: the hour it holds at, its colour and strength.
fn sky(hour: f32) -> vec4f {
  var at = array<f32, 9>(7.0, 9.5, 12.0, 14.0, 17.5, 19.3, 20.2, 21.0, 22.0);
  var is = array<vec4f, 9>(
    vec4f(0.84, 0.95, 1.18, 0.42), vec4f(0.95, 0.99, 1.07, 0.80), vec4f(1.0, 1.0, 1.0, 1.0), vec4f(1.0, 1.0, 1.0, 1.0),
    vec4f(1.06, 0.98, 0.90, 0.78), vec4f(1.14, 0.93, 0.84, 0.46), vec4f(0.94, 0.90, 1.10, 0.22), vec4f(0.68, 0.84, 1.28, 0.085), vec4f(0.58, 0.79, 1.40, 0.045));
  var c = is[0];
  for (var i = 1; i < 9; i++) { c = mix(c, is[i], smoothstep(at[i - 1], at[i], hour)); }
  return c;
}

fn rolled(k: i32) -> f32 {
  let pair = array<vec2f, 4>(uniforms.rolled_a, uniforms.rolled_b, uniforms.rolled_c, uniforms.rolled_d);
  return pair[k / 2][k % 2];
}

// The paint of a whole side, for the light it throws on the rest of the room.
fn paint_of(side: i32) -> vec3f {
  var c = linear(uniforms.paint[side * 4].rgb);
  for (var k = side * 4 + 1; k < side * 4 + 4; k++) { c = mix(c, linear(uniforms.paint[k].rgb), clamp(rolled(k), 0.0, 1.0)); }
  return c;
}

// The paint at a point of the wall.
fn paint(p: vec2f, side: i32) -> vec4f {
  var c = uniforms.paint[side * 4].rgb;
  var wet = 0.0;
  for (var i = 1; i < 4; i++) {
    let k = side * 4 + i;
    let done = rolled(k);
    if (done <= 0.0) { continue; }
    if (done >= 1.0) { c = uniforms.paint[k].rgb; wet = 0.0; continue; }
    // The roller goes up and down the whole wall, and on to the next stroke beside
    // it: up on one, down on the other. The first starts where the wall was touched.
    let at = uniforms.begun[k].xy;
    let stroke = abs(floor((p.x - at.x) / ROLLER + 0.5));
    let gone = (done * (uniforms.begun[k].z + 2.0) - stroke) / 2.0 * (uniforms.high + 0.10);
    let up = p.y - gone;
    let down = uniforms.high - p.y - gone;
    var d = select(up, down, stroke % 2.0 < 0.5);
    if (stroke < 0.5) { d = abs(p.y - at.y) - gone; }
    d += (noise(vec2f(p.x * 60.0, stroke * 7.0)) - 0.5) * 0.016;
    let on = select(0.0, inside(d, 0.012), gone > 0.0);
    c = mix(c, uniforms.paint[k].rgb, on);
    wet = max(wet * (1.0 - on), on * smoothstep(-1.3, 0.0, d) * smoothstep(1.0, 0.8, done));
  }
  return vec4f(linear(c), wet);
}

// The room at a point of the picture, painted and lit; not yet for the screen.
// The line between the paints is soft wide: in the glass it is squeezed.
fn room(at: vec2f, soft: f32) -> vec3f {
  let photo = sample_content(at / nsh.size);
  let there = uniforms.there;
  let wall = mix(1.0, clamp((1.0 - photo.a) / 0.3, 0.0, 1.0), there);
  let bare = linear(uniforms.bare.rgb);
  let seen = mix(bare, linear(photo.rgb), there);
  // What the camera saw on the bare wall is the light there: its shadows, its fall
  // from the window, and the colour both have.
  let through = seen / bare;
  let bright = dot(through, vec3f(0.2126, 0.7152, 0.0722));
  // Half of the wall's own tint goes: the paint covers it.
  let fall = mix(through, mix(vec3f(bright), through, 0.5), wall);

  let day = sky(uniforms.light.x);
  let lamp = uniforms.light.y;
  // Low light rakes and deepens the shadows; at noon they are as photographed.
  let depth = 1.0 + 0.35 * smoothstep(14.0, 19.0, uniforms.light.x);
  // The eye grows used to the dark, though not all the way.
  let used = pow(day.a * 0.94 + 0.36 * lamp * (1.0 - day.a) + 0.015, -0.62) * 0.964;
  let far = (at - uniforms.lamp) / uniforms.metre;
  let near = 1.0 / (1.0 + dot(far, far) * 1.6);
  // What stands in the room is nearer to the lamp than the wall behind it.
  let warm = vec3f(1.0, 0.70, 0.41) * lamp * mix(0.22 + 0.60 * near, 0.10 + 0.62 * near * near, wall);
  let light = day.rgb * day.a * pow(clamp(bright, 0.02, 1.0), depth - 1.0);

  let p = vec2f(at.x - uniforms.corner.x, uniforms.corner.y - at.y) / uniforms.metre;
  let side = smoothstep(-soft, soft, at.x - uniforms.edge);
  var coat = paint(p, select(1, 0, side < 0.5));
  if (side > 0.0 && side < 1.0) { coat = mix(coat, paint(p, select(0, 1, side < 0.5)), min(side, 1.0 - side)); }
  let painted = coat.rgb * (1.0 - 0.10 * coat.w) + vec3f(0.035) * coat.w * day.a;
  // The paint throws a little of its colour on all the rest.
  let thrown = mix(paint_of(1), paint_of(0), smoothstep(uniforms.edge + nsh.size.x * 0.4, uniforms.edge - nsh.size.x * 0.4, at.x));
  let rest = bare * (0.90 + 0.16 * thrown);
  var c = mix(rest, painted, wall) * fall * (light + warm) * used;

  // Unchanged up to the brightest paint, then easing into white.
  let over = max(c - 0.80, vec3f(0.0));
  c = select(c, 0.80 + 0.20 * (1.0 - exp(-over / 0.20)), c > vec3f(0.80));
  return screen(c);
}

fn shade(uv: vec2f) -> vec4f {
  let at = uv * nsh.size;
  let aa = 0.7 / nsh.scale;
  // The handle is a drop of clear glass: its rim bends what is behind, most at the outline.
  let q = at - uniforms.knob;
  let far = length(q);
  let n = q / max(far, 0.001);
  let inside = 1.0 - smoothstep(-aa, aa, far - KNOB);
  let rim = clamp(1.0 - (KNOB - far) / 11.0, 0.0, 1.0);
  let bend = 1.0 - sqrt(max(1.0 - rim * rim, 0.0));
  var c = room(select(at, at - q * 0.18 - n * bend * 34.0, inside > 0.0), select(aa, aa + 2.6 * rim, inside > 0.0));
  if (inside > 0.0) {
    c = mix(c, vec3f(1.0), 0.10 + 0.06 * rim);
    let facing = dot(n, vec2f(-0.5, -0.866));
    let line = smoothstep(1.5, 0.3, KNOB - far) * (0.08 + 0.80 * pow(max(facing, 0.0), 1.6) + 0.22 * pow(max(-facing, 0.0), 2.2));
    c = mix(c, vec3f(1.0), line);
    // Two short strokes to hold it by, white with a shade of their own.
    let stroke = length(vec2f(abs(q.x) - 3.0, max(abs(q.y) - 4.5, 0.0))) - 1.0;
    c = mix(c * (1.0 - 0.32 * smoothstep(2.6, 0.0, stroke)), vec3f(1.0), 1.0 - smoothstep(-aa, aa, stroke));
  }
  let shadow = 0.26 * exp(-max(length(q - vec2f(0.0, 3.0)) - KNOB, 0.0) / 5.0) + 0.10 * exp(-max(far - KNOB, 0.0) / 1.5);
  if (inside < 1.0) { c = mix(room(at, aa) * (1.0 - shadow), c, inside); }
  return vec4f(c + (hash(uv * 913.7) - 0.5) / 255.0, 1.0);
}
`;

const THEMES = {
  light: { panel: "#f8f8f7", card: "#ffffff", ink: "#222222", quiet: "#636363", soft: "#e9e9e8", press: "#dededd", line: "#cfcfce", on: "#ffffff" },
  dark: { panel: "#1b1b1b", card: "#262626", ink: "#f0f0ef", quiet: "#ababaa", soft: "#303030", press: "#3c3c3c", line: "#4a4a4a", on: "#1b1b1b" },
};
type Theme = (typeof THEMES)["light"];
const FOCUS = (theme: Theme) => ({ outlineStyle: "solid", outlineWidth: 2, outlineColor: theme.ink, outlineOffset: 3 }) as const;

type Four = [number, number, number, number];
const four = (color: string): Four => [
  parseInt(color.slice(1, 3), 16) / 255,
  parseInt(color.slice(3, 5), 16) / 255,
  parseInt(color.slice(5, 7), 16) / 255,
  1,
];

/** A coat of paint: where on the wall it was begun, and how far it is rolled on. */
type Coat = { color: Four; begun: [number, number, number]; rolled: AnimatedValue | number };
const coat = (paint: number): Coat => ({ color: four(PAINTS[paint].color), begun: [0, 1.3, 0], rolled: 1 });
// The shader shows a side's last four coats; a new one goes over those still wet.
const COATS = 4;

/** What is chosen: the two paints with their coats, the light and the wall. */
function createWall() {
  return {
    chosen: signal<[number, number]>([8, 3]),
    coats: signal<[Coat[], Coat[]]>([[coat(8)], [coat(3)]]),
    side: signal<0 | 1>(0),
    hour: signal(16),
    lamp: signal(false),
    share: signal(0.36),
    size: signal({ wide: 4.2, high: 2.6 }),
    basket: signal<string | null>(null),
  };
}

function Measure(props: { label: string; value: number; least: number; most: number; theme: Theme; onChange: (value: number) => void }) {
  const { theme } = props;
  const step = (by: number) => props.onChange(Math.round(Math.min(props.most, Math.max(props.least, props.value + by)) * 10) / 10);
  const knob = (text: string, name: string, by: number, off: boolean) => (
    <Button
      accessibilityLabel={`${props.label} ${name}`}
      disabled={off}
      onPress={() => step(by)}
      hitSlop={6}
      style={{
        width: 32,
        height: 32,
        borderRadius: 16,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: theme.soft,
        opacity: off ? 0.4 : 1,
        transitionProperty: "transform, colors",
        transitionDuration: 120,
      }}
      hoverStyle={{ backgroundColor: theme.press }}
      activeStyle={{ scale: 0.97 }}
      focusVisibleStyle={FOCUS(theme)}
    >
      <Text style={{ fontSize: 18, lineHeight: 22, fontWeight: "500", color: theme.ink }}>{text}</Text>
    </Button>
  );
  return (
    <View role="group" accessibilityLabel={props.label} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      {knob("−", "less", -0.2, props.value <= props.least)}
      <Text
        style={{
          width: 48,
          textAlign: "center",
          fontSize: 15,
          lineHeight: 20,
          fontWeight: "600",
          color: theme.ink,
          fontVariant: ["tabular-nums"],
        }}
      >{`${props.value.toFixed(1)} m`}</Text>
      {knob("+", "more", 0.2, props.value >= props.most)}
    </View>
  );
}

function Shop(props: { width: number; height: number; theme: Theme; state: ReturnType<typeof createWall> }) {
  const { width: W, height: H, theme } = props;
  const { chosen, coats, side, hour, lamp, share, size, basket } = props.state;
  const wide = W >= 720;
  const need = 404;
  const panelWidth = wide ? Math.min(440, W * 0.48) : W;
  const sceneWidth = wide ? W - panelWidth : W;
  const sceneHeight = wide ? H : Math.max(200, Math.min(W * 0.98, H - need));
  const panelHeight = wide ? H : H - sceneHeight;
  const pad = wide ? 28 : 16;
  const inner = panelWidth - pad * 2;
  const tight = inner < 320;
  const wall = placeIn(sceneWidth, sceneHeight);
  const there = createAnimatedValue(0);

  // The line between the paints. At either end one of them has the whole wall.
  const from = Math.max(24, wall.left);
  const to = Math.min(sceneWidth - 24, wall.right);
  const edge = createAnimatedValue(from + share() * (to - from));
  const ends = { extrapolate: "clamp" } as const;
  const handle = edge.interpolate({ inputRange: [from, to], outputRange: [from, to], ...ends });
  const meet = edge.interpolate({ inputRange: [from, from + 30, to - 30, to], outputRange: [-4, from + 30, to - 30, sceneWidth + 4], ...ends });
  let held = 0;
  const cut = (x: number) => share.set(Math.min(1, Math.max(0, (x - from) / (to - from))));
  const push = (next: number) => {
    const value = Math.min(1, Math.max(0, next));
    share.set(value);
    const x = from + value * (to - from);
    if (reduceMotion()) edge.set(x);
    else edge.spring(x, { stiffness: 320, damping: 36 });
  };

  // The day.
  const track = inner - 28;
  const sun = createAnimatedValue(((hour() - FIRST) / (LAST - FIRST)) * track);
  const time = sun.interpolate({ inputRange: [0, track], outputRange: [FIRST, LAST], ...ends });
  const thumb = sun.interpolate({ inputRange: [0, track], outputRange: [0, track], ...ends });
  const read = (x: number) => {
    const next = Math.round((FIRST + (Math.min(track, Math.max(0, x)) / track) * (LAST - FIRST)) * 4) / 4;
    if (next !== hour()) hour.set(next);
  };
  const toHour = (next: number) => {
    hour.set(Math.min(LAST, Math.max(FIRST, next)));
    const x = ((hour() - FIRST) / (LAST - FIRST)) * track;
    if (reduceMotion()) sun.set(x);
    else sun.spring(x, { stiffness: 320, damping: 36 });
  };
  const lit = createAnimatedValue(lamp() ? 1 : 0);
  const turn = () => {
    lamp.set(!lamp());
    if (reduceMotion()) lit.set(lamp() ? 1 : 0);
    else lit.timing(lamp() ? 1 : 0, { duration: 220, easing: "easeOut" });
  };

  // Paint goes on from the last place touched on its side of the wall.
  const touched: [[number, number], [number, number]] = [
    wall.at(from + 60, (wall.top + wall.bottom) / 2),
    wall.at(to - 60, (wall.top + wall.bottom) / 2),
  ];
  // How many strokes of the roller it is to the far end of its side.
  const strokes = (at: 0 | 1) => {
    const meets = from + share() * (to - from);
    const [x] = touched[at];
    const [first] = wall.at(at ? meets : from, 0);
    const [last] = wall.at(at ? sceneWidth : meets, 0);
    return Math.ceil(Math.max(x - first, last - x, 0) / 0.26) + 1;
  };
  const roll = (paint: number) => {
    const at = side();
    if (chosen()[at] === paint) return;
    const next: [number, number] = [...chosen()];
    next[at] = paint;
    chosen.set(next);
    basket.set(null);
    const rolled = createAnimatedValue(reduceMotion() ? 1 : 0);
    const all: [Coat[], Coat[]] = [...coats()];
    const fresh: Coat = { color: four(PAINTS[paint].color), begun: [...touched[at], strokes(at)], rolled };
    all[at] = [...all[at], fresh].slice(-COATS);
    coats.set(all);
    if (!reduceMotion()) rolled.timing(1, { duration: 260 + 45 * fresh.begun[2], easing: "linear" });
  };

  const paintOf = (at: 0 | 1) => PAINTS[chosen()[at]];
  const stack = (at: 0 | 1) => Array.from({ length: COATS }, (_, i) => coats()[at][i] ?? { ...coats()[at][0], rolled: 0 });
  const uniforms = () => {
    const all = [...stack(0), ...stack(1)];
    const pair = (i: number) => [all[i].rolled, all[i + 1].rolled] as [number, number];
    return {
      paint: all.map(({ color }) => color),
      begun: all.map(({ begun }): Four => [...begun, 0]),
      rolled_a: pair(0),
      rolled_b: pair(2),
      rolled_c: pair(4),
      rolled_d: pair(6),
      bare: four(PHOTO.bare),
      light: [time, lit] as [typeof time, typeof lit],
      corner: wall.corner,
      lamp: wall.lamp,
      metre: wall.metre,
      high: PHOTO.high,
      edge: meet,
      knob: [handle, wall.handle] as [typeof handle, number],
      there,
    };
  };

  const litres = () => litresFor(size().wide, size().high);
  const resize = (next: Partial<{ wide: number; high: number }>) => {
    size.set({ ...size(), ...next });
    basket.set(null);
  };
  let panning = false;

  const Card = (card: { at: 0 | 1 }) => (
    <Button
      role="radio"
      accessibilityLabel={`${card.at ? "Right" : "Left"} side: ${paintOf(card.at).name}`}
      accessibilityState={{ checked: side() === card.at }}
      onPress={() => side.set(card.at)}
      style={{
        flex: 1,
        height: 60,
        borderRadius: 14,
        flexDirection: "row",
        alignItems: "center",
        gap: tight ? 7 : 10,
        paddingLeft: tight ? 6 : 9,
        paddingRight: 4,
        backgroundColor: theme.card,
        borderWidth: 2,
        borderColor: side() === card.at ? theme.ink : theme.soft,
        transitionProperty: "transform, colors",
        transitionDuration: 120,
      }}
      activeStyle={{ scale: 0.97 }}
      focusVisibleStyle={FOCUS(theme)}
    >
      <View style={{ width: tight ? 26 : 40, height: 40, borderRadius: 8, backgroundColor: paintOf(card.at).color }} />
      <View style={{ flex: 1 }}>
        <Text style={{ numberOfLines: 1, fontSize: tight ? 13 : 15, lineHeight: 20, fontWeight: "600", color: theme.ink }}>
          {paintOf(card.at).name}
        </Text>
        <Text
          style={{ numberOfLines: 1, fontSize: 13, lineHeight: 17, color: theme.quiet }}
        >{`No. ${paintOf(card.at).code}, ${card.at ? "right" : "left"}`}</Text>
      </View>
    </Button>
  );

  const Panel = () => (
    <View
      style={{
        width: panelWidth,
        minHeight: panelHeight,
        paddingLeft: pad,
        paddingRight: pad,
        paddingTop: wide ? 28 : 14,
        paddingBottom: wide ? 28 : 16,
        justifyContent: wide && H > 620 ? "center" : "space-between",
        gap: wide && H > 620 ? 26 : 10,
      }}
    >
      <View role="radiogroup" accessibilityLabel="Side of the wall" style={{ flexDirection: "row", gap: 10 }}>
        <Card at={0} />
        <Card at={1} />
      </View>

      <View role="radiogroup" accessibilityLabel="Paints" style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {PAINTS.map((paint, i) => {
          const on = () => chosen()[side()] === i;
          return (
            <Button
              role="radio"
              accessibilityLabel={paint.name}
              accessibilityState={{ checked: on() }}
              onPress={() => roll(i)}
              style={{
                width: Math.floor((inner - 40) / 6),
                height: 44,
                borderRadius: 9,
                backgroundColor: paint.color,
                borderWidth: 1,
                borderColor: "rgba(128,128,128,0.28)",
                outlineStyle: "solid",
                outlineWidth: on() ? 2 : 0,
                outlineColor: theme.ink,
                outlineOffset: 2,
                transitionProperty: "transform",
                transitionDuration: 120,
              }}
              activeStyle={{ scale: 0.95 }}
              focusVisibleStyle={{ ...FOCUS(theme), outlineWidth: 3 }}
            />
          );
        })}
      </View>

      <View style={{ gap: 2 }}>
        <View style={{ height: 40, flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Text style={{ width: 54, fontSize: 18, lineHeight: 24, fontWeight: "600", color: theme.ink, fontVariant: ["tabular-nums"] }}>
            {clock(hour())}
          </Text>
          <Text style={{ flex: 1, numberOfLines: 1, fontSize: 14, lineHeight: 20, color: theme.quiet }}>{lightAt(hour(), lamp())}</Text>
          <Button
            role="switch"
            accessibilityLabel="Lamp"
            accessibilityState={{ checked: lamp() }}
            onPress={turn}
            style={{
              height: 36,
              borderRadius: 18,
              flexDirection: "row",
              alignItems: "center",
              gap: 7,
              paddingLeft: 12,
              paddingRight: 14,
              backgroundColor: lamp() ? theme.ink : theme.soft,
              transitionProperty: "transform, colors",
              transitionDuration: 160,
            }}
            activeStyle={{ scale: 0.97 }}
            focusVisibleStyle={FOCUS(theme)}
          >
            <View
              style={{
                width: 10,
                height: 10,
                borderRadius: 5,
                backgroundColor: lamp() ? "#f2b45c" : "transparent",
                borderWidth: lamp() ? 0 : 2,
                borderColor: theme.quiet,
              }}
            />
            <Text style={{ fontSize: 14, lineHeight: 18, fontWeight: "600", color: lamp() ? theme.on : theme.ink }}>
              {lamp() ? "Lamp on" : "Lamp off"}
            </Text>
          </Button>
        </View>
        <View
          role="adjustable"
          accessibilityLabel="Time of day"
          accessibilityValue={{ min: FIRST, max: LAST, now: hour(), text: `${clock(hour())}, ${lightAt(hour(), lamp())}` }}
          accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
          onAccessibilityAction={({ actionName }) => toHour(hour() + (actionName === "increment" ? 0.5 : -0.5))}
          focusable
          onKeyDown={({ key }) => {
            const next = {
              ArrowRight: hour() + 0.5,
              ArrowUp: hour() + 0.5,
              ArrowLeft: hour() - 0.5,
              ArrowDown: hour() - 0.5,
              Home: FIRST,
              End: LAST,
            }[key];
            if (next !== undefined) toHour(next);
          }}
          pan={{ x: sun }}
          panActivation={{ activeOffsetX: 1, failOffsetY: 14 }}
          onTouchStart={(e) => {
            sun.set(Math.min(track, Math.max(0, e.locationX - 14)));
            read(e.locationX - 14);
          }}
          onTouchMove={(e) => panning && read(e.locationX - 14)}
          onPanStart={() => {
            panning = true;
          }}
          onPanEnd={() => {
            panning = false;
          }}
          style={{ width: inner, height: 40, borderRadius: 12, cursor: "pointer" }}
          focusVisibleStyle={{ ...FOCUS(theme), outlineOffset: 0 }}
        >
          <View
            style={{
              position: "absolute",
              left: 14,
              top: 18,
              width: track,
              height: 4,
              borderRadius: 2,
              backgroundColor: theme.line,
              pointerEvents: "none",
            }}
          />
          <View
            style={{
              position: "absolute",
              left: 0,
              top: 6,
              width: 28,
              height: 28,
              borderRadius: 14,
              borderWidth: 3,
              borderColor: theme.panel,
              backgroundColor: theme.ink,
              translate: [thumb, 0],
              pointerEvents: "none",
            }}
          />
        </View>
      </View>

      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
        <Measure label="Wall width" value={size().wide} least={1.2} most={9} theme={theme} onChange={(wide) => resize({ wide })} />
        <Text accessibilityElementsHidden style={{ fontSize: 14, lineHeight: 20, color: theme.quiet }}>by</Text>
        <Measure label="Wall height" value={size().high} least={2} most={4} theme={theme} onChange={(high) => resize({ high })} />
        <Text
          accessibilityLiveRegion="polite"
          style={{ flexGrow: 1, textAlign: "right", fontSize: 14, lineHeight: 20, color: theme.quiet, fontVariant: ["tabular-nums"] }}
        >{`Needs ${litres().toFixed(1)} l`}</Text>
      </View>

      <Button
        onPress={() => basket.set(basket() ? null : paintOf(side()).name)}
        style={{
          height: 48,
          borderRadius: 14,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: basket() ? theme.soft : theme.ink,
          transitionProperty: "transform, colors",
          transitionDuration: 140,
        }}
        hoverStyle={{ opacity: 0.9 }}
        activeStyle={{ scale: 0.97 }}
        focusVisibleStyle={FOCUS(theme)}
      >
        <Text
          style={{ fontSize: 16, lineHeight: 22, fontWeight: "600", color: basket() ? theme.ink : theme.on, fontVariant: ["tabular-nums"] }}
        >
          {basket() ? `${basket()} is in the basket. Undo` : `Add ${tinsFor(litres())} of ${paintOf(side()).name}`}
        </Text>
      </Button>
    </View>
  );

  return (
    <View style={{ width: W, height: H, backgroundColor: theme.panel }}>
      <View
        onTouchStart={(e) => {
          if (e.locationX < wall.left) return;
          const at = e.locationX < from + share() * (to - from) ? 0 : 1;
          touched[at] = wall.at(e.locationX, Math.min(wall.bottom, Math.max(wall.top, e.locationY)));
          if (side() !== at) side.set(at);
        }}
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width: sceneWidth,
          height: sceneHeight,
          overflow: "hidden",
          backgroundColor: "#a9a49c",
        }}
      >
        <ShaderEffect
          source={ROOM}
          paused
          uniforms={uniforms()}
          role="image"
          accessibilityLabel={`${PHOTO.alt} at ${clock(hour())}, the wall painted ${paintOf(0).name} on the left and ${paintOf(1).name} on the right`}
          style={{ position: "absolute", left: 0, top: 0, width: sceneWidth, height: sceneHeight, pointerEvents: "none" }}
        >
          <Image
            src={PHOTO.src}
            fadeDuration={0}
            onLoad={() => (reduceMotion() ? there.set(1) : there.timing(1, { duration: 240, easing: "easeOut" }))}
            style={{ position: "absolute", ...wall.picture }}
          />
        </ShaderEffect>
        <View
          role="adjustable"
          accessibilityLabel="Where the two paints meet"
          accessibilityValue={{
            min: 0,
            max: 100,
            now: Math.round(share() * 100),
            text: `${paintOf(0).name} on ${Math.round(share() * 100)} percent of the wall`,
          }}
          accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
          onAccessibilityAction={({ actionName }) => push(share() + (actionName === "increment" ? 0.1 : -0.1))}
          focusable
          onKeyDown={({ key }) => {
            const next = { ArrowRight: share() + 0.05, ArrowLeft: share() - 0.05, Home: 0, End: 1 }[key];
            if (next !== undefined) push(next);
          }}
          pan={{ x: edge }}
          panActivation={{ activeOffsetX: 1, failOffsetY: 14 }}
          onTouchStart={(e) => {
            e.stopPropagation();
            held = e.pageX - (from + share() * (to - from));
          }}
          onTouchMove={(e) => cut(e.pageX - held)}
          onPanEnd={() => push(share())}
          style={{
            position: "absolute",
            left: -24,
            top: wall.top,
            width: 48,
            height: wall.bottom - wall.top,
            borderRadius: 24,
            alignItems: "center",
            cursor: "ew-resize",
            translate: [handle, 0],
          }}
          focusVisibleStyle={{ outlineStyle: "solid", outlineWidth: 2, outlineColor: "#ffffff", outlineOffset: 0 }}
        />
      </View>

      <View style={{ position: "absolute", right: 0, bottom: 0, width: panelWidth, height: panelHeight }}>
        <If when={panelHeight < need} else={<Panel />}>
          <Scroll style={{ flex: 1 }}>
            <Panel />
          </Scroll>
        </If>
      </View>
    </View>
  );
}

function App() {
  // Made here, not in `Shop`, which is laid out anew with the window.
  const state = createWall();
  return (
    <Each of={[windowSize()]} key={(size) => `${size.width}x${size.height}`}>
      {(size) => (
        <Shop state={state} width={size().width} height={size().height} theme={THEMES[colorScheme() === "dark" ? "dark" : "light"]} />
      )}
    </Each>
  );
}

mount(App);
