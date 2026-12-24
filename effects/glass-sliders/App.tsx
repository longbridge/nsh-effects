// The light of a photo frame, set on a sheet of clear glass that lies on the picture
// itself: it grows lighter and darker under the finger. The knob is a quiet white
// pill; held, it swells into a drop of glass through which the track and the picture
// are seen bent. One shader draws picture, sheet, track and drop, so that each piece
// of glass bends what really lies under it.
//
// What to take: the shader `GLASS`, with `sheet` and `shade` for the two pieces; and
// the slider in `Frame`, which moves a value with the finger, the keys and a screen
// reader.

import {
  Canvas,
  cleanup,
  computed,
  createAnimatedValue,
  effect,
  Image,
  keymap,
  mount,
  Path2D,
  reduceMotion,
  setColorScheme,
  ShaderEffect,
  signal,
  Text,
  untracked,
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
  // The ridge of the house: from here down to the sheet it is all to be seen.
  ridge: 0.455,
  quiet: "#51646c",
  alt: "A yellow house on a snowy shore, a white peak behind it and dark water in front",
};

// The sheet, and where the track runs on it.
const KNOB = 17;
const SHEET = { height: 104, side: 16, radius: 38 };
const TRACK = { left: 66, right: 74, middle: SHEET.height / 2 };

const GLASS = /* wgsl */ `
struct Uniforms {
  // The sheet: left, top, width, height.
  sheet: vec4f,
  // Left and right end of the track, and its height.
  track: vec2f,
  middle: f32,
  // Where the knob is, from the left end, and how far it is swollen.
  at: f32,
  held: f32,
  // How far it is pulled long by speed.
  pull: f32,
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

// Half the size of the knob: a pill at rest, a drop while it is held, long when it is fast.
fn knob() -> vec2f {
  let pull = uniforms.pull;
  return mix(vec2f(17.0, 11.0), vec2f(32.0, 23.0), uniforms.held) * vec2f(1.0 + pull, 1.0 - 0.5 * pull);
}

// And with the track: white as far as the value goes, faint beyond.
fn track(p: vec2f) -> vec3f {
  let aa = 0.7 / (nsh.scale * uniforms.zoom);
  var c = sheet(p);
  let y = p.y - uniforms.middle;
  if (abs(y) > 6.0) { return c; }
  let run = uniforms.track.y - uniforms.track.x;
  let x = p.x - uniforms.track.x;
  let d = rounded(vec2f(x - run * 0.5, y), vec2f(run * 0.5, 3.0), 3.0);
  // The white ends round, at the value's share of the whole track: under a pill it
  // is hidden, in a drop it is seen to end.
  let end = (uniforms.at - ${KNOB}.0) / (run - ${KNOB * 2}.0) * run;
  let reach = length(vec2f(x - clamp(x, 3.0, max(3.0, end - 3.0)), y)) - 3.0;
  let on = (1.0 - smoothstep(-aa, aa, reach)) * smoothstep(0.0, 5.0, end);
  return mix(c, vec3f(1.0), (1.0 - smoothstep(-aa, aa, d)) * mix(0.30, 0.96, on));
}

// How dark its shadow is.
fn under(q: vec2f) -> f32 {
  let held = uniforms.held;
  let d = max(rounded(q - vec2f(0.0, 2.0 + 4.0 * held), knob(), 40.0), 0.0);
  return 0.26 * exp(-d / mix(3.0, 7.0, held)) * smoothstep(26.0, 14.0, d);
}

fn shade(uv: vec2f) -> vec4f {
  let p = uv * nsh.size / uniforms.zoom;
  let aa = 0.7 / (nsh.scale * uniforms.zoom);
  let q = p - vec2f(uniforms.track.x + uniforms.at, uniforms.middle);
  let clear = 1.0 - under(q);
  let held = uniforms.held;
  let half = knob();
  let d = rounded(q, half, 40.0);
  if (d > aa) { return vec4f(track(p) * clear, 1.0); }
  let n = normalize(vec2f(rounded(q + vec2f(0.5, 0.0), half, 40.0) - rounded(q - vec2f(0.5, 0.0), half, 40.0), rounded(q + vec2f(0.0, 0.5), half, 40.0) - rounded(q - vec2f(0.0, 0.5), half, 40.0)) + vec2f(0.00001));
  let deep = max(-d, 0.0);
  // A drop: it enlarges, most across the track, and its rim draws the track wider still.
  let rim = half.y * 0.85;
  let source = p - q * vec2f(0.12, 0.44) - n * lens(deep, rim) * half.y * 0.4;
  var c = track(source);
  c = mix(c, vec3f(1.0), 0.05 * smoothstep(rim, 0.0, deep));
  c = edge(c, n, deep * 0.72, 1.0);
  c = mix(vec3f(0.98), c, smoothstep(0.0, 0.7, held));
  c = mix(c, track(p) * clear, smoothstep(-aa, aa, d));
  return vec4f(c, 1.0);
}
`;

