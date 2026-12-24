// A journey by train. The land outside is four photographs, each cut into its sky and its land, with a band of grass,
// bushes or rocks close to the rails. Every layer passes as fast as it is near: they are views that move, and nothing
// is drawn anew. The finger on the line below writes one animated value, and the window shows the place it points at.
// Left alone it is where the train is, rolling on slowly.
//
// What to take: `Outside` shows any place on the line from one value; put your own pictures in `PLACES`. `Journey` is
// the line with its finger and keys; put your own stops in `STOPS`.
import {
  type AnimatedNode,
  cleanup,
  colorScheme,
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
import { Button } from "nsh/base";

type Stop = { name: string; due: number; note?: string; brief?: string };
const at = (hour: number, minute: number) => hour * 60 + minute;

// The line, stop by stop, and when the train is due there.
const STOPS: Stop[] = [
  { name: "Millbrook", due: at(16, 12) },
  { name: "Linden Cross", due: at(16, 31) },
  { name: "Long Meadow", due: at(16, 50) },
  { name: "Underhill", due: at(17, 10) },
  { name: "Flats Halt", due: at(17, 34) },
  { name: "Fernley", due: at(17, 56), note: "Change for Northgate: 18:14, platform 3", brief: "Change 18:14" },
  { name: "Lakeside", due: at(18, 26), note: "Last stop" },
];
const LAST = STOPS.length - 1;
/** Where the train is, in stops from the first. */
const HERE = 1.45;
// A slow stretch, and the minutes it costs from then on.
const SLOW = { from: 4, to: 5, minutes: 6 };
// What to look out for, along the line.
const SIGHTS = [
  { from: 0, to: 2.45, text: "Green fields" },
  { from: 2.45, to: 3.2, text: "Wooded hills" },
  { from: 3.2, to: 3.5, text: "Tunnel" },
  { from: 3.5, to: 4.55, text: "Sunset" },
  { from: 4.55, to: 9, text: "City lights" },
];

const clock = (minutes: number) => `${Math.floor(minutes / 60)}:${String(Math.round(minutes) % 60).padStart(2, "0")}`;
/** The minutes the train is late at a place on the line. */
const lateAt = (place: number) => Math.round(SLOW.minutes * Math.min(1, Math.max(0, (place - SLOW.from) / (SLOW.to - SLOW.from))));
const timeAt = (place: number) => {
  const i = Math.min(LAST - 1, Math.floor(place));
  return STOPS[i].due + (STOPS[i + 1].due - STOPS[i].due) * (place - i) + lateAt(place);
};
const sightAt = (place: number) => SIGHTS.find(({ to }) => place < to)?.text ?? "";
const nearest = (place: number) => {
  const stop = Math.round(place);
  if (Math.abs(place - stop) < 0.13) return STOPS[stop].name;
  return `${STOPS[Math.floor(place)].name} to ${STOPS[Math.floor(place) + 1].name}`;
};

// ---------------------------------------------------------------- the land outside

/**
 * The places of the line. Sizes are in heights of the window: a picture is `wide`, its land starts at `land` from the
 * top, its sky ends at `sky`. `from` and `to` are the stops between which it is seen, `travel` how far its land passes.
 */
const PLACES = [
  { from: 0, to: 2.6, wide: 1.975, land: 0.457, sky: 0.571, travel: 0.6, color: "#5f9ddb", ground: "#5d8a2e" },
  { from: 2.35, to: 3.35, wide: 1.615, land: 0.431, sky: 0.592, travel: 0.3, color: "#9fb8ba", ground: "#7d6d3a" },
  { from: 3.35, to: 4.7, wide: 2, land: 0.531, sky: 0.59, travel: 0.5, color: "#b58a7c", ground: "#4a3f41" },
  { from: 4.4, to: 6, wide: 2.286, land: 0.171, sky: 0.571, travel: 0.75, color: "#23478a", ground: "#1c3468" },
];
type Place = (typeof PLACES)[number];

/** A band beside the rails: `tall` in heights of the window, its picture `wide`, repeated for as long as it passes. */
function Near(props: {
  still: string;
  fast: string;
  along: AnimatedNode;
  speed: AnimatedNode;
  tall: number;
  wide: number;
  width: number;
}) {
  const count = Math.ceil(props.width / props.wide) + 1;
  const band = (src: string) => (
    <View style={{ flexDirection: "row", position: "absolute", left: 0, top: 0 }}>
      {Array.from({ length: count }, () => (
        <Image src={src} style={{ width: props.wide + 1.5, marginRight: -1.5, height: props.tall }} />
      ))}
    </View>
  );
  const full = { position: "absolute", left: 0, top: 0, right: 0, bottom: 0 } as const;
  const sharp = props.speed.interpolate({ inputRange: [0, 0.5, 1], outputRange: [1, 1, 0] });
  const blurred = props.speed.interpolate({ inputRange: [0, 0.5], outputRange: [0, 1], extrapolate: "clamp" });
  return (
    <View
      style={{
        position: "absolute",
        left: 0,
        bottom: 0,
        width: props.wide * count,
        height: props.tall,
        transform: [{ translateX: props.along.mod(props.wide).mul(-1) }],
      }}
    >
      <View style={{ ...full, opacity: sharp }}>{band(props.still)}</View>
      <View style={{ ...full, opacity: blurred }}>{band(props.fast)}</View>
    </View>
  );
}

function Outside(props: { place: AnimatedNode; roll: AnimatedNode; speed: AnimatedNode; width: number; height: number }) {
  const { place, roll, width: W, height: H } = props;
  const clamp = { extrapolate: "clamp" } as const;
  /** How far the train is, in heights of the window, as something at the rails sees it. */
  const gone = place.mul(3.2).add(roll.mul(2.4));
  // A picture starts with its left end in the window and ends with its right.
  const slide = (p: Place, share: number) => {
    const spare = Math.min(p.travel * H, p.wide * H - W) * share;
    const slack = p.wide * H - W;
    const start = (slack - spare) * 0.5;
    return place
      .add(roll.mul(0.12))
      .interpolate({ inputRange: [p.from, p.to], outputRange: [-start, -start - spare], ...clamp });
  };
  const seen = (inputRange: number[], outputRange: number[]) => place.interpolate({ inputRange, outputRange, ...clamp });
  const corner = { position: "absolute", left: 0 } as const;
  const layer = (p: Place, sky: string, land: string) => (
    <>
      <View style={{ position: "absolute", left: 0, top: 0, width: W, height: H, backgroundColor: p.color }} />
      <View style={{ position: "absolute", left: 0, top: H * (p.sky - 0.01), width: W, height: H, backgroundColor: p.ground }} />
      <Image
        src={sky}
        style={{ ...corner, top: 0, width: p.wide * H, height: p.sky * H, transform: [{ translateX: slide(p, 0.35) }] }}
      />
      <Image
        src={land}
        style={{ ...corner, top: p.land * H, width: p.wide * H, height: (1 - p.land) * H, transform: [{ translateX: slide(p, 1) }] }}
      />
    </>
  );
  const fill = { position: "absolute", left: 0, top: 0, width: W, height: H } as const;
  const along = gone.mul(H);
  const [fields, hills, shore, city] = PLACES as [Place, Place, Place, Place];
  // The tunnel's wall comes in from the right and goes out to the left.
  const wall = W * 1.5;
  return (
    <>
      <View style={{ ...fill, opacity: seen([2.6, 2.601], [1, 0]) }}>
        {layer(fields, "/effects/photos/rail-fields-sky.webp", "/effects/photos/rail-fields-land.webp")}
        <Near
          still="/effects/photos/rail-verge.webp"
          fast="/effects/photos/rail-verge-fast.webp"
          along={along}
          speed={props.speed}
          tall={H * 0.24}
          wide={H * 1.33}
          width={W}
        />
      </View>
      <View style={{ ...fill, opacity: seen([2.35, 2.6, 3.35, 3.351], [0, 1, 1, 0]) }}>
        {layer(hills, "/effects/photos/rail-hills-sky.webp", "/effects/photos/rail-hills-land.webp")}
        <Near
          still="/effects/photos/rail-shrubs.webp"
          fast="/effects/photos/rail-shrubs-fast.webp"
          along={along}
          speed={props.speed}
          tall={H * 0.34}
          wide={H * 1.4}
          width={W}
        />
      </View>
      <View style={{ ...fill, opacity: seen([3.35, 3.351, 4.7, 4.701], [0, 1, 1, 0]) }}>
        {layer(shore, "/effects/photos/rail-shore-sky.webp", "/effects/photos/rail-shore-land.webp")}
      </View>
      <View style={{ ...fill, opacity: seen([4.4, 4.7], [0, 1]) }}>
        {layer(city, "/effects/photos/rail-city-sky.webp", "/effects/photos/rail-city-land.webp")}
      </View>
      <View style={{ ...fill, opacity: seen([3.35, 3.351], [0, 1]) }}>
        <Near
          still="/effects/photos/rail-rocks.webp"
          fast="/effects/photos/rail-rocks-fast.webp"
          along={along}
          speed={props.speed}
          tall={H * 0.26}
          wide={H * 0.81}
          width={W}
        />
      </View>
      {/* Haze where one land becomes the next. */}
      <View style={{ ...fill, backgroundColor: "#cfd9dc", opacity: seen([2.2, 2.48, 2.75], [0, 0.72, 0]) }} />
      <View style={{ ...fill, backgroundColor: "#5a5470", opacity: seen([4.3, 4.55, 4.82], [0, 0.55, 0]) }} />
      <Posts along={along} width={W} height={H} />
      <View
        style={{
          ...fill,
          width: wall,
          transform: [{ translateX: seen([3.2, 3.31, 3.39, 3.5], [W, -W * 0.25, -W * 0.25, -wall]) }],
        }}
      >
        <Shader source={TUNNEL} paused uniforms={{ gone: place.mul(3.2) }} style={{ flex: 1 }} />
      </View>
    </>
  );
}

/** Posts and the wires between them. They pass so close that they are never sharp. */
function Posts(props: { along: AnimatedNode; width: number; height: number }) {
  const { width: W, height: H } = props;
  const span = H * 2.7;
  const count = Math.ceil(W / span) + 1;
  const color = "rgb(38, 37, 40)";
  const wire = (y: number, sag: number) =>
    `<path d="M-300 ${y} Q200 ${y + sag * 2} 700 ${y} Q1200 ${y + sag * 2} 1700 ${y}" fill="none" stroke="${color}"` +
    ` stroke-width="1.5" stroke-opacity="0.62"/>`;
  const stop = (at: number, opacity: number) => `<stop offset="${at}" stop-color="${color}" stop-opacity="${opacity}"/>`;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 370" preserveAspectRatio="none">` +
    `<defs><linearGradient id="p">${stop(0, 0)}${stop(0.38, 0.6)}${stop(0.62, 0.6)}${stop(1, 0)}</linearGradient></defs>` +
    `${wire(26, 20)}${wire(44, 22)}<rect x="689" y="0" width="22" height="370" fill="url(#p)"/></svg>`;
  return (
    <View
      style={{
        position: "absolute",
        left: 0,
        top: 0,
        width: span * count,
        height: H,
        flexDirection: "row",
        transform: [{ translateX: props.along.mul(1.25).mod(span).mul(-1) }],
      }}
    >
      {Array.from({ length: count }, () => (
        <Image src={`data:image/svg+xml,${encodeURIComponent(svg)}`} style={{ width: span, height: H }} />
      ))}
    </View>
  );
}

/** The wall of the tunnel, a blur with a lamp now and then. */
const TUNNEL = /* wgsl */ `
struct Uniforms { gone: f32 }
fn hash(p: f32) -> f32 { return fract(sin(p * 127.1) * 43758.5453); }
fn noise(p: f32) -> f32 { let f = fract(p); return mix(hash(floor(p)), hash(floor(p) + 1.0), f * f * (3.0 - 2.0 * f)); }
fn shade(uv: vec2f) -> vec4f {
  let y = uv.y; let x = uv.x * nsh.size.x / nsh.size.y + uniforms.gone;
  // Courses of stone, drawn out by the speed.
  var c = vec3f(0.052, 0.050, 0.050) * (0.55 + 0.6 * noise(y * 34.0) + 0.35 * noise(y * 120.0));
  c *= 0.7 + 0.5 * noise(x * 1.3 + 4.0);
  let lamp = fract(x * 0.55 + 0.2) - 0.5;
  let glow = exp(-pow(lamp / 0.30, 2.0));
  let tube = smoothstep(0.16, 0.05, abs(lamp)) * exp(-pow((y - 0.24) / 0.016, 2.0));
  c += vec3f(1.0, 0.72, 0.40) * (0.75 * tube + 0.13 * glow * exp(-pow((y - 0.26) / 0.20, 2.0)));
  let edge = smoothstep(0.0, 0.05, uv.x) * smoothstep(1.0, 0.95, uv.x);
  return vec4f(c, edge);
}`;

/** The wall of the carriage around the window, and what the pane mirrors of it. Clear where the land shows. */
const CARRIAGE = /* wgsl */ `
struct Uniforms { place: f32, pane: vec4f }
fn hash(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453); }
fn box(p: vec2f, half: vec2f, r: f32) -> f32 { let q = abs(p) - half + r; return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - r; }
fn shade(uv: vec2f) -> vec4f {
  let p = uv * nsh.size - uniforms.pane.xy; let half = uniforms.pane.zw;
  let px = 0.75 / nsh.scale; let u = uniforms.place;
  let d = box(p, half, 30.0);
  let e = vec2f(1.0, 0.0);
  let n = normalize(vec2f(box(p + e, half, 30.0) - box(p - e, half, 30.0), box(p + e.yx, half, 30.0) - box(p - e.yx, half, 30.0)) + 1e-5);
  let evening = smoothstep(3.3, 3.45, u); let night = smoothstep(4.3, 4.9, u);
  let tunnel = smoothstep(3.21, 3.29, u) * smoothstep(3.49, 3.41, u);
  // Daylight from the window, and the lamps of the carriage that take over as it goes.
  let day = mix(mix(vec3f(0.98, 1.0, 1.02), vec3f(0.92, 0.70, 0.58), evening), vec3f(0.20, 0.26, 0.42), night) * (1.0 - 0.9 * tunnel);
  let lamps = vec3f(1.0, 0.86, 0.68) * mix(mix(0.16, 0.42, evening), 0.52, max(night, tunnel));
  let near = exp(-max(d, 0.0) / 46.0);
  let light = day * (0.58 + 0.34 * near) + lamps * (0.95 - 0.25 * uv.y);
  // The panel: molded plastic with a fine grain, that turns in toward the pane.
  var c = vec3f(0.80, 0.80, 0.79) * light * (0.985 + 0.03 * hash(floor(uv * nsh.size * 1.5)));
  let turn = smoothstep(26.0, 9.0, d);
  c *= 1.0 + turn * (0.30 * n.y - 0.06 * n.x);
  c *= 1.0 - 0.35 * exp(-pow((d - 9.0) / 1.6, 2.0));
  // The rubber seal: a dark round, with the light along it.
  let seal = clamp(d / 8.0, 0.0, 1.0);
  let around = sin(seal * 3.14159);
  var rubber = vec3f(0.045) + 0.10 * light * around * around * (0.6 + 0.5 * n.y);
  rubber += day * 0.20 * smoothstep(0.30, 0.0, seal) * max(n.y, 0.15);
  c = mix(c, rubber, smoothstep(px, -px, d - 8.0));
  if (d > px) { return vec4f(c, 1.0); }
  // The pane: the ceiling's lamps lie in it, stronger the darker it is outside.
  let q = p / half.y; let dark = max(max(0.10, 0.34 * evening), max(0.75 * night, 0.85 * tunnel));
  var mirror = vec3f(0.0);
  for (var i = 0; i < 3; i++) {
    let at = q - vec2f(-0.62 + 0.62 * f32(i), -0.66 + 0.05 * f32(i));
    let bar = box(vec2f(at.x + 0.25 * at.y, at.y), vec2f(0.20 - 0.03 * f32(i), 0.018), 0.018);
    mirror += vec3f(1.0, 0.90, 0.74) * (0.42 * smoothstep(0.03, -0.012, bar) + 0.10 * exp(-max(bar, 0.0) / 0.12));
  }
  // The seat's back on the near side, a soft shape at night.
  let seat = box(q - vec2f(0.78, 0.72), vec2f(0.42, 0.75), 0.22);
  mirror += vec3f(0.07, 0.065, 0.07) * smoothstep(0.12, -0.12, seat) + vec3f(0.10, 0.085, 0.065) * (0.6 - 0.3 * q.y);
  let m = mirror * dark + vec3f(0.05) * smoothstep(0.35, 0.0, abs(q.x + 0.55 * q.y - 0.1)) * (1.0 - night);
  let rim = 0.45 * smoothstep(-7.0, 0.0, d + 5.0 * max(-n.y, 0.0));
  // Light over the land, and the seal's shade at its edge.
  let a = clamp(max(max(m.r, m.g), m.b), 0.0, 1.0);
  let whole = a + rim * (1.0 - a);
  let pane = vec4f(m / max(whole, 0.001), whole);
  let on = smoothstep(-px, px, d);
  return vec4f(mix(pane.rgb, c, max(on, 0.0)), mix(pane.a, 1.0, on));
}`;

const THEMES = {
  light: { panel: "#faf9f7", ink: "#23222a", quiet: "#66636d", soft: "#eceae7", press: "#dfdcd8", line: "#c9c5c0", went: "#8b8791", accent: "#2f5d8c", late: "#a84a12", on: "#ffffff" },
  dark: { panel: "#19181d", ink: "#f0eef2", quiet: "#aeaab5", soft: "#2a2830", press: "#38353f", line: "#4a4752", went: "#7d7987", accent: "#8fbbe6", late: "#f0a06a", on: "#0f1e2d" },
};
type Theme = (typeof THEMES)["light"];
const FOCUS = (theme: Theme) => ({ outlineStyle: "solid", outlineWidth: 2, outlineColor: theme.accent, outlineOffset: 3 }) as const;

/** The place on the line one looks at, and whether that is ahead of the train. */
function createLook() {
  return { place: signal(HERE), ahead: signal(false) };
}

function Journey(props: { width: number; height: number; theme: Theme; look: ReturnType<typeof createLook> }) {
  const { width: W, height: H, theme } = props;
  const { place, ahead } = props.look;
  const beside = W >= 720;
  const panelWidth = beside ? Math.min(420, W * 0.5) : W;
  const pad = beside ? 28 : 18;
  const head = 74;
  const foot = beside ? 20 : 14;
  // Every stop has a row; the line takes what the window in the carriage leaves.
  const room = beside ? H - head - foot - 24 : H - head - foot - Math.max(150, Math.min(340, H * 0.4));
  const row = Math.min(62, Math.max(38, room / STOPS.length));
  const listHeight = row * STOPS.length;
  const view = beside ? { width: W - panelWidth, height: H } : { width: W, height: H - head - foot - listHeight };
  const rim = beside ? Math.min(56, H * 0.08) : 16;
  const pane = [view.width / 2, view.height / 2, view.width / 2 - rim, Math.min(view.height / 2 - rim, (view.width / 2 - rim) * 1.05)] as [
    number,
    number,
    number,
    number,
  ];
  const lineX = 74;

  // The finger on the line writes `y`; the land outside and the marker read it.
  const track = row * LAST;
  const y = createAnimatedValue(place() * row);
  const ends = { extrapolate: "clamp" } as const;
  const looked = y.interpolate({ inputRange: [0, track], outputRange: [0, LAST], ...ends });
  const mark = y.interpolate({ inputRange: [0, track], outputRange: [0, track], ...ends });

  // The train rolls on, slowly, while one looks out from where it is. Left alone
  // for half a minute it slows to a stop, and nothing is drawn; a touch sets it going.
  const rolled = createAnimatedValue(0);
  /** 1 while the train or the finger moves: what is near is a blur then. */
  const speed = createAnimatedValue(0);
  const blur = (to: number) => (reduceMotion() ? speed.set(0) : speed.timing(to, { duration: to ? 260 : 900, easing: "easeOut" }));
  const ride = () => {
    if (reduceMotion()) return;
    blur(1);
    rolled.getValue().then((from) => {
      if (ahead()) return;
      rolled.timing(from + 1.5, { duration: 30_000, easing: "linear" }).then(({ finished }) => {
        if (!finished) return;
        rolled.timing(from + 1.7, { duration: 7000, easing: "easeOut" });
        speed.timing(0, { duration: 7000, easing: "easeIn" });
      });
    });
  };
  const halt = () => rolled.getValue().then((now) => rolled.set(now));
  ride();
  cleanup(() => {
    rolled.stop();
    speed.stop();
  });

  const read = (value: number) => {
    const next = Math.round((Math.min(track, Math.max(0, value)) / row) * 50) / 50;
    if (next !== place()) place.set(next);
  };
  const look = () => {
    if (ahead()) return;
    ahead.set(true);
    halt();
  };
  const move = (to: number) => {
    if (reduceMotion()) y.set(to * row);
    else {
      if (ahead()) blur(1);
      y.spring(to * row, { stiffness: 170, damping: 28 }).then(({ finished }) => {
        if (finished && ahead()) blur(0);
      });
    }
  };
  const go = (to: number) => {
    look();
    place.set(Math.min(LAST, Math.max(0, to)));
    move(place());
  };
  const back = () => {
    ahead.set(false);
    place.set(HERE);
    move(HERE);
    ride();
  };

  const late = () => lateAt(place());
  const title = () => (ahead() ? nearest(place()) : `Next: ${STOPS[Math.ceil(HERE)].name}`);
  const note = () => {
    if (ahead()) return `${clock(timeAt(place()))}${late() ? `, +${late()} min` : ""}. ${sightAt(place())}`;
    return `${clock(STOPS[Math.ceil(HERE)].due)}, in ${Math.round(STOPS[Math.ceil(HERE)].due - timeAt(HERE))} min. ${sightAt(HERE)}`;
  };

  let panning = false;
  let grip = 0;
  let pressed = 0;
  const middle = (i: number) => row * (i + 0.5);

  return (
    <View onTouchStart={() => !ahead() && ride()} style={{ width: W, height: H, backgroundColor: theme.panel }}>
      <View
        role="image"
        accessibilityLabel={`Out of the window: ${sightAt(place())}`}
        style={{
          position: "absolute",
          left: pane[0] - pane[2],
          top: pane[1] - pane[3],
          width: pane[2] * 2,
          height: pane[3] * 2,
          borderRadius: 30,
          overflow: "hidden",
          backgroundColor: "#a9bfd0",
        }}
      >
        <Outside place={looked} roll={rolled} speed={speed} width={pane[2] * 2} height={pane[3] * 2} />
      </View>
      <Shader
        source={CARRIAGE}
        paused
        uniforms={{ place: looked, pane }}
        style={{ position: "absolute", left: 0, top: 0, width: view.width, height: view.height, pointerEvents: "none" }}
      />

      <View
        style={{
          position: "absolute",
          right: 0,
          top: beside ? Math.max(12, (H - head - listHeight - foot) / 2) : view.height,
          width: panelWidth,
        }}
      >
        <View style={{ height: head, paddingLeft: pad, paddingRight: pad, flexDirection: "row", alignItems: "center", gap: 12 }}>
          <View accessibilityLiveRegion="polite" style={{ flex: 1, gap: 1 }}>
            <Text role="header" style={{ numberOfLines: 1, fontSize: 18, lineHeight: 24, fontWeight: "600", color: theme.ink }}>
              {title()}
            </Text>
            <Text style={{ numberOfLines: 1, fontSize: 14, lineHeight: 20, color: theme.quiet, fontVariant: ["tabular-nums"] }}>
              {note()}
            </Text>
          </View>
          <If when={ahead()}>
            <Button
              onPress={back}
              style={{
                height: 36,
                borderRadius: 18,
                paddingLeft: 14,
                paddingRight: 14,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: theme.soft,
                transitionProperty: "transform, colors",
                transitionDuration: 140,
              }}
              hoverStyle={{ backgroundColor: theme.press }}
              activeStyle={{ scale: 0.97 }}
              focusVisibleStyle={FOCUS(theme)}
            >
              <Text style={{ fontSize: 14, lineHeight: 18, fontWeight: "600", color: theme.ink }}>Back to now</Text>
            </Button>
          </If>
        </View>

        <View
          testID="line"
          role="adjustable"
          accessibilityLabel="Along the line"
          accessibilityValue={{ min: 0, max: LAST, now: place(), text: `${ahead() ? "" : "Now. "}${title()}. ${note()}` }}
          accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
          onAccessibilityAction={({ actionName }) => go(actionName === "increment" ? Math.floor(place() + 1) : Math.ceil(place() - 1))}
          focusable
          onKeyDown={({ key }) => {
            const next = {
              ArrowDown: Math.floor(place() + 1),
              ArrowRight: Math.floor(place() + 1),
              ArrowUp: Math.ceil(place() - 1),
              ArrowLeft: Math.ceil(place() - 1),
              Home: 0,
              End: LAST,
            }[key];
            if (next !== undefined) go(next);
            else if (key === "Escape" && ahead()) back();
          }}
          pan={{ y }}
          panActivation={{ activeOffsetY: 1, failOffsetX: 24 }}
          onTouchStart={(e) => {
            // Near the marker the finger takes hold of it, elsewhere a tap goes there.
            pressed = e.locationY - row / 2;
            grip = pressed - place() * row;
          }}
          onTouchMove={(e) => panning && read(e.locationY - row / 2 - grip)}
          onTouchEnd={() => {
            if (!panning) go(Math.round(Math.min(track, Math.max(0, pressed)) / row));
          }}
          onPanStart={() => {
            panning = true;
            blur(1);
            look();
          }}
          onPanEnd={() => {
            panning = false;
            // Close to a stop it settles there, between stops it stays.
            const stop = Math.round(place());
            move(Math.abs(place() - stop) < 0.13 ? stop : place());
          }}
          style={{ marginLeft: pad - 10, width: panelWidth - (pad - 10) * 2, height: listHeight, borderRadius: 14, cursor: "pointer" }}
          focusVisibleStyle={{ ...FOCUS(theme), outlineOffset: 0 }}
        >
          <View
            style={{
              position: "absolute",
              left: lineX - 2,
              top: middle(0),
              width: 4,
              height: HERE * row,
              borderRadius: 2,
              backgroundColor: theme.went,
              pointerEvents: "none",
            }}
          />
          <View
            style={{
              position: "absolute",
              left: lineX - 2,
              top: middle(HERE),
              width: 4,
              height: (LAST - HERE) * row,
              borderRadius: 2,
              backgroundColor: theme.line,
              pointerEvents: "none",
            }}
          />
          {/* The slow stretch, broken into short pieces. */}
          <View
            style={{
              position: "absolute",
              left: lineX - 3,
              top: middle(SLOW.from),
              width: 6,
              height: row,
              backgroundColor: theme.panel,
              justifyContent: "space-evenly",
              pointerEvents: "none",
            }}
          >
            {[0, 1, 2, 3].map(() => (
              <View style={{ width: 6, height: row * 0.13, borderRadius: 3, backgroundColor: theme.late }} />
            ))}
          </View>
          <Text
            accessibilityElementsHidden
            style={{
              position: "absolute",
              left: lineX + 24,
              top: middle(SLOW.from + 0.5) - 9,
              fontSize: 13,
              lineHeight: 18,
              color: theme.late,
              pointerEvents: "none",
            }}
          >
            {row > 44 ? `Slow stretch, +${SLOW.minutes} min` : ""}
          </Text>

          <Text
            accessibilityElementsHidden
            style={{
              position: "absolute",
              left: lineX + 24,
              top: middle(3.5) - 9,
              fontSize: 13,
              lineHeight: 18,
              color: theme.quiet,
              pointerEvents: "none",
            }}
          >
            {row > 44 ? "Sunset on the left" : ""}
          </Text>

          {STOPS.map((stop, i) => {
            const minutes = lateAt(i);
            const gone = i < HERE;
            const s = stop.note ? 16 : 12;
            return (
              <View
                accessibilityElementsHidden
                style={{
                  position: "absolute",
                  left: 0,
                  top: row * i,
                  width: panelWidth - (pad - 10) * 2,
                  height: row,
                  flexDirection: "row",
                  alignItems: "center",
                  pointerEvents: "none",
                }}
              >
                <Text
                  style={{
                    position: "absolute",
                    left: 10,
                    top: row / 2 - 10,
                    width: 44,
                    fontSize: 14,
                    lineHeight: 20,
                    fontWeight: minutes ? "600" : "400",
                    color: minutes ? theme.late : theme.quiet,
                    fontVariant: ["tabular-nums"],
                  }}
                >
                  {clock(stop.due + minutes)}
                </Text>
                <View
                  style={{
                    position: "absolute",
                    left: lineX - s / 2,
                    top: row / 2 - s / 2,
                    width: s,
                    height: s,
                    borderRadius: s / 2,
                    borderWidth: 3,
                    borderColor: gone ? theme.went : theme.ink,
                    backgroundColor: theme.panel,
                  }}
                />
                <Text
                  style={{
                    position: "absolute",
                    left: lineX + 24,
                    top: row / 2 - 11,
                    fontSize: 16,
                    lineHeight: 22,
                    fontWeight: "600",
                    color: gone ? theme.quiet : theme.ink,
                  }}
                >
                  {stop.name}
                </Text>
                <Text
                  style={{
                    position: "absolute",
                    left: lineX + 24,
                    top: row / 2 + 10,
                    fontSize: 13,
                    lineHeight: 17,
                    color: theme.quiet,
                    fontVariant: ["tabular-nums"],
                  }}
                >
                  {row > 44 ? (stop.note ?? "") : ""}
                </Text>
                <Text
                  style={{
                    position: "absolute",
                    right: 10,
                    top: row / 2 - 9,
                    fontSize: 13,
                    lineHeight: 18,
                    color: theme.quiet,
                    fontVariant: ["tabular-nums"],
                  }}
                >
                  {row > 44 ? "" : (stop.brief ?? "")}
                </Text>
              </View>
            );
          })}

          {/* Where the train is, and where one looks. */}
          <View
            style={{
              position: "absolute",
              left: lineX - 5,
              top: middle(HERE) - 5,
              width: 10,
              height: 10,
              borderRadius: 5,
              backgroundColor: theme.accent,
              pointerEvents: "none",
            }}
          />
          <View
            style={{
              position: "absolute",
              left: lineX - 14,
              top: row / 2 - 14,
              width: 28,
              height: 28,
              borderRadius: 14,
              borderWidth: 4,
              borderColor: theme.accent,
              backgroundColor: theme.panel,
              boxShadow: "0 1px 5px rgba(0,0,0,0.25)",
              alignItems: "center",
              justifyContent: "center",
              translate: [0, mark],
              pointerEvents: "none",
            }}
          >
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: theme.accent }} />
          </View>
        </View>
      </View>
    </View>
  );
}

function App() {
  // Made here, not in `Journey`, which is laid out anew with the window.
  const look = createLook();
  return (
    <Each of={[windowSize()]} key={(size) => `${size.width}x${size.height}`}>
      {(size) => (
        <Journey look={look} width={size().width} height={size().height} theme={THEMES[colorScheme() === "dark" ? "dark" : "light"]} />
      )}
    </Each>
  );
}

mount(App);
