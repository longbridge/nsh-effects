#!/usr/bin/env python3
"""Records an effect's still and loop from the running effect.

Plays it in Chrome, uses it as `SCENES` says, seen as `FRAMES` says, and writes
to its folder:

    loop.mp4     a short silent loop
    still.webp   its first frame, the tile's still: the moment the scene
                 marks with `tell`
    stage.webp   for a `phone` effect: its whole screen, which its page
                 shows until the effect runs. For a wide one of `STAGES`
                 the same, with `stage-tall.webp` for a stage higher
                 than wide and, where the scene is another there, those
                 for one about as wide as high (`stage-square.webp`), a low
                 phone (`stage-short.webp`) and one that lies on its side
                 (`stage-flat.webp`)

Each is encoded as well as its size in `scripts/catalog.ts` allows. With
`--check` it opens the effects and records nothing: one that reports an error
or stays empty fails. With `--pictures` it only takes the pictures of a wide one's
stage.

    python3 scripts/record.py [id ...] --play DIR [--check | --pictures]

`--play` is the folder with the player and the effects built for it, `play/` of
a Native Shell checkout's website (README "Try an effect"). Needs Google Chrome
and Python's `playwright`; to record also ffmpeg (libx264) and `Pillow`.
"""

import argparse
import base64
import dataclasses
import http.server
import io
import json
import math
import pathlib
import re
import subprocess
import sys
import tempfile
import threading
import time

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
# The screen an effect is opened on, in points, for a phone's `stage.webp` and `--check`.
SCREENS = {"phone": (390, 844), "wide": (900, 844)}
# A tile's proportion on the wall, its files' width in pixels and the most bytes of its loop. Which tile an effect has
# follows from its place in `order.json`: the website's `mosaic.ts`.
TILES = {"big": (847 / 494, 1600, 1_500_000), "tall": (413 / 494, 1000, 800_000)}


@dataclasses.dataclass
class Frame:
    """How an effect is filmed for its tile: one thing, large, with quiet space round it."""

    tile: str
    # The window's width and height, in points.
    stage: tuple
    # The middle of what the tile shows and its width.
    middle: tuple
    width: float
    # Areas (left, top, right, bottom) whose views are not shown: what surrounds the thing.
    hide: tuple = ()
    # Areas (left, top, right, bottom, color) painted over: what one view draws of more than the tile shows.
    cover: tuple = ()

    def area(self):
        """Left, top, width and height, in points."""
        height = self.width / TILES[self.tile][0]
        return self.middle[0] - self.width / 2, self.middle[1] - height / 2, self.width, height

    def scale(self):
        """Pixels for each point: whole, and never fewer than the file has."""
        return max(2, math.ceil(TILES[self.tile][1] / self.width))


