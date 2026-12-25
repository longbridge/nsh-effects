// Inspired by Headline with emoji popping through the letters by Joonas Virtanen: https://kitesmotion.com/?prompt=headline-with-emoji-popping-through-the-letters-485379
//
// A headline whose letters turn into things under the pointer. A thing is wider than its letter, so its line gives way,
// and closes again when the pointer has gone on.
//
// What to take: `createHeadline`, which knows where every letter stands and which are open, and `Letter`, which draws
// one. Your code runs when the pointer moves; every movement is a spring or a timing.
import {
  cleanup,
  createAnimatedValue,
  effect,
  Image,
  mount,
  OffscreenCanvas,
  reduceMotion,
  registerFont,
  setColorScheme,
  signal,
  Text,
  untracked,
  View,
  windowSize,
} from "nsh";
import type { AnimatedValue, GestureResponderEvent, KeyEvent, Signal } from "nsh";

const LINES = ["One app for", "every screen"];


// All in the size of the letters.
const TRACKING = -0.022;
const PITCH = 1.02; // from line to line
const CAP = 0.69; // how high a capital is
const ROOM = 1.6; // how much longer than itself a line may become
const REACH = 0.66; // how near its middle the pointer turns a letter
const KEEP = 1; // and how far from there it turns back
const STILL = 0.05; // a hand that trembles less than this holds still

const IN = 130;
const OUT = 150;
const LINGER = 30; // how long a thing stays when the pointer has gone
const LEAST = 260; // but this long at least: a fast stroke leaves a trail
const FROM = 0.4; // a thing starts this large
const LESS = 0.5; // and its letter goes as small as this
const SMALL = 0.85; // against a capital, where the pointer all but leaves it
const LARGE = 1.45; // and right beneath the pointer
const CALM = 1.1; // always, with reduced motion
const GROW = { stiffness: 520, damping: 30 };
const SHIFT = { stiffness: 430, damping: 35 };

/**
 * What letters turn into: its width against a full height, how far its middle is below the picture's, and how it leans.
 * Each letter begins with the one of its own place here, so that neighbours look well together.
 *
 * Fluent Emoji, Copyright (c) Microsoft Corporation, MIT License: https://github.com/microsoft/fluentui-emoji
 */
type Thing = { picture: string; wide: number; low: number; tilt: number };
const THINGS: Thing[] = [
  { picture: "/effects/photos/thing-lemon.webp", wide: 1.00, low: 0.00, tilt: -14 },
  { picture: "/effects/photos/thing-floppy-disk.webp", wide: 0.99, low: 0.00, tilt: -11 },
  { picture: "/effects/photos/thing-fire.webp", wide: 0.75, low: 0.00, tilt: 6 },
  { picture: "/effects/photos/thing-globe.webp", wide: 1.00, low: 0.00, tilt: -12 },
  { picture: "/effects/photos/thing-videocassette.webp", wide: 1.01, low: 0.14, tilt: -13 },
  { picture: "/effects/photos/thing-alarm-clock.webp", wide: 0.88, low: 0.00, tilt: 14 },
  { picture: "/effects/photos/thing-television.webp", wide: 0.93, low: 0.00, tilt: 8 },
  { picture: "/effects/photos/thing-mushroom.webp", wide: 0.84, low: 0.01, tilt: 13 },
  { picture: "/effects/photos/thing-rocket.webp", wide: 1.00, low: 0.00, tilt: 5 },
  { picture: "/effects/photos/thing-duck.webp", wide: 1.00, low: 0.00, tilt: -8 },
  { picture: "/effects/photos/thing-die.webp", wide: 0.96, low: 0.00, tilt: 15 },
  { picture: "/effects/photos/thing-roller-skate.webp", wide: 0.95, low: 0.02, tilt: 9 },
  { picture: "/effects/photos/thing-nerd-face.webp", wide: 1.05, low: 0.00, tilt: -9 },
  { picture: "/effects/photos/thing-compass.webp", wide: 1.00, low: 0.00, tilt: 18 },
  { picture: "/effects/photos/thing-laptop.webp", wide: 0.99, low: 0.00, tilt: -7 },
  { picture: "/effects/photos/thing-sleeping-face.webp", wide: 1.00, low: 0.00, tilt: 8 },
  { picture: "/effects/photos/thing-joystick.webp", wide: 0.86, low: 0.00, tilt: 10 },
  { picture: "/effects/photos/thing-mirror-ball.webp", wide: 0.85, low: 0.00, tilt: 7 },
  { picture: "/effects/photos/thing-telephone.webp", wide: 1.00, low: 0.09, tilt: -10 },
  { picture: "/effects/photos/thing-crystal-ball.webp", wide: 0.85, low: 0.00, tilt: -6 },
  { picture: "/effects/photos/thing-headphones.webp", wide: 0.92, low: 0.00, tilt: 12 },
  { picture: "/effects/photos/thing-camera.webp", wide: 1.00, low: 0.16, tilt: -9 },
  { picture: "/effects/photos/thing-radio.webp", wide: 1.00, low: 0.04, tilt: 9 },
  { picture: "/effects/photos/thing-movie-camera.webp", wide: 1.00, low: 0.07, tilt: -6 },
];
const FULL = 256 / 224; // a picture against what is drawn in it

