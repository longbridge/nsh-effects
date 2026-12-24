// The light and the sound of a photo frame, set on a sheet of clear glass that lies
// on the picture itself: it grows lighter and darker under the finger. A knob is a
// quiet white pill; held, it swells into a drop of glass through which the track and
// the picture are seen bent. One shader draws picture, sheet, tracks and drops, so
// that each piece of glass bends what really lies under it.
//
// What to take: the shader `GLASS`, with `sheet` and `drop` for the two pieces; and
// `Slide`, which moves a value with the finger, the keys and a screen reader.

import {
  type AnimatedValue,
  Canvas,
  cleanup,
  createAnimatedValue,
  Image,
  mount,
  Path2D,
  reduceMotion,
  type Signal,
  setColorScheme,
  ShaderEffect,
  signal,
  Text,
  View,
  windowSize,
} from "nsh";

const PHOTO = {
  src: "/effects/photos/village-yellow.webp",
  width: 1280,
  height: 1600,
  focus: 0.5,
  // Where the snow ends: the sheet lies across it, so that its rim has something to bend.
  shore: 0.714,
  quiet: "#51646c",
  alt: "A yellow house on a snowy shore, a white peak behind it and dark water in front",
};

// The sheet, and where the tracks run on it.
const KNOB = 17;
const SHEET = { height: 176, side: 16, radius: 38 };
const TRACK = { left: 66, right: 74, first: 80, second: 134 };