FRAMES = {
    "top-up": Frame("tall", (600, 731), (300, 378.5), 588),
    "card-pack": Frame("tall", (690, 760), (345, 376), 556, hide=((0, 630, 690, 760),)),
    "glass-recorder": Frame("big", (680, 397), (340, 198.5), 672),
    "kinetic-grid": Frame("big", (1000, 700), (500, 294), 960, hide=((0, 150, 1000, 259), (0, 330, 1000, 520))),
    "emoji-headline": Frame("big", (870, 512), (435, 256), 860),
    # Higher than wide, so without a phone's shape round it: the dial and its buttons, without title and alarms.
    "focus-timer": Frame("tall", (480, 731), (240, 263), 405, hide=((0, 0, 480, 78), (0, 455, 480, 731))),
    # The panel fills the tile, with its first four files: whole, its words would be too small to read. The same margin
    # all round leaves room for the edge of the fifth, which is painted over.
    "test-run": Frame("big", (692, 560), (346, 220.3), 632.2, cover=((16, 389, 676, 420, "#1f1f1f"),)),
}
# What the pages of the wide effects open with: a window, its pixels for each point, what is hidden and how many
# seconds after it opened it is taken, for each file. A page fills its stage with the picture and cuts what is over, so the scene has to
# stand as large and in the same place there: a scene that follows the height needs a window wider than any stage, one
# that follows the width a higher one. The website shows the square picture between 9 to 10 and 6 to 5, the short one
# between 8 to 15 and 1 to 1, the flat one from 21 to 10 on when the stage is at most 480 points high, else the tall one
# up to 1 to 1 and the wide one. Words that keep to an edge are hidden where the cut would move them.
# Where the scene cannot stand in the same place on every stage, the last number makes edges soft upwards and downwards,
# by so many points: a picture's edge beside the live one's is then not seen.
# The stages of a phone, a tablet and a desktop as they are, for a scene whose size follows no one side.
AS_IS = {"stage.webp": ((1280, 764), 1.25), "stage-tall.webp": ((358, 720), 2), "stage-square.webp": ((772, 768), 1.5)}
STAGES = {
    # Its size follows the height, but in a square stage the width. Taken after the ring that shows where to tear.
    "card-pack": {
        "stage.webp": ((1840, 600), 1.25, ((0, 540, 1840, 600),), 4.5),
        "stage-tall.webp": ((690, 766), 1.5, ((0, 630, 690, 766),), 4.5),
        "stage-square.webp": ((772, 848), 1.5, ((0, 620, 772, 848),), 4.5),
        "stage-flat.webp": ((1000, 300), 2, ((0, 262, 1000, 300), (900, 240, 1000, 300)), 4.5),
    },
    "glass-recorder": {**AS_IS, "stage-flat.webp": ((1000, 300), 2)},
    # Flat, before it moves by itself.
    "kinetic-grid": {file: (*window, (), 0.2) for file, window in {**AS_IS, "stage-flat.webp": ((1000, 300), 2)}.items()},
    # The words alone, before the pass that goes over them by itself. Their size follows the width, so each picture is as
    # high as the highest stage it is for: it then fills any of them by its width.
    "emoji-headline": {
        "stage.webp": ((1278, 1066), 2, (), 0.6),
        "stage-tall.webp": ((356, 800), 3, (), 0.6),
        "stage-square.webp": ((772, 858), 2, (), 0.6),
        "stage-flat.webp": ((1000, 300), 2, (), 0.6),
    },
    # As it opens, complete, but for the time it ends: that is another one each time, and comes in by itself.
    "focus-timer": {
        "stage.webp": ((1900, 700), 2, ((870, 262, 1030, 290),), 0),
        "stage-tall.webp": ((356, 740), 3, ((110, 272, 246, 301),), 0),
        "stage-short.webp": ((400, 534), 3, ((140, 189, 260, 215),), 0),
        "stage-flat.webp": ((1000, 300), 3, ((290, 147, 406, 177),), 0),
    },
    "top-up": {
        "stage.webp": ((1900, 700), 2),
        "stage-tall.webp": ((356, 740), 3),
        "stage-short.webp": ((400, 534), 3),
        "stage-flat.webp": ((1000, 300), 3),
    },
    # The panel alone, without its words, its button and all it draws: no picture fits every phone, and what is not quite
    # in its place would be seen twice while the picture goes. They come in with the effect.
    "test-run": {
        "stage.webp": ((1900, 700), 2, ((520, 20, 1380, 628), (0, 636, 1900, 700)), 0, 4),
        "stage-tall.webp": ((360, 722), 3, ((12, 109, 348, 561), (0, 569, 360, 722)), 0, 16),
        "stage-square.webp": ((772, 858), 2, ((20, 145, 752, 661), (0, 669, 772, 858)), 0, 2),
        "stage-short.webp": ((328, 524), 3, ((12, 12, 316, 460), (0, 468, 328, 524)), 0, 7),
        "stage-flat.webp": ((830, 280), 3, ((16, 10, 814, 218), (0, 226, 830, 280)), 0, 6),
    },
}
# The time of day it is when an effect that shows it opens: its loop then has the same whenever it is recorded, and
# its pictures are of the moment it opens, however long they take.
CLOCKS = {"focus-timer": (9, 30, 1)}
FPS = 30
# Wide dark colors, which have steps in eight bits: they are smoothed a little, and more is spent on what is dark and
# on its colors. A loop of these is about two thirds larger.
DARK = {"top-up"}
# Two frames of the page later than this, in seconds, the loop would show one of its own twice.
LATE = 1.5 / FPS