/** A thing over its letter. Each letter has two, so that a new one can come while the last still goes. */
type Slot = { thing: Signal<Thing | undefined>; seen: AnimatedValue; size: AnimatedValue };
type Cell = {
  letter: string;
  line: number;
  /** Its place in the line's own size, and its width: of the letters' size. */
  advance: number;
  /** How far the letter stands from the middle of that: it has the space between it and the last one before it. */
  aside: Signal<number>;
  /** Where its middle goes to, from the middle of the stage, and how much of the line it takes there. */
  at: number;
  span: number;
  x: AnimatedValue;
  ink: AnimatedValue;
  body: AnimatedValue;
  slots: [Slot, Slot];
  /** Which of the two is out, or was last. */
  turn: 0 | 1;
  open: boolean;
  scale: number;
  last?: Thing;
  visits: number;
  leaving?: ReturnType<typeof setTimeout>;
  since: number;
  /** When it opened. */
  born: number;
};

const clamp = (v: number) => Math.min(1, Math.max(0, v));

function createHeadline() {
  const slot = (): Slot => ({
    thing: signal<Thing>(),
    seen: createAnimatedValue(0),
    size: createAnimatedValue(FROM),
  });
  const lines: Cell[][] = LINES.map((text, line) =>
    [...text].map((letter) => ({
      letter,
      line,
      advance: 0,
      aside: signal(0),
      at: 0,
      span: 0,
      x: createAnimatedValue(0),
      ink: createAnimatedValue(1),
      body: createAnimatedValue(1),
      slots: [slot(), slot()],
      turn: 0,
      open: false,
      scale: 0,
      visits: 0,
      since: 0,
      born: 0,
    })),
  );
  const cells = lines.flat();
  /** The letters without the spaces: a key goes from one to the next. */
  const stops = cells.filter((c) => c.letter !== " ");
  let em = 0;
  let width = 0;
  let middle = 0; // half way between the two lines' capitals
  let opened = 0;

  /** The middle of a line's capitals, from the top of the stage. */
  const level = (line: number) => middle + (line - (LINES.length - 1) / 2) * PITCH * em;

  /** Sets a line out anew, centred; the letters go there. */
  const place = (line: Cell[], jump = false) => {
    for (const c of line) {
      c.span = c.open ? Math.max(c.advance, c.scale * CAP * (c.last?.wide ?? 1) + 0.03) * em : c.advance * em;
    }
    let x = -(line.reduce((sum, c) => sum + c.span, 0) - TRACKING * em) / 2; // nothing follows the last letter
    for (const c of line) {
      const to = x + c.span / 2;
      x += c.span;
      if (!jump && Math.abs(to - c.at) < 0.1) continue;
      c.at = to;
      if (jump) c.x.set(to);
      else c.x.spring(to, SHIFT);
    }
  };

  let recent: Thing[] = [];
  /** Another at each visit, and none that is out or was just now. */
  const pick = (cell: Cell) => {
    const seen = new Set([cell.last, ...recent, ...cells.filter((c) => c.open).map((c) => c.last)]);
    const from = stops.indexOf(cell) + 7 * cell.visits++;
    const turn = THINGS.map((_, k) => THINGS[(from + k) % THINGS.length]);
    const thing = turn.find((t) => !seen.has(t)) ?? turn[0];
    recent = [thing, ...recent].slice(0, 6);
    return thing;
  };

  const open = (c: Cell, near: number) => {
    clearTimeout(c.leaving);
    c.leaving = undefined;
    const scale = reduceMotion() ? CALM : SMALL + (LARGE - SMALL) * near;
    if (c.open && Math.abs(scale - c.scale) < 0.02) return false;
    const fresh = !c.open;
    if (fresh) {
      c.last = pick(c);
      c.turn = c.turn ? 0 : 1;
      c.open = true;
      c.since = ++opened;
      c.born = Date.now();
      const s = c.slots[c.turn];
      s.thing.set(c.last);
      s.seen.set(0);
      s.seen.timing(1, { duration: IN, easing: "linear" });
      c.ink.timing(0, { duration: IN, easing: "linear" });
      if (reduceMotion()) s.size.set(scale / LARGE);
      else {
        s.size.set(FROM * (scale / LARGE));
        c.body.timing(LESS, { duration: IN, easing: "linear" });
      }
    }
    c.scale = scale;
    if (!reduceMotion()) c.slots[c.turn].size.spring(scale / LARGE, GROW);
    return true;
  };

  const close = (c: Cell) => {
    clearTimeout(c.leaving);
    c.leaving = undefined;
    if (!c.open) return;
    c.open = false;
    const s = c.slots[c.turn];
    s.seen.timing(0, { duration: OUT, easing: "linear" }).then(({ finished }) => finished && s.thing.set(undefined));
    c.ink.timing(1, { duration: OUT, easing: "linear" });
    if (!reduceMotion()) {
      s.size.timing((c.scale / LARGE) * 0.9, { duration: OUT, easing: "linear" });
      c.body.timing(1, { duration: OUT, easing: "easeOut" });
    }
  };

  const leave = (c: Cell) => {
    if (!c.open || c.leaving) return;
    c.leaving = setTimeout(() => {
      close(c);
      if (!reduceMotion()) return place(lines[c.line]);
      // Without motion the line closes up when the thing has gone, not beneath it.
      c.leaving = setTimeout(() => {
        c.leaving = undefined;
        place(lines[c.line], true);
      }, OUT);
    }, Math.max(LINGER, c.born + LEAST - Date.now()));
  };

  /** The letters the pointer has at a place, each with how near it is. */
  const under = (x: number, y: number) => {
    const found = new Map<Cell, number>();
    for (const c of cells) {
      if (c.letter === " ") continue;
      const far = Math.hypot(x - c.at, y - level(c.line)) / em;
      if (far < (c.open && !c.leaving ? KEEP : REACH)) found.set(c, clamp(1 - far / KEEP));
    }
    return found;
  };

  let before: { x: number; y: number } | undefined;
  /** The pointer is here, from the middle and the top of the stage. */
  const point = (x: number, y: number) => {
    if (!em || (before && Math.hypot(x - before.x, y - before.y) < STILL * em)) return;
    // A fast one passes letters between two of its places: they turn as well.
    const from = before ?? { x, y };
    const steps = Math.min(24, Math.max(1, Math.ceil(Math.hypot(x - from.x, y - from.y) / (em * 0.25))));
    before = { x, y };
    const changed = new Set<Cell[]>();
    let now = new Map<Cell, number>();
    const passed: Cell[] = [];
    for (let i = 1; i <= steps; i++) {
      now = under(from.x + ((x - from.x) * i) / steps, from.y + ((y - from.y) * i) / steps);
      if (i < steps) for (const c of now.keys()) if (!passed.includes(c)) passed.push(c);
    }
    for (const c of passed.filter((p) => !now.has(p)).slice(-3)) {
      if (!c.open && open(c, 0.3)) changed.add(lines[c.line]);
    }
    for (const [c, near] of now) if (open(c, near)) changed.add(lines[c.line]);
    for (const c of cells) if (c.open && !now.has(c)) leave(c);
    for (const line of changed) {
      place(line, reduceMotion());
      // Never longer than the stage, nor a trail of more than four: the first to come goes first.
      const old = line.filter((c) => c.open && c.leaving).sort((a, b) => a.since - b.since);
      while (old.length && (old.length > 4 || line.reduce((sum, c) => sum + c.span, 0) > width - 16)) {
        close(old.shift()!);
        place(line, reduceMotion());
      }
    }
  };
  const gone = () => {
    before = undefined;
    for (const c of cells) leave(c);
  };
  cleanup(() => cells.forEach((c) => clearTimeout(c.leaving)));

  return {
    lines,
    stops,
    level,
    point,
    gone,
    /** Takes the letters' places, their size and the stage's. */
    fit(places: { advance: number; aside: number }[][], size: number, stage: { width: number; height: number }) {
      em = size;
      width = stage.width;
      middle = stage.height / 2;
      lines.forEach((line, i) => {
        line.forEach((c, k) => {
          c.advance = places[i][k].advance;
          c.aside.set(places[i][k].aside * em);
        });
        place(line, true);
      });
    },
  };
}
type Headline = ReturnType<typeof createHeadline>;

