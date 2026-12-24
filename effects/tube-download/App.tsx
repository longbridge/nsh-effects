// Downloads as honey in a glass tube, bent once around the picture of what is coming. The honey creeps on as the bytes
// arrive, its front drawn out while the network is fast. Paused, it sinks back a little and rests in a round dome.
// When all of it is there, green runs in behind it and hardens with the glass to one clear piece.
//
// The ring is the button: pause, go on, fetch. A finished one answers with a glint of its glass; an app opens the file
// there. Remove stands beside its line and turns to Undo. Files that wait begin by themselves when nothing else runs.
//
// What to take: RING draws a tube from five native numbers: `fill`, `pull` (how far the front is drawn out), `green`
// (how far the green has come), `calm` (how hard it is) and `glint` (how far a light has run over it). It has no clock, so a tube that rests draws nothing.
// `createDownloads` is the queue; an app puts its own transfers where `arrive` makes up the bytes.
import { announce, cleanup, createAnimatedValue, Image, mount, reduceMotion, Scroll, Shader, signal, Text, View, windowSize } from "nsh";
import { Button, Tab, Tabs } from "nsh/base";

const ui = { page: "#0c0e0e", text: "#f3f5f4", mid: "#a9b1ae" };
const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f3f5f4]";

// ---------------------------------------------------------------- the files

/** `size` and `have` in megabytes; `tint` is the color the glass takes from the picture. */
const FILES = [
  { name: "The Last Keeper", size: 1400, have: 870, state: "running", tint: "#4d86b4", src: "/effects/photos/lighthouse-small.webp" },
  { name: "Canyon Trails", size: 380, have: 84, state: "paused", tint: "#c4501c", src: "/effects/photos/trip-canyon-small.webp" },
  { name: "Harbour Evenings", size: 210, have: 210, state: "done", tint: "#7c98a8", src: "/effects/photos/village-harbour-small.webp" },
  { name: "Small Birds", size: 240, have: 0, state: "waiting", tint: "#7d7a3c", src: "/effects/photos/feathers-small.webp" },
] as const;
type State = "none" | "waiting" | "running" | "paused" | "done";

/** Megabytes a second. */
const NETWORKS = [
  { id: "wifi", name: "Wi-Fi", speed: 30 },
  { id: "mobile", name: "Mobile", speed: 7 },
  { id: "off", name: "No signal", speed: 0 },
] as const;

const TICK = 500;
/** How far paused honey sinks back, as a part of the ring. */
const SINK = 0.014;

const amount = (mb: number) => (mb >= 1000 ? `${(mb / 1000).toFixed(1)} GB` : `${Math.round(mb)} MB`);
const left = (seconds: number) => (seconds < 60 ? `${Math.max(1, Math.round(seconds))} s left` : `${Math.round(seconds / 60)} min left`);

