// Choosing photographs. Three round buttons of clear glass lie over the album:
// share, add to an album, delete. With the first photograph chosen they flow
// together into one bar that says how many there are, and with none left they
// part again. A button pressed before anything is chosen begins the choosing.
//
// What to take: GLASS draws all three buttons as one shape. Each is a capsule
// between two moving ends, and where two come near a neck forms between them, so
// they merge and part without a fade. `join` is the only value that moves it.
import {
  announce,
  type AnimatedNode,
  Canvas,
  createAnimatedValue,
  effect,
  Image,
  mount,
  Path2D,
  reduceMotion,
  Scroll,
  setColorScheme,
  ShaderEffect,
  shadersAvailable,
  signal,
  Text,
  View,
  windowSize,
} from "nsh";
import { Button, Toggle } from "nsh/base";

const PAGE = "#0f1214";
const INK = "#f3f5f6";
const MUTED = "#a3acb1";
const QUIET = "#39444b"; // a picture still on its way
const PLAIN = shadersAvailable() ? undefined : "#23282cf2";

const PAD = 32; // how far around its box the shader draws: the shadow
const HIGH = 58; // of the glass
const WIDE = 324;
const R = HIGH / 2;

/** The middle of each button, apart and in the bar. */
const PLACES = {
  share: { apart: WIDE / 2 - 82, joined: R + 4 },
  album: { apart: WIDE / 2, joined: R + 60 },
  remove: { apart: WIDE / 2 + 82, joined: WIDE - R - 4 },
} as const;

const GLASS = /* wgsl */ `
struct Uniforms { join: f32, pad: f32 }
const LUMA = vec3f(0.2126, 0.7152, 0.0722);
// The rim is rounded over BEZEL points and moves what is behind by up to BEND.
const BEZEL = 21.0;
const BEND = 34.0;
const LIGHT = vec2f(-0.55, -0.835);
// The luminance at which black and white text are equally readable, 4.6 to 1.
const TURN = 0.18;

fn capsule(p: vec2f, from_x: f32, to_x: f32) -> f32 {
  let r = nsh.size.y * 0.5;
  return length(vec2f(p.x - clamp(p.x, from_x, to_x), p.y - r)) - r;
}

// Two shapes with a neck between them, as wide as k.
fn joined(a: f32, b: f32, k: f32) -> f32 {
  let h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}

// The glass: three drops whose ends move apart until they fill the bar.
fn glass(p: vec2f) -> f32 {
  let w = nsh.size.x;
  let r = nsh.size.y * 0.5;
  let m = w * 0.5;
  let j = clamp(uniforms.join, 0.0, 1.08);
  let a = capsule(p, mix(m - 82.0, r, j), mix(m - 82.0, r + 52.0, j));
  let b = capsule(p, mix(m, r + 74.0, j), mix(m, w - r - 74.0, j));
  let c = capsule(p, mix(m + 82.0, w - r - 52.0, j), mix(m + 82.0, w - r, j));
  // The neck is only there while they flow: joined, the bar is straight.
  let flow = smoothstep(0.0, 0.22, j);
  let drops = joined(joined(a, b, 1.0 + 30.0 * flow), c, 1.0 + 30.0 * flow);
  return mix(drops, capsule(p, r, w - r), smoothstep(0.62, 1.0, j));
}

fn behind(p: vec2f) -> vec3f {
  let c = sample_backdrop(p / nsh.size);
  return mix(vec3f(0.06, 0.07, 0.08), c.rgb, c.a);
}

fn luminance(c: vec3f) -> f32 { return dot(pow(max(c, vec3f(0.0)), vec3f(2.2)), LUMA); }

// The same color at another luminance.
fn relit(c: vec3f, l: f32) -> vec3f {
  let lit = c * pow(l / max(luminance(c), 0.0005), 1.0 / 2.2);
  let over = max(max(lit.r, lit.g), lit.b);
  if (over <= 1.0) { return lit; }
  let grey = vec3f(pow(l, 1.0 / 2.2));
  return mix(grey, lit, (1.0 - grey.r) / max(over - grey.r, 0.001));
}

// A disc of samples, turned at every pixel, so that few are enough.
fn soft(p: vec2f, radius: f32, turn: f32) -> vec3f {
  var sum = vec4f(0.0);
  for (var i = 0; i < 16; i++) {
    let t = (f32(i) + 0.5) / 16.0;
    let a = f32(i) * 2.39996 + turn;
    sum += vec4f(behind(p + vec2f(cos(a), sin(a)) * sqrt(t) * radius), 1.0) * exp(-2.0 * t);
  }
  return sum.rgb / sum.a;
}

fn shade(uv: vec2f) -> vec4f {
  let p = uv * nsh.size;
  let aa = 0.7 / nsh.scale;
  let d = glass(p);
  let inside = 1.0 - smoothstep(-aa, aa, d);

  // Outside: a short soft shadow, a little lower than the glass.
  let fade = 1.0 - smoothstep(uniforms.pad * 0.5, uniforms.pad, d);
  let shadow = (0.26 * exp(-max(glass(p - vec2f(0.0, 7.0)), 0.0) / 9.0) + 0.12 * exp(-max(d, 0.0) / 2.0)) * fade;
  if (inside <= 0.0) { return vec4f(0.0, 0.0, 0.0, shadow); }

  let g = 0.5;
  var n = vec2f(glass(p + vec2f(g, 0.0)) - glass(p - vec2f(g, 0.0)), glass(p + vec2f(0.0, g)) - glass(p - vec2f(0.0, g)));
  // In a neck the sides pull against each other: there the glass is flatter, and bends less.
  let slope = min(length(n), 1.0);
  n /= max(length(n), 0.001);
  let depth = max(-d, 0.0);

  // The rim is a lens: round as a quarter of a circle, so it bends most at the outline.
  let x = 1.0 - clamp(depth / BEZEL, 0.0, 1.0);
  let lens = 1.0 - sqrt(max(1.0 - x * x, 0.0));
  let flat = 1.0 - x * x;
  let pixel = p * nsh.scale;
  let turn = 6.2832 * fract(52.9829189 * fract(dot(pixel, vec2f(0.06711056, 0.00583715))));
  let through = soft(p - n * lens * BEND * slope * slope, mix(0.5, 1.8, flat) + 9.0 * (1.0 - slope) * lens, turn);

  // Nearly clear: a little darker in the middle, where the signs are.
  let y = dot(through, LUMA);
  var color = vec3f(mix(y, 0.03, mix(0.02, 0.18, flat))) + (through - vec3f(y)) * 1.06;
  color = clamp(color, vec3f(0.0), vec3f(1.0));
  // White signs read at 4.5 to 1 wherever they lie; the rim keeps its light.
  let l = luminance(color);
  color = relit(color, mix(l, min(l, 0.125 + 0.05 * l), smoothstep(1.0, 13.0, depth)));

  // One light, from the upper left, and a breath of shade where the glass turns away from it.
  let facing = dot(n, LIGHT);
  color = mix(color, vec3f(0.0), 0.24 * smoothstep(6.0, 0.0, depth) * smoothstep(0.1, 1.0, -facing));
  color = mix(color, vec3f(1.0), 0.88 * smoothstep(1.4, 0.3, depth) * smoothstep(0.35, 1.0, facing));
  color = mix(color, vec3f(1.0), 0.22 * smoothstep(1.4, 0.3, depth) * smoothstep(0.75, 1.0, -facing));

  color = mix(color, vec3f(1.0), sample_content(uv).a);
  return vec4f(color, inside + (1.0 - inside) * shadow);
}`;