class Hand:
    """The pointer, moved in real time."""

    def __init__(self, page, width, height):
        self.page, self.width, self.height = page, width, height
        self.at = (width / 2, height / 2)
        self.begun = self.told = None

    def begin(self):
        """The loop starts here: what came before only prepared it."""
        self.begun = time.time()

    def tell(self):
        """The moment that tells most: the still, where the loop is entered."""
        self.told = time.time()

    def wait(self, seconds):
        self.page.wait_for_timeout(seconds * 1000)

    def path(self, seconds, point):
        """Follows `point(t)`, `t` from 0 to 1, in fractions of the stage."""
        start = time.monotonic()
        while (t := (time.monotonic() - start) / seconds) < 1:
            self.move(*point(t))
            self.page.wait_for_timeout(8)
        self.move(*point(1))

    def move(self, x, y):
        self.at = (x * self.width, y * self.height)
        self.page.mouse.move(*self.at)

    def glide(self, x, y, seconds=0.4):
        x0, y0 = self.at[0] / self.width, self.at[1] / self.height
        ease = lambda t: t * t * (3 - 2 * t)
        self.path(seconds, lambda t: (x0 + (x - x0) * ease(t), y0 + (y - y0) * ease(t)))

    def drag(self, x, y, seconds=0.6):
        self.page.mouse.down()
        self.glide(x, y, seconds)
        self.page.mouse.up()

    def press(self, target):
        self.find(target).click()

    def find(self, target):
        """A test id, or `role=name`: a control by the start of its name."""
        role, _, name = target.partition("=")
        if not name:
            return self.page.get_by_test_id(target)
        return self.page.get_by_role(role, name=re.compile("^" + re.escape(name))).first

    def on(self, target, x=0.5, y=0.5):
        """A point of a view, given in fractions of it, as one of the stage."""
        box = self.find(target).bounding_box()
        return (box["x"] + box["width"] * x) / self.width, (box["y"] + box["height"] * y) / self.height

    def hold(self, x, y):
        """Puts the pointer down there; `let_go` lifts it."""
        self.move(x, y)
        self.page.mouse.down()

    def tap(self, x, y):
        self.hold(x, y)
        self.let_go()

    def let_go(self):
        self.page.mouse.up()

    def away(self):
        self.move(0.5, 0.995)


def sway(hand):
    """Any effect that follows the pointer: once around the middle."""
    hand.path(4, lambda t: (0.5 + 0.32 * math.sin(t * math.tau), 0.5 - 0.2 * math.sin(2 * t * math.tau)))


def pack(hand):
    def tear(seconds):
        hand.hold(*hand.on("tear", 0.08))
        hand.glide(*hand.on("tear", 0.95), seconds)
        hand.let_go()
        hand.away()

    def deal():
        for way in (0.42, -0.42, 0.42, -0.42):
            x, y = hand.on("top")
            # Let go at full speed: a hand that slows down first holds the card still for a frame.
            hand.hold(x, y)
            hand.path(0.2, lambda t: (x + way * t ** 1.6, y + 0.03 * t))
            hand.let_go()
            hand.wait(0.3)

    def another():
        hand.press("button=Open another")
        hand.away()

    # A pack before the loop: its hints have been read, and each pack looks the same while it is sealed.
    tear(0.5)
    hand.wait(3)
    deal()
    hand.wait(1)
    # Into its case and out again.
    for _ in range(2):
        hand.tap(0.5, 0.5)
        hand.wait(1.2)
    another()
    hand.wait(2)
    hand.begin()
    hand.wait(0.2)
    tear(0.9)
    # The strip lies beside the pack, and the first card is a good third out of it.
    hand.wait(1.065)
    hand.tell()
    hand.wait(1.3)
    deal()
    # The signed one, in the light.
    hand.glide(0.62, 0.42, 0.6)
    hand.glide(0.42, 0.55, 0.7)
    hand.glide(0.5, 0.5, 0.25)
    another()
    # Until the table is empty.
    hand.wait(0.9)


def voice_note(hand):
    # Over the glass, which gives; a word or two, the note, and away with it.
    hand.away()
    hand.wait(0.8)
    hand.begin()
    hand.move(0.3, 0.995)
    hand.glide(*hand.on("glass", 0.36, 0.1), 0.5)
    hand.glide(*hand.on("glass", 0.62, 0.12), 0.7)
    hand.glide(*hand.on("record"), 0.45)
    hand.tap(*hand.on("record"))
    hand.wait(2.2)
    hand.tell()
    hand.wait(1.5)
    hand.tap(*hand.on("record"))
    hand.wait(1.0)
    hand.glide(*hand.on("delete"), 0.6)
    hand.tap(*hand.on("delete"))
    hand.glide(0.2, 0.995, 0.4)
    hand.away()
    hand.wait(0.9)