function createDownloads() {
  const network = signal<(typeof NETWORKS)[number]>(NETWORKS[0]);
  const files = FILES.map((f) => {
    const done = f.state === "done";
    return {
      ...f,
      state: signal<State>(f.state),
      have: signal<number>(f.have),
      fill: createAnimatedValue(f.have / f.size - (f.state === "paused" ? SINK : 0)),
      pull: createAnimatedValue(0),
      green: createAnimatedValue(done ? 1 : 0),
      calm: createAnimatedValue(done ? 1 : 0),
      glint: createAnimatedValue(0),
    };
  });
  type File = (typeof files)[number];
  const running = () => files.filter((f) => f.state() === "running");
  let tick: ReturnType<typeof setTimeout> | undefined;
  let last = Date.now();
  cleanup(() => clearTimeout(tick));

  /** Megabytes a second for each of those that run; a real network is never even. */
  const share = (at: number) => (network().speed * (1 + 0.35 * Math.sin(at / 1700) + 0.2 * Math.sin(at / 610))) / Math.max(1, running().length);

  /** The honey comes to rest: it lets go of its reach and sinks back a little. */
  const rest = (f: File) => {
    const at = f.have() / f.size;
    if (reduceMotion()) {
      f.pull.set(0);
      f.fill.set(at);
      return;
    }
    f.pull.spring(0, { stiffness: 38, damping: 11 });
    f.fill.spring(Math.max(0, at - Math.min(SINK, at / 4)), { stiffness: 26, damping: 9 });
  };
  const finish = (f: File) => {
    f.have.set(f.size);
    f.state.set("done");
    announce(`${f.name} is ready`);
    if (reduceMotion()) {
      for (const v of [f.fill, f.green, f.calm]) v.set(1);
      f.pull.set(0);
      return;
    }
    f.fill.timing(1, { duration: 320, easing: "easeOut" });
    f.pull.timing(0, { duration: 500, easing: "easeOut" });
    f.green.timing(1, { duration: 1500, delay: 260, easing: "easeInOut" });
    f.calm.timing(1, { duration: 1100, delay: 1350, easing: "easeInOut" });
  };
  /** Books the bytes that came since the last time. */
  const arrive = () => {
    const now = Date.now();
    const came = (share(now) * (now - last)) / 1000;
    last = now;
    for (const f of running()) {
      if (f.have() + came >= f.size) finish(f);
      else f.have.set(f.have() + came);
    }
  };
  const go = () => {
    clearTimeout(tick);
    if (!running().length) files.find((f) => f.state() === "waiting")?.state.set("running");
    if (!network().speed || !running().length) return;
    const speed = share(Date.now());
    for (const f of running()) {
      const next = Math.min(1, (f.have() + (speed * TICK) / 1000) / f.size);
      if (reduceMotion()) f.fill.set(f.have() / f.size);
      else {
        f.fill.timing(next, { duration: TICK, easing: "linear" });
        f.pull.spring(Math.min(1, Math.sqrt(speed / 32)), { stiffness: 30, damping: 11 });
      }
    }
    tick = setTimeout(() => {
      arrive();
      go();
    }, TICK);
  };
  /** Books what came until now, lets `change` happen and goes on. */
  const between = (change: () => void) => {
    arrive();
    change();
    go();
  };
  go();

  return {
    files, network,
    ready: () => files.filter((f) => f.state() === "done").length,
    toGo: () => files.reduce((sum, f) => sum + (f.state() === "none" ? 0 : f.size - f.have()), 0),
    seconds: (f: File) => ((f.size - f.have()) / network().speed) * running().length,
    choose(id: string) {
      between(() => network.set(NETWORKS.find((n) => n.id === id)!));
      if (!network().speed) running().forEach(rest);
    },
    press(f: File) {
      if (f.state() === "done") {
        // An app opens the file here.
        if (reduceMotion()) return;
        f.glint.set(0);
        f.glint.timing(1, { duration: 620, easing: "easeInOut" });
        return;
      }
      between(() => {
        if (f.state() === "running") {
          f.state.set("paused");
          rest(f);
          return;
        }
        f.state.set("running");
        // Fetched again while the green still runs out: what is left of it turns to honey.
        for (const v of [f.green, f.calm]) {
          if (reduceMotion()) v.set(0);
          else v.timing(0, { duration: 300, easing: "easeOut" });
        }
        if (!network().speed) rest(f);
      });
    },
    /** The green softens and runs out the way the honey came in. */
    remove: (f: File) =>
      between(() => {
        f.state.set("none");
        f.have.set(0);
        announce(`${f.name} removed`);
        if (reduceMotion()) {
          for (const v of [f.fill, f.green, f.calm]) v.set(0);
          return;
        }
        f.calm.timing(0, { duration: 260, easing: "easeOut" });
        f.fill.timing(0, { duration: 1000, easing: "easeInOut" });
      }),
    /** An app deletes the bytes only when Undo is gone. Here they run back in, still green. */
    undo: (f: File) =>
      between(() => {
        f.state.set("done");
        f.have.set(f.size);
        announce(`${f.name} is ready`);
        f.green.set(1);
        if (reduceMotion()) {
          for (const v of [f.fill, f.calm]) v.set(1);
          return;
        }
        f.fill.timing(1, { duration: 700, easing: "easeInOut" });
        f.calm.timing(1, { duration: 500, delay: 600, easing: "easeInOut" });
      }),
  };
}
type Downloads = ReturnType<typeof createDownloads>;
type File = Downloads["files"][number];

