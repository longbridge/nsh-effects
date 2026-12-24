// Choosing the nights of a stay. The stay is a ribbon laid over the days, from
// the middle of the day you arrive to the middle of the day you leave, so that
// one stay can end and the next begin on the same day. The stays of others lie
// there already. Beside it, a string of lights is lit bulb by bulb, night by night.
//
// What to take: `StayCalendar` with its shader `CALENDAR` and the helpers above
// it. It is given the stay, the nights others have and the prices, and says what
// is chosen; the page around it adds up the price. `House` is only the picture.

import {
  announce,
  type AnimatedValue,
  Canvas,
  type CanvasRenderingContext2D,
  cleanup,
  computed,
  createAnimatedValue,
  Image,
  mount,
  reduceMotion,
  ShaderEffect,
  Scroll,
  setColorScheme,
  signal,
  Text,
  View,
  windowSize,
} from "nsh";
import { Button } from "nsh/base";

const INK = "#24232b";
const MUTED = "#62606c";
const PAGE = "#eeeef2";
const CARD = "#ffffff";
const RIBBON = "#a84a12";
const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#a84a12]";

// The days, counted from Monday 30 August 2027.

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = [{ name: "September", from: 2 }, { name: "October", from: 32 }, { name: "November", from: 63 }];
const ROWS = 6;
const dateOf = (day: number) => new Date(Date.UTC(2027, 7, 30 + day));
const monthOf = (day: number) =>
  MONTHS[dateOf(day).getUTCMonth() - 8]?.name ?? (day < 2 ? "August" : "December");
const named = (day: number) => `${WEEKDAYS[day % 7]} ${dateOf(day).getUTCDate()} ${monthOf(day)}`;
/** "Fri 10 to Tue 14 September", or "Tue 28 Sep to Sat 2 Oct". */
const spelled = ({ from, to }: Stay) => {
  const day = (d: number) => `${WEEKDAYS[d % 7]} ${dateOf(d).getUTCDate()}`;
  if (monthOf(from) === monthOf(to)) return `${day(from)} to ${day(to)} ${monthOf(to)}`;
  return `${day(from)} ${monthOf(from).slice(0, 3)} to ${day(to)} ${monthOf(to).slice(0, 3)}`;
};
const nights = (stay: Stay) => Array.from({ length: stay.to - stay.from }, (_, i) => stay.from + i);

interface Stay {
  from: number;
  to: number;
}

/** What can be booked. */
interface Rules {
  /** The first day to arrive on, and the last to leave on. */
  today: number;
  last: number;
  /** The most nights in one stay. */
  most: number;
  /** The nights others have, each from the day they arrive to the day they leave. */
  taken: [from: number, to: number][];
}

const isFree = (night: number, { today, last, taken }: Rules) =>
  night >= today && night < last && !taken.some(([from, to]) => night >= from && night < to);

/** The free days around a free night: nothing can reach beyond them. */
function room(night: number, { today, last, taken }: Rules): Stay {
  return {
    from: Math.max(today, ...taken.filter(([, to]) => to <= night).map(([, to]) => to)),
    to: Math.min(last, ...taken.filter(([from]) => from > night).map(([from]) => from)),
  };
}

type Grip = "none" | "from" | "to" | "all";
const GRIPS: Grip[] = ["none", "from", "to", "all"];

/** How far what is held may go, as the day its leading end can stand on. */
function limits(grip: Grip, stay: Stay, rules: Rules): [least: number, most: number] {
  const around = room(stay.from, rules);
  if (grip === "from") return [Math.max(around.from, stay.to - rules.most), stay.to - 1];
  if (grip === "to") return [stay.from + 1, Math.min(around.to, stay.from + rules.most)];
  return [around.from, around.to - (stay.to - stay.from)];
}

/** Why it goes no further. */
function reason(grip: Grip, stay: Stay, beyond: boolean, rules: Rules): string {
  const { today, last, most } = rules;
  const around = room(stay.from, rules);
  if (beyond && grip !== "from")
    return grip === "to" && stay.from + most < around.to
      ? `At most ${most} nights`
      : around.to === last
        ? "Closed from December"
        : `Taken from ${named(around.to)}`;
  if (!beyond && grip !== "to")
    return grip === "from" && stay.to - most > around.from
      ? `At most ${most} nights`
      : around.from === today
        ? "Today is the first day"
        : `Taken until ${named(around.from)}`;
  return "One night at least";
}

