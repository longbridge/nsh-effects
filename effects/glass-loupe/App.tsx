// A magnifying glass on a shop's print. Take it anywhere: it rises off the paper, enlarges more the higher it
// is, and follows just above the finger; let go, it sinks back to where you left it.
//
// One shader draws the glass. Its child is the same print, `zoom` times as large and moved so that the point
// under the middle of the glass stays there: the middle shows that, sharp, and in the last points before the rim
// the shader runs over into the page behind (`sample_backdrop`), as a lens does. The finger moves animated values; no code
// runs from one frame to the next.
//
// What to take: LOUPE is the glass; `createGlass` is how it is held.
import {
  type AnimatedNode,
  cleanup,
  computed,
  createAnimatedValue,
  type GestureResponderEvent,
  Image,
  keymap,
  mount,
  type PanEvent,
  reduceMotion,
  setColorScheme,
  ShaderEffect,
  signal,
  Text,
  View,
} from "nsh";

const PAD = 64; // how far around the glass the shader draws: the shadow

const LOUPE = /* wgsl */ `
struct Uniforms { zoom: f32, pad: f32, lift: f32 }
const LIGHT = vec2f(-0.6, -0.8);
const WALL = vec3f(0.80, 0.81, 0.825);

fn behind(q: vec2f) -> vec3f {
  let c = sample_backdrop(q / nsh.size + 0.5);
  return mix(WALL, c.rgb, c.a);
}
/// What lies q points from the middle of the glass: from the large picture where that reaches, else from the page.
fn world(q: vec2f) -> vec3f {
  let big = q * uniforms.zoom;
  let far = max(abs(big.x), abs(big.y)) / (nsh.size.x * 0.5);
  if (far >= 1.0) { return behind(q); }
  let c = sample_content(big / nsh.size + 0.5);
  let near = mix(WALL, c.rgb, c.a);
  if (far < 0.94) { return near; }
  return mix(near, behind(q), smoothstep(0.94, 1.0, far));
}
/// How far from the middle the eye looks, in radii, for a place r of the way out. Clear and even almost to the edge;
/// there the glass turns down steeply, and what lies around it is drawn together into the last few points.
fn looks(r: f32, rim: f32) -> f32 {
  let x = clamp((r - 1.0 + rim) / rim, 0.0, 1.0);
  return r / uniforms.zoom + pow(x, 2.7) * (1.16 - 1.0 / uniforms.zoom);
}

fn shade(uv: vec2f) -> vec4f {
  let lift = clamp(uniforms.lift, 0.0, 1.2);
  // Nearer to the eye it is a little larger.
  let radius = nsh.size.x * 0.5 * mix(0.94, 1.0, min(lift, 1.0));
  let p = uv * nsh.size - nsh.size * 0.5;
  let away = length(p);
  let d = away - radius;
  let pixel = 1.0 / nsh.scale;
  let inside = clamp(0.5 - d / pixel, 0.0, 1.0);

  // The shadow on the print: wide and soft, wider and further off the higher the glass is.
  let soft = mix(9.0, 30.0, lift);
  let low = length(p - mix(vec2f(1.0, 3.0), vec2f(5.0, 16.0), lift)) - radius;
  let edge = 1.0 - smoothstep(uniforms.pad * 0.5, uniforms.pad, d);
  let dark = (mix(0.30, 0.26, lift) * smoothstep(soft, -soft, low) + 0.10 * exp(-max(d, 0.0) / 1.6)) * edge;
  if (inside <= 0.0) { return vec4f(0.03, 0.04, 0.06, dark); }

  let n = p / max(away, 0.001);
  let r = min(away / radius, 1.0);
  let rim = min(17.0 / radius, 0.2);
  var color: vec3f;
  if (r < 1.0 - rim) {
    color = world(p / uniforms.zoom);
  } else {
    // Here much is drawn into few pixels: each looks along the whole of what it covers, so nothing in it has steps.
    // Red bends a little less than blue: the slightest fringe.
    let step = pixel / radius;
    var sum = vec3f(0.0);
    for (var i = 0; i < 8; i++) {
      let at = min(r + ((f32(i) + 0.5) / 8.0 - 0.5) * step, 1.0);
      let s = looks(at, rim);
      let split = 0.035 * (s - at / uniforms.zoom);
      sum += vec3f(world(n * (s - split) * radius).r, world(n * s * radius).g, world(n * (s + split) * radius).b);
    }
    color = sum / 8.0;
  }

  // A hair of light at the very edge, brightest toward the light and across from it, and its breath just inside.
  let facing = dot(n, LIGHT);
  let toward = 0.38 + 0.62 * smoothstep(0.1, 1.0, facing) + 0.36 * smoothstep(0.35, 1.0, -facing);
  let hair = clamp(0.5 - (d + 1.1) / pixel, 0.0, 1.0);
  color = mix(color, vec3f(1.0), (1.0 - hair) * 0.9 * min(toward, 1.0));
  color = mix(color, vec3f(1.0), 0.34 * exp((d + 1.1) / 4.0) * hair * smoothstep(0.2, 1.0, abs(facing)));
  let a = inside + (1.0 - inside) * dark;
  return vec4f(color * inside / a, a);
}
`;

