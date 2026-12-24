#!/usr/bin/env python3
"""Records an effect's still and loop from the running effect.

Plays it in Chrome, uses it as `SCENES` says, seen as `FRAMES` says, and writes
to its folder:

    loop.mp4     a short silent loop
    still.webp   its first frame, the tile's still: the moment the scene
                 marks with `tell`
    stage.webp   for a `phone` effect: its whole screen, which its page
                 shows until the effect runs

Each is encoded as well as its size in `scripts/catalog.ts` allows. With
`--check` it opens the effects and records nothing: one that reports an error
or stays empty fails.

    python3 scripts/record.py [id ...] --play DIR [--check]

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
# The screen an effect is opened on, in points, for its `stage.webp` and `--check`.
SCREENS = {"phone": (390, 844), "wide": (900, 844)}
# A tile's proportion on the wall and its files' width in pixels. The wall crops
# what differs a little. On narrow screens a large tile is 4 to 3 and a wide one
# 15 to 8, so what matters stands within that middle of the view.
# A banner is 21 to 9, and on a phone the middle 4 to 3 of it.
TILES = {"large": (1.21, 1280), "wide": (2.66, 1280), "small": (1.875, 1080), "banner": (21 / 9, 1920)}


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

    def area(self):
        """Left, top, width and height, in points."""
        height = self.width / TILES[self.tile][0]
        return self.middle[0] - self.width / 2, self.middle[1] - height / 2, self.width, height

    def scale(self):
        """Pixels for each point: whole, and never fewer than the file has."""
        return max(2, math.ceil(TILES[self.tile][1] / self.width))


FRAMES = {
    "card-pack": Frame("large", (1000, 1000), (500, 490), 992, hide=((0, 860, 1000, 1000),)),
    "film-upload": Frame("wide", (760, 560), (379, 375.5), 440),
    # The view ends just inside the photograph, so no paper shows.
    "glass-loupe": Frame("small", (1400, 1000), (534, 447.5), 794),
    "glass-recorder": Frame("small", (704, 384), (352, 192), 696),
    "glass-sliders": Frame("small", (640, 500), (320, 274), 640),
    "photo-book": Frame("large", (900, 900), (450, 402), 880, hide=((0, 690, 900, 900),)),
    # As wide as it keeps its phone layout.
    "tube-storage": Frame("small", (730, 800), (365, 230), 600, hide=((290, 300, 440, 340),)),
    "temperature-slider": Frame("small", (704, 384), (352, 192), 696),
}
FPS = 30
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
        hand.wait(1.3)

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
    hand.wait(0.7)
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


def dim(hand):
    x, y = hand.on("slider=Brightness", 0.63)
    hand.hold(x, y)
    hand.glide(x - 0.2, y, 1)
    hand.wait(0.3)
    hand.glide(x + 0.035, y, 0.9)
    hand.tell()
    hand.wait(0.4)
    hand.glide(x, y, 0.5)
    hand.let_go()
    hand.away()
    hand.wait(0.9)


def develop(hand):
    # From a cleared film to a cleared film.
    hand.press("button=New roll")
    hand.away()
    hand.wait(1)
    hand.begin()
    hand.wait(0.3)
    hand.press("button=Use a sample roll")
    hand.away()
    hand.wait(3.4)
    hand.press("button=The stall.jpg")
    hand.away()
    hand.wait(0.9)
    hand.tell()
    hand.wait(1.6)
    hand.press("button=New roll")
    hand.away()
    hand.wait(0.6)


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


def clear_out(hand):
    hand.wait(0.5)
    hand.begin()
    hand.tell()
    hand.wait(0.6)
    hand.press("button=Clean up")
    hand.wait(2.6)
    hand.press("button=Undo")
    hand.wait(2)


def leaf(hand):
    x, y = hand.on("hand", 0.88, 0.8)
    back = hand.on("hand", 0.12, 0.8)[0]
    hand.hold(x, y)
    hand.glide(0.68, y - 0.06, 1)
    hand.tell()
    hand.wait(0.3)
    hand.glide(back, y, 0.8)
    hand.let_go()
    hand.wait(0.9)
    hand.hold(back, y)
    hand.glide(x, y, 1.2)
    hand.let_go()
    hand.away()
    hand.wait(0.9)


def magnify(hand):
    # Where the glass lies on the eye, the head still showing round it, and on the wing.
    eye, wing = ((x / hand.width, y / hand.height) for x, y in ((566, 407), (668, 497)))
    hand.hold(*hand.on("glass"))
    hand.glide(*eye, 0.4)
    hand.let_go()
    hand.wait(1.2)
    hand.begin()
    hand.wait(0.3)
    hand.hold(*eye)
    hand.wait(0.9)
    hand.glide(*wing, 2.2)
    hand.wait(0.6)
    hand.tell()
    hand.wait(0.8)
    hand.glide(*eye, 2.2)
    hand.wait(0.3)
    hand.let_go()
    hand.wait(1.3)


def warm_up(hand):
    # Down into the blue, up into the amber, and back to where it stood.
    middle = hand.on("temperature")
    top, bottom = hand.on("temperature", 0.5, 0.19), hand.on("temperature", 0.5, 0.73)
    start = hand.on("temperature", 0.5, 0.533)
    hand.away()
    hand.wait(0.6)
    hand.begin()
    hand.wait(0.4)
    hand.glide(*start, 0.4)
    hand.hold(*start)
    hand.glide(*bottom, 0.8)
    hand.wait(0.7)
    hand.glide(middle[0] + 0.02, top[1], 1.0)
    hand.wait(0.7)
    hand.tell()
    hand.wait(0.7)
    hand.glide(*start, 0.8)
    hand.let_go()
    hand.wait(0.3)
    hand.away()
    hand.wait(1.4)


# What to do with each effect while it is recorded. A scene ends as it began
# where the effect can; otherwise its end dissolves into its beginning.
SCENES = {
    "card-pack": pack,
    "film-upload": develop,
    "glass-sliders": dim,
    "glass-recorder": voice_note,
    "glass-loupe": magnify,
    "photo-book": leaf,
    "tube-storage": clear_out,
    "temperature-slider": warm_up,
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


def open_demo(browser, origin, effect, size, frame=None):
    page = browser.new_page(viewport=dict(zip(("width", "height"), size)), device_scale_factor=frame.scale() if frame else 2)
    errors = []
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
    page.wait_for_timeout(1500)
    if frame and frame.hide:
        page.evaluate(HIDE, frame.hide)
    return page, errors


def picture_stage(browser, origin, effect, out, budget):
    from PIL import Image

    page, errors = open_demo(browser, origin, effect, SCREENS[effect["stage"]])
    screen = Image.open(io.BytesIO(page.screenshot())).convert("RGB")
    page.close()
    if errors:
        raise RuntimeError(f"{effect['id']}: {errors[0]}")
    path = out / "stage.webp"
    quality = within(budget, path, range(82, 29, -4), lambda quality: screen.save(path, quality=quality, method=6))
    print(f"{effect['id']}: stage {path.stat().st_size / 1000:.0f} kB (quality {quality})")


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
    page, errors = open_demo(browser, origin, effect, stage, view)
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
        ratio, wide = TILES[view.tile]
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
        crf = within(budget, video, range(27, 37), lambda crf: subprocess.run(
            ["ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", folder / "frames.txt",
             "-vf", f"fps={FPS},crop={width}:{height}:{left}:{top},scale={size}:flags=lanczos:out_color_matrix=bt709:out_range=tv,format=yuv420p", "-an", "-t", f"{length:.4f}",
             "-c:v", "libx264", "-preset", "veryslow", "-crf", str(crf),
             # Named as sRGB: a loop without it plays lighter than its still.
             "-bsf:v", "h264_metadata=colour_primaries=1:transfer_characteristics=13:matrix_coefficients=1",
             "-movflags", "+faststart", video],
            check=True,
        ))
        # The still is the loop's own first frame, so starting the loop changes nothing.
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", video, "-frames:v", "1", folder / "still.png"], check=True)
        still = out / "still.webp"
        first = Image.open(folder / "still.png").convert("RGB")
        quality = within(budget, still, range(82, 49, -4), lambda quality: first.save(still, quality=quality, method=6))
    print(f"{effect['id']}: {end - begin:.1f} s, {len(frames)} frames, loop {video.stat().st_size / 1000:.0f} kB (crf {crf}), still {still.stat().st_size / 1000:.0f} kB (quality {quality})")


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
                if effect["id"] not in FRAMES:
                    raise RuntimeError("has no frame in FRAMES")
                filming = launch(playwright, FRAMES[effect["id"]].scale())
                try:
                    record(filming, origin, effect, out, budget)
                finally:
                    filming.close()
                if effect["stage"] == "phone":
                    picture_stage(browser, origin, effect, out, budget)
            except Exception as error:
                failed.append(effect["id"])
                print(f"{effect['id']}: {str(error).splitlines()[0]}", file=sys.stderr)
        browser.close()
    if failed:
        sys.exit(f"failed: {', '.join(failed)}")


if __name__ == "__main__":
    main()
