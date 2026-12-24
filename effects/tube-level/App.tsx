// A month's money as a spirit level. What comes in and what is planned balance each other: with money left over the
// bubble stands to the left, with too much planned to the right, and in the middle everything has its place. The
// amounts are stepped below, and one press puts the difference where it belongs.
//
// The tube is real glass to the shader: a bent rod with a bore, green liquid in it and an air bubble in that. Every
// ray is followed through all of them. It is drawn only while the bubble moves.
//
// What to take: `createBudget` holds the amounts and what is left, and knows nothing of the tube. LEVEL draws a tube
// from two values, where the bubble stands and how fast it goes.
import { announce, createAnimatedValue, effect, mount, reduceMotion, Scroll, Shader, signal, Text, View, windowSize } from "nsh";
import { Button } from "nsh/base";

const ui = { ground: "#0a0d0c", text: "#f2f6f3", mid: "#9aa8a0", key: "#1b221f", lime: "#a6f04a", ink: "#10200a" };
const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#a6f04a]";

// ---------------------------------------------------------------- the tube

/** The picture's size; everything in the shader is measured in it. */
const PICTURE = { width: 390, height: 146 };

const LEVEL = /* wgsl */ `
struct Uniforms { place: f32, trail: f32 }
const WIDTH = 390.0;
// The middle line: a shallow arch of this radius and half angle.
const ROUND = 300.0;
const REACH = 0.483;
const OUTER = 42.0;
const BORE = 27.5;
// How strongly each bends light. Glass bends less here than in truth, or the bore would seem to fill the whole rod.
const AIR = 1.0; const GLASS = 1.27; const LIQUID = 1.31;

fn hash(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(12.9898, 78.233))) * 43758.5453); }

/** The nearest point of an arc that runs from angle a to angle b, at radius r. */
fn arc(p: vec3f, r: f32, a: f32, b: f32) -> vec3f {
  let t = clamp(atan2(p.x, p.y), a, b);
  return vec3f(sin(t) * r, cos(t) * r, 0.0);
}

struct Near { d: f32, n: vec3f }
fn tube(p: vec3f, r: f32) -> Near { let q = p - arc(p, ROUND, -REACH, REACH); let l = length(q); return Near(l - r, q / max(l, 0.001)); }
/** The bubble: long and round, resting under the top of the bore. In haste it draws out, and its rear gets thin. */
fn gas(p: vec3f) -> Near {
  let behind = uniforms.trail - uniforms.place; let haste = clamp(abs(behind) * 9.0, 0.0, 1.0);
  let x = (atan2(p.x, p.y) - uniforms.place) * ROUND;
  let rear = clamp(x * sign(behind) / 40.0, 0.0, 1.0) * haste;
  let half = vec3f(27.0 + 9.0 * haste, mix(16.5, 14.0, haste) * (1.0 - 0.22 * rear), mix(19.0, 16.5, haste) * (1.0 - 0.22 * rear));
  let core = 9.0;
  let up = normalize(vec3f(p.xy, 0.0));
  let q = vec3f(x - clamp(x, -core, core), length(p.xy) - (ROUND + BORE - half.y - 1.6), p.z);
  let s = q / half; let l = length(s);
  let g = s / half;
  return Near((l - 1.0) * l / max(length(g), 0.0001), normalize(vec3f(up.y, -up.x, 0.0) * g.x + up * g.y + vec3f(0.0, 0.0, g.z) + vec3f(0.0, 0.0, 1e-6)));
}

/** The studio in front: a long window at the upper left, else a dark room. */
fn room(d: vec3f) -> vec3f {
  let q = d.xy / max(d.z + 1.0, 0.05);
  var c = vec3f(0.010, 0.014, 0.012) + vec3f(0.10, 0.12, 0.11) * smoothstep(-0.2, 1.4, q.y - q.x * 0.4);
  // Bright at its left, and running out to the right.
  let pane = q - vec2f(-0.20, 0.98);
  c += vec3f(1.0, 1.0, 0.97) * 17.0 * smoothstep(0.17, 0.10, abs(pane.y)) * smoothstep(-0.36, 0.0, pane.x) * pow(smoothstep(0.72, 0.0, pane.x), 1.5);
  return c;
}

/** What lies behind the tube: the dark ground, and the window's light where a ray is bent towards it. */
fn behind(d: vec3f, green: f32) -> vec3f {
  let ground = vec3f(0.0030, 0.0040, 0.0036);
  // The upper half of the filling bends its rays down, the lower half up: light above, deep below, as in a full glass.
  let above = smoothstep(0.30, -0.34, d.y + d.x * 0.35);
  let a = d.xy - vec2f(-0.30, 0.34); let b = d.xy - vec2f(0.12, -0.26);
  let lamp = exp(-dot(a, a) / 0.022);
  let card = mix(0.17, 0.46, above * above) + 0.95 * exp(-dot(b, b) / 0.030);
  return ground + mix(vec3f(0.95, 1.0, 0.95), vec3f(0.62, 1.0, 0.45), green) * (lamp * mix(0.30, 0.75, green) + card * green);
}

/** One ray's light, and whether it meets the tube. */
fn look(s: vec2f) -> vec4f {
  // Up is up, and the arch's centre is far below.
  let at = vec2f(s.x - WIDTH * 0.5, ROUND + 46.0 - s.y);
  let near = arc(vec3f(at, 0.0), ROUND, -REACH, REACH);
  let flat = length(at - near.xy) - OUTER;
  if (flat > 0.0) { return vec4f(0.0); }

  // Where the ray meets the glass.
  let e = min((flat + OUTER) / OUTER, 0.985); // a ray that only grazes the rod is as good as past it
  var p = vec3f(near.xy + normalize(at - near.xy + vec2f(1e-4)) * e * OUTER, sqrt(1.0 - e * e) * OUTER);
  var d = vec3f(0.0, 0.0, -1.0);
  var n = tube(p, OUTER).n;
  var light = vec3f(0.0); var left = vec3f(1.0); var green = 0.0; var aired = 0.0;
  let first = 0.04 + 0.96 * pow(1.0 - max(-dot(d, n), 0.0), 5.0);
  light += first * room(reflect(d, n));
  // Its upper left edge catches the window along a thin line.
  let facing = max(dot(n.xy, normalize(vec2f(-0.45, 0.89))), 0.0);
  light += vec3f(0.85, 1.0, 0.92) * 0.55 * smoothstep(0.945, 0.985, e) * pow(facing, 5.0) * smoothstep(110.0, -120.0, at.x);
  left *= 1.0 - first;
  d = refract(d, n, AIR / GLASS);
  p += d * 0.5;

  // 1 glass, 2 liquid, 3 the bubble's air; 0 is outside again.
  var in_what = 1;
  for (var turn = 0; turn < 9; turn++) {
    var went = 0.0; var o: Near; var b: Near; var g: Near; var next = in_what;
    for (var i = 0; i < 56; i++) {
      o = tube(p, OUTER); b = Near(o.d + OUTER - BORE, o.n);
      if (in_what == 1) {
        if (o.d > -0.02) { next = 0; break; }
        if (b.d < 0.02) { next = 2; break; }
        let step = max(min(-o.d, b.d), 0.03); p += d * step; went += step;
      } else {
        g = gas(p);
        if (in_what == 2) {
          if (b.d > -0.02) { next = 1; break; }
          if (g.d < 0.02) { next = 3; break; }
          let step = max(min(-b.d, g.d), 0.03); p += d * step; went += step;
        } else {
          if (g.d > -0.02) { next = 2; break; }
          let step = max(-g.d, 0.03); p += d * step; went += step;
        }
      }
    }
    if (in_what == 2) {
      // The liquid drinks red and blue, and glows a little by itself where light crosses it.
      let drunk = exp(-vec3f(0.036, 0.0052, 0.080) * went);
      light += left * (1.0 - exp(-went * 0.020)) * vec3f(0.050, 0.420, 0.006) * (0.42 + 0.40 * clamp((at.y - near.y) / OUTER * 1.4 - at.x / WIDTH, -1.0, 1.0));
      left *= drunk; green = max(green, 1.0 - exp(-went * 0.10));
    } else if (in_what == 3) { aired = 1.0; green = max(green, 0.75);
    } else { left *= exp(-vec3f(0.0030, 0.0012, 0.0020) * went); }
    if (next == in_what) { break; }

    var wall = o.n; var a = GLASS; var c = AIR;
    if (in_what == 1 && next == 2) { wall = b.n; c = LIQUID; }
    if (in_what == 2 && next == 1) { wall = b.n; a = LIQUID; c = GLASS; }
    if (in_what == 2 && next == 3) { wall = g.n; a = LIQUID; c = AIR; }
    if (in_what == 3) { wall = g.n; a = AIR; c = LIQUID; }
    if (dot(wall, d) > 0.0) { wall = -wall; }
    let straight = -dot(wall, d);
    let on = refract(d, wall, a / c);
    if (dot(on, on) < 0.5) {
      d = reflect(d, wall); p += wall * 0.12;
    } else {
      let r0 = pow((a - c) / (a + c), 2.0); let mirror = r0 + (1.0 - r0) * pow(1.0 - straight, 5.0);
      let back = reflect(d, wall);
      if (abs(a - c) > 0.2) { light += left * mirror * green * select(behind(back, green), room(back), back.z > 0.0); }
      left *= 1.0 - mirror; d = on; p -= wall * 0.2; in_what = next;
      if (next == 0) { break; }
    }
  }
  // Through the bubble there is less liquid in the way: it is the brightest part of the filling.
  light += left * select(behind(d, green) * mix(vec3f(1.0), vec3f(1.5, 1.7, 1.4), aired), min(room(d), vec3f(0.04)), d.z > 0.2);

  let c = light / (1.0 + max(light - vec3f(0.75), vec3f(0.0)));
  return vec4f(clamp(c, vec3f(0.0), vec3f(1.0)), 1.0);
}

fn shade(uv: vec2f) -> vec4f {
  let k = WIDTH / nsh.size.x; let s = uv * nsh.size * k; let dot_size = k / nsh.scale;
  var sum = vec4f(0.0);
  for (var i = 0; i < 4; i++) {
    let at = vec2f(f32(i) - 1.5, f32((i * 2 + 1) % 5) - 1.5) * 0.25;
    sum += look(s + at * dot_size);
  }
  if (sum.a <= 0.0) { return vec4f(0.0); }
  let c = pow(sum.rgb / sum.a, vec3f(1.0 / 2.2));
  return vec4f(c + (hash(s) - 0.5) / 255.0, sum.a * 0.25);
}`;