const GLASS = /* wgsl */ `
struct Uniforms {
  // The sheet: left, top, width, height.
  sheet: vec4f,
  // Left and right end of the tracks, and the height of each.
  track: vec4f,
  // Where the knobs are, from the left end, and how far each is swollen.
  at: vec2f,
  held: vec2f,
  // How far each is pulled long by speed.
  pull: vec2f,
  // The light of the picture, 0 to 1.
  light: f32,
  radius: f32,
  // Points of the screen to a point of the sheet.
  zoom: f32,
}
const LUMA = vec3f(0.2126, 0.7152, 0.0722);
const LIGHT = vec2f(-0.5, -0.866);
// White text reads 4.6 to 1 on anything darker than this.
const DARKEST = 0.178;

fn rounded(p: vec2f, half: vec2f, radius: f32) -> f32 {
  let r = min(radius, min(half.x, half.y));
  let q = abs(p) - half + vec2f(r);
  return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - r;
}
fn luminance(c: vec3f) -> f32 { return dot(pow(max(c, vec3f(0.0)), vec3f(2.2)), LUMA); }

// The picture at its light: darker as a screen is turned down, lighter without burning out.
fn picture(p: vec2f) -> vec3f {
  let c = pow(sample_content(clamp(p * uniforms.zoom / nsh.size, vec2f(0.001), vec2f(0.999))).rgb, vec3f(2.2));
  let k = 0.05 + 1.55 * pow(uniforms.light, 1.6);
  let lit = c * k;
  let over = max(lit - vec3f(0.7), vec3f(0.0));
  return pow(select(lit, 0.7 + 0.3 * (1.0 - exp(-over / 0.3)), lit > vec3f(0.7)), vec3f(1.0 / 2.2));
}

fn soft(p: vec2f, radius: f32) -> vec3f {
  var sum = vec3f(0.0);
  let turn = 6.2832 * fract(52.9829189 * fract(dot(p * uniforms.zoom * nsh.scale, vec2f(0.06711056, 0.00583715))));
  for (var i = 0; i < 8; i++) {
    let a = f32(i) * 2.39996 + turn;
    sum += picture(p + vec2f(cos(a), sin(a)) * sqrt((f32(i) + 0.5) / 8.0) * radius);
  }
  return sum / 8.0;
}

// How far a rim of wide points moves what is behind it, deep points inside the outline.
fn lens(deep: f32, wide: f32) -> f32 {
  let x = 1.0 - clamp(deep / wide, 0.0, 1.0);
  return 1.0 - sqrt(max(1.0 - x * x, 0.0));
}

// The line of light at the upper left, and the breath of shade across.
fn edge(c: vec3f, n: vec2f, deep: f32, much: f32) -> vec3f {
  let facing = dot(n, LIGHT);
  let shaded = c * (1.0 - 0.18 * smoothstep(6.0, 0.0, deep) * smoothstep(0.1, 1.0, -facing));
  return mix(shaded, vec3f(1.0), much * smoothstep(1.5, 0.3, deep) * (smoothstep(0.25, 1.0, facing) + 0.22 * smoothstep(0.5, 1.0, -facing)));
}

fn at_sheet(p: vec2f) -> f32 {
  return rounded(p - uniforms.sheet.xy - uniforms.sheet.zw * 0.5, uniforms.sheet.zw * 0.5, uniforms.radius);
}

// The picture with the sheet of glass on it.
fn sheet(p: vec2f) -> vec3f {
  let aa = 0.7 / (nsh.scale * uniforms.zoom);
  let d = at_sheet(p);
  let shadow = 0.20 * exp(-max(at_sheet(p - vec2f(0.0, 8.0)), 0.0) / 12.0) + 0.08 * exp(-max(d, 0.0) / 2.0);
  if (d > aa) { return picture(p) * (1.0 - shadow); }
  let n = normalize(vec2f(at_sheet(p + vec2f(0.5, 0.0)) - at_sheet(p - vec2f(0.5, 0.0)), at_sheet(p + vec2f(0.0, 0.5)) - at_sheet(p - vec2f(0.0, 0.5))) + vec2f(0.00001));
  let deep = max(-d, 0.0);
  let flat = smoothstep(0.0, 1.0, clamp(deep / 26.0, 0.0, 1.0));
  var c = soft(p - n * lens(deep, 26.0) * 54.0, mix(0.6, 2.0, flat));
  // Clear, a shade darker; and never so light that the white on it is lost.
  c = mix(c, vec3f(0.02, 0.03, 0.035), mix(0.03, 0.14, flat));
  let l = luminance(c);
  let kept = DARKEST * (1.0 - exp(-l / DARKEST));
  c *= mix(1.0, pow(kept / max(l, 0.0005), 1.0 / 2.2), flat);
  c = edge(c, n, deep, 0.85);
  return mix(c, picture(p) * (1.0 - shadow), smoothstep(-aa, aa, d));
}

// Half the size of a knob: a pill at rest, a drop while it is held, long when it is fast.
fn knob(i: i32) -> vec2f {
  let pull = uniforms.pull[i];
  return mix(vec2f(17.0, 11.0), vec2f(32.0, 23.0), uniforms.held[i]) * vec2f(1.0 + pull, 1.0 - 0.5 * pull);
}

// And with the tracks: white as far as the value goes, faint beyond.
fn tracks(p: vec2f) -> vec3f {
  let aa = 0.7 / (nsh.scale * uniforms.zoom);
  var c = sheet(p);
  for (var i = 0; i < 2; i++) {
    let y = uniforms.track[2 + i];
    if (abs(p.y - y) > 6.0) { continue; }
    let wide = uniforms.track.y - uniforms.track.x;
    let d = rounded(p - vec2f(uniforms.track.x + wide * 0.5, y), vec2f(wide * 0.5, 3.0), 3.0);
    // The white ends round, at the value's share of the whole track: under a pill it
    // is hidden, in a drop it is seen to end.
    let run = uniforms.track.y - uniforms.track.x;
    let end = (uniforms.at[i] - ${KNOB}.0) / (run - ${KNOB * 2}.0) * run;
    let x = p.x - uniforms.track.x;
    let reach = length(vec2f(x - clamp(x, 3.0, max(3.0, end - 3.0)), p.y - uniforms.track[2 + i])) - 3.0;
    let on = (1.0 - smoothstep(-aa, aa, reach)) * smoothstep(0.0, 5.0, end);
    c = mix(c, vec3f(1.0), (1.0 - smoothstep(-aa, aa, d)) * mix(0.30, 0.96, on));
  }
  return c;
}

// How dark its shadow is.
fn under(q: vec2f, i: i32) -> f32 {
  let held = uniforms.held[i];
  let d = max(rounded(q - vec2f(0.0, 2.0 + 4.0 * held), knob(i), 40.0), 0.0);
  return 0.26 * exp(-d / mix(3.0, 7.0, held)) * smoothstep(26.0, 14.0, d);
}

fn shade(uv: vec2f) -> vec4f {
  let p = uv * nsh.size / uniforms.zoom;
  let aa = 0.7 / (nsh.scale * uniforms.zoom);
  let one = p - vec2f(uniforms.track.x + uniforms.at.x, uniforms.track.z);
  let two = p - vec2f(uniforms.track.x + uniforms.at.y, uniforms.track.w);
  let clear = (1.0 - under(one, 0)) * (1.0 - under(two, 1));
  let i = select(0, 1, rounded(two, knob(1), 40.0) < rounded(one, knob(0), 40.0));
  let q = select(one, two, i == 1);
  let held = uniforms.held[i];
  let half = knob(i);
  let d = rounded(q, half, 40.0);
  if (d > aa) { return vec4f(tracks(p) * clear, 1.0); }
  let n = normalize(vec2f(rounded(q + vec2f(0.5, 0.0), half, 40.0) - rounded(q - vec2f(0.5, 0.0), half, 40.0), rounded(q + vec2f(0.0, 0.5), half, 40.0) - rounded(q - vec2f(0.0, 0.5), half, 40.0)) + vec2f(0.00001));
  let deep = max(-d, 0.0);
  // A drop: it enlarges, most across the track, and its rim draws the track wider still.
  let rim = half.y * 0.85;
  let source = p - q * vec2f(0.12, 0.44) - n * lens(deep, rim) * half.y * 0.4;
  var c = tracks(source);
  c = mix(c, vec3f(1.0), 0.05 * smoothstep(rim, 0.0, deep));
  c = edge(c, n, deep * 0.72, 1.0);
  c = mix(vec3f(0.98), c, smoothstep(0.0, 0.7, held));
  c = mix(c, tracks(p) * clear, smoothstep(-aa, aa, d));
  return vec4f(c, 1.0);
}
`;