// ---- The album: a sample ----

interface Photo { src: string; shows: string }

const ALBUM: Photo[] = [
  { src: "/effects/photos/village-window-small.webp", shows: "A red cabin with white windows" },
  { src: "/effects/photos/village-harbour-small.webp", shows: "A harbour town mirrored in still water" },
  { src: "/effects/photos/coast-headland-small.webp", shows: "A green headland above the surf" },
  { src: "/effects/photos/village-surf-small.webp", shows: "Surf between dark rocks, from above" },
  { src: "/effects/photos/village-yellow-small.webp", shows: "A yellow house in front of a white peak" },
  { src: "/effects/photos/village-red-small.webp", shows: "Red cabins on stilts in the snow" },
  { src: "/effects/photos/village-evening-small.webp", shows: "Red boathouses along the water in the evening" },
  { src: "/effects/photos/coast-pebbles-small.webp", shows: "A beach of dark pebbles in the mist" },
  { src: "/effects/photos/trip-lake-small.webp", shows: "A boat on a lake in the fog" },
  { src: "/effects/photos/coast-black-sand-small.webp", shows: "A long black beach under a pale sky" },
  { src: "/effects/photos/village-snowfield-small.webp", shows: "A lone house behind a field of snow" },
  { src: "/effects/photos/coast-cliffs-small.webp", shows: "White flowers in front of dark cliffs" },
  { src: "/effects/photos/trip-larches-small.webp", shows: "Fog over a larch forest" },
  { src: "/effects/photos/trip-cabin-small.webp", shows: "A lit cabin between tall trees" },
  { src: "/effects/photos/village-reflection-small.webp", shows: "A yellow house upside down in the water" },
  { src: "/effects/photos/village-cape-small.webp", shows: "Red cabins on snowy rocks under a steep mountain" },
  { src: "/effects/photos/village-lights-small.webp", shows: "Boats and house lights in the harbour" },
  { src: "/effects/photos/coast-cove-small.webp", shows: "A turquoise cove under a slope of grass" },
];

