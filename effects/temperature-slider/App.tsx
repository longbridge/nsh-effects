// A thermostat in glass: an upright capsule with clear colored liquid in it, dragged up and down to set a room's
// temperature. The liquid stands as high as the value and goes from cold blue through honey to amber; its surface
// tilts and swings with the hand and comes to rest.
//
// What to take: `Thermostat` with GLASS. The shader reads what is behind it (`sample_backdrop`), so it lies on any
// picture; the control over it is a real `Slider`, for the keyboard and screen readers too.
// Another room: change ROOM.
import { cleanup, createAnimatedValue, Image, mount, reduceMotion, Shader, signal, Text, View, windowSize } from "nsh";
import type { ViewRef } from "nsh";
import { Slider } from "nsh/base";
import type { SliderRef } from "nsh/base";

// The picture, `x` and `y` where the glass stands on it, `shows` how much of its width a wide window sees, and the
// side of the glass where the wall is free for the number.
const ROOM = {
  src: "/effects/photos/room-rose.webp",
  alt: "A light plastered wall in daylight, a rose velvet armchair, a small round table and a sofa before it",
  aspect: 1600 / 816,
  x: 0.335,
  y: 0.614,
  tall: 0.66, // `y` in an upright window
  shows: 0.7,
  side: "right" as "left" | "right",
  ink: "#1d1b1c",
  quiet: "#cfcac7",
};

const LOW = 16;
const HIGH = 28;
const NOW = 20.5; // what the room is at

// The glass in its own units; `scale` makes points of them.
const WIDTH = 104;
const HEIGHT = 272;
const PAD = 40; // around it, for its shadow
const FLOOR = 84; // the surface at LOW and at HIGH, from the middle down
const CEILING = -96;
const TRAVEL = FLOOR - CEILING;