// The calendar as it is drawn: the ribbons, and the figures in whichever color
// stands out from what is under them.

/** The room left and right of the days, a day's height, and where its number stands. */
const EDGE = 10;
const TALL = 54;
const MIDDLE = 21;

const CALENDAR = /* wgsl */ `
struct Uniforms {
  ribbon: vec4f, other: vec4f,
  // The stays of others, from and to: they leave the numbers of the two days they share clear.
  taken: array<vec4f, 8>,
  // A day's width, and the day the page begins with.
  cell: f32, first: f32,
  // Where the ribbon rests, and what is held of it: 1 its start, 2 its end, 3 all.
  start: f32, end: f32, grip: f32,
  // Where the finger went down, how far it went, and the week it is in.
  down: vec2f, x: f32, week: f32,
  // From the finger to what it holds, in days, and how far that may go.
  offset: f32, least: f32, most: f32,
}
const EDGE: f32 = 10.0;
const TALL: f32 = 54.0;
const MIDDLE: f32 = 21.0;

fn cover(d: f32) -> f32 { return clamp(0.5 - d * nsh.scale, 0.0, 1.0); }

fn over(under: vec4f, color: vec3f, alpha: f32) -> vec4f {
  let a = alpha + under.a * (1.0 - alpha);
  if (a <= 0.0) { return vec4f(0.0); }
  return vec4f((color * alpha + under.rgb * under.a * (1.0 - alpha)) / a, a);
}

// The part of a stay that lies in the week of p. It runs on round the edge of the card.
fn strip(p: vec2f, stay: vec2f, half: f32) -> f32 {
  let week = floor(p.y / TALL);
  let head = stay.x - uniforms.first - week * 7.0;
  let tail = stay.y - uniforms.first - week * 7.0;
  if (tail <= 0.0 || head >= 7.0) { return 100.0; }
  let a = select(EDGE + head * uniforms.cell, -40.0, head < 0.0);
  let b = select(EDGE + tail * uniforms.cell, nsh.size.x + 40.0, tail > 7.0);
  let q = vec2f(p.x - clamp(p.x, min(a + half, b), max(b - half, a)), p.y - week * TALL - MIDDLE);
  return length(q) - half;
}

fn knob(p: vec2f, day: f32) -> f32 {
  let at = day - uniforms.first;
  let week = floor(at / 7.0);
  return length(p - vec2f(EDGE + (at - week * 7.0) * uniforms.cell, week * TALL + MIDDLE));
}

fn held() -> f32 {
  let x = clamp((uniforms.down.x + uniforms.x - EDGE) / uniforms.cell, 0.0, 6.99);
  let at = uniforms.first + uniforms.week * 7.0 + x + uniforms.offset;
  // It gives a little at the limit, and holds.
  if (at > uniforms.most) { return uniforms.most + 0.16 * (1.0 - exp(uniforms.most - at)); }
  if (at < uniforms.least) { return uniforms.least - 0.16 * (1.0 - exp(at - uniforms.least)); }
  return at;
}

fn shade(uv: vec2f) -> vec4f {
  let p = uv * nsh.size;
  var stay = vec2f(uniforms.start, uniforms.end);
  if (uniforms.grip > 0.5) {
    let at = held();
    if (uniforms.grip < 1.5) { stay.x = at; }
    else if (uniforms.grip < 2.5) { stay.y = at; }
    else { stay = vec2f(at, at + stay.y - stay.x); }
  }
  var color = vec4f(0.0);
  for (var i = 0; i < 8; i++) {
    let other = uniforms.taken[i].xy;
    if (other.y > other.x) { color = over(color, uniforms.other.rgb, cover(strip(p, other + vec2f(0.77, 0.23), 13.0))); }
  }

  let body = strip(p, stay, 15.0);
  let ends = min(knob(p, stay.x), knob(p, stay.y));
  // What it lies on is a little darker under it.
  let shadow = min(
    strip(p - vec2f(0.0, 2.5), stay, 14.0),
    min(knob(p - vec2f(0.0, 2.5), stay.x), knob(p - vec2f(0.0, 2.5), stay.y)) - 17.0,
  );
  color = over(color, vec3f(0.26, 0.13, 0.06), 0.26 * smoothstep(5.0, -4.0, shadow));
  // Woven: a soft light along its middle, a stitched seam near each side, and dark where it turns round the card.
  let y = (p.y - floor(p.y / TALL) * TALL - MIDDLE) / 15.0;
  let turn = smoothstep(9.0, 0.0, min(p.x, nsh.size.x - p.x));
  var cloth = uniforms.ribbon.rgb * (1.04 - 0.16 * y * y - 0.34 * turn);
  let seam = cover(abs(abs(y) * 15.0 - 11.8) - 0.45) * smoothstep(0.42, 0.58, abs(fract(p.x / 6.0) - 0.5) * 2.0);
  cloth = mix(cloth, vec3f(1.0, 0.84, 0.74), 0.42 * seam);
  color = over(color, cloth, cover(body));
  // The two ends to hold.
  color = over(color, uniforms.ribbon.rgb * 0.93, cover(ends - 18.0));
  color = over(color, vec3f(1.0, 0.93, 0.87), 0.9 * cover(abs(ends - 15.6) - 0.6));

  let ink = sample_content(uv);
  let red = max(cover(body), cover(ends - 18.0));
  return over(color, mix(ink.rgb / max(ink.a, 0.001), vec3f(1.0), red), ink.a);
}`;