/** Line icons in a box of 24 points. */
const ICONS = {
  share: "M12 14.5V3.5M8.2 7 12 3.2 15.8 7M8 10H6.2V20.5H17.8V10H16",
  album: "M4 8.5H20V20H4ZM6.5 5.6H17.5M9 2.8H15M12 11.4V17.2M9.1 14.3H14.9",
  remove: "M4.5 6.5H19.5M9 6.3V3.8H15V6.3M6.5 6.7 7.4 20.5H16.6L17.5 6.7M10.2 10.2V17M13.8 10.2V17",
  check: "M6.5 12.5 10.4 16.3 17.6 8.4",
};

function Icon(props: { name: keyof typeof ICONS; size: number; tint: string; line?: number }) {
  return (
    <Canvas
      style={{ pointerEvents: "none", width: props.size, height: props.size }}
      draw={(cx, { width }) => {
        cx.scale(width / 24, width / 24);
        cx.strokeStyle = props.tint;
        cx.lineWidth = props.line ?? 1.8;
        cx.lineCap = cx.lineJoin = "round";
        cx.stroke(new Path2D(ICONS[props.name]));
      }}
    />
  );
}

function Tile(props: { photo: Photo; size: number; chosen: boolean; onChange: () => void }) {
  return (
    <Toggle
      pressed={props.chosen}
      onChange={props.onChange}
      accessibilityLabel={props.photo.shows}
      class="focus-visible:outline-2 focus-visible:outline-[#8db4ff] focus-visible:-outline-offset-3"
      style={{ width: props.size, height: props.size, padding: 0, backgroundColor: PAGE }}
    >
      <Image
        src={props.photo.src}
        style={{
          width: props.size,
          height: props.size,
          objectFit: "cover",
          backgroundColor: QUIET,
          borderRadius: props.chosen ? 14 : 0,
          transform: [{ scale: props.chosen ? 0.88 : 1 }],
          transitionDuration: reduceMotion() ? 0 : 180,
        }}
      />
      <View
        style={{
          position: "absolute",
          right: 13,
          top: 13,
          width: 24,
          height: 24,
          borderRadius: 12,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: "#ffffff",
          opacity: props.chosen ? 1 : 0,
          transform: [{ scale: props.chosen ? 1 : 0.6 }],
          transitionDuration: reduceMotion() ? 0 : 140,
          boxShadow: "0 1px 4px #00000066",
        }}
      >
        <Icon name="check" size={20} tint="#14181a" line={2.6} />
      </View>
    </Toggle>
  );
}

type Action = keyof typeof PLACES;

const ACTIONS: Record<Action, { label: string; choose: string; done: string }> = {
  share: { label: "Share", choose: "Choose photos to share", done: "shared" },
  album: { label: "Add to an album", choose: "Choose photos to add to an album", done: "added to Winter" },
  remove: { label: "Delete", choose: "Choose photos to delete", done: "deleted" },
};

const plural = (n: number) => `${n} ${n === 1 ? "photo" : "photos"}`;

/** The photographs, which are chosen, and what for. Knows nothing of the glass. */
function createAlbum(photos: Photo[]) {
  const here = signal(photos.map((_, i) => i));
  const chosen = signal<number[]>([]);
  /** The action pressed before anything was chosen. */
  const purpose = signal<Action | null>(null);
  /** What was done last, and the album before it. */
  const last = signal<{ action: Action; count: number; before: number[] } | null>(null);
  return {
    here, chosen, purpose, last,
    flip(i: number) {
      last.set(null);
      chosen.set(chosen().includes(i) ? chosen().filter((k) => k !== i) : [...chosen(), i]);
    },
    clear() {
      chosen.set([]);
      purpose.set(null);
    },
    /** Does it to what is chosen. With nothing chosen, choosing begins, or ends. */
    act(action: Action) {
      const count = chosen().length;
      last.set(null);
      if (!count) {
        purpose.set(purpose() === action ? null : action);
        return;
      }
      last.set({ action, count, before: here() });
      if (action === "remove") here.set(here().filter((i) => !chosen().includes(i)));
      this.clear();
    },
    undo() {
      here.set(last()?.before ?? here());
      last.set(null);
    },
  };
}