const GLASS = /* wgsl */ `
struct Uniforms { scale: f32, value: f32, tilt: f32, bowl: f32, held: f32, stretch: f32 }
const HALF = vec2f(${WIDTH / 2}.0, ${HEIGHT / 2}.0);
const LUMA = vec3f(0.2126, 0.7152, 0.0722);
const LIGHT = vec2f(-0.5, -0.866);
// The rim is round over BEZEL units and throws a ray up to BEND units inwards.
const BEZEL = 30.0;
const BEND = 62.0;
const WALL = 5.0; // of glass, round the liquid

/** Where the straight part of the glass is nearest to p. Pulled past an end, the glass grows there. */
fn axis(p: vec2f) -> vec2f {
  let reach = HALF.y - HALF.x;
  return vec2f(0.0, clamp(p.y, -reach + min(uniforms.stretch, 0.0), reach + max(uniforms.stretch, 0.0)));
}
fn capsule(p: vec2f, r: f32) -> f32 { return length(p - axis(p)) - r; }

fn behind(p: vec2f) -> vec3f { return sample_backdrop(p * uniforms.scale / nsh.size + 0.5).rgb; }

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
    sum += behind(p + bend * (0.955 + 0.09 * t) + vec2f(cos(a), sin(a)) * sqrt(fract(t * 5.0 + 0.1)) * blur) * w;
    all += w;
  }
  return sum / all;
}

/** What the liquid lets through: blue, honey, amber. */
fn dye(t: f32) -> vec3f {
  var c = mix(vec3f(0.26, 0.58, 0.96), vec3f(0.55, 0.80, 0.97), smoothstep(0.0, 0.24, t));
  c = mix(c, vec3f(0.99, 0.85, 0.55), smoothstep(0.20, 0.42, t));
  c = mix(c, vec3f(1.0, 0.68, 0.30), smoothstep(0.46, 0.78, t));
  return mix(c, vec3f(1.0, 0.54, 0.22), smoothstep(0.78, 1.0, t));
}

fn shade(uv: vec2f) -> vec4f {
  let p = (uv - 0.5) * nsh.size / uniforms.scale;
  let pixel = 1.0 / (nsh.scale * uniforms.scale);
  let radius = HALF.x + uniforms.held * 1.6 - abs(uniforms.stretch) * 0.16;
  let d = capsule(p, radius);
  let inside = 1.0 - smoothstep(-0.75 * pixel, 0.75 * pixel, d);
  let fade = 1.0 - smoothstep(18.0, ${PAD}.0, d);
  let shadow = (0.17 * exp(-max(capsule(p - vec2f(0.0, 8.0), radius), 0.0) / 10.0) + 0.10 * exp(-max(d, 0.0) / 1.6)) * fade;
  let dark = vec3f(0.05, 0.05, 0.07);
  if (inside <= 0.0) { return vec4f(dark, shadow); }

  let out = p - axis(p);
  let n = out / max(length(out), 0.001);
  let depth = max(-d, 0.0);
  let far = thrown(depth, BEZEL);
  let turn = 6.2832 * fract(52.9829189 * fract(dot(p / pixel, vec2f(0.06711056, 0.00583715))));

  // The liquid: up to its surface, which climbs the walls by a hair, leans, and bows while it is on the way.
  let room = radius - WALL;
  let within = 1.0 - smoothstep(-0.6, 0.6, d + WALL);
  let across = clamp(p.x / room, -1.0, 1.0);
  let climb = 5.0 * exp(-(1.0 - abs(across)) * room / 5.0);
  let surface = mix(${FLOOR}.0, ${CEILING}.0, uniforms.value) + uniforms.tilt * across + uniforms.bowl * (across * across - 0.4) - climb;
  let under = p.y - surface;
  let full = smoothstep(-0.75 * pixel, 0.75 * pixel, under) * within;
  let color = dye(clamp(uniforms.value, 0.0, 1.0));

  // A column of liquid is a lens: it shows more of the room, and nearer its sides more bent.
  let lens = vec2f(p.x * (0.45 + 0.75 * across * across), 0.0) * full;
  var c = through(p, -n * far * BEND * (1.0 - 0.35 * full) - lens, 0.4 + 1.5 * smoothstep(0.0, 0.12, far) * smoothstep(1.0, 0.5, far), turn);

  // Clear in the middle; its color is deeper where one looks along the wall and down in the round bottom.
  let side = 1.0 - smoothstep(0.0, 17.0, depth - WALL);
  let low = smoothstep(HALF.y - 62.0, HALF.y - WALL, p.y);
  let strength = 0.46 + 0.90 * side * side + 0.45 * low;
  var wet = c * pow(color, vec3f(strength));
  // Daylight that went through it: a dark thing behind is seen in its color too, and the far side is lit.
  wet += color * (1.0 - dot(c, LUMA)) * 0.13;
  wet += (vec3f(1.0) - wet) * color * 0.30 * smoothstep(0.30, 0.80, dot(n, -LIGHT)) * smoothstep(20.0, 9.0, depth) * smoothstep(4.0, 9.0, depth);
  // Close under the surface it is a little lighter.
  wet = mix(wet, vec3f(1.0), 0.10 * smoothstep(14.0, 0.0, under));
  c = mix(c, wet, full);
  c = mix(c, vec3f(1.0), 0.85 * within * smoothstep(1.0, 0.25, abs(under)));
  c *= 1.0 - 0.10 * within * smoothstep(1.0, 1.8, -under) * smoothstep(4.5, 1.8, -under);

  // Before a bright wall glass shows by its shoulder: a little darker there, and lit from above.
  c *= 1.0 - 0.13 * smoothstep(14.0, 0.0, depth);
  let facing = dot(n, LIGHT);
  c = mix(c, vec3f(1.0), 0.34 * smoothstep(17.0, 5.0, depth) * smoothstep(0.0, 5.0, depth) * smoothstep(0.35, 1.0, facing));
  // The edge: a hair of light, brightest where the glass faces it and where it leaves again; inside it the colors part.
  let line = smoothstep(1.25, 0.25, depth);
  c = mix(c, vec3f(1.0), line * (0.30 + 0.70 * smoothstep(0.0, 1.0, facing) + 0.45 * smoothstep(0.3, 1.0, -facing)));
  c += smoothstep(1.0, 2.0, depth) * smoothstep(4.2, 2.0, depth) * vec3f(-0.05, -0.02, 0.03);
  let alpha = mix(shadow, 1.0, inside);
  return vec4f(mix(dark * shadow, clamp(c, vec3f(0.0), vec3f(1.0)), inside) / alpha, alpha);
}`;

const part = (degrees: number) => (degrees - LOW) / (HIGH - LOW);
const hold = (value: number, most: number) => Math.max(-most, Math.min(most, value));

