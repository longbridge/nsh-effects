// A photo library as one map: photos lie in their month, months in their year,
// and nothing ever changes places. Zooming only brings the eye closer, so the
// picture under the fingers stays under them, from four years on one screen
// down to a single photo. Pinch, wheel, buttons, keys, or a tap to dive in.
//
// What to take: `createCamera` keeps a point of the map under a point of the
// screen, through gestures and springs. `MAP` says where everything lies, for
// `Photos` and `Labels` alike. `Photos` draws from one sheet of small pictures
// and loads a large one only for the photo that is opened.
import {
  announce,
  Animated,
  type AnimatedNode,
  Canvas,
  type CanvasRenderingContext2D,
  cleanup,
  createAnimatedValue,
  effect,
  mount,
  reduceMotion,
  Scroll,
  setColorScheme,
  signal,
  Text,
  View,
  type ViewRef,
  windowSize,
} from "nsh";
import { Button, Toggle } from "nsh/base";

// ---- The library -----------------------------------------------------------

const YEARS = [2023, 2024, 2025, 2026];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** All pictures small on one sheet, in the order of `OCCASIONS`. */
const SHEET = { src: "/effects/photos/photo-years-sheet.webp", columns: 8, cell: 200 };

/** A picture by itself: the square part of a photograph, in its pixels, and what it shows. */
interface Shot { src: string; part: [x: number, y: number, size: number]; shows: string }

/** Pictures taken together. Without months it can be at any time of the year. */
interface Occasion { place: string; months: number[]; shots: Shot[] }