function App() {
  setColorScheme("dark");
  const album = createAlbum(ALBUM);
  const join = createAnimatedValue(0);
  // What the bar said last stays on it while it parts.
  const said = signal(1);
  let together = false;

  // The one place that moves the glass: together with the first photo, apart after the last.
  effect(() => {
    const count = album.chosen().length;
    if (count) said.set(count);
    if (together === count > 0) return;
    together = count > 0;
    if (reduceMotion()) join.set(together ? 1 : 0);
    else join.spring(together ? 1 : 0, { stiffness: 150, damping: 20 });
  });

  const columns = () => (windowSize().width > 640 ? 5 : 3);
  const size = () => (windowSize().width - (columns() - 1) * 2) / columns();
  const line = () => {
    const done = album.last();
    if (done) return `${plural(done.count)} ${ACTIONS[done.action].done}`;
    const purpose = album.purpose();
    return purpose ? ACTIONS[purpose].choose : `${plural(album.here().length)}, February`;
  };
  const act = (action: Action) => {
    album.act(action);
    announce(line());
  };
  const at = (name: Action): AnimatedNode =>
    join.interpolate({ inputRange: [0, 1], outputRange: [PLACES[name].apart - 24, PLACES[name].joined - 24], extrapolate: "extend" });
  const button = (name: Action) => (
    <Button
      accessibilityLabel={ACTIONS[name].label}
      accessibilityState={{ selected: album.purpose() === name }}
      onPress={() => act(name)}
      class="focus-visible:outline-2 focus-visible:outline-white focus-visible:-outline-offset-4"
      style={{
        position: "absolute",
        left: 0,
        top: (HIGH - 48) / 2,
        width: 48,
        height: 48,
        borderRadius: 24,
        alignItems: "center",
        justifyContent: "center",
        transform: [{ translateX: at(name) }],
        // The shader lays it on the glass as a light tint.
        backgroundColor: album.purpose() === name ? "#ffffff29" : "#ffffff00",
      }}
    >
      <Icon name={name} size={25} tint="#ffffff" />
    </Button>
  );

  return (
    <View
      onKeyDown={(e) => {
        if (e.key === "Escape") album.clear();
      }}
      style={{ flex: 1, backgroundColor: PAGE }}
    >
      <Scroll style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 20, paddingTop: 22, paddingBottom: 14 }}>
          <Text role="header" accessibilityLevel={1} style={{ fontSize: 26, lineHeight: 32, fontWeight: "700", color: INK }}>
            A week up north
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12, height: 24 }}>
            <Text style={{ fontSize: 15, lineHeight: 21, color: album.purpose() ? INK : MUTED }}>{line()}</Text>
            <If when={album.last()?.action === "remove"}>
              <Button
                onPress={() => {
                  album.undo();
                  announce(line());
                }}
                hitSlop={12}
                class="focus-visible:outline-2 focus-visible:outline-[#8db4ff] rounded"
              >
                <Text style={{ fontSize: 15, lineHeight: 21, color: INK, textDecorationLine: "underline" }}>Undo</Text>
              </Button>
            </If>
          </View>
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 2 }}>
          <Each of={album.here()}>
            {(i) => <Tile photo={ALBUM[i()]!} size={size()} chosen={album.chosen().includes(i())} onChange={() => album.flip(i())} />}
          </Each>
        </View>
        {/* So that the last row can come out from under the glass. */}
        <View style={{ height: 24 + HIGH + 24 }} />
      </Scroll>

      <View style={{ pointerEvents: "box-none", position: "absolute", left: 0, right: 0, bottom: 24, alignItems: "center" }}>
        <ShaderEffect
          source={GLASS}
          maxSampleOffset={PAD}
          uniforms={{ join, pad: PAD }}
          style={{ pointerEvents: "box-none", width: WIDE, height: HIGH, borderRadius: R, backgroundColor: PLAIN }}
        >
          <View style={{ pointerEvents: "box-none", width: WIDE, height: HIGH }}>
            {button("share")}
            {button("album")}
            <View
              style={{
                pointerEvents: "none",
                position: "absolute",
                left: R + 90,
                right: R + 34,
                top: 0,
                bottom: 0,
                alignItems: "center",
                justifyContent: "center",
                opacity: join.interpolate({ inputRange: [0.6, 0.95], outputRange: [0, 1], extrapolate: "clamp" }),
              }}
            >
              <Text style={{ fontSize: 17, fontWeight: "600", color: "#ffffff" }}>{plural(said())}</Text>
            </View>
            {button("remove")}
          </View>
        </ShaderEffect>
      </View>
    </View>
  );
}

mount(() => <App />);