/** The house, photographed with all its bulbs lit; here the photograph is let through only round those of the chosen nights. */
const LIGHTS = /* wgsl */ `
struct Uniforms { lit: f32 }

// Where the bulbs are on the photograph, and the night each belongs to.
const BULBS: array<vec3f, 34> = array<vec3f, 34>(vec3f(0.0865, 0.3836, 0.0), vec3f(0.1492, 0.3327, 0.0), vec3f(0.1712, 0.3346, 0.0), vec3f(0.2067, 0.3574, 1.0), vec3f(0.2394, 0.3864, 1.0), vec3f(0.2611, 0.3627, 2.0), vec3f(0.3026, 0.3922, 2.0), vec3f(0.3408, 0.4289, 2.0), vec3f(0.3654, 0.3887, 3.0), vec3f(0.4015, 0.4192, 3.0), vec3f(0.4279, 0.4551, 4.0), vec3f(0.4530, 0.4060, 4.0), vec3f(0.4830, 0.4358, 4.0), vec3f(0.5049, 0.4712, 5.0), vec3f(0.5265, 0.4179, 5.0), vec3f(0.5556, 0.4466, 6.0), vec3f(0.5801, 0.4807, 6.0), vec3f(0.5997, 0.4258, 7.0), vec3f(0.6254, 0.4526, 7.0), vec3f(0.6434, 0.4842, 7.0), vec3f(0.6531, 0.4309, 8.0), vec3f(0.6781, 0.4549, 8.0), vec3f(0.7015, 0.4813, 9.0), vec3f(0.7064, 0.4343, 9.0), vec3f(0.7326, 0.4536, 9.0), vec3f(0.7497, 0.4746, 10.0), vec3f(0.7572, 0.4346, 10.0), vec3f(0.7780, 0.4492, 11.0), vec3f(0.7954, 0.4630, 11.0), vec3f(0.7985, 0.4324, 11.0), vec3f(0.8197, 0.4403, 12.0), vec3f(0.8366, 0.4457, 12.0), vec3f(0.8408, 0.4268, 13.0), vec3f(0.8502, 0.4266, 13.0));

fn shade(uv: vec2f) -> vec4f {
  let photo = sample_content(uv);
  let at = uv * vec2f(0.75, 1.0);
  // The light at a point comes from every bulb, less from further away, and a
  // bulb itself is only ever as bright as its own light.
  var on = 0.0;
  var all = 0.0;
  for (var i = 0; i < 34; i++) {
    let d = distance(at, BULBS[i].xy * vec2f(0.75, 1.0));
    let light = 1.0 / (d * d + 0.0011) + 60000.0 * exp(-d * d * 9000.0);
    all += light;
    on += light * smoothstep(0.0, 1.0, uniforms.lit - BULBS[i].z);
  }
  return vec4f(photo.rgb / max(photo.a, 0.001), photo.a * on / all);
}`;