/** The liquid: how high it stands, and how its surface moves. */
function createLiquid(from: number) {
  const level = createAnimatedValue(from);
  const tilt = createAnimatedValue(0); // how much lower it is at the right wall
  const bowl = createAnimatedValue(0); // how much lower it is at the walls than in the middle
  const held = createAnimatedValue(0);
  const stretch = createAnimatedValue(0);
  let quiet: ReturnType<typeof setTimeout> | undefined;
  let last = { x: 0, y: 0, time: 0 };
  const rest = () => {
    tilt.spring(0, { stiffness: 120, damping: 5.5 });
    bowl.spring(0, { stiffness: 210, damping: 7 });
  };
  cleanup(() => clearTimeout(quiet));
  return {
    level, tilt, bowl, held, stretch,
    /** The hand is on it, at x and y in the glass's units from its middle. */
    grab(x: number, y: number) {
      last = { x, y, time: performance.now() };
      if (!reduceMotion()) held.spring(1, { stiffness: 420, damping: 24 });
    },
    drag(x: number, y: number) {
      if (reduceMotion()) return;
      const share = (FLOOR - y) / TRAVEL;
      level.spring(Math.max(0, Math.min(1, share)), { stiffness: 900, damping: 52 });
      // Past an end the glass gives, less and less.
      const past = share < 0 ? -share * TRAVEL : share > 1 ? (1 - share) * TRAVEL : 0;
      stretch.spring((past * 12) / (Math.abs(past) + 50), { stiffness: 700, damping: 40 });
      const time = performance.now();
      if (time - last.time < 12) return;
      const vx = (x - last.x) / (time - last.time);
      const vy = (y - last.y) / (time - last.time);
      last = { x, y, time };
      // The surface stays behind the hand: sideways, and by the side where it pulls.
      const moving = share > 0 && share < 1 ? vy : 0;
      tilt.spring(hold(vx * 26 + moving * hold(x / 30, 1) * 16, 17), { stiffness: 240, damping: 17 });
      bowl.spring(hold(moving * 12, 10), { stiffness: 300, damping: 20 });
      clearTimeout(quiet);
      quiet = setTimeout(rest, 50);
    },
    release() {
      clearTimeout(quiet);
      held.spring(0, { stiffness: 260, damping: 18 });
      stretch.spring(0, { stiffness: 380, damping: 15 });
      if (!reduceMotion()) rest();
    },
    /** To a value, by a key, a tap or the end of a drag. */
    go(to: number, swing: number) {
      if (reduceMotion()) return level.set(to);
      level.spring(to, { stiffness: 230, damping: 24 });
      if (!swing) return;
      tilt.spring(0, { stiffness: 120, damping: 5.5, velocity: swing * 70 });
      bowl.spring(0, { stiffness: 210, damping: 7, velocity: -swing * 90 });
    },
  };
}

function Thermostat(props: { scale: number; value: number; liquid: ReturnType<typeof createLiquid>; onChange: (degrees: number) => void }) {
  const liquid = props.liquid;
  const u = (n: number) => n * props.scale;
  let glass: ViewRef | undefined;
  let slider: SliderRef | undefined;
  let corner = { x: 0, y: 0 };
  let down = false;
  const at = (e: { pageX: number; pageY: number }) =>
    [(e.pageX - corner.x) / props.scale - WIDTH / 2, (e.pageY - corner.y) / props.scale - HEIGHT / 2] as const;
  const lift = () => {
    down = false;
    liquid.release();
    liquid.go(part(props.value), 0);
  };
  return (
    <Shader
      testID="glass"
      source={GLASS}
      paused
      uniforms={{ scale: props.scale, value: liquid.level, tilt: liquid.tilt, bowl: liquid.bowl, held: liquid.held, stretch: liquid.stretch }}
      style={{ pointerEvents: "box-none", width: u(WIDTH + PAD * 2), height: u(HEIGHT + PAD * 2), padding: u(PAD) }}
    >
      <View
        ref={(view) => (glass = view)}
        onLayout={() => glass?.measure().then((box) => box && (corner = box.pagePosition))}
        onTouchStart={(e) => {
          down = true;
          slider?.focus(); // so that the arrows go on from where the hand let go
          liquid.grab(...at(e));
        }}
        onTouchMove={(e) => liquid.drag(...at(e))}
        onTouchEnd={lift}
        onTouchCancel={lift}
        style={{ width: u(WIDTH), height: u(HEIGHT), borderRadius: u(WIDTH / 2) }}
      >
        <Slider
          ref={(it) => (slider = it)}
          testID="temperature"
          axis="vertical"
          accessibilityLabel="Temperature in degrees Celsius"
          value={props.value}
          min={LOW}
          max={HIGH}
          step={0.5}
          onChange={({ value }) => {
            const to = value as number;
            const from = props.value;
            props.onChange(to);
            // While the hand moves it, the liquid follows the hand itself.
            if (!down || reduceMotion()) liquid.go(part(to), hold(to - from, 2));
          }}
          style={{ width: u(WIDTH), height: u(HEIGHT) }}
          trackStyle={{ width: u(WIDTH), height: u(HEIGHT), alignItems: "center", paddingTop: u(HEIGHT / 2 + CEILING), cursor: "ns-resize" }}
          indicatorStyle={{ width: u(WIDTH), height: u(TRAVEL) }}
          thumbStyle={{ width: u(WIDTH - 24), height: u(26), borderRadius: u(13), outlineOffset: 0 }}
          thumbClass="focus-visible:outline-2 focus-visible:outline-[#1d1b1c]"
        />
      </View>
    </Shader>
  );
}