// ---------------------------------------------------------------- the budget

const MONEY = 1600;
const STEP = 20;
const dollars = (n: number) => `$${Math.abs(n).toLocaleString("en-US")}`;

function createBudget() {
  const parts = [
    { name: "Food", amount: signal(480) },
    { name: "Going out", amount: signal(260) },
    { name: "Savings", amount: signal(700) },
  ];
  const left = () => MONEY - parts.reduce((sum, part) => sum + part.amount(), 0);
  const savings = parts[2].amount;
  const gap = () => Math.max(left(), -savings());
  return {
    parts,
    /** What has no place yet; below zero it is planned twice. */
    left,
    step: (part: (typeof parts)[number], by: number) => part.amount.set(Math.min(MONEY, Math.max(0, part.amount() + by))),
    /** What savings can take of the rest (above zero) or give of what is missing (below). */
    gap,
    even: () => savings.set(savings() + gap()),
  };
}
type Budget = ReturnType<typeof createBudget>;

function Tube(props: { budget: Budget; width: number }) {
  // The bubble goes to the side that is lighter, and less far for each dollar the further out it is.
  const place = () => -0.38 * Math.tanh(props.budget.left() / 240);
  const at = createAnimatedValue(place());
  // The same way, later: the distance between the two draws the bubble out.
  const trail = createAnimatedValue(place());
  effect(() => {
    const to = place();
    if (reduceMotion()) {
      at.set(to);
      trail.set(to);
      return;
    }
    // Thick enough to pass its place once and rest.
    at.spring(to, { stiffness: 42, damping: 7.6 });
    trail.spring(to, { stiffness: 30, damping: 9 });
  });
  return (
    <Shader
      source={LEVEL}
      paused
      uniforms={{ place: at, trail }}
      style={{ width: props.width, height: (props.width * PICTURE.height) / PICTURE.width, pointerEvents: "none" }}
    />
  );
}

