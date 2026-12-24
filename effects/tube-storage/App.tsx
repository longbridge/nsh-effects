// What fills a phone, as one arch of clear tube with a liquid for each kind of thing. A press lifts a piece and its
// number runs. Cleaning up lets its liquid run out as far as there is something to clear; then the piece closes up
// round what is left, the others move together and the empty glass grows. Undo runs it back, from wherever it is.
//
// What to take: `createStorage` holds the sizes and moves the pieces, all with native values; `TUBE` draws any five
// shares of a whole, flat and sharp at any size, from one distance to their edge; `Number` is a figure with rolling digits.
import {
  type AnimatedValue,
  announce,
  createAnimatedValue,
  Easing,
  effect,
  LayoutAnimation,
  mount,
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

/** The angle the arch covers, in radians, and the space between two pieces, of the whole arch. */
const SWEEP = 4.5;
const GAP = 0.0105;
/** The picture in radii of the arch: its width, its height, and how far down the arch's middle is. */
const RADII = { width: 3, height: 2.3, middle: 1.37 };

const TUBE = /* wgsl */ `
struct Uniforms {
  /** Where the second to the fifth piece begin along the arch, 0 to 1. The fifth is what is free: glass alone. */
  start1: f32, start2: f32, start3: f32, start4: f32,
  /** How far each piece is lifted. */
  lift0: f32, lift1: f32, lift2: f32, lift3: f32,
  /** How high the liquid stands in each, 0 to 1. */
  level0: f32, level1: f32, level2: f32, level3: f32,
  inks: array<vec4f, 4>,
}

const SWEEP = ${SWEEP};
const GAP = ${GAP};
/** Half the tube's thickness, and the radius of every corner. */
const HALF = 0.1;
const CORNER = 0.052;
const LIGHT = vec2f(-0.64, 0.77);

/** How much of a pixel lies inside an edge, d radii away from it (less than 0 inside). */
fn cover(d: f32, pixel: f32) -> f32 { return clamp(0.5 - d / pixel, 0.0, 1.0); }
/** How much of a pixel a line covers that runs from a to b inside the edge. */
fn line(d: f32, a: f32, b: f32, pixel: f32) -> f32 { return cover(d + a, pixel) - cover(d + b, pixel); }

fn shade(uv: vec2f) -> vec4f {
  let u = uniforms;
  let unit = ${RADII.width.toFixed(1)} / nsh.size.x;
  let pixel = unit / nsh.scale;
  let p = vec2f((uv.x - 0.5) * nsh.size.x * unit, ${RADII.middle} - uv.y * nsh.size.y * unit);
  let r = length(p);
  if (abs(r - 1.0) > 0.2) { return vec4f(0.0); }

  // The piece that is nearest: between two of them the middle of the gap parts them.
  let at = array<f32, 6>(0.0, u.start1, u.start2, u.start3, u.start4, 1.0 + GAP);
  let along = atan2(p.x, p.y) / SWEEP + 0.5 + GAP * 0.5;
  var i = 0;
  for (var k = 1; k < 5; k++) { if (along >= at[k]) { i = k; } }
  let lift = array<f32, 5>(u.lift0, u.lift1, u.lift2, u.lift3, 0.0)[i];
  let level = array<f32, 5>(u.level0, u.level1, u.level2, u.level3, 0.0)[i];
  let ink = array<vec4f, 5>(u.inks[0], u.inks[1], u.inks[2], u.inks[3], vec4f(0.0))[i].rgb;

  // Its shape: a band of the ring, cut by two lines through its middle that keep half the gap away, so that a gap is
  // as wide outside as inside. The piece is turned upright and folded: one end stands for both.
  let half = HALF * (1.0 + 0.2 * lift);
  let gap = GAP * SWEEP * 0.5;
  let from0 = (at[i] - 0.5 - GAP * 0.5) * SWEEP;
  let to0 = (at[i + 1] - 0.5 - GAP * 0.5) * SWEEP;
  let middle = (from0 + to0) * 0.5;
  let wide = (to0 - from0) * 0.5;
  let turned = atan2(p.x, p.y) - middle;
  let end = r * sin(clamp(abs(turned) - wide, -1.57, 1.57)) + gap;
  let corner = min(CORNER, max((wide - gap) * 0.8, 0.002));
  let q = vec2f(abs(r - 1.0) - half, end) + corner;
  let d = min(max(q.x, q.y), 0.0) + length(max(q, vec2f(0.0))) - corner;
  let inside = cover(d, pixel);
  if (inside <= 0.0) { return vec4f(0.0); }

  // Round across: 0 along the middle of the tube, 1 at its sides, -1 at the side toward the arch's middle.
  let across = clamp((r - 1.0) / half, -1.0, 1.0);
  let out = p / r;
  let point = 1.0 / nsh.size.x * ${RADII.width.toFixed(1)};
  // One light, up on the left: where the tube's round side faces it. It runs on from piece to piece.
  let normal = vec3f(out * across, sqrt(max(1.0 - across * across, 0.0)));
  let facing = max(dot(normal, normalize(vec3f(LIGHT * 0.62, 0.78))), 0.0);
  let toward = smoothstep(-0.2, 1.0, dot(out, LIGHT));
  let shine = pow(facing, 14.0) * toward * smoothstep(0.0, -0.055, d);
  // The wall: one even line at the edge.
  let wall = line(d, 0.0, 1.0 * point, pixel);
  let near = exp(d / (half * 0.3));

  // Empty, it is clear: a breath of light at its sides.
  var glass = vec4f(0.86, 0.93, 0.91, 0.05 + 0.1 * near + 0.09 * shine);
  glass.a = mix(glass.a, 0.4, wall);

  // Full, the light is in the color: deep along the middle, clear and bright toward the sides, most away from the light.
  let through = 0.5 - 0.5 * dot(normal.xy, LIGHT);
  let bright = mix(ink, vec3f(1.0), 0.3) + ink * 0.12;
  var full = mix(ink * (0.9 + 0.14 * through), bright, clamp(across * across * (0.35 + 0.5 * through) + 0.3 * near, 0.0, 1.0));
  full = mix(full, vec3f(1.0), 0.36 * shine);
  full = mix(full, mix(ink, vec3f(1.0), 0.55), wall * 0.85);

  // The liquid's surface is level, whichever way the piece leans: between the lowest and the highest place of the piece.
  let c0 = cos(from0 + gap);
  let c1 = cos(to0 - gap);
  let low = min(c0 * (1.0 - sign(c0) * half), c1 * (1.0 - sign(c1) * half));
  var high = max(c0 * (1.0 + sign(c0) * half), c1 * (1.0 + sign(c1) * half));
  if (from0 < 0.0 && to0 > 0.0) { high = 1.0 + half; }
  // At its ends it is out of sight, so that a full piece has no line.
  let top = mix(low - 0.03, high + 0.03, level);
  let wet = cover(p.y - top, pixel);
  let surface = line(p.y - top, 0.0, 1.2 * point, pixel) * (1.0 - wall);
  full = mix(full, mix(ink, vec3f(1.0), 0.6), surface * 0.8);
  let color = mix(glass, vec4f(clamp(full, vec3f(0.0), vec3f(1.0)), 1.0), wet);
  return vec4f(color.rgb, color.a * inside);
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
  /** The liquid's color, and the dot's beside the name. */
  ink: string;
}
const KINDS: Kind[] = [
  { name: "Photos", size: 41.8, spare: 9.6, what: "duplicates and blurred shots", ink: "#54c926" },
  { name: "Apps", size: 27.3, spare: 11.2, what: "apps not opened this year", ink: "#22b89c" },
  { name: "Messages", size: 14.6, spare: 6.4, what: "old attachments", ink: "#2fa3e8" },
  { name: "Recordings", size: 8.2, spare: 3.7, what: "recordings already shared", ink: "#7f8af0" },
];
const ALL = 128;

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

  /** Each says whether it came to its end: something newer may have turned it round. */
  const spring = async (value: AnimatedValue, to: number, config: typeof SPRING) => {
    if (!reduceMotion()) return (await value.spring(to, config)).finished;
    value.set(to);
    return true;
  };
  const run = async (value: AnimatedValue, to: number, duration: number) => {
    if (!reduceMotion()) return (await value.timing(to, { duration, easing: Easing.inOut(Easing.quad) })).finished;
    value.set(to);
    return true;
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
  const size = () => Math.min(97, props.width * 0.152);
  /** Where the press began. */
  let down: [number, number] = [0, 0];
  /** The kind whose piece is at a point; -1 for the empty glass, nothing beside the arch. */
  const pieceAt = (x: number, y: number) => {
    const unit = RADII.width / props.width;
    const [px, py] = [(x - props.width / 2) * unit, RADII.middle - y * unit];
    // The tube is slender, the finger is not.
    if (Math.abs(Math.hypot(px, py) - 1) > 0.24) return undefined;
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
        inks: storage.kinds.map((k) => k.ink),
      }}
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
      style={{ width: props.width, height: (props.width * RADII.height) / RADII.width, alignItems: "center", paddingTop: props.width * 0.325, cursor: "pointer" }}
    >
      <Number value={storage.chosen() < 0 ? storage.used() : storage.size(storage.chosen())} size={size()} />
      <Text style={{ ...LABEL, fontSize: Math.max(17, size() * 0.27), lineHeight: Math.max(22, size() * 0.36), color: GRAY }}>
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
        <View style={{ width: 11, height: 11, borderRadius: 6, backgroundColor: kind.ink }} />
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
  const arch = () => (wide() ? Math.min(640, bounds().width * 0.51, ((bounds().height - 90) * RADII.width) / RADII.height) : Math.min(bounds().width, 460));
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