const OCCASIONS: Occasion[] = [
  {
    place: "The island",
    months: [10, 11, 0, 1, 2],
    shots: [
      { src: "/effects/photos/village-shore.webp", part: [0, 280, 1067], shows: "Red cabins under a steep rock" },
      { src: "/effects/photos/village-cape.webp", part: [400, 0, 960], shows: "The village on its cape in the snow" },
      { src: "/effects/photos/village-snowfield.webp", part: [450, 150, 760], shows: "A red hut between snow and water" },
      { src: "/effects/photos/village-yellow.webp", part: [140, 480, 980], shows: "A yellow house at the water" },
      { src: "/effects/photos/village-evening.webp", part: [0, 380, 1067], shows: "Red cabins across the dark bay" },
      { src: "/effects/photos/village-red.webp", part: [130, 200, 860], shows: "Red cabins on stilts" },
      { src: "/effects/photos/village-dawn.webp", part: [420, 60, 900], shows: "The village before sunrise" },
      { src: "/effects/photos/village-harbour.webp", part: [0, 450, 1068], shows: "The harbour, quite still" },
      { src: "/effects/photos/village-yellow.webp", part: [470, 740, 420], shows: "The yellow house from closer" },
      { src: "/effects/photos/village-cape.webp", part: [560, 400, 440], shows: "Snow on the red roofs" },
    ],
  },
  {
    place: "The windy coast",
    months: [2, 3, 4, 5, 6, 7, 8],
    shots: [
      { src: "/effects/photos/coast-cliffs.webp", part: [200, 0, 1067], shows: "Cliffs in the mist, white flowers in front" },
      { src: "/effects/photos/coast-pebbles.webp", part: [500, 0, 1067], shows: "A dark pebble beach" },
      { src: "/effects/photos/coast-cove.webp", part: [533, 0, 1067], shows: "A turquoise cove under green slopes" },
      { src: "/effects/photos/coast-headland.webp", part: [350, 0, 1067], shows: "A mossy headland in the surf" },
      { src: "/effects/photos/coast-black-sand.webp", part: [400, 0, 919], shows: "A long beach of black sand" },
      { src: "/effects/photos/lighthouse.webp", part: [560, 0, 1021], shows: "A red and white lighthouse" },
      { src: "/effects/photos/lighthouse.webp", part: [860, 180, 440], shows: "The lighthouse from closer" },
      { src: "/effects/photos/coast-cove.webp", part: [100, 420, 600], shows: "The water in the cove" },
    ],
  },
  {
    place: "On the road",
    months: [4, 5, 6, 7, 8, 9],
    shots: [
      { src: "/effects/photos/trip-dunes.webp", part: [0, 400, 1067], shows: "Dunes in the evening sun" },
      { src: "/effects/photos/trip-canyon.webp", part: [0, 533, 1067], shows: "Someone in a red canyon" },
      { src: "/effects/photos/trip-larches.webp", part: [300, 0, 1067], shows: "Clouds in a forest slope" },
      { src: "/effects/photos/trip-lake.webp", part: [0, 480, 1079], shows: "A foggy lake with a single mast" },
      { src: "/effects/photos/trip-cabin.webp", part: [0, 200, 1037], shows: "A lit cabin between tall firs" },
      { src: "/effects/photos/trip-dunes.webp", part: [250, 430, 560], shows: "The edge of a dune" },
      { src: "/effects/photos/trip-canyon.webp", part: [320, 900, 480], shows: "The one in the canyon from closer" },
      { src: "/effects/photos/trip-larches.webp", part: [900, 440, 560], shows: "Yellow larches among the firs" },
    ],
  },
  {
    place: "Evenings out",
    months: [8, 9, 10, 11, 0],
    shots: [
      { src: "/effects/photos/trip-town-lamps.webp", part: [0, 500, 1067], shows: "Lights across an old street" },
      { src: "/effects/photos/terrace-lights.webp", part: [0, 360, 1200], shows: "A string of lights at a white house" },
      { src: "/effects/photos/trip-cabin.webp", part: [230, 440, 540], shows: "The cabin's big window" },
      { src: "/effects/photos/terrace-lights.webp", part: [330, 860, 560], shows: "The table under the lights" },
      { src: "/effects/photos/trip-town-lamps.webp", part: [420, 520, 560], shows: "One string of them against the sky" },
    ],
  },
  {
    place: "At the market",
    months: [],
    shots: [
      { src: "/effects/photos/market-kiwi.webp", part: [400, 367, 700], shows: "Mangoes in the morning sun" },
      { src: "/effects/photos/market-dates.webp", part: [520, 0, 733], shows: "Raisins and dates, by the kilo" },
      { src: "/effects/photos/market-row.webp", part: [380, 0, 560], shows: "Stalls full of vegetables" },
      { src: "/effects/photos/market-apples.webp", part: [200, 180, 900], shows: "Apples, limes and pomegranates in rows" },
      { src: "/effects/photos/market-papaya.webp", part: [960, 640, 427], shows: "Papayas, cut in half" },
      { src: "/effects/photos/market-mango.webp", part: [350, 0, 900], shows: "Yellow and green plums" },
      { src: "/effects/photos/market-dates.webp", part: [60, 600, 460], shows: "Dried apricots" },
      { src: "/effects/photos/market-mango.webp", part: [520, 330, 440], shows: "The ripest plum" },
      { src: "/effects/photos/market-kiwi.webp", part: [60, 560, 460], shows: "Pomegranates in the shade" },
      { src: "/effects/photos/market-apples.webp", part: [540, 420, 440], shows: "A row of limes" },
    ],
  },
  {
    place: "Long breakfast",
    months: [],
    shots: [
      { src: "/effects/photos/table-checked.webp", part: [250, 0, 1067], shows: "Breakfast on a checked cloth" },
      { src: "/effects/photos/table-checked.webp", part: [1140, 430, 460], shows: "A basket of bread" },
      { src: "/effects/photos/table-checked.webp", part: [560, 230, 460], shows: "Cheese in the middle of it all" },
      { src: "/effects/photos/table-checked.webp", part: [20, 0, 480], shows: "Olives and red pepper paste" },
      { src: "/effects/photos/table-checked.webp", part: [140, 600, 460], shows: "The first plate is empty" },
    ],
  },
  {
    place: "At the aviary",
    months: [],
    shots: [
      { src: "/effects/photos/bird-yellow.webp", part: [500, 0, 1067], shows: "A yellow parrot" },
      { src: "/effects/photos/feathers.webp", part: [200, 0, 777], shows: "Shining green and copper feathers" },
      { src: "/effects/photos/bird-yellow.webp", part: [690, 40, 560], shows: "The parrot looks into the camera" },
      { src: "/effects/photos/bird-yellow.webp", part: [1010, 400, 560], shows: "Its green wing" },
      { src: "/effects/photos/feathers.webp", part: [480, 60, 440], shows: "The feathers from closer" },
    ],
  },
  {
    place: "In the studio",
    months: [],
    shots: [
      { src: "/effects/photos/cover-flower.webp", part: [0, 220, 1067], shows: "A blue flower on black" },
      { src: "/effects/photos/cover-stripes.webp", part: [0, 350, 900], shows: "Colored stripes" },
      { src: "/effects/photos/cover-bulb.webp", part: [430, 0, 611], shows: "A light bulb, all in yellow" },
      { src: "/effects/photos/cover-glasses.webp", part: [0, 40, 1553], shows: "Sunglasses in red light" },
      { src: "/effects/photos/cover-shapes.webp", part: [280, 0, 1034], shows: "A pile of colored shapes" },
    ],
  },
  {
    place: "Looking for a sofa",
    months: [],
    shots: [
      { src: "/effects/photos/room-rose.webp", part: [700, 200, 867], shows: "A pink sofa with a small table" },
      { src: "/effects/photos/room-leather.webp", part: [633, 100, 967], shows: "A brown sofa in a white room" },
      { src: "/effects/photos/room-rose.webp", part: [60, 570, 480], shows: "The pink armchair" },
      { src: "/effects/photos/room-leather.webp", part: [900, 440, 620], shows: "Its cushions" },
    ],
  },
];

/** Where each occasion begins on the sheet. */
const FIRST = OCCASIONS.map((_, i) => OCCASIONS.slice(0, i).reduce((sum, o) => sum + o.shots.length, 0));

interface Month {
  /** Counted from the first month of the library. */
  id: number;
  count: number;
  /** Two outings a month: the first `split` photos, and the rest. */
  split: number;
  /** The photos, each as the occasion and which of its shots. */
  photos: [occasion: number, shot: number][];
  days: [number, number];
}

/** An invented library; the same one every time. */
const LIBRARY: Month[] = (() => {
  let seed = 20;
  const next = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  // There are fewer pictures than places for them: each comes again, but only
  // after `REST` months, so that no two of the same are ever near each other.
  const REST = 6;
  const shown = OCCASIONS.map((o) => o.shots.map(() => -99));
  return YEARS.flatMap((_, y) =>
    MONTHS.map((_, m) => {
      const id = y * 12 + m;
      const taken: number[] = [];
      // Of the occasions that fit the season, the one with the most pictures not seen for long.
      const outing = (most: number): [number, number][] => {
        const rested = OCCASIONS.map((o, i) =>
          taken.includes(i) || (o.months.length && !o.months.includes(m)) ? [] : o.shots.flatMap((_, k) => (id - shown[i]![k]! > REST ? [k] : [])),
        );
        const best = rested.reduce((a, b, i) => (b.length > rested[a]!.length ? i : a), 0);
        taken.push(best);
        return rested[best]!.slice(0, most).map((k) => {
          shown[best]![k] = id;
          return [best, k];
        });
      };
      const none = id === 13 || id === 47;
      const [first, second] = none ? [[], []] : [outing(4 + Math.floor(next() * 4)), outing(3 + Math.floor(next() * 3))];
      const photos = [...first, ...second];
      return {
        id, photos,
        count: photos.length,
        split: first.length,
        days: [2 + Math.floor(next() * 10), 16 + Math.floor(next() * 9)],
      };
    }),
  );
})();