def weave(hand):
    # A slow turn under the words, a fast stroke across, and two presses; it leaves as it came.
    hand.move(0.99, 0.75)
    hand.wait(1.2)
    hand.move(0.5, 0.999)
    hand.away()
    hand.page.mouse.move(-5, -5)
    hand.at = (hand.width, hand.height * 0.7)
    hand.wait(1.2)
    hand.begin()
    hand.glide(0.76, 0.6, 0.5)
    hand.path(2.7, lambda t: (0.5 + 0.26 * math.cos(math.pi * t), 0.6 + 0.12 * math.sin(math.pi * t)))
    hand.wait(0.25)
    hand.tap(*(hand.at[0] / hand.width, hand.at[1] / hand.height))
    hand.wait(0.2)
    hand.tell()
    hand.wait(0.85)
    hand.path(0.32, lambda t: (0.24 + 0.54 * t, 0.6 - 0.4 * math.sin(t * math.pi / 2)))
    hand.wait(0.7)
    hand.tap(*(hand.at[0] / hand.width, hand.at[1] / hand.height))
    hand.wait(1.0)
    hand.glide(1.0, 0.7, 0.5)
    hand.page.mouse.move(-5, -5)
    hand.wait(0.6)


# Chrome's capture has no pointer in it.
POINTER = """() => {
  const pointer = document.body.appendChild(document.createElement("div"));
  pointer.innerHTML = '<svg width="24" height="34" viewBox="0 0 24 34"><path d="M3 2.5v23l5.4-5.2 4.3 10 4.4-1.9-4.3-9.8h7.5z" fill="#111" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/></svg>';
  pointer.style.cssText = "position:fixed;left:-3px;top:-2.5px;z-index:9999;pointer-events:none;filter:drop-shadow(0 1px 2px rgba(0,0,0,.3));transform:translate(-90px,0)";
  addEventListener("pointermove", (e) => (pointer.style.transform = `translate(${e.clientX}px,${e.clientY}px)`), true);
}"""


def headline(hand):
    hand.page.evaluate(POINTER)
    hand.move(0.45, 0.94)
    hand.wait(1.2)
    hand.begin()
    hand.wait(0.3)
    # A fast stroke back through "every": four of its letters are things at once.
    hand.glide(0.47, 0.78, 0.35)
    hand.glide(0.2, 0.62, 0.13)
    hand.wait(0.13)
    hand.tell()
    hand.wait(0.7)
    # And slowly over the first line.
    hand.glide(0.13, 0.4, 0.5)
    hand.path(4.0, lambda t: (0.13 + 0.72 * t, 0.4 - 0.03 * math.sin(t * math.pi)))
    hand.glide(0.93, 0.56, 0.35)
    hand.glide(0.45, 0.94, 0.6)
    hand.wait(0.5)


def top_up(hand):
    ease = lambda t: t * t * (3 - 2 * t)

    def drag(target, seconds, by):
        """Follows `by(t)`, in points from a view's middle, with the pointer down."""
        x, y = hand.on(target)
        point = lambda t: (x + by(t)[0] / hand.width, y + by(t)[1] / hand.height)
        hand.glide(*point(0), 0.2)
        hand.page.mouse.down()
        hand.path(seconds, point)
        hand.let_go()

    def pay():
        for key in ("key-1", "key-0", "key-0"):
            hand.glide(*hand.on(key), 0.12)
            hand.tap(*hand.on(key))
            hand.wait(0.08)
        drag("source", 0.36, lambda t: (0, 12 - 28 * ease(t)))
        hand.wait(0.12)
        drag("swipe", 0.42, lambda t: (-140 + 285 * ease(t), 0))
        hand.glide(*hand.on("card", 0.8, 0.86), 0.3)

    # One card before the film, so that it can begin and end on a card that has landed.
    hand.wait(1.2)
    pay()
    hand.wait(6.5)
    hand.move(*hand.on("card", 0.3, 0.3))
    hand.wait(1.2)
    hand.begin()
    hand.glide(*hand.on("done"), 0.3)
    hand.tap(*hand.on("done"))
    hand.wait(0.2)
    pay()
    # The amount has counted up to the end, and the light crosses the card.
    hand.wait(4.48)
    hand.tell()
    hand.glide(*hand.on("card", 0.7, 0.7), 0.3)
    hand.glide(*hand.on("card", 0.3, 0.3), 0.5)
    hand.wait(0.25)