function Step(props: { label: string; sign: "+" | "−"; onPress: () => void }) {
  return (
    <Button
      accessibilityLabel={props.label}
      onPress={props.onPress}
      class={`h-11 w-11 items-center justify-center rounded-full bg-[#1b221f] transition duration-150 hover:bg-[#252e2a] active:scale-[0.94] ${FOCUS}`}
    >
      <Text style={{ fontSize: 22, lineHeight: 26, color: ui.text }}>{props.sign}</Text>
    </Button>
  );
}

function App() {
  const budget = createBudget();
  const wide = () => windowSize().width >= 700;
  const width = () => Math.min(windowSize().width, wide() ? 620 : 460);
  const left = budget.left;
  const title = () => (left() === 0 ? "It fits" : left() > 0 ? `${dollars(left())} left` : `${dollars(left())} too much`);
  const act = () => {
    if (left() === 0) return "Every dollar has its place";
    if (budget.gap() === 0) return "Savings are empty";
    return budget.gap() > 0 ? `Put ${dollars(budget.gap())} into savings` : `Take ${dollars(budget.gap())} from savings`;
  };
  const step = (part: Budget["parts"][number], by: number) => {
    budget.step(part, by);
    announce(`${part.name} ${dollars(part.amount())}. ${title()}`);
  };
  return (
    <Scroll style={{ flex: 1, backgroundColor: ui.ground }} contentStyle={{ flexGrow: 1, alignItems: "center", justifyContent: "center", paddingVertical: 32 }}>
      <Text style={{ fontSize: 15, lineHeight: 20, color: ui.mid }}>January, after rent</Text>
      <Text style={{ fontSize: 17, lineHeight: 24, fontWeight: "600", color: ui.text, marginBottom: 20 }}>{`${dollars(MONEY)} to spend`}</Text>
      <Tube budget={budget} width={width()} />
      <Text role="header" style={{ fontSize: 40, lineHeight: 48, fontWeight: "700", letterSpacing: -0.8, color: ui.text, marginTop: -8 }}>
        {title()}
      </Text>
      <View style={{ width: Math.min(width() - 48, 420), marginTop: 28 }}>
        <Each of={budget.parts} key={(part) => part.name}>
          {(part) => (
            <View style={{ height: 64, flexDirection: "row", alignItems: "center" }}>
              <Text style={{ flex: 1, fontSize: 17, lineHeight: 24, color: ui.text }}>{part().name}</Text>
              <Step label={`Less for ${part().name}`} sign="−" onPress={() => step(part(), -STEP)} />
              <Text style={{ width: 84, textAlign: "center", fontSize: 19, lineHeight: 26, fontWeight: "600", fontVariant: ["tabular-nums"], color: ui.text }}>
                {dollars(part().amount())}
              </Text>
              <Step label={`More for ${part().name}`} sign="+" onPress={() => step(part(), STEP)} />
            </View>
          )}
        </Each>
        <Button
          // It is never `disabled`: focus would be lost by pressing it.
          onPress={() => {
            if (budget.gap() === 0) return;
            budget.even();
            announce(title());
          }}
          class={`mt-5 h-[52px] items-center justify-center rounded-full transition duration-150 active:scale-[0.98] ${FOCUS}`}
          style={{ backgroundColor: budget.gap() === 0 ? ui.key : ui.lime }}
        >
          <Text style={{ fontSize: 17, fontWeight: "600", color: budget.gap() === 0 ? ui.mid : ui.ink }}>{act()}</Text>
        </Button>
      </View>
    </Scroll>
  );
}

mount(() => <App />);