function App() {
  const value = signal(21);
  const liquid = createLiquid(part(value()));
  const w = () => windowSize().width;
  const h = () => windowSize().height;
  const scale = () => Math.min(1.9, h() / 341, (w() - 44) / 346);
  const u = (n: number) => n * scale();
  // In an upright window it stands lower, near the thumb.
  const tall = () => h() > w() * 1.2;
  const y = () => h() * (tall() ? 0.62 : 0.5);
  const place = () => (tall() ? ROOM.tall : ROOM.y);
  const right = ROOM.side === "right";
  // Glass and number stand in the middle together, and the picture lies so that the glass has its place in the room.
  const x = () => w() / 2 + (right ? -1 : 1) * u(w() < 520 ? 121 : 100);
  const wide = () =>
    Math.max(w() / ROOM.shows, x() / ROOM.x, (w() - x()) / (1 - ROOM.x), Math.max(y() / place(), (h() - y()) / (1 - place())) * ROOM.aspect);
  const beside = () => (right ? { left: x() + u(WIDTH / 2 + 34) } : { right: w() - x() + u(WIDTH / 2 + 34) });
  // The light of the room goes with the value, by a little.
  const cold = liquid.level.interpolate({ inputRange: [0, 0.4], outputRange: [0.07, 0], extrapolate: "clamp" });
  const warm = liquid.level.interpolate({ inputRange: [0.4, 1], outputRange: [0, 0.08], extrapolate: "clamp" });
  return (
    <View style={{ flex: 1, overflow: "hidden", backgroundColor: ROOM.quiet }}>
      <Image
        src={ROOM.src}
        accessibilityLabel={ROOM.alt}
        style={{ position: "absolute", width: wide(), height: wide() / ROOM.aspect, left: x() - wide() * ROOM.x, top: y() - (wide() / ROOM.aspect) * place() }}
      />
      <View style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0, backgroundColor: "#2f7dff", opacity: cold, pointerEvents: "none" }} />
      <View style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0, backgroundColor: "#ff9430", opacity: warm, pointerEvents: "none" }} />
      <View style={{ pointerEvents: "box-none", position: "absolute", left: x() - u(WIDTH / 2 + PAD), top: y() - u(HEIGHT / 2 + PAD) }}>
        <Thermostat scale={scale()} value={value()} liquid={liquid} onChange={(degrees) => value.set(degrees)} />
      </View>
      <View style={{ pointerEvents: "none", position: "absolute", top: y() - u(78), ...beside(), alignItems: right ? "flex-start" : "flex-end" }}>
        <Text testID="set" style={{ fontSize: u(88), lineHeight: u(96), fontWeight: "300", letterSpacing: u(-3.5), marginHorizontal: u(-4), color: ROOM.ink }}>
          {`${value()}°`}
        </Text>
        <Text style={{ fontSize: u(17), lineHeight: u(24), fontWeight: "500", color: ROOM.ink }}>{`${NOW}° in the room now`}</Text>
      </View>
    </View>
  );
}

mount(App);