/** A letter and the things it turns into, round one point. */
function Letter(props: { cell: Cell; em: number; top: number }) {
  const { cell } = props;
  const box = () => props.em * CAP * LARGE;
  return (
    <View style={{ position: "absolute", left: 0, top: props.top, width: 0, height: 0, translate: [cell.x, 0] }}>
      <View style={{ position: "absolute", left: cell.aside() - props.em, top: -props.em, width: props.em * 2, height: props.em * 2, opacity: cell.ink, scale: cell.body }}>
        <Text
          style={{
            // The middle of its capitals in the middle of the box.
            marginTop: props.em * 0.012,
            textAlign: "center",
            fontFamily: font(),
            fontSize: props.em,
            lineHeight: props.em * 2,
            color: "#171615",
          }}
        >
          {cell.letter}
        </Text>
      </View>
      {cell.slots.map((slot) => (
        <View
          style={{
            position: "absolute", left: -box() / 2, top: -box() / 2, width: box(), height: box(),
            opacity: slot.seen, scale: slot.size,
          }}
        >
          {/* Its shadow on the paper, below and wide. */}
          <View
            style={{
              position: "absolute", left: -box() * 0.3, top: box() * 0.12, width: box() * 1.6, height: box() * 1.3,
              backgroundImage: "radial-gradient(closest-side, rgba(30,26,20,0.20), rgba(30,26,20,0.07) 50%, rgba(30,26,20,0))",
            }}
          />
          {slot.thing() && (
            <Image
              src={slot.thing()!.picture}
              style={{
                position: "absolute", left: -box() * (FULL - 1) / 2, top: box() * ((1 - FULL) / 2 - slot.thing()!.low),
                width: box() * FULL, height: box() * FULL,
                rotate: `${reduceMotion() ? 0 : slot.thing()!.tilt}deg`,
              }}
            />
          )}
        </View>
      ))}
    </View>
  );
}