// ---- The print ---------------------------------------------------------------------

type Point = { x: number; y: number };
const PHOTO = { width: 2400, height: 1600, color: "#8f8780", alt: "A yellow and green parakeet with a dark beak, looking to the left" };
/** What there is to look at, in points of the photograph. */
const SPOTS = [
  { name: "the eye", x: 1180, y: 450 },
  { name: "the beak", x: 940, y: 690 },
  { name: "the neck", x: 1290, y: 1080 },
  { name: "the wing", x: 1780, y: 1000 },
];
/** The two formats: the part of the photograph each shows, and the files it is in. */
const UPRIGHT = {
  size: "40 × 50 cm",
  from: 740,
  width: 1280,
  parts: [{ src: "/effects/photos/bird-yellow-tall.webp", from: 0, width: 1280 }],
};
// The left half reaches a little under the right one, so that no seam shows.
const ACROSS: typeof UPRIGHT = {
  size: "60 × 40 cm",
  from: 0,
  width: 2400,
  parts: [
    { src: "/effects/photos/bird-yellow-left.webp", from: 0, width: 1224 },
    { src: "/effects/photos/bird-yellow-right.webp", from: 1200, width: 1200 },
  ],
};
/** The white paper around the photograph, for each point of the print's width. */
const EDGE = 0.04;

/** The photograph on its paper, `scale` points to each of its pixels. */
function Print(props: { format: typeof UPRIGHT; width: number; lying?: boolean }) {
  const edge = () => props.width * EDGE;
  const scale = () => (props.width - edge() * 2) / props.format.width;
  return (
    <View
      role={props.lying ? "image" : undefined}
      accessibilityLabel={props.lying ? PHOTO.alt : undefined}
      style={{
        width: props.width,
        height: PHOTO.height * scale() + edge() * 2,
        backgroundColor: "#fafafa",
        boxShadow: props.lying ? "0 1px 2px rgba(20,24,30,0.22), 0 14px 28px rgba(20,24,30,0.20)" : undefined,
      }}
    >
      <View
        style={{
          position: "absolute",
          left: edge(),
          top: edge(),
          width: props.format.width * scale(),
          height: PHOTO.height * scale(),
          backgroundColor: PHOTO.color,
          overflow: "hidden",
        }}
      >
        {props.format.parts.map((part) => (
          <Image
            src={part.src}
            style={{ position: "absolute", left: part.from * scale(), top: 0, width: part.width * scale(), height: PHOTO.height * scale() }}
          />
        ))}
      </View>
    </View>
  );
}

// ---- How the glass is held -----------------------------------------------------------

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const FOLLOW = { stiffness: 420, damping: 36 };
const RISE = { stiffness: 260, damping: 24 };
const SINK = { stiffness: 210, damping: 26 };