const SUN = new Path2D("M12 7.2a4.8 4.8 0 1 1 0 9.6 4.8 4.8 0 0 1 0-9.6M12 1.8v2.4M12 19.8v2.4M1.8 12h2.4M19.8 12h2.4M4.8 4.8l1.7 1.7M17.5 17.5l1.7 1.7M4.8 19.2l1.7-1.7M17.5 6.5l1.7-1.7");

function Sun(props: { zoom: number }) {
  return (
    <Canvas
      accessible={false}
      style={{ width: 24 * props.zoom, height: 24 * props.zoom }}
      draw={(cx) => {
        cx.scale(props.zoom, props.zoom);
        cx.strokeStyle = "#ffffff";
        cx.lineWidth = 1.9;
        cx.lineCap = "round";
        cx.lineJoin = "round";
        cx.stroke(SUN);
      }}
    />
  );
}

/** Where everything is in a window this large. */
function layout(W: number, H: number) {
  // On a large screen the sheet is as much larger as it is farther from the eye.
  const zoom = W >= 720 && H >= 420 ? 1.3 : 1;
  const wide = Math.min(W - SHEET.side * 2, 400);
  const run = wide - TRACK.left - TRACK.right;
  const way = (run - KNOB * 2) * zoom;
  // Over the water the white texts are easy to read, so there is always enough of it for the sheet.
  const room = SHEET.height * zoom + 16;
  const k = Math.max(W / PHOTO.width, H / PHOTO.height, room / (1 - PHOTO.shore) / PHOTO.height);
  const [w, h] = [PHOTO.width * k, PHOTO.height * k];
  // House and sheet stand in the middle of the height; the sheet stays whole where there is too little.
  const free = H - (PHOTO.shore - PHOTO.ridge) * h - SHEET.height * zoom;
  const top = Math.min(free / 2 - PHOTO.ridge * h, H - room - PHOTO.shore * h);
  const place = {
    width: w,
    height: h,
    left: Math.min(0, Math.max(W - w, W / 2 - PHOTO.focus * w)),
    top: Math.min(0, Math.max(H - h, top)),
  };
  const sheet = { left: (W - wide * zoom) / 2, top: Math.min(H - room, place.top + PHOTO.shore * h) };
  return { W, H, zoom, wide, run, way, place, sheet };
}