const SUN = new Path2D("M12 7.2a4.8 4.8 0 1 1 0 9.6 4.8 4.8 0 0 1 0-9.6M12 1.8v2.4M12 19.8v2.4M1.8 12h2.4M19.8 12h2.4M4.8 4.8l1.7 1.7M17.5 17.5l1.7 1.7M4.8 19.2l1.7-1.7M17.5 6.5l1.7-1.7");
const HORN = new Path2D("M2.6 9.1h3.4L11.4 4.6v14.8L6 14.9H2.6z");
const WAVES = new Path2D("M15.6 8.6a4.8 4.8 0 0 1 0 6.8M18.9 5.4a9.3 9.3 0 0 1 0 13.2");

function Icon(props: { sound: boolean; zoom: number }) {
  return (
    <Canvas
      accessible={false}
      style={{ width: 24 * props.zoom, height: 24 * props.zoom }}
      draw={(cx) => {
        cx.scale(props.zoom, props.zoom);
        cx.strokeStyle = "#ffffff";
        cx.fillStyle = "#ffffff";
        cx.lineWidth = 1.9;
        cx.lineCap = "round";
        cx.lineJoin = "round";
        if (props.sound) {
          cx.fill(HORN);
          cx.stroke(HORN);
          cx.stroke(WAVES);
        } else cx.stroke(SUN);
      }}
    />
  );
}

type Setting = { name: string; sound: boolean; value: Signal<number>; held: AnimatedValue; pull: AnimatedValue };