def run_again(hand):
    # From all green to all green. While the tests are collected little happens: the film leaves that out.
    hand.away()
    hand.wait(12.2)
    hand.press("button=Run again")
    started = time.monotonic()
    until = lambda seconds: hand.wait(max(0, started + seconds - time.monotonic()))
    hand.away()
    until(2.0)
    hand.begin()
    until(11.95)
    hand.tell()
    until(12.7)


def focus(hand):
    # The dial is built up, a minute more, a pause and on again. Started anew, its seconds change at known moments.
    hand.press("button=Cancel")
    hand.press("button=Start")
    started = time.monotonic()
    until = lambda seconds: hand.wait(max(0, started + seconds - time.monotonic()))
    hand.press("button=World")
    until(2.0)
    hand.press("button=Timer")
    # The place before it is gone from the next frame on.
    hand.wait(0.06)
    hand.begin()
    hand.away()
    until(5.35)
    hand.press("button=One minute more")
    hand.away()
    # The wave is half way round, the digit stands.
    until(5.66)
    hand.tell()
    until(7.6)
    hand.press("button=Pause")
    hand.away()
    hand.wait(1.1)
    hand.press("button=Start")
    hand.away()
    hand.wait(2.0)


# What to do with each effect while it is recorded. A scene ends as it began
# where the effect can; otherwise its end dissolves into its beginning.
SCENES = {
    "top-up": top_up,
    "card-pack": pack,
    "glass-recorder": voice_note,
    "kinetic-grid": weave,
    "emoji-headline": headline,
    "focus-timer": focus,
    "test-run": run_again,
}


def effects():
    """The effects in the wall's order, and the most bytes each file may take."""
    known = []
    for id in json.loads((ROOT / "order.json").read_text()):
        effect = json.loads((ROOT / "effects" / id / "effect.json").read_text())
        known.append({**effect, "id": id, "demo": f"fx-{id}"})
    code = "import { FILES } from './scripts/catalog.ts'; console.log(JSON.stringify(FILES))"
    return known, json.loads(subprocess.check_output(["bun", "-e", code], cwd=ROOT))


def serve(play):
    """The player at `/play/` and the photographs where the site has them."""

    class Site(http.server.SimpleHTTPRequestHandler):
        def translate_path(self, path):
            for at, folder in (("/play/", play), ("/effects/photos/", ROOT / "photos")):
                if path.startswith(at):
                    self.directory = str(folder)
                    return super().translate_path(path[len(at) - 1:])
            return str(ROOT / "nothing here")

        def log_message(self, *args):
            pass

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Site)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return f"http://127.0.0.1:{server.server_port}"


def within(budget, path, qualities, encode):
    """Writes `path` with the first of `qualities`, best first, that fits."""
    for quality in qualities:
        encode(quality)
        if path.stat().st_size <= budget[path.name]:
            return quality
    size = path.stat().st_size
    path.unlink()
    raise RuntimeError(f"{path.name}: {size} bytes at the lowest quality, at most {budget[path.name]}: make its scene shorter or calmer")


# Keeps the views within the areas unseen, also those that come later.
HIDE = """areas => {
    const look = () => {
        for (const view of document.querySelectorAll('#app *')) {
            const box = view.getBoundingClientRect();
            if (box.width && areas.some(([l, t, r, b]) => box.left >= l && box.right <= r && box.top >= t && box.bottom <= b))
                view.style.setProperty('opacity', '0', 'important');
        }
        requestAnimationFrame(look);
    };
    look();
}"""


COVER = """areas => {
    for (const [left, top, right, bottom, color] of areas) {
        const patch = document.body.appendChild(document.createElement("i"));
        patch.style.cssText = `position:fixed;left:${left}px;top:${top}px;width:${right - left}px;height:${bottom - top}px;background:${color};z-index:9998;pointer-events:none`;
    }
}"""