/** The photographs are 3 to 4. What a lower window cuts off goes more from the foot than from the top. */
const RATIO = 0.75;
const TOP = 0.36;

/** The house in the evening, with a stretch of the string of lights lit for every night. */
function House(props: { lit: AnimatedValue; nights: number }) {
  const size = signal({ width: 0, height: 0 });
  const place = () => {
    const { width, height } = size();
    const wide = Math.max(width, height * RATIO);
    return { position: "absolute", left: (width - wide) / 2, top: (height - wide / RATIO) * TOP, width: wide, height: wide / RATIO } as const;
  };
  return (
    <View
      onLayout={(e) => size.set({ ...e.bounds.size })}
      accessible
      role="image"
      accessibilityLabel={`A white house under maples at dusk, its string of lights lit for ${props.nights} of 14 nights`}
      style={{ flex: 1, overflow: "hidden", backgroundColor: "#2c2224" }}
    >
      <Image src="/effects/photos/terrace-lights-off.webp" style={place()} />
      <ShaderEffect source={LIGHTS} uniforms={{ lit: props.lit }} style={place()}>
        <Image src="/effects/photos/terrace-lights.webp" style={{ width: place().width, height: place().height }} />
      </ShaderEffect>
    </View>
  );
}

const glide = (value: AnimatedValue, to: number, duration: number) =>
  reduceMotion() ? value.set(to) : value.timing(to, { duration, easing: "easeOut" });