/** A photo: its month, and which of it. */
interface Photo { month: number; index: number }

const yearOf = (month: number) => Math.floor(month / 12);
const outingOf = (p: Photo) => (p.index < LIBRARY[p.month]!.split ? 0 : 1);
const dayOf = (p: Photo) => {
  const m = LIBRARY[p.month]!;
  const which = outingOf(p);
  return m.days[which] + Math.floor((which ? p.index - m.split : p.index) / 3);
};
const weekday = (p: Photo) => DAYS[new Date(YEARS[yearOf(p.month)]!, p.month % 12, dayOf(p)).getDay()]!;
const placeName = (p: Photo) => OCCASIONS[LIBRARY[p.month]!.photos[p.index]![0]]!.place;
/** Which picture it is, on the sheet and by itself. */
const pictureOf = (p: Photo) => {
  const [occasion, shot] = LIBRARY[p.month]!.photos[p.index]!;
  return { picture: FIRST[occasion]! + shot, shot: OCCASIONS[occasion]!.shots[shot]! };
};
const pictures = (n: number) => `${n} ${n === 1 ? "picture" : "pictures"}`;
const countOf = (year: number) => LIBRARY.slice(year * 12, year * 12 + 12).reduce((sum, m) => sum + m.count, 0);
const ALL = LIBRARY.reduce((sum, m) => sum + m.count, 0);

// ---- The map ---------------------------------------------------------------

/** One photo is 1 wide. A month is 3 photos wide and at most 4 high. */
const MAP = (() => {
  const [row, between, title, head, monthGap, yearGap] = [1.17, 0.6, 0.86, 1.8, 0.5, 1.4];
  const month = { width: 3, height: title + 4 * row };
  const year = { width: 4 * 3 + 3 * between, height: head + 3 * month.height + 2 * monthGap };
  return { row, between, title, head, monthGap, yearGap, month, year };
})();

interface Rect { x: number; y: number; width: number; height: number }

const yearAt = (year: number, across: number): Rect => ({
  x: (year % across) * (MAP.year.width + MAP.yearGap),
  y: Math.floor(year / across) * (MAP.year.height + MAP.yearGap),
  ...MAP.year,
});
const monthAt = (id: number, across: number): Rect => {
  const y = yearAt(yearOf(id), across);
  const m = id % 12;
  return {
    x: y.x + (m % 4) * (MAP.month.width + MAP.between),
    y: y.y + MAP.head + Math.floor(m / 4) * (MAP.month.height + MAP.monthGap),
    ...MAP.month,
  };
};
const placeOf = (p: Photo, across: number): Rect => {
  const m = monthAt(p.month, across);
  return { x: m.x + (p.index % 3), y: m.y + MAP.title + Math.floor(p.index / 3) * MAP.row, width: 1, height: 1 };
};
const allAt = (across: number): Rect => {
  const down = Math.ceil(YEARS.length / across);
  return {
    x: 0,
    y: 0,
    width: across * (MAP.year.width + MAP.yearGap) - MAP.yearGap,
    height: down * (MAP.year.height + MAP.yearGap) - MAP.yearGap,
  };
};

/** What a photo leaves free on each side of its place. */
const GAP = 0.0175;

/**
 * All photos, recorded once: the camera's values move the drawing, with no
 * code running while it does. A real library draws only the months near by.
 */
function Photos(props: { camera: Camera; across: number; days: number; one: number; photo: Photo; close: boolean; marked: boolean }) {
  const { camera } = props;
  const { s } = camera;
  const x = Animated.subtract(camera.qx, Animated.multiply(camera.fx, s));
  const y = Animated.subtract(camera.qy, Animated.multiply(camera.fy, s));
  const small = (cx: CanvasRenderingContext2D, p: Photo) => {
    const at = placeOf(p, props.across);
    const { picture } = pictureOf(p);
    const { columns, cell } = SHEET;
    const size = 1 - 2 * GAP;
    cx.fillRect(at.x + GAP, at.y + GAP, size, size);
    cx.drawImage(SHEET.src, (picture % columns) * cell, Math.floor(picture / columns) * cell, cell, cell, at.x + GAP, at.y + GAP, size, size);
  };
  const fill = { position: "absolute", left: 0, top: 0, right: 0, bottom: 0 } as const;
  return (
    <>
      {/* Close to one photo, the others step back. */}
      <Canvas
        style={{ ...fill, opacity: s.interpolate({ inputRange: [props.days * 1.25, props.one * 0.92], outputRange: [1, 0], extrapolate: "clamp" }) }}
        draw={(cx) => {
          cx.translate(x, y);
          cx.scale(s, s);
          cx.fillStyle = FIELD;
          for (const month of LIBRARY) for (let index = 0; index < month.count; index++) small(cx, { month: month.id, index });
        }}
      />
      {/* The one looked at: large as soon as it is there, and with a ring from further away. */}
      <Canvas
        style={fill}
        draw={(cx) => {
          const at = placeOf(props.photo, props.across);
          const size = 1 - 2 * GAP;
          const { src, part } = pictureOf(props.photo).shot;
          cx.save();
          cx.translate(x, y);
          cx.scale(s, s);
          cx.fillStyle = FIELD;
          small(cx, props.photo);
          if (props.close) cx.drawImage(src, ...part, part[2], at.x + GAP, at.y + GAP, size, size);
          cx.restore();
          if (!props.marked) return;
          cx.globalAlpha = s.interpolate({ inputRange: [props.days * 1.05, props.days * 1.6], outputRange: [1, 0], extrapolate: "clamp" });
          const side = s.interpolate({ inputRange: [0, 1000], outputRange: [0, 1000 * size], extrapolate: "extend" });
          const place = (start: AnimatedNode, to: number) =>
            Animated.add(start, s.interpolate({ inputRange: [0, 1000], outputRange: [0, 1000 * (to + GAP)], extrapolate: "extend" }));
          for (const [color, width] of [[PAPER, 5], [MARK, 2.5]] as const) {
            cx.strokeStyle = color;
            cx.lineWidth = width;
            cx.strokeRect(place(x, at.x), place(y, at.y), side, side);
          }
        }}
      />
    </>
  );
}