// ---------------------------------------------------------------- the tube

const RING = /* wgsl */ `
struct Uniforms { fill: f32, pull: f32, green: f32, calm: f32, glint: f32, tint: vec4f }
// All lengths are for a picture 112 wide; the view may be any size.
const SIDE = 42.0;    // from the middle to the middle of the tube
const ROUND = 25.0;   // its bend
const OUT = 9.0;      // the glass
const BORE = 6.7;     // the room inside
const LIGHT = vec2f(-0.62, -0.78);
fn hash(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453); }
/** Uneven along the ring, in 16 swells that meet again at the top. */
fn swell(at: f32) -> f32 {
  let p = at / (4.0 * QUARTER) * 16.0; let f = fract(p); let i = floor(p) % 16.0;
  return mix(hash(vec2f(i, 1.0)), hash(vec2f((i + 1.0) % 16.0, 1.0)), f * f * (3.0 - 2.0 * f));
}
/** The distance to the ring's middle line, negative inside it. */
fn off(p: vec2f) -> f32 {
  let q = abs(p) - (SIDE - ROUND);
  return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - ROUND;
}
const QUARTER = 2.0 * (SIDE - ROUND) + ROUND * 1.5707963;
/** How far along the ring, from the top, clockwise. */
fn along(p: vec2f) -> f32 {
  let s = SIDE - ROUND; let bend = ROUND * 1.5707963;
  var e = vec2f(-p.y, -p.x); var k = 3.0;
  if (p.x >= 0.0 && p.y < 0.0) { e = vec2f(p.x, -p.y); k = 0.0; }
  else if (p.x >= 0.0) { e = vec2f(p.y, p.x); k = 1.0; }
  else if (p.y >= 0.0) { e = vec2f(-p.x, p.y); k = 2.0; }
  var a = s + ROUND * atan2(e.x - s, e.y - s);
  if (e.x < s) { a = e.x; } else if (e.y < s) { a = s + bend + (s - e.y); }
  return k * QUARTER + a;
}
fn softbox(r: vec3f, at: vec3f, half: f32, soft: f32) -> f32 {
  let f = normalize(at); let k = dot(r, f); if (k < 0.05) { return 0.0; }
  let x = normalize(cross(vec3f(0.0, 1.0, 0.0), f)); let y = cross(f, x); let q = abs(vec2f(dot(r, x), dot(r, y)) / k);
  return smoothstep(half + soft, half - soft, q.x) * smoothstep(half + soft, half - soft, q.y);
}
fn shade(uv: vec2f) -> vec4f {
  let p = (uv - 0.5) * 112.0; let px = 0.6 * 112.0 / (nsh.size.x * nsh.scale);
  let far_off = off(p); let shadow = off(p - vec2f(2.5, 4.5));
  if (min(abs(far_off) - OUT, abs(shadow) - OUT) > 5.5) { return vec4f(0.0); }
  let all = 4.0 * QUARTER; let run = uniforms.fill * all; let some = step(0.003, uniforms.fill);
  // The green follows from where the honey came in, and closes the ring as it goes.
  let green_run = uniforms.green * (all + 24.0) - 12.0;
  let shut = smoothstep(0.0, 0.12, uniforms.green) * step(0.995, uniforms.fill);

  // Around it: its shadow, and in that the light the liquid let through.
  let s_at = along(p - vec2f(2.5, 4.5));
  let dark = 0.55 * smoothstep(OUT + 5.0, OUT - 6.0, abs(shadow));
  let s_hue = mix(vec3f(1.0, 0.60, 0.06), vec3f(0.36, 0.85, 0.20), smoothstep(12.0, -12.0, s_at - green_run));
  let through = 0.22 * smoothstep(BORE, 0.0, abs(shadow)) * smoothstep(4.0, -4.0, s_at - run) * some;
  if (abs(far_off) > OUT + px) { return vec4f(s_hue * through, dark); }

  let e = vec2f(0.05, 0.0);
  let n = normalize(vec2f(off(p + e) - off(p - e), off(p + e.yx) - off(p - e.yx)) + 1e-6);
  let at = along(p); let t = far_off / OUT; let across = far_off / BORE;
  let body = smoothstep(px, -px, abs(far_off) - OUT);
  let side = dot(n * sign(t), LIGHT);              // 1 where this flank faces the light
  let place = dot(p / (SIDE + OUT), LIGHT);        // 1 at the corner nearest to it, -1 at the far one
  let z = sqrt(max(1.0 - t * t, 0.0));

  // The glass. It turns what is behind it around, as every rod does: the ground's faint light, which comes from the
  // upper left, stands on the flank away from it, and is pressed together at the rim. By the picture it takes its color.
  let wall = smoothstep(BORE - 0.5, BORE + 0.4, abs(far_off));
  let bent = dot(p + n * OUT * -2.6 * t * (0.4 + abs(t)), LIGHT) / 60.0;
  var k = mix(vec3f(0.050, 0.060, 0.058), vec3f(0.235, 0.270, 0.262), smoothstep(-0.55, 0.95, bent));
  k *= 1.0 - 0.45 * exp(-pow((abs(t) - 0.52) / 0.20, 2.0)) * smoothstep(-0.2, 0.9, side);
  k += uniforms.tint.rgb * 0.30 * smoothstep(-0.25, -0.95, t) * z * 1.6;
  k += vec3f(0.24, 0.285, 0.27) * pow(abs(t), 5.0) * (0.6 + 0.5 * side);
  k += vec3f(0.17, 0.20, 0.19) * exp(-pow((abs(far_off) - BORE) / 0.45, 2.0)) * (0.65 - 0.4 * side);

  // The liquid. Both its ends are round; the front is drawn out while it creeps on, and domes as it rests.
  let reach = max(min(BORE * (1.0 + 1.7 * uniforms.pull), run * 0.5), 0.01); let heel = max(min(BORE, run * 0.5), 0.01);
  let front = (at - (run - reach)) / reach; let back = (heel - at) / heel;
  let cap = max(max(front, back), 0.0) * (1.0 - shut);
  // The first of it is a drop, and so is the last that runs out.
  let edge = length(vec2f(cap, across / sqrt(clamp(run / (2.0 * BORE), 0.02, 1.0))));
  let wet = smoothstep(px / BORE * 1.6, -px / BORE * 1.6, edge - 1.0) * some;
  let q = clamp(edge, 0.0, 1.0); let deep = sqrt(max(1.0 - q * q, 0.0));
  let ahead = vec2f(-n.y, n.x) * select(-1.0, 1.0, front > back);
  let M = normalize(vec3f(n * across + ahead * cap, deep + 0.02));
  let away = dot(M.xy, -LIGHT);
  // How much of it the light crosses: most in the middle. Honey is uneven, and thickest where it was drawn last.
  let slow = swell(at) - 0.5;
  let firm = uniforms.calm;
  let ragged = 7.0 * across * across + 6.0 * slow;
  // Where the ring closes it also seeps a little the other way.
  let turn = max(smoothstep(9.0, -9.0, at - green_run + ragged), smoothstep(9.0, -9.0, all - at - min(green_run, 16.0) + ragged) * shut);
  let thick = (0.10 + 1.15 * pow(deep, 1.5)) * (1.0 + 0.55 * slow * (1.0 - firm)) * mix(1.0, 0.62, firm * turn) * (1.0 - 0.45 * smoothstep(0.0, 0.9, away));
  let drink = mix(vec3f(0.05, 0.60, 3.1), mix(vec3f(2.3, 0.28, 3.1), vec3f(1.7, 0.10, 2.3), firm), turn);
  // The light enters above and gathers at the flank below.
  let lamp = 0.80 + 0.42 * smoothstep(-0.1, 0.85, away) - 0.20 * smoothstep(0.2, 0.95, -away) + 0.10 * place;
  var liquid = exp(-drink * thick) * lamp;
  liquid = mix(liquid, liquid * 0.45, 0.75 * smoothstep(0.90, 1.0, q) * (1.0 - 0.5 * firm));
  let S = reflect(vec3f(0.0, 0.0, -1.0), M);
  liquid += vec3f(1.0, 0.95, 0.80) * 0.70 * softbox(S, vec3f(-0.62, -0.78, 0.75), 0.24, 0.14) * smoothstep(0.05, 0.5, cap);
  // Hard, the green reaches the glass and the wall is gone: one clear piece.
  k = mix(k, liquid, wet * (1.0 - 0.62 * wall * (1.0 - 0.55 * firm * turn)));
  let glow = smoothstep(run + 3.0, run - 6.0, at) * smoothstep(-2.0, 7.0, at);
  let hue = mix(vec3f(1.0, 0.62, 0.08), vec3f(0.36, 0.86, 0.20), turn);
  k += hue * 0.32 * wall * mix(glow, 1.0, shut) * some * (0.6 - 0.5 * side);

  // The room on the glass: a window on the flank toward it, brightest at the corner nearest to it and fading along
  // both arms, and a thin answer on the flank away from it.
  k = mix(k, vec3f(0.62, 0.70, 0.68), (0.03 + 0.5 * pow(1.0 - z, 4.0)));
  let near = smoothstep(0.10, 1.0, place); let inner = smoothstep(0.05, -0.75, place);
  let shine = select(0.62 * inner * inner, near * near, t > 0.0);
  let band = smoothstep(0.50, 0.58, abs(t)) * smoothstep(0.82, 0.74, abs(t));
  let glare = exp(-pow((abs(t) - 0.60) / 0.26, 2.0));
  k = mix(k, vec3f(1.0), smoothstep(0.45, 0.95, side) * shine * (0.94 * band + 0.16 * glare));
  k += vec3f(0.92, 1.0, 0.97) * 0.36 * exp(-pow((abs(t) - 0.86) / 0.05, 2.0)) * smoothstep(0.35, 1.0, -side) * (0.35 + 0.65 * smoothstep(0.2, 1.0, abs(place)));
  // A press on a finished one: a light runs over the glass, away from the lamp.
  let light_at = (dot(p, LIGHT) - mix(72.0, -72.0, uniforms.glint)) / 9.0;
  k = mix(k, vec3f(1.0), 0.72 * exp(-light_at * light_at) * (0.35 + 0.65 * z) * step(0.001, uniforms.glint) * step(uniforms.glint, 0.999));
  let a = mix(dark, 1.0, body);
  let c = mix(s_hue * through, clamp(k, vec3f(0.0), vec3f(1.0)) + (hash(p) - 0.5) / 255.0, body);
  return vec4f(clamp(c, vec3f(0.0), vec3f(1.0)), a);
}
`;