/** One month, with the stay as a ribbon that is pulled by its ends, moved, or laid anew from a free day. */
export function StayCalendar(props: {
  stay: Stay;
  /** Which of `MONTHS` is shown. */
  month: number;
  rules: Rules;
  priceOf: (night: number) => number;
  width: number;
  onChange: (stay: Stay) => void;
  /** An end was moved into another month. */
  onMonth: (month: number) => void;
  /** Why the ribbon goes no further, or "" once it does. */
  onStopped: (why: string) => void;
}) {
  const grip = signal<Grip>("none");
  /** Why the ribbon goes no further, while it is pulled against it. */
  const stopped = signal("");
  // What the drawing follows. The finger moves `x` itself, with no code between.
  const start = createAnimatedValue(props.stay.from + 0.5);
  const end = createAnimatedValue(props.stay.to + 0.5);
  const holds = createAnimatedValue(0);
  const x = createAnimatedValue(0);
  const downX = createAnimatedValue(0);
  const week = createAnimatedValue(0);
  const offset = createAnimatedValue(0);
  const least = createAnimatedValue(0);
  const most = createAnimatedValue(0);
  const cell = () => (props.width - 2 * EDGE) / 7;
  const first = computed(() => MONTHS[props.month].from - (MONTHS[props.month].from % 7));
  const stop = (why: string) => {
    stopped.set(why);
    props.onStopped(why);
  };
  const choose = (next: Stay) => {
    if (next.from !== props.stay.from || next.to !== props.stay.to) props.onChange(next);
  };
  const rest = () => {
    glide(start, props.stay.from + 0.5, 200);
    glide(end, props.stay.to + 0.5, 200);
  };

  // The finger, in days.
  const touch = { x: 0, y: 0, week: 0, offset: 0, dragging: false };
  const weekAt = (y: number) => Math.min(ROWS - 1, Math.max(0, Math.floor(y / TALL)));
  const dayAt = (px: number, w: number) => first() + w * 7 + Math.min(6.99, Math.max(0, (px - EDGE) / cell()));

  const take = (next: Grip, at: number) => {
    const now = props.stay;
    const [low, high] = limits(next, now, props.rules);
    touch.offset = (next === "to" ? now.to : now.from) + 0.5 - at;
    offset.set(touch.offset);
    least.set(low + 0.5);
    most.set(high + 0.5);
    grip.set(next);
    holds.set(GRIPS.indexOf(next));
  };
  const down = (px: number, py: number) => {
    Object.assign(touch, { x: px, y: py, week: weekAt(py), dragging: false });
    x.set(0);
    downX.set(px);
    week.set(touch.week);
    const at = dayAt(px, touch.week);
    const near = (day: number) => Math.abs(at - day - 0.5) * cell() < 25;
    const { from, to } = props.stay;
    stop("");
    if (near(to)) take("to", at);
    else if (near(from)) take("from", at);
    else if (at > from && at < to + 1) take("all", at);
  };
  /** Lays a new ribbon from a free day on. */
  const lay = (day: number, length: number) => {
    const around = room(day, props.rules);
    choose({ from: day, to: Math.min(day + length, around.to, day + props.rules.most) });
  };
  const follow = (px: number, py: number) => {
    if (!touch.dragging) return;
    if (weekAt(py) !== touch.week) {
      touch.week = weekAt(py);
      // From one week to the next it is laid along the rest of the row.
      glide(week, touch.week, 110);
    }
    if (grip() === "none") return;
    const at = dayAt(px, touch.week) + touch.offset;
    const now = props.stay;
    const [low, high] = limits(grip(), now, props.rules);
    const day = Math.min(high, Math.max(low, Math.floor(at)));
    const beyond =
      at > high + 0.95 ? reason(grip(), now, true, props.rules) : at < low + 0.05 ? reason(grip(), now, false, props.rules) : "";
    if (beyond && beyond !== stopped()) announce(beyond);
    stop(beyond);
    if (grip() === "from") choose({ from: day, to: now.to });
    else if (grip() === "to") choose({ from: now.from, to: day });
    else choose({ from: day, to: day + now.to - now.from });
  };
  const begin = () => {
    touch.dragging = true;
    if (grip() !== "none") return;
    const at = dayAt(touch.x, touch.week);
    const day = Math.floor(at);
    if (!isFree(day, props.rules)) return void stop(day < props.rules.today ? "Today is the first day" : `${named(day)} is taken`);
    lay(day, 1);
    start.set(day + 0.5);
    end.set(day + 1.5);
    take("to", at);
    // The end is where the finger is.
    touch.offset = 0;
    offset.set(0);
  };
  const letGo = (moved: number) => {
    const held = grip();
    touch.dragging = false;
    grip.set("none");
    stop("");
    if (held === "none") return;
    // From where the hand left it to the middle of the day.
    const now = props.stay;
    const [low, high] = limits(held, now, props.rules);
    const at = Math.min(high + 0.6, Math.max(low + 0.4, dayAt(touch.x + moved, touch.week) + touch.offset));
    if (held !== "to") start.set(at);
    if (held !== "from") end.set(held === "all" ? at + now.to - now.from : at);
    holds.set(0);
    rest();
    announce(`${named(now.from)} to ${named(now.to)}, ${now.to - now.from} nights`);
  };
  const lift = () => {
    if (touch.dragging) return;
    const held = grip();
    grip.set("none");
    holds.set(0);
    const day = Math.floor(dayAt(touch.x, touch.week));
    if (held !== "none") return;
    if (!isFree(day, props.rules)) {
      stop(
        day < props.rules.today
          ? "Today is the first day"
          : props.rules.taken.some(([from]) => from === day)
            ? `The night of ${named(day)} is taken`
            : `${named(day)} is taken`,
      );
      announce(stopped());
      return;
    }
    // A press moves the stay there, as long as it was if there is room.
    const length = props.stay.to - props.stay.from;
    lay(day, length);
    rest();
  };
  /** The keyboard moves an end by whole days, and is there at once. */
  const nudge = (which: "from" | "to", by: number) => {
    const now = props.stay;
    const [low, high] = limits(which, now, props.rules);
    const wanted = now[which] + by;
    const day = Math.min(high, Math.max(low, wanted));
    stop(wanted === day ? "" : reason(which, now, wanted > day, props.rules));
    choose({ ...now, [which]: day });
    start.set(props.stay.from + 0.5);
    end.set(props.stay.to + 0.5);
    announce(stopped() || named(day));
    if (day < first() || day >= first() + ROWS * 7)
      props.onMonth(
        Math.max(
          0,
          MONTHS.findIndex((m, i) => day >= m.from && day < (MONTHS[i + 1]?.from ?? props.rules.last + 1)),
        ),
      );
  };

  /** The day the note above the finger speaks of. */
  const spoken = () => (grip() === "to" ? props.stay.to : props.stay.from);
  const note = () => {
    const at = spoken() - first();
    const width = 172;
    const left = EDGE + ((at % 7) + 0.5) * cell() - width / 2;
    return { width, x: Math.min(props.width - width - 4, Math.max(4, left)), y: Math.floor(at / 7) * TALL - 44 };
  };
  const handle = (which: "from" | "to") => {
    const at = () => props.stay[which] - first();
    const shown = () => at() >= 0 && at() < ROWS * 7;
    return (
      <View
        role="adjustable"
        focusable
        accessibilityLabel={which === "from" ? "Arrive" : "Leave"}
        accessibilityValue={{ min: props.rules.today, max: props.rules.last, now: props.stay[which], text: named(props.stay[which]) }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={(e) => nudge(which, e.actionName === "increment" ? 1 : -1)}
        onKeyDown={(e) => {
          const by: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 7, ArrowUp: -7 };
          if (by[e.key]) nudge(which, by[e.key]);
        }}
        captureKeys={["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp"]}
        class="focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#24232b]"
        style={{
          position: "absolute",
          left: EDGE + (((at() % 7) + 7) % 7 + 0.5) * cell() - 18,
          top: Math.floor(at() / 7) * TALL + MIDDLE - 18,
          width: 36,
          height: 36,
          borderRadius: 18,
          opacity: shown() ? 1 : 0,
          pointerEvents: "none",
        }}
      />
    );
  };

  const days = computed(() => Array.from({ length: ROWS * 7 }, (_, i) => first() + i));

  return (
    <View
      style={{
        width: props.width,
        borderRadius: 14,
        backgroundColor: CARD,
        boxShadow: "0 1px 2px rgba(36,35,43,0.10), 0 8px 24px rgba(36,35,43,0.08)",
      }}
    >
      <View style={{ height: 34, flexDirection: "row", alignItems: "flex-end", paddingHorizontal: EDGE, paddingBottom: 6 }}>
        <Each of={WEEKDAYS}>
          {(name: () => string) => (
            <Text style={{ width: cell(), textAlign: "center", fontSize: 12, lineHeight: 16, color: MUTED }}>{name()}</Text>
          )}
        </Each>
      </View>
      <View
        pan={{ x }}
        onTouchStart={(e) => down(e.locationX, e.locationY)}
        onTouchMove={(e) => follow(e.locationX, e.locationY)}
        onTouchEnd={lift}
        onTouchCancel={() => !touch.dragging && lift()}
        onPanStart={begin}
        onPanEnd={(e) => letGo(e.value?.x ?? 0)}
        style={{ width: props.width, height: ROWS * TALL, cursor: grip() === "none" ? "pointer" : "grabbing", userSelect: "none" }}
      >
        <ShaderEffect
          source={CALENDAR}
          uniforms={{
            ribbon: RIBBON,
            other: "#e3e3ea",
            taken: props.rules.taken.map(([from, to]) => [from, to, 0, 0]).concat([[0, 0, 0, 0]]) as [number, number, number, number][],
            cell: cell(),
            first: first(),
            start,
            end,
            grip: holds,
            down: [downX, 0],
            x,
            week,
            offset,
            least,
            most,
          }}
          style={{ position: "absolute", left: 0, top: 0, width: props.width, height: ROWS * TALL }}
        >
          <Each of={days()}>
            {(day: () => number) => {
              const free = () => isFree(day(), props.rules);
              const mine = () => day() >= props.stay.from && day() < props.stay.to;
              const inMonth = () => day() >= MONTHS[props.month].from && day() < (MONTHS[props.month + 1]?.from ?? props.rules.last);
              const begins = () => props.rules.taken.some(([from]) => from === day());
              const i = () => day() - first();
              return (
                <View
                  style={{
                    position: "absolute",
                    left: EDGE + (i() % 7) * cell(),
                    top: Math.floor(i() / 7) * TALL,
                    width: cell(),
                    height: TALL,
                    alignItems: "center",
                    paddingTop: MIDDLE - 11,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 16,
                      lineHeight: 22,
                      fontWeight: inMonth() && (free() || begins()) && day() >= props.rules.today ? "600" : "400",
                      color: free() && inMonth() ? INK : MUTED,
                    }}
                  >
                    {String(dateOf(day()).getUTCDate())}
                  </Text>
                  <Text
                    style={{
                      marginTop: 7,
                      fontSize: 11,
                      lineHeight: 13,
                      fontWeight: mine() ? "700" : "400",
                      color: mine() ? RIBBON : MUTED,
                    }}
                  >
                    {free() ? `€${props.priceOf(day())}` : ""}
                  </Text>
                </View>
              );
            }}
          </Each>
        </ShaderEffect>
      </View>
      <View style={{ position: "absolute", left: 0, top: 34, pointerEvents: "none" }}>
        {handle("from")}
        {handle("to")}
        <View
          accessibilityElementsHidden
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            width: note().width,
            height: 34,
            borderRadius: 10,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: INK,
            translate: [note().x, note().y],
            opacity: grip() !== "none" ? 1 : 0,
            transitionProperty: "opacity, transform",
            transitionDuration: reduceMotion() ? 0 : 110,
          }}
        >
          <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: "600", color: "#ffffff" }}>
            {stopped() || (grip() === "all" ? `${named(props.stay.from)}` : `${grip() === "to" ? "Leave" : "Arrive"} ${named(spoken())}`)}
          </Text>
        </View>
      </View>
    </View>
  );
}