/** One slow pass over both lines, unless someone is quicker. */
function createPass(headline: Headline, em: () => number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
    // What comes now does not start where the pass was.
    headline.gone();
  };
  const start = () => {
    const half = headline.lines.map((line) => line.reduce((sum, c) => sum + c.advance, 0) / 2 + 0.3);
    let along = -half[0];
    let line = 0;
    const step = () => {
      headline.point((line ? -along : along) * em(), headline.level(line) + em() * 0.1);
      along += 0.2;
      if (along > half[line]) {
        if (line) return stop();
        line = 1;
        along = -half[1];
      }
      timer = setTimeout(step, 75);
    };
    step();
  };
  timer = setTimeout(start, 1000);
  cleanup(stop);
  return stop;
}

function App() {
  const headline = createHeadline();
  setColorScheme("light");
  const em = signal(0);
  const top = signal<number[]>([]);
  let stop = () => {};

  const fit = () => {
    const stage = windowSize();
    const cx = new OffscreenCanvas(1, 1).getContext("2d");
    cx.font = `200px ${font()}`;
    const wide = (s: string) => cx.measureText(s).width / 200;
    const places = LINES.map((text) =>
      [...text].map((letter, i) => {
        const taken = wide(text.slice(0, i + 1)) - wide(text.slice(0, i));
        return { advance: taken + TRACKING, aside: (taken - wide(letter) - TRACKING) / 2 };
      }),
    );
    const longest = Math.max(...places.map((line) => line.reduce((sum, p) => sum + p.advance, 0)));
    const size = Math.min((stage.width * 0.982) / (longest + ROOM), stage.height * 0.32, 190);
    headline.fit(places, size, stage);
    em.set(size);
    top.set(LINES.map((_, i) => headline.level(i)));
  };
  effect(() => {
    windowSize();
    if (!font()) return;
    untracked(fit);
  });
  if (!reduceMotion()) stop = createPass(headline, em);

  const point = (x: number, y: number) => {
    stop();
    headline.point(x - windowSize().width / 2, y);
  };
  const finger = (e: GestureResponderEvent) => point(e.pageX, e.pageY);

  let stand = -1;
  const key = (e: KeyEvent) => {
    if (e.key === "Escape") return headline.gone();
    const last = headline.stops.length - 1;
    const to = { ArrowRight: stand + 1, ArrowLeft: stand < 0 ? last : stand - 1, Home: 0, End: last }[e.key];
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const here = headline.stops[Math.max(0, stand)];
      const other = headline.stops.filter((c) => c.line === (e.key === "ArrowDown" ? 1 : 0));
      stand = headline.stops.indexOf(other.reduce((a, b) => (Math.abs(b.at - here.at) < Math.abs(a.at - here.at) ? b : a)));
    } else if (to === undefined) return;
    else stand = Math.min(last, Math.max(0, to));
    stop();
    headline.gone();
    const cell = headline.stops[stand];
    headline.point(cell.at, headline.level(cell.line));
  };

  return (
    <View
      onMouseMove={(e) => point(e.pagePosition.x, e.pagePosition.y)}
      onMouseLeave={() => headline.gone()}
      style={{ flex: 1, overflow: "hidden", backgroundColor: "#efefef", cursor: "default" }}
    >
      {/* The words: a finger here is the pointer, beside them it scrolls the page. */}
      <View
        testID="headline"
        role="header"
        accessibilityLabel={LINES.join(" ")}
        focusable
        captureKeys={["left", "right", "up", "down", "home", "end"]}
        onKeyDown={key}
        onBlur={() => {
          stand = -1;
          headline.gone();
        }}
        onStartShouldSetResponder={() => true}
        onResponderGrant={finger}
        onResponderMove={finger}
        onResponderRelease={() => headline.gone()}
        onResponderTerminate={() => headline.gone()}
        class="focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#2f6fed]"
        style={{
          position: "absolute", left: 12, right: 12, borderRadius: 16,
          top: (top()[0] ?? 0) - em() * 0.6,
          height: em() * (PITCH + 1.25),
        }}
      />
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{ position: "absolute", left: windowSize().width / 2, top: 0, width: 0, height: 0, pointerEvents: "none" }}
      >
        {headline.lines.map((line, i) =>
          line.filter((c) => c.letter !== " ").map((cell) => <Letter cell={cell} em={em()} top={top()[i] ?? 0} />),
        )}
      </View>
    </View>
  );
}

/**
 * The headline's letters alone, so other words need another font here. Cut from Newsreader, Copyright 2020 The Newsreader
 * Project Authors, SIL Open Font License 1.1: https://github.com/google/fonts/tree/main/ofl/newsreader
 */
const NEWSREADER =
  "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";

for (const thing of THINGS) Image.prefetch(thing.picture).catch(() => {}); // each is there when its turn comes
const font = signal("");
registerFont(Uint8Array.from(atob(NEWSREADER), (c) => c.charCodeAt(0))).then(
  ({ family }) => font.set(family),
  () => font.set("serif"),
);
mount(() => <App />);