function Frame(props: { width: number; height: number; settings: Setting[] }) {
  const { width: W, height: H, settings } = props;
  // On a large screen the sheet is as much larger as it is farther from the eye.
  const zoom = W >= 720 && H >= 420 ? 1.3 : 1;
  const wide = Math.min(W - SHEET.side * 2, 400);
  const run = wide - TRACK.left - TRACK.right;
  const way = (run - KNOB * 2) * zoom;
  // Over the water the white texts are easy to read, so there is always enough of it for the sheet.
  const room = SHEET.height * zoom + 16;
  const k = Math.max(W / PHOTO.width, H / PHOTO.height, room / (1 - PHOTO.shore) / PHOTO.height);
  const [w, h] = [PHOTO.width * k, PHOTO.height * k];
  const place = {
    width: w,
    height: h,
    left: Math.min(0, Math.max(W - w, W / 2 - PHOTO.focus * w)),
    // A low screen gives its height to the house, not to the water.
    top: H < 420 ? Math.min(0, H - room - PHOTO.shore * h) : H - h,
  };
  const sheet = { left: (W - wide * zoom) / 2, top: Math.min(H - room, place.top + PHOTO.shore * h) };
  const ends = { extrapolate: "clamp" } as const;
  const spots = settings.map(({ value }) => createAnimatedValue(value() * way));
  const [light, sound] = spots.map((spot) => spot.interpolate({ inputRange: [0, way], outputRange: [KNOB, run - KNOB], ...ends }));
  const bright = spots[0].interpolate({ inputRange: [0, way], outputRange: [0, 1], ...ends });

  return (
    <View style={{ width: W, height: H, overflow: "hidden", backgroundColor: PHOTO.quiet }}>
      <ShaderEffect
        source={GLASS}
        paused
        role="image"
        accessibilityLabel={PHOTO.alt}
        uniforms={{
          sheet: [sheet.left / zoom, sheet.top / zoom, wide, SHEET.height],
          track: [
            sheet.left / zoom + TRACK.left,
            sheet.left / zoom + TRACK.left + run,
            sheet.top / zoom + TRACK.first,
            sheet.top / zoom + TRACK.second,
          ],
          at: [light, sound] as [typeof light, typeof sound],
          held: [settings[0].held, settings[1].held] as [AnimatedValue, AnimatedValue],
          pull: [settings[0].pull, settings[1].pull] as [AnimatedValue, AnimatedValue],
          light: bright,
          radius: SHEET.radius,
          zoom,
        }}
        style={{ position: "absolute", left: 0, top: 0, width: W, height: H, overflow: "hidden" }}
      >
        <View style={{ width: W, height: H, overflow: "hidden", backgroundColor: PHOTO.quiet }}>
          <Image src={PHOTO.src} style={{ position: "absolute", ...place }} />
        </View>
      </ShaderEffect>

      <View style={{ position: "absolute", left: sheet.left, top: sheet.top, width: wide * zoom, height: SHEET.height * zoom }}>
        <Text style={{ position: "absolute", left: 24 * zoom, top: 20 * zoom, fontSize: 17 * zoom, lineHeight: 22 * zoom, fontWeight: "600", color: "#ffffff" }}>
          Hallway frame
        </Text>
        <Each of={settings} key={(setting) => setting.name}>
          {(setting, i) => {
            const spot = spots[i()];
            const { value, held, pull, name } = setting();
            const y = i() ? TRACK.second : TRACK.first;
            const read = () => Math.round(value() * 100);
            const within = (share: number) => Math.min(1, Math.max(0, share));
            // Where the finger went down and is now, and the value it took hold of.
            let from = 0;
            let x = 0;
            let taken = 0;
            // The number is counted from the finger, at once; `settle` sets it by the knob itself.
            let asked = 0;
            const settle = (then?: (share: number) => void) => {
              const mine = ++asked;
              spot.getValue().then((at) => {
                if (mine !== asked) return;
                taken = (at - (x - from)) / way;
                value.set(within(at / way));
                then?.(value());
              });
            };
            let flights = 0;
            let flying = false;
            const move = (next: number) => {
              asked++;
              value.set(within(next));
              if (reduceMotion()) return spot.set(value() * way);
              const mine = ++flights;
              flying = true;
              spot.spring(value() * way, { stiffness: 420, damping: 40 }).then(() => {
                if (mine === flights) flying = false;
              });
            };
            const hold = (on: boolean) => {
              if (reduceMotion()) held.set(on ? 1 : 0);
              else held.spring(on ? 1 : 0, { stiffness: 380, damping: on ? 24 : 32 });
            };
            // Fast, the drop is pulled long; it comes back as the finger slows down.
            let still: ReturnType<typeof setTimeout> | undefined;
            const slack = () => pull.spring(0, { stiffness: 300, damping: 13 });
            let last = { x: 0, time: 0 };
            let dragged = false;
            const grab = (e: { pageX: number }) => {
              from = x = e.pageX;
              taken = value();
              last = { x: e.pageX, time: performance.now() };
              dragged = false;
              hold(true);
              // Caught on its way, the knob stays where the finger met it.
              if (!flying) return;
              spot.stop();
              settle();
            };
            const drag = (e: { pageX: number }) => {
              x = e.pageX;
              value.set(within(taken + (x - from) / way));
              clearTimeout(still);
              still = setTimeout(() => {
                slack();
                settle();
              }, 60);
              const time = performance.now();
              if (Math.abs(e.pageX - from) > 1) dragged = true;
              if (time - last.time < 12) return;
              const speed = Math.abs(e.pageX - last.x) / (time - last.time);
              last = { x: e.pageX, time };
              if (reduceMotion()) return;
              const inside = value() > 0 && value() < 1;
              pull.spring(inside ? Math.min(0.2, speed * 0.16) : 0, { stiffness: 260, damping: 26 });
            };
            const release = () => {
              clearTimeout(still);
              if (!reduceMotion()) slack();
              hold(false);
            };
            cleanup(() => clearTimeout(still));
            return (
              <View
                role="adjustable"
                accessibilityLabel={name}
                accessibilityValue={{ min: 0, max: 100, now: read(), text: `${read()} percent` }}
                accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
                onAccessibilityAction={({ actionName }) => move(value() + (actionName === "increment" ? 0.1 : -0.1))}
                focusable
                onKeyDown={({ key }) => {
                  const next = {
                    ArrowRight: value() + 0.05,
                    ArrowUp: value() + 0.05,
                    ArrowLeft: value() - 0.05,
                    ArrowDown: value() - 0.05,
                    Home: 0,
                    End: 1,
                  }[key];
                  if (next !== undefined) move(next);
                }}
                pan={{ x: spot }}
                panActivation={{ activeOffsetX: 1, failOffsetY: 24 }}
                onTouchStart={grab}
                onTouchMove={drag}
                onTouchEnd={(e) => {
                  release();
                  // A tap beside the knob calls it there.
                  const to = (e.locationX - (TRACK.left - 12 + KNOB) * zoom) / way;
                  if (!dragged && to > -0.1 && to < 1.1 && Math.abs(to - value()) * way > 24 * zoom) move(to);
                }}
                onTouchCancel={release}
                onPanEnd={() => {
                  release();
                  settle(move);
                }}
                style={{
                  position: "absolute",
                  left: 12 * zoom,
                  top: (y - 26) * zoom,
                  width: (wide - 24) * zoom,
                  height: 52 * zoom,
                  borderRadius: 18 * zoom,
                  cursor: "pointer",
                }}
                focusVisibleStyle={{ outlineStyle: "solid", outlineWidth: 2, outlineColor: "#ffffff", outlineOffset: -4 }}
              >
                <View style={{ position: "absolute", left: 12 * zoom, top: 14 * zoom, pointerEvents: "none" }}>
                  <Icon sound={setting().sound} zoom={zoom} />
                </View>
                <Text
                  accessibilityElementsHidden
                  style={{
                    position: "absolute",
                    right: 12 * zoom,
                    top: 15 * zoom,
                    width: 34 * zoom,
                    textAlign: "right",
                    fontSize: 17 * zoom,
                    lineHeight: 22 * zoom,
                    fontWeight: "600",
                    color: "#ffffff",
                    fontVariant: ["tabular-nums"],
                    pointerEvents: "none",
                  }}
                >
                  {String(read())}
                </Text>
              </View>
            );
          }}
        </Each>
      </View>
    </View>
  );
}

function App() {
  setColorScheme("dark");
  const settings: Setting[] = [
    { name: "Brightness", sound: false, value: signal(0.72), held: createAnimatedValue(0), pull: createAnimatedValue(0) },
    { name: "Volume", sound: true, value: signal(0.4), held: createAnimatedValue(0), pull: createAnimatedValue(0) },
  ];
  return (
    <Each of={[windowSize()]} key={(size) => `${size.width}x${size.height}`}>
      {(size) => <Frame width={size().width} height={size().height} settings={settings} />}
    </Each>
  );
}

mount(App);