/** The glass over a photograph `area` (in points of the stage) in size and place. */
function createGlass(area: () => { x: number; y: number; width: number; height: number }) {
  // Where the glass is: what the finger has moved it, and a shift that a spring brings in.
  const drag = { x: createAnimatedValue(0), y: createAnimatedValue(0) };
  const shift = { x: createAnimatedValue(0), y: createAnimatedValue(0) };
  const lift = createAnimatedValue(0);
  const held = signal(false);
  const spot = signal(SPOTS[0].name);
  const base = { x: 0, y: 0 };
  const by = { x: 0, y: 0 };
  let sinking: ReturnType<typeof setTimeout> | undefined;

  const inside = (p: Point): Point => {
    const a = area();
    return { x: clamp(p.x, a.x, a.x + a.width), y: clamp(p.y, a.y, a.y + a.height) };
  };
  const where = (): Point => ({ x: base.x + by.x, y: base.y + by.y });
  const shiftTo = (p: Point, jump = reduceMotion()) => {
    by.x = p.x - base.x;
    by.y = p.y - base.y;
    if (jump) {
      shift.x.set(by.x);
      shift.y.set(by.y);
    } else {
      shift.x.spring(by.x, FOLLOW);
      shift.y.spring(by.y, FOLLOW);
    }
  };
  const raise = (up: boolean) => {
    clearTimeout(sinking);
    if (reduceMotion()) lift.set(up ? 1 : 0);
    else lift.spring(up ? 1 : 0, up ? RISE : SINK);
  };
  /** Keeps the nearest thing's name, to be spoken. */
  const name = (nearest: (p: Point) => string) => spot.set(nearest(where()));

  return {
    held,
    lift,
    spot,
    name,
    where,
    /** The middle of the glass; it stays over the photograph. */
    get x() {
      const a = area();
      return drag.x.add(shift.x).interpolate({ inputRange: [a.x, a.x + a.width], outputRange: [a.x, a.x + a.width] });
    },
    get y() {
      const a = area();
      return drag.y.add(shift.y).interpolate({ inputRange: [a.y, a.y + a.height], outputRange: [a.y, a.y + a.height] });
    },
    pan: drag,
    put: (p: Point) => shiftTo(p, true),
    take(p: Point) {
      held.set(true);
      shiftTo(p);
      raise(true);
    },
    release(dragged?: Point) {
      held.set(false);
      raise(false);
      // What the finger went beyond the photograph is forgotten, so the next drag answers at once.
      const p = inside({ x: (dragged?.x ?? base.x) + by.x, y: (dragged?.y ?? base.y) + by.y });
      base.x = p.x - by.x;
      base.y = p.y - by.y;
      drag.x.set(base.x);
      drag.y.set(base.y);
    },
    /** Not taken after all: down again at `p`. */
    back(p: Point) {
      held.set(false);
      raise(false);
      shiftTo(p);
    },
    /** By keys: up, over to there, and down again after a while. */
    visit(p: Point) {
      raise(true);
      shiftTo(inside(p));
      sinking = setTimeout(() => raise(false), 900);
    },
  };
}

// ---- The shop's page -----------------------------------------------------------------

/** The glass is in the hand from the first point. */
const AT_ONCE = { activeOffsetX: 1, activeOffsetY: 1 };

const WALL = "#cccfd3";
const INK = "#15181c";
const SOFT = "#4d545c";