// The page: a house, its prices and the nights already taken.

const CLEANING = 40;
const priceOf = (night: number) => (night % 7 === 4 || night % 7 === 5 ? 128 : 96) + (night >= 32 ? 22 : 0);
const RULES: Rules = { today: 3, last: 93, most: 14, taken: [[5, 9], [18, 22], [26, 30], [35, 42], [49, 52], [58, 65], [73, 80]] };

/** A line through points, in a box of 20. */
const line = (cx: CanvasRenderingContext2D, points: number[]) => {
  cx.beginPath();
  cx.moveTo(points[0], points[1]);
  for (let i = 2; i < points.length; i += 2) cx.lineTo(points[i], points[i + 1]);
  cx.stroke();
};
const GLYPHS = {
  back: (cx: CanvasRenderingContext2D) => line(cx, [12.5, 5, 7.5, 10, 12.5, 15]),
  chevron: (cx: CanvasRenderingContext2D) => line(cx, [7.5, 5, 12.5, 10, 7.5, 15]),
};
function Icon(props: { name: keyof typeof GLYPHS; size: number; tint: string }) {
  return (
    <Canvas
      class="rtl:-scale-x-100"
      style={{ pointerEvents: "none", width: props.size, height: props.size }}
      draw={(cx, { width }) => {
        cx.scale(width / 20, width / 20);
        cx.strokeStyle = props.tint;
        cx.lineWidth = 1.9;
        cx.lineCap = "round";
        cx.lineJoin = "round";
        GLYPHS[props.name](cx);
      }}
    />
  );
}