const sign = (path: string) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="#fff" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`)}`;
const GO = sign('<path d="M8.5 6v12l9.5-6z"/>');
const FETCH = sign('<path fill="none" d="M12 5v13M6.5 12.5 12 18l5.5-5.5"/>');

function Ring(props: { of: Downloads; file: File; size: number }) {
  const f = props.file;
  const act = () =>
    ({
      none: `Download ${f.name}`,
      waiting: `Download now ${f.name}`,
      running: `Pause ${f.name}`,
      paused: `Go on with ${f.name}`,
      done: `${f.name}, ready`,
    })[f.state()];
  const still = () => f.state() === "paused" || f.state() === "waiting" || f.state() === "none";
  const picture = () => Math.round(props.size * 0.54);
  return (
    <Button
      accessibilityLabel={act()}
      onPress={() => props.of.press(f)}
      style={{ width: props.size, height: props.size, borderRadius: props.size * 0.3 }}
      class={`items-center justify-center transition duration-150 active:scale-[0.97] ${FOCUS}`}
    >
      <View style={{ width: picture(), height: picture(), borderRadius: picture() * 0.24, overflow: "hidden", backgroundColor: f.tint }}>
        <Image src={f.src} style={{ width: picture(), height: picture(), objectFit: "cover" }} />
        <View
          style={{ position: "absolute", left: 0, top: 0, width: picture(), height: picture(), opacity: still() ? 1 : 0, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(8, 10, 10, 0.5)" }}
          class="transition-opacity duration-200"
        >
          <Image src={f.state() === "paused" ? GO : FETCH} style={{ width: picture() * 0.46, height: picture() * 0.46 }} />
        </View>
      </View>
      <Shader
        source={RING}
        paused
        uniforms={{ fill: f.fill, pull: f.pull, green: f.green, calm: f.calm, glint: f.glint, tint: f.tint }}
        style={{ position: "absolute", left: 0, top: 0, width: props.size, height: props.size }}
      />
    </Button>
  );
}

function Row(props: { of: Downloads; file: File; size: number; width: number; high: number }) {
  const f = props.file;
  const lost = () => f.state() === "running" && !props.of.network().speed;
  const words = () =>
    ({
      none: `${amount(f.size)}, removed`,
      waiting: `Next, ${amount(f.size)}`,
      running: `${amount(f.have())} of ${amount(f.size)}`,
      paused: `Paused at ${amount(f.have())}`,
      done: `${amount(f.size)}, ready`,
    })[f.state()];
  return (
    <View style={{ width: props.width, height: props.high, flexDirection: "row", alignItems: "center", gap: 14 }}>
      <Ring of={props.of} file={f} size={props.size} />
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 18, lineHeight: 25, fontWeight: "600", color: ui.text }}>{f.name}</Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <Text style={{ fontSize: 15, lineHeight: 22, fontVariant: ["tabular-nums"], color: ui.mid }}>{words()}</Text>
          <If when={f.state() === "done" || f.state() === "none"}>
            <Button
              accessibilityLabel={`${f.state() === "done" ? "Remove" : "Undo removing"} ${f.name}`}
              onPress={() => (f.state() === "done" ? props.of.remove(f) : props.of.undo(f))}
              style={{ height: 44, marginVertical: -11 }}
              class={`justify-center rounded-xl px-2 opacity-90 transition-opacity duration-150 hover:opacity-100 active:opacity-60 ${FOCUS}`}
            >
              <Text style={{ fontSize: 15, lineHeight: 22, fontWeight: "600", color: ui.text }}>{f.state() === "done" ? "Remove" : "Undo"}</Text>
            </Button>
          </If>
        </View>
        <If when={f.state() === "running"}>
          <Text style={{ fontSize: 15, lineHeight: 22, fontVariant: ["tabular-nums"], color: ui.mid }}>
            {lost() ? "Waiting for a signal" : left(props.of.seconds(f))}
          </Text>
        </If>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- the screen

function App() {
  const all = createDownloads();
  const two = () => windowSize().width >= 720;
  const width = () => Math.min(windowSize().width - 40, two() ? 860 : 390);
  const high = () => Math.max(118, Math.min(two() ? 230 : 152, (windowSize().height - 214) / (two() ? 2 : 4)));
  const size = () => Math.round(Math.min(high() - 6, two() ? width() / 2 - 196 : 140, width() - 184));
  return (
    <Scroll style={{ flex: 1, backgroundColor: ui.page }} contentStyle={{ flexGrow: 1, alignItems: "center", justifyContent: "center", paddingVertical: 24 }}>
      <View style={{ width: width(), gap: 14 }}>
        <View style={{ paddingLeft: 6 }}>
          <Text role="header" style={{ fontSize: 30, lineHeight: 38, fontWeight: "700", color: ui.text }}>For the flight</Text>
          <Text style={{ fontSize: 15, lineHeight: 22, fontVariant: ["tabular-nums"], color: ui.mid }}>
            {all.toGo() ? `${all.ready()} of ${all.files.length} ready, ${amount(all.toGo())} to go` : `${all.ready()} of ${all.files.length} ready`}
          </Text>
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
          <Each of={all.files}>{(f) => <Row of={all} file={f()} size={size()} width={two() ? width() / 2 : width()} high={high()} />}</Each>
        </View>
        <Tabs accessibilityLabel="Network" class="h-11 flex-row self-center rounded-full bg-white/8 p-1" indicatorClass="inset-y-1 rounded-full bg-white/16">
          <Each of={NETWORKS}>
            {(n) => (
              <Tab selected={all.network().id === n().id} onPress={() => all.choose(n().id)} class={`h-9 justify-center rounded-full px-4 ${FOCUS}`}>
                <Text style={{ fontSize: 15, fontWeight: "600", color: all.network().id === n().id ? ui.text : ui.mid }}>{n().name}</Text>
              </Tab>
            )}
          </Each>
        </Tabs>
      </View>
    </Scroll>
  );
}

mount(App);