def open_demo(browser, origin, effect, size, scale=2, hide=(), after=1.5, still=False):
    page = browser.new_page(viewport=dict(zip(("width", "height"), size)), device_scale_factor=scale)
    errors = []
    if clock := CLOCKS.get(effect["id"]):
        moment = f"new Date().setHours({', '.join(map(str, clock))}, 0)"
        page.add_init_script(f"{{ const now = Date.now, at = {moment}, off = at - now(); Date.now = () => {'at' if still else 'now() + off'}; }}")
    page.on("pageerror", lambda error: errors.append(str(error)))
    # What does not stop the app is only named in the console: a shader that does not compile, a photograph that is not there.
    def heard(line):
        at = line.location.get("url", "")
        if (line.type == "error" and not at.endswith("/favicon.ico")) or line.text.startswith("[nsh]"):
            errors.append(f"{line.text} {at}".replace("\n", " "))

    page.on("console", heard)
    page.set_default_timeout(8000)
    page.goto(f"{origin}/play/index.html?theme=dark&idiom={'phone' if effect['stage'] == 'phone' else 'desktop'}#{effect['demo']}")
    page.wait_for_function("document.getElementById('status').style.display === 'none' && document.querySelector('#app .nsh-v')")
    page.wait_for_timeout(after * 1000)
    if hide:
        page.evaluate(HIDE, hide)
    return page, errors


def picture_stage(browser, origin, effect, path, budget, size, scale=2, hide=(), after=1.5, soft=0):
    from PIL import Image, ImageFilter

    page, errors = open_demo(browser, origin, effect, size, scale, hide, after, still=True)
    # What is hidden goes with the page's next frame.
    page.wait_for_timeout(50)
    screen = Image.open(io.BytesIO(page.screenshot())).convert("RGB")
    if soft:
        screen = screen.filter(ImageFilter.GaussianBlur((0, soft * scale)))
    page.close()
    if errors:
        raise RuntimeError(f"{effect['id']}: {errors[0]}")
    quality = within(budget, path, range(82, 29, -4), lambda quality: screen.save(path, quality=quality, method=6))
    print(f"{effect['id']}: {path.name} {path.stat().st_size / 1000:.0f} kB (quality {quality})")


def dissolve(folder, last, first):
    """A short dissolve between two frames that differ, as (file, seconds)."""
    from PIL import Image, ImageChops, ImageStat

    a, b = (Image.open(folder / name).convert("RGB") for name in (last, first))
    b = b.resize(a.size)
    if max(ImageStat.Stat(ImageChops.difference(a, b)).mean) < 1:
        return []
    steps = 10
    for step in range(1, steps):
        Image.blend(a, b, step / steps).save(folder / f"seam{step}.jpg", quality=95)
    return [(f"seam{step}.jpg", 1 / FPS) for step in range(1, steps)]


def reel(parts):
    """The list ffmpeg joins pictures from, each shown for its seconds, and their sum."""
    # A picture counts time in 1/25 s unless told otherwise, and its start is rounded to that: every sixth frame came twice.
    # And the last one's time is lost unless another follows, which then lasts too long: the sum ends it.
    lines = (line for file, seconds in [*parts, parts[-1]] for line in (f"file '{file}'", "option framerate 1000", f"duration {seconds:.4f}"))
    return "\n".join(lines), sum(seconds for _, seconds in parts)


# Two dots in opposite corners that change with every frame the page draws, so that
# Chrome sends them all, also while nothing moves: a gap is then a frame that came
# late. Two, for what changes to span the whole window each time: when that area
# changes its size, Chrome's capture holds still for a quarter of a second.
PULSE = """() => {
  const dots = ["left:0;top:0", "right:0;bottom:0"].map((corner) => {
    const dot = document.body.appendChild(document.createElement("i"));
    dot.style.cssText = `position:fixed;${corner};width:2px;height:2px;z-index:99999;pointer-events:none`;
    return dot;
  });
  let on = false;
  const beat = () => {
    on = !on;
    for (const dot of dots) dot.style.background = on ? "#000" : "#fff";
    requestAnimationFrame(beat);
  };
  beat();
}"""