function App() {
  setColorScheme("dark");
  /** The light, 0 to 1. */
  const value = signal(0.72);
  const held = createAnimatedValue(0);
  const pull = createAnimatedValue(0);
  // The control stays the same one when the window changes size, and keeps the keyboard.
  const now = computed(() => layout(windowSize().width, windowSize().height));
  const zoom = () => now().zoom;
  const way = () => now().way;
  const ends = { extrapolate: "clamp" } as const;
  const spot = createAnimatedValue(value() * way());
  const at = () => spot.interpolate({ inputRange: [0, way()], outputRange: [KNOB, now().run - KNOB], ...ends });
  const light = () => spot.interpolate({ inputRange: [0, way()], outputRange: [0, 1], ...ends });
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
      taken = (at - (x - from)) / way();
      value.set(within(at / way()));
      then?.(value());
    });
  };
  let flights = 0;
  let flying = false;
  const move = (next: number) => {
    asked++;
    value.set(within(next));
    if (reduceMotion()) return spot.set(value() * way());
    const mine = ++flights;
    flying = true;
    spot.spring(value() * way(), { stiffness: 420, damping: 40 }).then(() => {
      if (mine === flights) flying = false;
    });
  };
  effect(() => {
    const far = way();
    untracked(() => {
      asked++;
      flights++;
      flying = false;
      spot.set(value() * far);
    });
  });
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
    value.set(within(taken + (x - from) / way()));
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

  /** The keys are the slider's while it has the focus, and do not scroll the page around. */
  let unbind: (() => void) | undefined;
  const keys = (on: boolean) => {
    const by = (step: number) => () => move(value() + step);
    unbind?.();
    unbind = on
      ? keymap.bind(
          {
            right: by(0.05),
            up: by(0.05),
            left: by(-0.05),
            down: by(-0.05),
            pageup: by(0.2),
            pagedown: by(-0.2),
            home: () => move(0),
            end: () => move(1),
          },
          { repeat: true },
        )
      : undefined;
  };
  cleanup(() => keys(false));

  return (
    <View style={{ width: now().W, height: now().H, overflow: "hidden", backgroundColor: PHOTO.quiet }}>
      <ShaderEffect
        source={GLASS}
        paused
        role="image"
        accessibilityLabel={PHOTO.alt}
        uniforms={{
          sheet: [now().sheet.left / zoom(), now().sheet.top / zoom(), now().wide, SHEET.height],
          track: [now().sheet.left / zoom() + TRACK.left, now().sheet.left / zoom() + TRACK.left + now().run],
          middle: now().sheet.top / zoom() + TRACK.middle,
          at: at(),
          held,
          pull,
          light: light(),
          radius: SHEET.radius,
          zoom: zoom(),
        }}
        style={{ position: "absolute", left: 0, top: 0, width: now().W, height: now().H, overflow: "hidden" }}
      >
        <View style={{ width: now().W, height: now().H, overflow: "hidden", backgroundColor: PHOTO.quiet }}>
          <Image src={PHOTO.src} style={{ position: "absolute", ...now().place }} />
        </View>
      </ShaderEffect>

      <View style={{ position: "absolute", left: now().sheet.left, top: now().sheet.top, width: now().wide * zoom(), height: SHEET.height * zoom() }}>
        <View
          role="adjustable"
          accessibilityLabel="Brightness"
          accessibilityValue={{ min: 0, max: 100, now: read(), text: `${read()} percent` }}
          accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
          onAccessibilityAction={({ actionName }) => move(value() + (actionName === "increment" ? 0.1 : -0.1))}
          focusable
          onFocus={() => keys(true)}
          onBlur={() => keys(false)}
          pan={{ x: spot }}
          panActivation={{ activeOffsetX: 1, failOffsetY: 24 }}
          onTouchStart={grab}
          onTouchMove={drag}
          onTouchEnd={(e) => {
            release();
            // A tap beside the knob calls it there.
            const to = (e.locationX - (TRACK.left - 12 + KNOB) * zoom()) / way();
            if (!dragged && to > -0.1 && to < 1.1 && Math.abs(to - value()) * way() > 24 * zoom()) move(to);
          }}
          onTouchCancel={release}
          onPanEnd={() => {
            release();
            settle(move);
          }}
          style={{
            position: "absolute",
            left: 12 * zoom(),
            top: (TRACK.middle - 26) * zoom(),
            width: (now().wide - 24) * zoom(),
            height: 52 * zoom(),
            borderRadius: 18 * zoom(),
            cursor: "pointer",
          }}
          focusVisibleStyle={{ outlineStyle: "solid", outlineWidth: 2, outlineColor: "#ffffff", outlineOffset: -4 }}
        >
          <View style={{ position: "absolute", left: 12 * zoom(), top: 14 * zoom(), pointerEvents: "none" }}>
            <Sun zoom={zoom()} />
          </View>
          <Text
            accessibilityElementsHidden
            style={{
              position: "absolute",
              right: 12 * zoom(),
              top: 15 * zoom(),
              width: 34 * zoom(),
              textAlign: "right",
              fontSize: 17 * zoom(),
              lineHeight: 22 * zoom(),
              fontWeight: "600",
              color: "#ffffff",
              fontVariant: ["tabular-nums"],
              pointerEvents: "none",
            }}
          >
            {String(read())}
          </Text>
        </View>
      </View>
    </View>
  );
}

mount(App);