// ---- The camera ------------------------------------------------------------

type Level = 0 | 1 | 2 | 3;
interface Point { x: number; y: number }

/** Fingers on the map: where they went down, and what of the map lies there. */
interface Hold { fingers: number; at: Point; f: Point; apart: number; scale: number; far: number; pinched: boolean }

/** A framing: `scale` points for one photo's width, with `at` in the middle. */
interface View2 { scale: number; at: Point }

/**
 * The point `f` of the map lies at `q` on the screen, at the scale `s`. Moved
 * together, `q` and `s` bring everything along a straight line, and `f` is the
 * one that never leaves the finger.
 *
 * It works its spring out itself and writes all values at once between two
 * frames: the pictures (a shader) and the names (views) then always show the
 * same moment, and a finger can take over without asking where things are.
 */
function createCamera(first: { view: View2; middle: Point }) {
  const s = createAnimatedValue(first.view.scale);
  const qx = createAnimatedValue(first.middle.x);
  const qy = createAnimatedValue(first.middle.y);
  const fx = createAnimatedValue(first.view.at.x);
  const fy = createAnimatedValue(first.view.at.y);
  let now = { s: first.view.scale, q: { ...first.middle }, f: { ...first.view.at } };
  /** How fast `s` and `q` change, per second. */
  let speed = { s: 0, x: 0, y: 0 };
  let flight = 0;
  const write = () => {
    s.set(now.s);
    qx.set(now.q.x);
    qy.set(now.q.y);
    fx.set(now.f.x);
    fy.set(now.f.y);
  };
  const stop = () => {
    flight++;
    speed = { s: 0, x: 0, y: 0 };
  };
  cleanup(stop);
  return {
    s, qx, qy, fx, fy, stop,
    now: () => now,
    /** What lies at a point of the screen. */
    under: (q: Point): Point => ({ x: now.f.x + (q.x - now.q.x) / now.s, y: now.f.y + (q.y - now.q.y) / now.s }),
    /** Holds the map at `f`, under `q`. */
    hold(f: Point, q: Point, scale: number) {
      stop();
      now = { s: scale, q: { ...q }, f: { ...f } };
      write();
    },
    /** Goes to a framing, with `f` leading the way; a flight under way bends into the new one. */
    go(to: View2, middle: Point, f: Point, push?: Point) {
      const mine = ++flight;
      const d = { x: f.x - now.f.x, y: f.y - now.f.y };
      const from = { s: now.s, x: now.q.x + d.x * now.s, y: now.q.y + d.y * now.s };
      const v = push ? { s: 0, ...push } : { s: speed.s, x: speed.x + d.x * speed.s, y: speed.y + d.y * speed.s };
      const end = { s: to.scale, x: middle.x + (f.x - to.at.x) * to.scale, y: middle.y + (f.y - to.at.y) * to.scale };
      const at = (t: number) => {
        const fade = Math.exp(-RATE * t);
        const along = (k: "s" | "x" | "y"): [number, number] => {
          const a = from[k] - end[k];
          const b = v[k] + RATE * a;
          return [end[k] + (a + b * t) * fade, (b - RATE * (a + b * t)) * fade];
        };
        const [size, x, y] = [along("s"), along("x"), along("y")];
        now = { s: size[0], q: { x: x[0], y: y[0] }, f: { ...f } };
        speed = { s: size[1], x: x[1], y: y[1] };
        write();
      };
      if (reduceMotion()) {
        at(10);
        return;
      }
      const start = performance.now();
      const step = () => {
        if (mine !== flight) return;
        const t = (performance.now() - start) / 1000;
        at(t > 0.9 ? 10 : t);
        if (t <= 0.9) requestAnimationFrame(() => setTimeout(step, 0));
      };
      step();
    },
  };
}

type Camera = ReturnType<typeof createCamera>;

/** How quickly the camera arrives (a critically damped spring's). */
const RATE = 14;

// ---- Parts -----------------------------------------------------------------

const PAPER = "#ffffff";
const INK = "#1d1d20";
const MUTED = "#66666d";
const MARK = "#c2401f";
const FIELD = "#ededf0";
const FOCUS = { outlineWidth: 2, outlineColor: "#2b6fd6", outlineOffset: 2 } as const;
/** Labels are laid out this many points to a photo, and scaled with the map. */
const UNIT = 100;