def record(browser, origin, effect, out, budget):
    from PIL import Image

    view = FRAMES[effect["id"]]
    stage, scale = view.stage, view.scale()
    left, top, width, height = view.area()
    if (left < 2 and top < 2) or (left + width > stage[0] - 2 and top + height > stage[1] - 2):
        raise RuntimeError(f"{effect['id']}: the tile shows a corner of the window: make the window larger")
    page, errors = open_demo(browser, origin, effect, stage, scale, view.hide)
    page.evaluate(COVER, view.cover)
    hand = Hand(page, *stage)
    frames = []
    cdp = page.context.new_cdp_session(page)

    def frame(event):
        frames.append((event["metadata"]["timestamp"], event["data"]))
        cdp.send("Page.screencastFrameAck", {"sessionId": event["sessionId"]})

    with tempfile.TemporaryDirectory() as folder:
        folder = pathlib.Path(folder)
        # The still view first: Chrome sends a frame only when something changes.
        page.screenshot(path=folder / "first.jpg", type="jpeg", quality=95)
        page.evaluate(PULSE)
        cdp.on("Page.screencastFrame", frame)
        start = time.time()
        cdp.send("Page.startScreencast", {"format": "jpeg", "quality": 95, "maxWidth": stage[0] * scale, "maxHeight": stage[1] * scale})
        SCENES.get(effect["id"], sway)(hand)
        end = time.time()
        cdp.remove_listener("Page.screencastFrame", frame)
        cdp.send("Page.stopScreencast")
        page.close()
        if errors:
            raise RuntimeError(f"{effect['id']}: {errors[0]}")

        # Chrome's frames come at uneven times: each is shown until the next.
        pixels = tuple(side * scale for side in stage)
        if (got := Image.open(io.BytesIO(base64.b64decode(frames[0][1]))).size) != pixels:
            raise RuntimeError(f"{effect['id']}: Chrome sent frames of {got}, not {pixels}")
        ratio, wide, most = TILES[view.tile]
        size = f"{wide}:{round(wide / ratio / 2) * 2}"
        left, top, width, height = (round(side * scale) for side in view.area())
        shown = [(start, "first.jpg")]
        for i, (at, data) in enumerate(frames):
            (folder / f"{i}.jpg").write_bytes(base64.b64decode(data))
            shown.append((max(at, start), f"{i}.jpg"))
        begin = hand.begun or start
        told = hand.told or begin
        times = [begin, *(at for at, _ in frames if begin < at < end), end]
        gaps = [after - before for before, after in zip(times, times[1:])]
        if late := [gap for gap in gaps if gap > LATE]:
            raise RuntimeError(f"{effect['id']}: {len(late)} of {len(gaps)} frames came late, the worst after {max(late) * 1000:.0f} ms: record again while the machine is quiet")

        def part(since, until):
            """What is on the screen between two moments, as (file, seconds)."""
            for (at, file), (after, _) in zip(shown, shown[1:] + [(end, "")]):
                if (seconds := min(after, until) - max(at, since)) > 0:
                    yield file, seconds

        # From the telling moment to the end, then on from the beginning.
        after, before = [*part(told, end)], [*part(begin, told)]
        seam = dissolve(folder, after[-1][0], before[0][0]) if after and before else []
        listed, length = reel([*after, *seam, *before])
        (folder / "frames.txt").write_text(listed)
        video = out / "loop.mp4"
        joined = ["ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", folder / "frames.txt"]
        # Without the exact rounding a plain grey comes out a hair green and dark.
        seen = f"fps={FPS},crop={width}:{height}:{left}:{top},scale={size}:flags=lanczos+accurate_rnd+full_chroma_int"
        dark = effect["id"] in DARK
        smooth = "gradfun=1.5:24," if dark else ""
        spent = ["-x264-params", "aq-mode=3:aq-strength=1.2:chroma-qp-offset=-8"] if dark else []
        crf = within({video.name: min(most, budget[video.name])}, video, range(26 if dark else 27, 37), lambda crf: subprocess.run(
            [*joined, "-vf", f"{seen}:out_color_matrix=bt709:out_range=tv,{smooth}format=yuv420p", "-an", "-t", f"{length:.4f}",
             "-c:v", "libx264", "-preset", "veryslow", "-crf", str(crf), *spent,
             # Named as sRGB: a loop without it plays lighter than its still.
             "-bsf:v", "h264_metadata=colour_primaries=1:transfer_characteristics=13:matrix_coefficients=1",
             "-movflags", "+faststart", video],
            check=True,
        ))
        # The still is the loop's own first frame, so starting the loop does not move anything,
        # but as Chrome sent it: the video's has blocks and halos.
        subprocess.run([*joined, "-vf", f"{seen},format=rgb24", "-frames:v", "1", folder / "still.png"], check=True)
        still = out / "still.webp"
        first = Image.open(folder / "still.png").convert("RGB")
        if (apart := colours_apart(first, video, folder / "loop.png")) > 1:
            raise RuntimeError(f"the loop's colours are {apart:.1f} of 255 from its still's")
        quality = within(budget, still, range(88, 49, -4), lambda quality: first.save(still, quality=quality, method=6))
    print(f"{effect['id']}: {end - begin:.1f} s, {len(frames)} frames, loop {video.stat().st_size / 1000:.0f} kB (crf {crf}), still {still.stat().st_size / 1000:.0f} kB (quality {quality})")