function App() {
  setColorScheme("light");
  const wide = () => windowSize().width >= 820;
  const card = () => (wide() ? 420 : Math.min(windowSize().width - 24, 420));

  const stay = signal<Stay>({ from: 11, to: 15 });
  const month = signal(0);
  const stopped = signal("");
  const step = signal<"choosing" | "sending" | "held">("choosing");
  let timer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(timer));

  const lit = createAnimatedValue(stay().to - stay().from);

  const choose = (next: Stay) => {
    stay.set(next);
    step.set("choosing");
    glide(lit, next.to - next.from, 220);
  };
  const chosen = computed(() => nights(stay()));
  const total = () => chosen().reduce((sum, night) => sum + priceOf(night), CLEANING);
  const sums = () => {
    const by = new Map<number, number>();
    for (const night of chosen()) by.set(priceOf(night), (by.get(priceOf(night)) ?? 0) + 1);
    return [...by].map(([price, count]) => `${count} × €${price}`).join(", ") + `, cleaning €${CLEANING}`;
  };
  const count = () => `${chosen().length} ${chosen().length === 1 ? "night" : "nights"}`;
  const reserve = () => {
    if (step() === "sending") return;
    if (step() === "held") return step.set("choosing");
    step.set("sending");
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (step() !== "sending") return;
      step.set("held");
      announce("Held for you until 18:00");
    }, 700);
  };

  const turn = (by: number, icon: "back" | "chevron", label: string) => {
    const off = () => !MONTHS[month() + by];
    return (
      <Button
        disabled={off()}
        onPress={() => month.set(month() + by)}
        accessibilityLabel={label}
        class={`size-10 items-center justify-center rounded-full ${off() ? "" : "hover:bg-[#e1e1e8] active:bg-[#d5d5de]"} ${FOCUS}`}
        style={{ cursor: off() ? "default" : "pointer" }}
      >
        <Icon name={icon} size={18} tint={off() ? "#aeadb8" : INK} />
      </Button>
    );
  };

  return (
    // It scrolls where the window is lower than the calendar with the button.
    <Scroll
      style={{ flex: 1, backgroundColor: PAGE }}
      contentStyle={{ flexGrow: 1, minHeight: wide() ? 640 : 0, flexDirection: wide() ? "row" : "column" }}
    >
      <View style={wide() ? { flex: 1 } : { flex: 1, minHeight: 104, maxHeight: 300 }}>
        <House lit={lit} nights={chosen().length} />
      </View>
      <View
        style={{
          width: wide() ? 484 : "100%",
          alignItems: "center",
          justifyContent: wide() ? "center" : "flex-start",
          paddingTop: wide() ? 0 : 12,
          paddingBottom: wide() ? 0 : 14,
        }}
      >
        <View style={{ width: card() }}>
          <View style={{ flexDirection: "row", alignItems: "center", paddingLeft: 6 }}>
            <View style={{ flex: 1 }}>
              <Text role="header" style={{ fontSize: 20, lineHeight: 26, fontWeight: "700", letterSpacing: -0.3, color: INK }}>
                White house, garden side
              </Text>
              <Text style={{ fontSize: 14, lineHeight: 20, color: MUTED }}>{`${MONTHS[month()].name} 2027`}</Text>
            </View>
            {turn(-1, "back", "The month before")}
            {turn(1, "chevron", "The next month")}
          </View>
          <View style={{ height: 10 }} />
          <StayCalendar
            stay={stay()}
            month={month()}
            rules={RULES}
            priceOf={priceOf}
            width={card()}
            onChange={choose}
            onMonth={(to) => month.set(to)}
            onStopped={(why) => stopped.set(why)}
          />
          <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 6, marginTop: wide() ? 22 : 14 }}>
            <View style={{ flex: 1 }}>
              <Text
                style={{ fontSize: 17, lineHeight: 24, fontWeight: "600", color: INK }}
              >{spelled(stay())}</Text>
              <Text style={{ fontSize: 13, lineHeight: 19, fontVariant: ["tabular-nums"], color: stopped() ? "#a3341c" : MUTED }}>
                {stopped() || sums()}
              </Text>
            </View>
            <Text
              style={{ fontSize: 26, lineHeight: 34, fontWeight: "700", letterSpacing: -0.4, fontVariant: ["tabular-nums"], color: INK }}
            >{`€${total().toLocaleString("en-US")}`}</Text>
          </View>
          <Button
            // Never disabled, which would take the focus from it: it only ignores a second press.
            accessibilityState={{ busy: step() === "sending" }}
            onPress={reserve}
            class={`items-center justify-center rounded-[14px] ${step() === "held" ? "bg-[#dfdfe7] hover:bg-[#d5d5de]" : "bg-[#a84a12] hover:bg-[#983f0c] active:bg-[#873708]"} active:scale-[0.985] transition duration-100 ${FOCUS}`}
            style={{ height: 50, marginTop: 12, cursor: "pointer" }}
          >
            <Text style={{ fontSize: 16, lineHeight: 22, fontWeight: "600", color: step() === "held" ? INK : "#ffffff" }}>
              {step() === "held" ? "Held for you until 18:00. Change" : step() === "sending" ? "One moment…" : `Reserve ${count()}`}
            </Text>
          </Button>
        </View>
      </View>
    </Scroll>
  );
}

mount(App);