function measure() {
  const { width, height } = windowSize();
  const stage = { width, height: Math.max(320, height - 76 - 78) };
  const across = stage.width / stage.height > 1.15 ? 4 : 2;
  const pad = Math.min(16, width * 0.035);
  const fit = (r: Rect, margin = pad): View2 => ({
    scale: Math.min((stage.width - margin * 2) / r.width, (stage.height - margin * 2) / r.height),
    at: { x: r.x + r.width / 2, y: r.y + r.height / 2 },
  });
  return { stage, across, middle: { x: stage.width / 2, y: stage.height / 2 }, fit };
}

/** The years' and months' names: views on the map, moved by one transform. */
function Labels(props: { camera: Camera; across: number; months: number; days: number; photo: Photo }) {
  const { camera } = props;
  const along = (q: AnimatedNode, f: AnimatedNode) => Animated.subtract(q, Animated.multiply(f, camera.s));
  /** Seen from one scale on, and gone again before a single photo fills the screen. */
  const shows = (from: number, to: number) =>
    camera.s.interpolate({ inputRange: [from, to, props.days * 1.15, props.days * 1.7], outputRange: [0, 1, 1, 0] });
  /** The photos of the four months side by side: on a wide screen all can be seen. */
  const row = () => {
    const first = Math.floor(props.photo.month / 4) * 4;
    return LIBRARY.slice(first, first + 4).flatMap((m) => Array.from({ length: m.count }, (_, index) => ({ month: m.id, index })));
  };
  return (
    <View
      accessibilityElementsHidden
      style={{
        position: "absolute", left: 0, top: 0, width: 1, height: 1, pointerEvents: "none", transformOrigin: "0 0",
        transform: [{ translateX: along(camera.qx, camera.fx) }, { translateY: along(camera.qy, camera.fy) }, { scale: camera.s.interpolate({ inputRange: [0, 1000], outputRange: [0, 1000 / UNIT], extrapolate: "extend" }) }],
      }}
    >
      <Each of={YEARS}>
        {(year, i) => (
          <Text
            style={{
              position: "absolute",
              left: yearAt(i(), props.across).x * UNIT + 4,
              top: yearAt(i(), props.across).y * UNIT,
              width: 600,
              fontSize: 132,
              lineHeight: 150,
              fontWeight: "700",
              letterSpacing: -3,
              color: INK,
            }}
          >{`${year()}`}</Text>
        )}
      </Each>
      <View style={{ position: "absolute", left: 0, top: 0, opacity: shows(props.months * 0.62, props.months * 0.85) }}>
        <Each of={LIBRARY}>
          {(m) => (
            <Text
              style={{
                position: "absolute",
                left: monthAt(m().id, props.across).x * UNIT + 3,
                top: monthAt(m().id, props.across).y * UNIT + 22,
                width: 296,
                fontSize: 45,
                lineHeight: 54,
                fontWeight: "600",
                letterSpacing: -0.6,
                color: m().count ? INK : MUTED,
              }}
            >
              {MONTHS[m().id % 12]!}
            </Text>
          )}
        </Each>
      </View>
      <View style={{ position: "absolute", left: 0, top: 0, opacity: shows(props.days * 0.9, props.days * 0.98) }}>
        <Text
          style={{
            position: "absolute",
            left: monthAt(props.photo.month, props.across).x * UNIT,
            top: monthAt(props.photo.month, props.across).y * UNIT + 22,
            width: 297,
            textAlign: "right",
            fontSize: 45,
            lineHeight: 54,
            fontWeight: "400",
            letterSpacing: -0.6,
            color: MUTED,
          }}
        >{`${YEARS[yearOf(props.photo.month)]}`}</Text>
      </View>
      <View style={{ position: "absolute", left: 0, top: 0, opacity: shows(props.days * 0.9, props.days * 0.98) }}>
        <Each of={row()}>
          {(p) => (
            <Text
              style={{
                position: "absolute",
                left: placeOf(p(), props.across).x * UNIT + 3,
                top: placeOf(p(), props.across).y * UNIT + 99,
                width: 96,
                fontSize: 11.5,
                lineHeight: 15,
                color: MUTED,
                numberOfLines: 1,
              }}
            >{`${weekday(p()).slice(0, 3)} ${dayOf(p())}`}</Text>
          )}
        </Each>
      </View>
    </View>
  );
}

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
        cx.lineWidth = 1.6;
        cx.lineCap = "round";
        cx.lineJoin = "round";
        GLYPHS[props.name](cx);
      }}
    />
  );
}

function Round(props: { icon: keyof typeof GLYPHS; label: string; onPress: () => void }) {
  return (
    <Button
      onPress={props.onPress}
      accessibilityLabel={props.label}
      hoverStyle={{ backgroundColor: "#e1e1e6" }}
      activeStyle={{ scale: 0.95 }}
      focusVisibleStyle={FOCUS}
      style={{
        width: 46,
        height: 46,
        borderRadius: 23,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: FIELD,
        transitionProperty: "colors, transform",
        transitionDuration: 130,
      }}
    >
      <Icon name={props.icon} size={20} tint={INK} />
    </Button>
  );
}

// ---- The app ---------------------------------------------------------------