def colours_apart(still, video, file):
    """How far the mean red, green or blue of a loop's first picture is from its still's, at the most."""
    from PIL import Image, ImageStat

    exact = "scale=in_color_matrix=bt709:in_range=tv:flags=accurate_rnd+full_chroma_int+full_chroma_inp,format=rgb24"
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", video, "-vf", exact, "-frames:v", "1", file], check=True)
    means = [ImageStat.Stat(picture.convert("RGB")).mean for picture in (still, Image.open(file))]
    return max(abs(a - b) for a, b in zip(*means))


def check(browser, origin, effect):
    page, errors = open_demo(browser, origin, effect, SCREENS[effect["stage"]])
    text = page.locator("#app").inner_text()
    page.close()
    if errors:
        raise RuntimeError(errors[0])
    if not text.strip():
        raise RuntimeError("shows nothing")
    print(f"{effect['id']}: runs")


def launch(playwright, scale=1):
    # Without the scale the screencast has one pixel a point, whatever the page's own: stretched, every edge has steps.
    drawing = "--use-angle=metal" if sys.platform == "darwin" else "--enable-unsafe-swiftshader"
    return playwright.chromium.launch(channel="chrome", args=[drawing, f"--force-device-scale-factor={scale}"])


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("ids", nargs="*", help="effects to record (default: all)")
    parser.add_argument("--play", type=pathlib.Path, required=True, help="the folder with the player and the effects built for it")
    parser.add_argument("--check", action="store_true", help="only open them")
    parser.add_argument("--pictures", action="store_true", help="only the pictures of a wide effect's stage")
    args = parser.parse_args()
    known, budget = effects()
    if unknown := set(args.ids) - {effect["id"] for effect in known}:
        sys.exit(f"unknown effects: {', '.join(sorted(unknown))}")
    chosen = [effect for effect in known if not args.ids or effect["id"] in args.ids]
    origin = serve(args.play.resolve())
    with sync_playwright() as playwright:
        browser = launch(playwright)
        failed = []
        for effect in chosen:
            out = ROOT / "effects" / effect["id"]
            try:
                if not (args.play / "demos" / f"{effect['demo']}.js").exists():
                    raise RuntimeError("is not built")
                if args.check:
                    check(browser, origin, effect)
                    continue
                if not args.pictures:
                    if effect["id"] not in FRAMES:
                        raise RuntimeError("has no frame in FRAMES")
                    filming = launch(playwright, FRAMES[effect["id"]].scale())
                    try:
                        record(filming, origin, effect, out, budget)
                    finally:
                        filming.close()
                if effect["stage"] == "phone":
                    picture_stage(browser, origin, effect, out / "stage.webp", budget, SCREENS["phone"])
                for file, window in STAGES.get(effect["id"], {}).items():
                    picture_stage(browser, origin, effect, out / file, budget, *window)
            except Exception as error:
                failed.append(effect["id"])
                print(f"{effect['id']}: {str(error).splitlines()[0]}", file=sys.stderr)
        browser.close()
    if failed:
        sys.exit(f"failed: {', '.join(failed)}")


if __name__ == "__main__":
    main()