function App() {
  setColorScheme("light");
  const stage = signal({ width: 0, height: 0 });
  // Changes once: the glass stays the same view, and keeps the keyboard, when the window changes size.
  const ready = computed(() => stage().width > 0);
  // On a wide stage the words stand beside the print, on an upright one below it.
  const beside = () => stage().width > stage().height * 1.05;
  const format = () => (beside() ? ACROSS : UPRIGHT);
  /** The print's height for each point of its width. */
  const shape = () => EDGE * 2 + ((1 - EDGE * 2) * PHOTO.height) / format().width;
  const words = () => (stage().width < 1000 ? 268 : 300);
  const print = () => {
    const { width: w, height: h } = stage();
    const width = beside()
      ? Math.min(w - words() - 80, w * 0.62, (h - 48) / shape(), 1100)
      : Math.min(w - 24, (h - 190) / shape(), 720);
    const height = width * shape();
    return beside()
      ? { x: (w - width - 32 - words()) / 2, y: (h - height) / 2, width, height }
      : { x: (w - width) / 2, y: Math.max(20, (h - height - 150) * 0.42), width, height };
  };
  const photo = () => {
    const p = print();
    const edge = p.width * EDGE;
    return { x: p.x + edge, y: p.y + edge, width: p.width - edge * 2, height: p.height - edge * 2 };
  };
  const scale = () => photo().width / format().width;
  const onStage = (p: Point): Point => ({ x: photo().x + (p.x - format().from) * scale(), y: photo().y + p.y * scale() });

  /** The glass, across; how much larger it shows things when raised, and lying on the paper. */
  const across = () => Math.round(print().width * (beside() ? 0.34 : 0.56));
  const most = () => (beside() ? 2.2 : 2.4);
  const least = () => most() * 0.8;

  const glass = createGlass(photo);
  const zoom = () => glass.lift.interpolate({ inputRange: [0, 1], outputRange: [least(), most()], extrapolate: "extend" });
  const nearest = (p: Point) => {
    const far = (s: Point) => Math.hypot(onStage(s).x - p.x, onStage(s).y - p.y);
    return SPOTS.reduce((a, b) => (far(b) < far(a) ? b : a)).name;
  };
  const visit = (p: Point) => {
    glass.visit(p);
    glass.name(nearest);
  };
  const step = (way: number) => {
    const next = clamp(SPOTS.findIndex((s) => s.name === glass.spot()) + way, 0, SPOTS.length - 1);
    visit(onStage(SPOTS[next]));
  };
  /** Keeps the point under the middle of the glass there, while the print beneath moves along the other way. */
  const over = (at: AnimatedNode, from: number) => at.sub(from).mul(zoom()).mul(-1).add(across() / 2);

  const moveBy = (x: number, y: number) => {
    const at = glass.where();
    const far = print().width / 12;
    visit({ x: at.x + x * far, y: at.y + y * far });
  };
  /** The keys are the glass's while it has the focus, and do not scroll the page around. */
  let unbind: (() => void) | undefined;
  const keys = (on: boolean) => {
    unbind?.();
    unbind = on
      ? keymap.bind(
          {
            left: () => moveBy(-1, 0),
            right: () => moveBy(1, 0),
            up: () => moveBy(0, -1),
            down: () => moveBy(0, 1),
            pagedown: () => step(1),
            pageup: () => step(-1),
            home: () => step(-SPOTS.length),
            end: () => step(SPOTS.length),
          },
          { repeat: true },
        )
      : undefined;
  };
  cleanup(() => keys(false));

  const mouse = signal(false);
  let down: Point | undefined; // where the finger is, until it drags
  let before: Point | undefined; // where the glass was
  let taking: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(taking));
  const take = () => {
    clearTimeout(taking);
    if (!down || before) return;
    const p = down;
    const at = (before = glass.where());
    // A mouse takes the glass where it is; a finger would cover it, so the glass goes just above.
    if (mouse()) glass.take(Math.hypot(p.x - at.x, p.y - at.y) < across() / 2 ? at : p);
    else glass.take({ x: p.x, y: p.y - across() / 2 - 8 });
  };
  /** How the print and the glass on it are both held. */
  const hold = {
    pan: glass.pan,
    onMouseEnter: () => mouse.set(true),
    onMouseLeave: () => mouse.set(false),
    onTouchStart(e: GestureResponderEvent) {
      down = { x: e.pageX, y: e.pageY };
      before = undefined;
      const at = glass.where();
      // A finger beside the glass may be about to scroll the page: that shows in a moment.
      if (mouse() || Math.hypot(down.x - at.x, down.y - at.y) < across() / 2) take();
      else taking = setTimeout(take, 90);
    },
    onTouchEnd() {
      // Let go before it became a drag.
      if (!down) return;
      take();
      down = undefined;
      glass.release();
      glass.name(nearest);
    },
    onTouchCancel() {
      clearTimeout(taking);
      if (down && before) glass.back(before);
      down = undefined;
    },
    onPanStart() {
      take();
      down = undefined;
    },
    onPanEnd(e: PanEvent) {
      glass.release(e.value?.x === undefined || e.value.y === undefined ? undefined : { x: e.value.x, y: e.value.y });
      glass.name(nearest);
    },
  };
  return (
    <View
      style={{ flex: 1, backgroundColor: WALL }}
      onLayout={({ bounds }) => {
        stage.set({ width: bounds.size.width, height: bounds.size.height });
        glass.put(onStage(SPOTS.find((s) => s.name === glass.spot()) ?? SPOTS[0]));
      }}
    >
      {ready() && (
        <>
          <View
            style={
              beside()
                ? { position: "absolute", left: print().x + print().width + 32, top: print().y, width: words() }
                : { position: "absolute", left: print().x + 8, right: print().x + 8, top: print().y + print().height + 30 }
            }
          >
            <Text style={{ fontSize: 28, lineHeight: 34, fontWeight: "700", letterSpacing: -0.6, color: INK }}>Parakeet, resting</Text>
            <Text style={{ marginTop: 4, fontSize: 16, lineHeight: 23, color: SOFT }}>{`Pigment print on cotton, ${format().size}`}</Text>
            <Text style={{ marginTop: 10, fontSize: 20, lineHeight: 26, fontWeight: "600", color: INK, fontVariant: ["tabular-nums"] }}>€140</Text>
          </View>
          <View
            testID="hand"
            {...hold}
            // A finger that moves up or down here scrolls the page around; on the glass it drags the glass.
            panActivation={mouse() ? AT_ONCE : { activeOffsetX: 6 }}
            style={{ position: "absolute", left: print().x, top: print().y, cursor: glass.held() ? "grabbing" : "grab" }}
          >
            <Print lying format={format()} width={print().width} />
          </View>
          <View
            testID="glass"
            {...hold}
            panActivation={AT_ONCE}
            role="adjustable"
            focusable
            accessibilityLabel="Magnifying glass"
            accessibilityValue={{ text: `Over ${glass.spot()}` }}
            accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
            onAccessibilityAction={(e) => step(e.actionName === "increment" ? 1 : -1)}
            onFocus={() => keys(true)}
            onBlur={() => keys(false)}
            class="focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#15181c]"
            style={{
              position: "absolute",
              left: -across() / 2,
              top: -across() / 2,
              width: across(),
              height: across(),
              borderRadius: across() / 2,
              cursor: glass.held() ? "grabbing" : "grab",
              translate: [glass.x, glass.y],
            }}
          >
            <ShaderEffect
              source={LOUPE}
              uniforms={{ zoom: zoom(), pad: PAD, lift: glass.lift }}
              maxSampleOffset={PAD}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={{ width: across(), height: across() }}
            >
              <View style={{ width: across(), height: across(), overflow: "hidden", backgroundColor: WALL }}>
                <View
                  style={{
                    position: "absolute",
                    left: 0,
                    top: 0,
                    transformOrigin: "top left",
                    transform: [
                      { translateX: over(glass.x, print().x) },
                      { translateY: over(glass.y, print().y) },
                      { scale: zoom().div(most()) },
                    ],
                  }}
                >
                  <Print format={format()} width={print().width * most()} />
                </View>
              </View>
            </ShaderEffect>
          </View>
        </>
      )}
    </View>
  );
}

mount(() => <App />);