function App() {
  setColorScheme("light");
  const m = () => measure();
  const level = signal<Level>(0);
  /** The picture looked at last; every level is framed around it. */
  const photo = signal<Photo>({ month: 30, index: 1 });
  const marked = signal(false);

  const framing = (l: Level, p: Photo): View2 => {
    const { across, fit } = m();
    if (l === 0) {
      // Under the heading, not in the middle: what is left over stays below.
      const all = fit(allAt(across), 14);
      return { scale: all.scale, at: { x: all.at.x, y: (m().stage.height / 2 - 6) / all.scale } };
    }
    if (l === 1) return fit(yearAt(yearOf(p.month), across));
    if (l === 2) return fit(monthAt(p.month, across));
    // One photo, with room for its words below.
    const one = fit(placeOf(p, across), 12);
    const scale = Math.min(one.scale, (m().stage.height - 120) / 1.05);
    return { scale, at: { x: one.at.x, y: one.at.y + 34 / scale } };
  };
  const camera = createCamera({ view: framing(0, photo()), middle: m().middle });

  /** The photo nearest to a point of the map, or none on an empty spot. */
  const nearest = (w: Point, reach: number): Photo | undefined => {
    let best: Photo | undefined;
    let least = reach;
    for (const month of LIBRARY) {
      const r = monthAt(month.id, m().across);
      if (w.x < r.x - reach || w.x > r.x + r.width + reach || w.y < r.y - reach || w.y > r.y + r.height + reach) continue;
      for (let index = 0; index < month.count; index++) {
        const t = placeOf({ month: month.id, index }, m().across);
        const d = Math.hypot(Math.max(t.x - w.x, 0, w.x - t.x - 1), Math.max(t.y - w.y, 0, w.y - t.y - 1.1));
        if (d < least) [best, least] = [{ month: month.id, index }, d];
      }
    }
    return best;
  };

  const places = () => [...new Set(LIBRARY[photo().month]!.photos.map(([k]) => OCCASIONS[k]!.place))].join(", ");
  /** The heading: what the map itself does not say. */
  const title = (): [string, string] => {
    const p = photo();
    const year = yearOf(p.month);
    switch (level()) {
      case 0:
        return [pictures(ALL), `${YEARS[0]} to ${YEARS[YEARS.length - 1]}`];
      case 1:
        return [
          pictures(countOf(year)),
          `${MONTHS[LIBRARY.slice(year * 12, year * 12 + 12).reduce((a, b) => (b.count > a.count ? b : a)).id % 12]} has the most`,
        ];
      case 2:
        return [pictures(LIBRARY[p.month]!.count), places()];
      default:
        return [`${dayOf(p)} ${MONTHS[p.month % 12]} ${YEARS[year]}`, `${p.index + 1} of ${LIBRARY[p.month]!.count}`];
    }
  };
  const spoken = () => {
    const p = photo();
    const year = YEARS[yearOf(p.month)];
    const [a, b] = title();
    if (level() === 0) return `All years, ${a}, ${b}`;
    if (level() === 1) return `${year}, ${a}`;
    if (level() === 2) return `${MONTHS[p.month % 12]} ${year}, ${a}, ${b}`;
    return `${pictureOf(p).shot.shows}. ${a}, ${weekday(p)}, ${placeName(p)}, ${b}`;
  };

  const middleOf = (p: Photo): Point => {
    const r = placeOf(p, m().across);
    return { x: r.x + 0.5, y: r.y + 0.5 };
  };
  /** Where the map rests now. */
  let home = framing(0, photo());
  /** A framing moved so that `f` ends as near to `q` as it can without anything leaving the screen. */
  const toward = (l: Level, p: Photo, f: Point, q: Point): View2 => {
    const v = framing(l, p);
    if (l === 0 || l === 3) return v;
    const { stage, middle, across } = m();
    const r = l === 1 ? yearAt(yearOf(p.month), across) : monthAt(p.month, across);
    const give = (room: number, size: number, off: number) => {
      const most = Math.max(0, Math.min((room - size * v.scale) / 2 - 12, room * 0.14));
      return Math.max(-most, Math.min(most, off)) / v.scale;
    };
    return { scale: v.scale, at: {
      x: v.at.x - give(stage.width, r.width, q.x - middle.x - (f.x - v.at.x) * v.scale),
      y: v.at.y - give(stage.height, r.height, q.y - middle.y - (f.y - v.at.y) * v.scale),
    } };
  };
  const show = (l: Level, p: Photo, lead?: Point, velocity?: Point, under?: Point) => {
    const moved = l !== level() || p.month !== photo().month || p.index !== photo().index;
    photo.set(p);
    if (l === 3) marked.set(true);
    level.set(l);
    home = lead && under ? toward(l, p, lead, under) : framing(l, p);
    camera.go(home, m().middle, lead ?? middleOf(p), velocity);
    if (moved) announce(spoken());
  };
  /** From a press or a key. */
  const to = (l: Level, p: Photo) => show(l, p);

  /** The next or the last photo, month or year, in time. */
  const beside = (by: number): Photo => {
    const p = photo();
    if (level() === 3) {
      const index = p.index + by;
      if (index >= 0 && index < LIBRARY[p.month]!.count) return { month: p.month, index };
    }
    const step = level() === 1 ? 12 * by : by;
    for (let month = p.month + step; month >= 0 && month < LIBRARY.length; month += Math.sign(by)) {
      if (!LIBRARY[month]!.count) continue;
      return { month, index: level() === 3 && by < 0 ? LIBRARY[month]!.count - 1 : 0 };
    }
    return p;
  };
  const go = (by: number) => level() > 0 && to(level(), beside(by));
  const zoom = (by: number) => to(Math.max(0, Math.min(3, level() + by)) as Level, photo());

  // Another window, the same picture.
  let known = "";
  effect(() => {
    const { stage } = m();
    const size = `${stage.width} ${stage.height}`;
    if (known && known !== size) {
      const v = framing(level(), photo());
      home = v;
      camera.hold(v.at, m().middle, v.scale);
    }
    known = size;
  });

  // ---- Fingers, wheel and keys

  let stageRef: ViewRef | undefined;
  /** A press on the map takes the keyboard's frame off it, until the next key. */
  const pressed = signal(false);
  let corner: Point = { x: 0, y: 0 };
  /** Where the map is on the page: a small window scrolls it. */
  const find = async () => {
    const frame = await stageRef?.measure();
    if (frame) corner = frame.pagePosition;
  };
  let hold: Hold | undefined;
  let last: { t: number; at: Point }[] = [];
  const drag = { x: createAnimatedValue(0), y: createAnimatedValue(0) };

  const limits = () => [framing(0, photo()).scale * 0.8, framing(3, photo()).scale * 1.15] as const;
  /** Past the ends the map gives way less and less. */
  const soft = (scale: number) => {
    const [low, high] = limits();
    if (scale < low) return low * Math.pow(scale / low, 0.3);
    if (scale > high) return high * Math.pow(scale / high, 0.3);
    return scale;
  };
  /** The level a scale is closest to, a push in or out counting for more. */
  const closest = (scale: number, p: Photo, push = 0): Level => {
    let best: Level = 0;
    let least = Infinity;
    for (const l of [0, 1, 2, 3] as Level[]) {
      const d = Math.abs(Math.log(framing(l, p).scale) - Math.log(scale) - push);
      if (d < least) [best, least] = [l, d];
    }
    return best;
  };
  const settle = (at: Point, from: number, velocity?: Point) => {
    const w = camera.under(at);
    const found = nearest(w, 12) ?? photo();
    // Between two levels, the way it went decides.
    const push = Math.max(-0.45, Math.min(0.45, Math.log(camera.now().s / from) * 0.9));
    show(closest(camera.now().s, found, push), found, w, velocity, at);
  };

  const begin = (touches: { pageX: number; pageY: number }[]) => {
    camera.stop();
    const fingers = Math.min(2, touches.length);
    const [a, b] = [touches[0]!, touches[1] ?? touches[0]!];
    const at = { x: (a.pageX + b.pageX) / 2, y: (a.pageY + b.pageY) / 2 };
    hold = {
      fingers,
      at,
      f: camera.under({ x: at.x - corner.x, y: at.y - corner.y }),
      apart: Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY),
      scale: camera.now().s,
      far: hold?.far ?? 0,
      pinched: (hold?.pinched ?? false) || fingers > 1,
    };
    last = [];
  };
  const move = (touches: { pageX: number; pageY: number }[]) => {
    if (!hold || touches.length < hold.fingers) return;
    const [a, b] = [touches[0]!, hold.fingers > 1 ? touches[1]! : touches[0]!];
    const page = { x: (a.pageX + b.pageX) / 2, y: (a.pageY + b.pageY) / 2 };
    const apart = Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY);
    hold.far = Math.max(hold.far, Math.hypot(page.x - hold.at.x, page.y - hold.at.y), Math.abs(apart - hold.apart));
    last = [...last.slice(-4), { t: Date.now(), at: page }];
    if (hold.far < 5) return;
    camera.hold(
      hold.f,
      { x: page.x - corner.x, y: page.y - corner.y },
      soft(hold.fingers > 1 && hold.apart > 0 ? (hold.scale * apart) / hold.apart : hold.scale),
    );
  };
  let started = 0;
  const end = (remaining: { pageX: number; pageY: number }[]) => {
    const was = hold;
    if (!was) return;
    if (remaining.length) {
      begin(remaining);
      return;
    }
    hold = undefined;
    if (was.far < 5) return;
    const first = last[0];
    const now = last[last.length - 1];
    const time = first && now ? Math.max(16, now.t - first.t) / 1000 : 1;
    const speed = first && now ? { x: (now.at.x - first.at.x) / time, y: (now.at.y - first.at.y) / time } : { x: 0, y: 0 };
    const at = now ? { x: now.at.x - corner.x, y: now.at.y - corner.y } : m().middle;
    if (was.pinched) return settle(at, started || camera.now().s, speed);
    // One finger: a push goes to what lies next in time.
    const l = level();
    const v = camera.now();
    const away = { x: v.q.x + (home.at.x - v.f.x) * v.s - m().middle.x, y: v.q.y + (home.at.y - v.f.y) * v.s - m().middle.y };
    const pushed = Math.abs(away.x) + Math.abs(speed.x) * 0.12;
    const by = l > 0 && Math.abs(away.x) > Math.abs(away.y) && pushed > 70 ? -Math.sign(away.x) : 0;
    show(l, by ? beside(by) : photo(), camera.under(at), speed);
  };

  /** A press dives in where it lands; on a single photo it goes back out. */
  const press = (page: Point) => {
    const q = { x: page.x - corner.x, y: page.y - corner.y };
    const w = camera.under(q);
    const l = level();
    if (l === 3) return show(2, photo());
    const found = nearest(w, l === 2 ? 0.2 : l === 1 ? 1.2 : 4);
    if (found) show((l + 1) as Level, found, w, undefined, q);
    else show(l, photo());
  };

  let wheel: ReturnType<typeof setTimeout> | undefined;
  let turning = false;
  let wheelFrom = 1;
  cleanup(() => clearTimeout(wheel));
  /** Wheel and touchpad: `by` is how much larger, around the pointer. */
  const scaleBy = (by: number, at: Point) => {
    if (!turning) {
      turning = true;
      wheelFrom = camera.now().s;
    }
    camera.hold(camera.under(at), at, soft(camera.now().s * by));
    clearTimeout(wheel);
    wheel = setTimeout(() => {
      turning = false;
      settle(at, wheelFrom);
    }, 170);
  };

  const words = () =>
    camera.s.interpolate({ inputRange: [framing(3, photo()).scale * 0.9, framing(3, photo()).scale * 0.99], outputRange: [0, 1] });

  return (
    <Scroll style={{ flex: 1, backgroundColor: PAPER }} onScroll={find}>
      <View style={{ height: 76, flexDirection: "row", alignItems: "center", paddingHorizontal: 20 }}>
        <View style={{ flex: 1 }}>
          <Text
            role="header"
            accessibilityLevel={1}
            style={{ fontSize: 24, lineHeight: 29, fontWeight: "700", letterSpacing: -0.4, color: INK, fontVariant: ["tabular-nums"] }}
          >
            {title()[0]}
          </Text>
          <Text style={{ fontSize: 14, lineHeight: 19, color: MUTED, numberOfLines: 1 }}>{title()[1]}</Text>
        </View>
        <If when={level() > 0}>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Round icon="back" label="Earlier" onPress={() => go(-1)} />
            <Round icon="chevron" label="Later" onPress={() => go(1)} />
          </View>
        </If>
      </View>

      <View
        ref={(r) => (stageRef = r)}
        testID="stage"
        onLayout={find}
        focusable
        role="image"
        accessibilityLabel={`${spoken()}. Arrow keys go through time, plus and minus zoom.`}
        class="group"
        onBlur={() => pressed.set(false)}
        captureKeys={["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Enter", "Escape", "plus", "-", "="]}
        onKeyDown={(e) => {
          pressed.set(false);
          if (e.key === "ArrowLeft") go(-1);
          else if (e.key === "ArrowRight") go(1);
          else if (e.key === "ArrowDown" || e.key === "Enter" || e.key === "+" || e.key === "=") zoom(1);
          else if (e.key === "ArrowUp" || e.key === "Escape" || e.key === "-") zoom(-1);
        }}
        pan={drag}
        onTouchStart={(e) => {
          pressed.set(true);
          if (e.touches.length < 2) started = camera.now().s;
          begin(e.touches);
        }}
        onTouchMove={(e) => move(e.touches)}
        onTouchEnd={(e) => {
          const tap = hold && hold.far < 5 && !hold.pinched && !e.touches.length;
          end(e.touches);
          if (tap) press({ x: e.pageX, y: e.pageY });
        }}
        onTouchCancel={(e) => end(e.touches)}
        onWheel={(e) =>
          scaleBy(Math.exp(-(e.deltaMode === "lines" ? e.delta.y * 24 : e.delta.y) * (e.modifiers.control ? 0.01 : 0.0035)), e.position)
        }
        onPinch={(e) => {
          if (e.delta) scaleBy(1 + e.delta, e.position);
        }}
        style={{
          width: m().stage.width,
          height: m().stage.height,
          overflow: "hidden",
          outlineWidth: 0,
          cursor: level() === 3 ? "zoom-out" : "zoom-in",
        }}
      >
        <Photos
          camera={camera}
          across={m().across}
          days={framing(2, photo()).scale}
          one={framing(3, photo()).scale}
          photo={photo()}
          close={level() > 1}
          marked={marked()}
        />
        <Labels camera={camera} across={m().across} months={framing(1, photo()).scale} days={framing(2, photo()).scale} photo={photo()} />
        <View
          accessibilityElementsHidden
          style={{
            position: "absolute",
            left: m().middle.x - (framing(3, photo()).scale * 0.965) / 2 + 2,
            right: 12,
            top: m().middle.y + framing(3, photo()).scale / 2 - 34 + 14,
            opacity: words(),
            pointerEvents: "none",
          }}
        >
          <Text style={{ fontSize: 20, lineHeight: 26, fontWeight: "600", color: INK }}>{placeName(photo())}</Text>
          <Text style={{ fontSize: 15, lineHeight: 21, color: MUTED }}>{weekday(photo())}</Text>
        </View>
        {/* Over the map, which would cover an outline. */}
        <View
          class={pressed() ? "opacity-0" : "opacity-0 group-focus-visible:opacity-100"}
          style={{
            position: "absolute",
            left: 1,
            right: 1,
            top: 1,
            bottom: 1,
            borderRadius: 6,
            borderWidth: 2,
            borderColor: FOCUS.outlineColor,
            pointerEvents: "none",
          }}
        />
      </View>

      <View style={{ height: 78, alignItems: "center", justifyContent: "center" }}>
        <View
          role="toolbar"
          accessibilityLabel="Zoom"
          style={{ flexDirection: "row", padding: 4, borderRadius: 15, backgroundColor: FIELD }}
        >
          <Each of={["Years", "Months", "Days", "Photo"]}>
            {(name, i) => (
              <Toggle
                pressed={level() === i()}
                onChange={() => to(i() as Level, photo())}
                focusVisibleStyle={FOCUS}
                style={{
                  height: 42,
                  minWidth: 78,
                  borderRadius: 11,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: level() === i() ? "#ffffff" : "#ffffff00",
                  boxShadow: level() === i() ? "0 1px 3px #23211f26" : "0 1px 3px #23211f00",
                  transitionProperty: "colors",
                  transitionDuration: 150,
                }}
              >
                <Text style={{ fontSize: 15, lineHeight: 20, fontWeight: "600", color: level() === i() ? MARK : MUTED }}>{name()}</Text>
              </Toggle>
            )}
          </Each>
        </View>
      </View>
    </Scroll>
  );
}

mount(App);
